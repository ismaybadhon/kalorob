// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows

package main

// Windows can hand a program a copy of what an output device plays ("WASAPI loopback"). Every active output
// device is listened to, because a meeting may use the headset while everything else uses the speakers.

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

const systemSupported = true

var (
	modOle32          = syscall.NewLazyDLL("ole32.dll")
	pCoInitializeEx   = modOle32.NewProc("CoInitializeEx")
	pCoUninitialize   = modOle32.NewProc("CoUninitialize")
	pCoCreateInstance = modOle32.NewProc("CoCreateInstance")
	pCoTaskMemFree    = modOle32.NewProc("CoTaskMemFree")
)

type guid struct {
	a    uint32
	b, c uint16
	d    [8]byte
}

var (
	clsidMMDeviceEnumerator = guid{0xBCDE0395, 0xE52F, 0x467C, [8]byte{0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E}}
	iidMMDeviceEnumerator   = guid{0xA95664D2, 0x9614, 0x4F35, [8]byte{0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6}}
	iidAudioClient          = guid{0x1CB9AD4C, 0xDBFA, 0x4C32, [8]byte{0xB1, 0x78, 0xC2, 0xF5, 0x68, 0xA7, 0x03, 0xB2}}
	iidAudioCaptureClient   = guid{0xC8ADBD64, 0xE71E, 0x48A0, [8]byte{0xA4, 0xDE, 0x18, 0x5C, 0x39, 0x5C, 0xD3, 0x17}}
)

const (
	clsctxAll         = 0x17
	eRender           = 0
	deviceActive      = 1
	audclntLoopback   = 0x00020000
	bufferSilent      = 2
	waveFormatPCM     = 1
	waveFormatFloat   = 3
	waveFormatExtends = 0xFFFE
)

// comObj is a COM object: its first field points to the table of its methods.
type comObj struct{ vt *[32]uintptr }

// call passes pointers to local variables on to Windows. The directive keeps those variables in one place until it returns.
//
//go:uintptrescapes
func (o *comObj) call(method int, args ...uintptr) uint32 {
	r, _, _ := syscall.SyscallN(o.vt[method], append([]uintptr{uintptr(unsafe.Pointer(o))}, args...)...)
	return uint32(r)
}

func (o *comObj) release() {
	if o != nil {
		o.call(2)
	}
}

func hrErr(what string, hr uint32) error { return fmt.Errorf("%s: 0x%08X", what, hr) }

type waveFormat struct { // WAVEFORMATEX followed by the extensible part
	tag, channels         uint16
	rate, bytesPerSec     uint32
	blockAlign, bits, ext uint16
	validBits             uint16
	mask                  [2]uint16
	sub                   [8]uint16
}

type loopDevice struct {
	sysFeed
	client, capture *comObj
	channels, block int
	bits            int
	float           bool
	dead            bool
}

func openLoop(dev *comObj) (*loopDevice, error) {
	d := &loopDevice{}
	if hr := dev.call(3, uintptr(unsafe.Pointer(&iidAudioClient)), clsctxAll, 0, uintptr(unsafe.Pointer(&d.client))); hr != 0 {
		return nil, hrErr("activate", hr)
	}
	var wf *waveFormat
	if hr := d.client.call(8, uintptr(unsafe.Pointer(&wf))); hr != 0 || wf == nil {
		d.close()
		return nil, hrErr("format", hr)
	}
	defer pCoTaskMemFree.Call(uintptr(unsafe.Pointer(wf)))
	tag := wf.tag
	if tag == waveFormatExtends && wf.ext >= 22 {
		tag = wf.sub[0]
	}
	d.channels, d.block, d.bits, d.float = int(wf.channels), int(wf.blockAlign), int(wf.bits), tag == waveFormatFloat
	if d.channels < 1 || wf.rate < 8000 || (d.float && d.bits != 32) || (!d.float && (tag != waveFormatPCM || (d.bits != 16 && d.bits != 24 && d.bits != 32))) {
		d.close()
		return nil, fmt.Errorf("unknown sound format %d/%d bit/%d Hz", tag, wf.bits, wf.rate)
	}
	d.step = float64(wf.rate) / sysRate
	const half = 5000000 // half a second in 100 ns units
	if hr := d.client.call(3, 0, audclntLoopback, half, 0, uintptr(unsafe.Pointer(wf)), 0); hr != 0 {
		d.close()
		return nil, hrErr("initialize", hr)
	}
	if hr := d.client.call(14, uintptr(unsafe.Pointer(&iidAudioCaptureClient)), uintptr(unsafe.Pointer(&d.capture))); hr != 0 {
		d.close()
		return nil, hrErr("service", hr)
	}
	if hr := d.client.call(10); hr != 0 {
		d.close()
		return nil, hrErr("start", hr)
	}
	return d, nil
}

func (d *loopDevice) close() {
	if d.client != nil && d.capture != nil {
		d.client.call(11)
	}
	d.capture.release()
	d.client.release()
	d.client, d.capture = nil, nil
}

