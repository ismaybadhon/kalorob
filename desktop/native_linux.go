// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build linux && cgo

// Linux version, used to test the exact same struct layouts and call sequence
// against the Linux build of the same sherpa-onnx release.
package main

/*
#cgo LDFLAGS: -ldl
#include <dlfcn.h>
#include <stdint.h>
#include <stdlib.h>
static void* kl_open(const char* p) { return dlopen(p, RTLD_NOW | RTLD_GLOBAL); }
static void* kl_sym(void* h, const char* n) { return dlsym(h, n); }
static const char* kl_err(void) { return dlerror(); }
typedef uintptr_t (*kl_fn)(uintptr_t, uintptr_t, uintptr_t, uintptr_t);
static uintptr_t kl_call(void* f, uintptr_t a, uintptr_t b, uintptr_t c, uintptr_t d) { return ((kl_fn)f)(a, b, c, d); }
*/
import "C"

import (
	"fmt"
	"path/filepath"
	"sync"
	"unsafe"
)

type soLib struct {
	h     unsafe.Pointer
	mu    sync.Mutex
	procs map[string]unsafe.Pointer
}

func openNativeLib(dir string) (nativeLib, error) {
	for _, name := range []string{"libonnxruntime.so", "libsherpa-onnx-c-api.so"} {
		p := C.CString(filepath.Join(dir, name))
		h := C.kl_open(p)
		C.free(unsafe.Pointer(p))
		if h == nil {
			return nil, fmt.Errorf("%s: %s", name, C.GoString(C.kl_err()))
		}
		if name == "libsherpa-onnx-c-api.so" {
			return &soLib{h: h, procs: map[string]unsafe.Pointer{}}, nil
		}
	}
	return nil, fmt.Errorf("unreachable")
}

func (l *soLib) call(name string, args ...uintptr) uintptr {
	l.mu.Lock()
	f, ok := l.procs[name]
	if !ok {
		n := C.CString(name)
		f = C.kl_sym(l.h, n)
		C.free(unsafe.Pointer(n))
		l.procs[name] = f
	}
	l.mu.Unlock()
	if f == nil {
		return 0
	}
	var a [4]uintptr
	copy(a[:], args)
	return uintptr(C.kl_call(f, C.uintptr_t(a[0]), C.uintptr_t(a[1]), C.uintptr_t(a[2]), C.uintptr_t(a[3])))
}
