// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

func msgBox(title, text string, warn bool) { fmt.Fprintln(os.Stderr, title+": "+text) }

func shellOpen(target string) error {
	if p, err := exec.LookPath("xdg-open"); err == nil {
		return exec.Command(p, target).Start()
	}
	logger.Printf("open (no xdg-open): %s", target)
	return nil
}

func openFolder(dir string) error { return shellOpen(dir) }

func quietly(f func()) { f() }

func fullSpeed() {}

func revealInFolder(path string) error { return shellOpen(filepath.Dir(path)) }

func openApp(u string) {
	for _, b := range []string{"google-chrome", "chromium", "chromium-browser"} {
		if p, err := exec.LookPath(b); err == nil {
			if exec.Command(p, "--app="+u).Start() == nil {
				return
			}
		}
	}
	_ = shellOpen(u)
}
