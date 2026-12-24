// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Online meetings (Zoom, Google Meet, Teams …): what the computer plays, i.e. the other people, is one
// more source next to the microphone. No bot joins the meeting; nothing leaves the computer here.
//   GET /api/system/stream   16-bit mono 48 kHz sound until the page closes the request

import (
	"net/http"
)

const sysRate = 48000

func handleSystemStream(w http.ResponseWriter, r *http.Request) {
	started := false
	var out []byte
	fl, _ := w.(http.Flusher)
	err := captureSystem(r.Context(), func(pcm []int16) error {
		if !started {
			started = true
			h := w.Header()
			h.Set("Content-Type", "application/octet-stream")
			h.Set("X-KL-Rate", "48000")
			w.WriteHeader(200)
		}
		out = out[:0]
		for _, v := range pcm {
			out = append(out, byte(v), byte(uint16(v)>>8))
		}
		if _, err := w.Write(out); err != nil {
			return err
		}
		if fl != nil {
			fl.Flush()
		}
		beat()
		return nil
	})
	if err != nil && r.Context().Err() == nil {
		logger.Printf("computer sound: %v", err)
	}
	if !started {
		msg := "stopped"
		if err != nil {
			msg = err.Error()
		}
		writeJSON(w, 503, map[string]string{"error": msg})
	}
}

// sysFeed holds the sound of one output device (speakers, headset, monitor …) as 48 kHz mono.
type sysFeed struct {
	fifo      []float32
	run       bool    // playing; false until 100 ms are there, so that late packets leave no holes
	step      float64 // input samples per output sample
	pos       float64
	last      float32
	underruns int
}

func (f *sysFeed) push(v float32) {
	if f.step == 1 {
		f.fifo = append(f.fifo, v)
		return
	}
	for f.pos <= 1 { // simple linear resampling is enough for speech
		f.fifo = append(f.fifo, f.last+(v-f.last)*float32(f.pos))
		f.pos += f.step
	}
	f.pos--
	f.last = v
}

func (f *sysFeed) mixInto(sum []float32) {
	const ready, limit = sysRate / 10, sysRate / 2
	if !f.run {
		if len(f.fifo) < ready {
			return
		}
		f.run = true
	}
	if len(f.fifo) > limit { // this device's clock runs faster than ours
		f.fifo = append(f.fifo[:0], f.fifo[len(f.fifo)-ready:]...)
	}
	n := len(sum)
	if len(f.fifo) < n {
		n = len(f.fifo)
		f.run = false
		f.underruns++
	}
	for i := 0; i < n; i++ {
		sum[i] += f.fifo[i]
	}
	f.fifo = append(f.fifo[:0], f.fifo[n:]...)
}

func toInt16(sum []float32, pcm []int16) []int16 {
	pcm = pcm[:0]
	for _, v := range sum {
		if v > 1 {
			v = 1
		} else if v < -1 {
			v = -1
		}
		pcm = append(pcm, int16(v*32767))
	}
	return pcm
}