// poll takes over everything that has been played since the last call.
func (d *loopDevice) poll() {
	for i := 0; i < 200; i++ {
		var next uint32
		if hr := d.capture.call(5, uintptr(unsafe.Pointer(&next))); hr != 0 {
			d.dead = true // unplugged or switched off
			return
		}
		if next == 0 {
			return
		}
		var data *byte
		var frames, flags uint32
		hr := d.capture.call(3, uintptr(unsafe.Pointer(&data)), uintptr(unsafe.Pointer(&frames)), uintptr(unsafe.Pointer(&flags)), 0, 0)
		if hr&0x80000000 != 0 {
			d.dead = true
			return
		}
		if hr != 0 { // nothing there after all
			return
		}
		if flags&bufferSilent != 0 || data == nil {
			for k := uint32(0); k < frames; k++ {
				d.push(0)
			}
		} else {
			d.take(unsafe.Slice(data, int(frames)*d.block), int(frames))
		}
		d.capture.call(4, uintptr(frames))
	}
}

func (d *loopDevice) take(b []byte, frames int) {
	bytes := d.bits / 8
	for f := 0; f < frames; f++ {
		var s float32
		for c := 0; c < d.channels; c++ {
			p := b[f*d.block+c*bytes:]
			switch {
			case d.float:
				u := uint32(p[0]) | uint32(p[1])<<8 | uint32(p[2])<<16 | uint32(p[3])<<24
				s += *(*float32)(unsafe.Pointer(&u))
			case bytes == 2:
				s += float32(int16(uint16(p[0])|uint16(p[1])<<8)) / 32768
			case bytes == 3:
				s += float32(int32(uint32(p[0])<<8|uint32(p[1])<<16|uint32(p[2])<<24)) / 2147483648
			default:
				s += float32(int32(uint32(p[0])|uint32(p[1])<<8|uint32(p[2])<<16|uint32(p[3])<<24)) / 2147483648
			}
		}
		if d.channels > 1 {
			s /= 2
		}
		d.push(s)
	}
}

func deviceID(dev *comObj) string {
	var p *uint16
	if hr := dev.call(5, uintptr(unsafe.Pointer(&p))); hr != 0 || p == nil {
		return ""
	}
	defer pCoTaskMemFree.Call(uintptr(unsafe.Pointer(p)))
	n := 0
	for q := unsafe.Slice(p, 1024); n < 1024 && q[n] != 0; n++ {
	}
	return syscall.UTF16ToString(unsafe.Slice(p, n))
}

func captureSystem(ctx context.Context, emit func([]int16) error) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if r, _, _ := pCoInitializeEx.Call(0, 0); uint32(r)&0x80000000 == 0 {
		defer pCoUninitialize.Call()
	}
	var enum *comObj
	if r, _, _ := pCoCreateInstance.Call(uintptr(unsafe.Pointer(&clsidMMDeviceEnumerator)), 0, clsctxAll, uintptr(unsafe.Pointer(&iidMMDeviceEnumerator)), uintptr(unsafe.Pointer(&enum))); uint32(r) != 0 || enum == nil {
		return hrErr("sound devices", uint32(r))
	}
	defer enum.release()

	open := map[string]*loopDevice{}
	failed := map[string]bool{}
	var lastErr error
	defer func() {
		for _, d := range open {
			d.close()
		}
	}()
	refresh := func() error { // devices come and go (headset plugged in, monitor switched off)
		var list *comObj
		if hr := enum.call(3, eRender, deviceActive, uintptr(unsafe.Pointer(&list))); hr != 0 || list == nil {
			return hrErr("device list", hr)
		}
		defer list.release()
		var n uint32
		list.call(3, uintptr(unsafe.Pointer(&n)))
		seen := map[string]bool{}
		for i := uint32(0); i < n && i < 32; i++ {
			var dev *comObj
			if hr := list.call(4, uintptr(i), uintptr(unsafe.Pointer(&dev))); hr != 0 || dev == nil {
				continue
			}
			if id := deviceID(dev); id != "" {
				seen[id] = true
				if d := open[id]; d != nil && d.dead {
					d.close()
					delete(open, id)
				}
				if open[id] == nil {
					if d, err := openLoop(dev); err == nil {
						open[id] = d
						delete(failed, id)
						logger.Printf("computer sound: listening to device %d of %d (%d channels, %.0f Hz)", i+1, n, d.channels, d.step*sysRate)
					} else if lastErr = err; !failed[id] {
						failed[id] = true
						logger.Printf("computer sound: device %d of %d: %v", i+1, n, err)
					}
				}
			}
			dev.release()
		}
		for id, d := range open {
			if !seen[id] {
				d.close()
				delete(open, id)
			}
		}
		return nil
	}
	if err := refresh(); err != nil {
		return err
	}
	if len(open) == 0 {
		if lastErr != nil {
			return lastErr
		}
		return errors.New("no speakers or headphones")
	}

	sum := make([]float32, 0, sysRate/10)
	pcm := make([]int16, 0, sysRate/10)
	start, last, sent := time.Now(), time.Now(), 0
	tick := time.NewTicker(10 * time.Millisecond)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-tick.C:
		}
		for _, d := range open {
			if !d.dead {
				d.poll()
			}
		}
		if time.Since(last) > 2*time.Second {
			last = time.Now()
			if err := refresh(); err != nil {
				return err
			}
		}
		due := int(time.Since(start).Seconds()*sysRate) - sent
		if due < sysRate/50 { // 20 ms at a time
			continue
		}
		if due > sysRate { // the computer was asleep
			start, sent, due = time.Now(), 0, sysRate/50
		}
		sum = append(sum[:0], make([]float32, due)...)
		for _, d := range open {
			d.mixInto(sum)
		}
		sent += due
		pcm = toInt16(sum, pcm)
		if err := emit(pcm); err != nil {
			return nil // the page has closed the request
		}
	}
}
