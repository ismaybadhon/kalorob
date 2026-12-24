// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"unsafe"
)

var (
	modUser32      = syscall.NewLazyDLL("user32.dll")
	modShell32     = syscall.NewLazyDLL("shell32.dll")
	pMessageBoxW   = modUser32.NewProc("MessageBoxW")
	pShellExecuteW = modShell32.NewProc("ShellExecuteW")

	modKernel32        = syscall.NewLazyDLL("kernel32.dll")
	pGetCurrentThread  = modKernel32.NewProc("GetCurrentThread")
	pSetThreadPriority = modKernel32.NewProc("SetThreadPriority")
	pGetCurrentProcess = modKernel32.NewProc("GetCurrentProcess")
	pSetProcessInfo    = modKernel32.NewProc("SetProcessInformation")
)

// fullSpeed asks Windows not to save power on this program. Windows 11 does so with every program that shows no window,
// and that made the offline engine and the voice comparison five times slower on the laptop where it was measured.
// While nothing is recorded the program does next to nothing anyway.
func fullSpeed() {
	const processPowerThrottling, executionSpeed = 4, 1
	p := struct{ version, control, state uint32 }{1, executionSpeed, 0}
	if pSetProcessInfo.Find() != nil { // before Windows 8
		return
	}
	h, _, _ := pGetCurrentProcess.Call()
	_, _, _ = pSetProcessInfo.Call(h, processPowerThrottling, uintptr(unsafe.Pointer(&p)), unsafe.Sizeof(p))
}

// quietly runs f with what the other programs leave over of the processor. Chrome gives a page in the background
// very little itself, and comparing voices at normal priority made it stand still for up to a second.
func quietly(f func()) {
	const begin, end = 0x00010000, 0x00020000 // THREAD_MODE_BACKGROUND_…
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	h, _, _ := pGetCurrentThread.Call()
	if r, _, _ := pSetThreadPriority.Call(h, begin); r != 0 {
		defer pSetThreadPriority.Call(h, end)
	}
	f()
}

func msgBox(title, text string, warn bool) {
	var flags uintptr = 0x00000040 | 0x00040000 // MB_ICONINFORMATION | MB_TOPMOST
	if warn {
		flags = 0x00000030 | 0x00040000 // MB_ICONWARNING | MB_TOPMOST
	}
	t, _ := syscall.UTF16PtrFromString(text)
	c, _ := syscall.UTF16PtrFromString(title)
	_, _, _ = pMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags)
}

func shellOpen(target string) error {
	verb, _ := syscall.UTF16PtrFromString("open")
	f, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	r, _, _ := pShellExecuteW.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(f)), 0, 0, 1)
	if r <= 32 {
		return fmt.Errorf("could not open (code %d)", r)
	}
	return nil
}

func openFolder(dir string) error { return shellOpen(dir) }

func revealInFolder(path string) error {
	if _, err := os.Stat(path); err != nil {
		return openFolder(filepath.Dir(path))
	}
	explorer := filepath.Join(os.Getenv("WINDIR"), "explorer.exe")
	cmd := exec.Command(explorer)
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + path + `"`}
	return cmd.Start()
}

// regDefault reads the default value of a registry key (e.g. App Paths).
func regDefault(root syscall.Handle, path string) string {
	var h syscall.Handle
	p, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return ""
	}
	if syscall.RegOpenKeyEx(root, p, 0, syscall.KEY_READ, &h) != nil {
		return ""
	}
	defer syscall.RegCloseKey(h)
	var typ, n uint32
	if syscall.RegQueryValueEx(h, nil, nil, &typ, nil, &n) != nil || n < 4 {
		return ""
	}
	buf := make([]uint16, n/2+1)
	if syscall.RegQueryValueEx(h, nil, nil, &typ, (*byte)(unsafe.Pointer(&buf[0])), &n) != nil {
		return ""
	}
	return strings.Trim(syscall.UTF16ToString(buf), `" `)
}

func fileExists(p string) bool {
	if p == "" {
		return false
	}
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}

func findBrowser() (string, string) {
	pf, pf86, pfw, la := os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramW6432"), os.Getenv("LOCALAPPDATA")
	appPaths := `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\`
	chrome := []string{
		regDefault(syscall.HKEY_CURRENT_USER, appPaths+"chrome.exe"),
		regDefault(syscall.HKEY_LOCAL_MACHINE, appPaths+"chrome.exe"),
	}
	for _, base := range []string{pf, pfw, pf86, la} {
		if base != "" {
			chrome = append(chrome, filepath.Join(base, `Google\Chrome\Application\chrome.exe`))
		}
	}
	for _, p := range chrome {
		if fileExists(p) {
			return p, "chrome"
		}
	}
	edge := []string{
		regDefault(syscall.HKEY_CURRENT_USER, appPaths+"msedge.exe"),
		regDefault(syscall.HKEY_LOCAL_MACHINE, appPaths+"msedge.exe"),
	}
	for _, base := range []string{pf86, pf, pfw, la} {
		if base != "" {
			edge = append(edge, filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`))
		}
	}
	for _, p := range edge {
		if fileExists(p) {
			return p, "edge"
		}
	}
	return "", ""
}

// openApp opens the app page in a Chrome "app window" (no tabs, no address bar).
func openApp(u string) {
	p, kind := findBrowser()
	args := []string{"--app=" + u, "--window-size=1280,860"}
	if kind == "chrome" {
		if err := exec.Command(p, args...).Start(); err == nil {
			logger.Printf("opened Chrome: %s", p)
			return
		} else {
			logger.Printf("chrome start failed: %v", err)
		}
	}
	if kind == "edge" && asrDir != "" { // Edge has no online Bangla, but the offline model works there; the page explains it
		if err := exec.Command(p, args...).Start(); err == nil {
			logger.Printf("opened Edge: %s", p)
			return
		}
	}
	msgBox("কলরব — Kalorob",
		"Google Chrome পাওয়া যায়নি।\n"+
			"অনলাইনে বাংলা কথা থেকে লেখা শুধু Google Chrome-এ ঠিকমতো চলে।\n"+
			"Chrome ইনস্টল করে কলরব আবার চালান:  www.google.com/chrome\n\n"+
			"Google Chrome was not found. Online voice typing needs Google Chrome.\n"+
			"Please install Chrome and run Kalorob again.", true)
	if kind == "edge" {
		if err := exec.Command(p, args...).Start(); err == nil {
			return
		}
	}
	_ = shellOpen(u)
}
