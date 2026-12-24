// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !windows && !(linux && cgo)

package main

import "errors"

func openNativeLib(dir string) (nativeLib, error) {
	return nil, errors.New("speaker engine is not available on this platform")
}
