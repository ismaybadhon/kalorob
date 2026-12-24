// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows

package main

import (
	"fmt"
	"path/filepath"
	"sync"
	"syscall"
	"unsafe"
)

type winLib struct {
	dll   *syscall.LazyDLL
	mu    sync.Mutex
	procs map[string]*syscall.LazyProc
}

func openNativeLib(dir string) (nativeLib, error) {
	k32 := syscall.NewLazyDLL("kernel32.dll")
	if p, err := syscall.UTF16PtrFromString(dir); err == nil {
		_, _, _ = k32.NewProc("SetDllDirectoryW").Call(uintptr(unsafe.Pointer(p)))
	}
	// Load our own onnxruntime.dll first, by full path, so Windows' built-in copy is never used.
	ort := syscall.NewLazyDLL(filepath.Join(dir, "onnxruntime.dll"))
	if err := ort.Load(); err != nil {
		return nil, fmt.Errorf("onnxruntime.dll: %v", err)
	}
	api := syscall.NewLazyDLL(filepath.Join(dir, "sherpa-onnx-c-api.dll"))
	if err := api.Load(); err != nil {
		return nil, fmt.Errorf("sherpa-onnx-c-api.dll: %v", err)
	}
	return &winLib{dll: api, procs: map[string]*syscall.LazyProc{}}, nil
}

func (l *winLib) call(name string, args ...uintptr) uintptr {
	l.mu.Lock()
	p, ok := l.procs[name]
	if !ok {
		p = l.dll.NewProc(name)
		l.procs[name] = p
	}
	l.mu.Unlock()
	if p.Find() != nil {
		return 0
	}
	r, _, _ := p.Call(args...)
	return r
}
