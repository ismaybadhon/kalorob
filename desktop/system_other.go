// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

//go:build !windows

package main

// Only Windows can give a copy of the computer's sound without extra software. For tests, KL_FAKE_SYSTEM names
// a 16-bit mono 48 kHz WAV file that is "played" in real time instead.

import (
	"context"
	"errors"
	"os"
	"time"
)

var systemSupported = os.Getenv("KL_FAKE_SYSTEM") != ""

// KL_RELEASE_BASE: a stand-in for GitHub, so that the update check can be tested without counting as a user.
func init() {
	if v := os.Getenv("KL_RELEASE_BASE"); v != "" {
		releaseBase = v
	}
}

func captureSystem(ctx context.Context, emit func([]int16) error) error {
	b, err := os.ReadFile(os.Getenv("KL_FAKE_SYSTEM"))
	if err != nil || len(b) < 44 {
		return errors.New("not supported on this system")
	}
	f := &sysFeed{step: 1}
	b = b[44:]
	start, sent, fed := time.Now(), 0, 0
	sum, pcm := []float32{}, []int16{}
	for ctx.Err() == nil {
		time.Sleep(10 * time.Millisecond)
		now := int(time.Since(start).Seconds() * sysRate)
		for ; fed < now && fed*2+1 < len(b); fed++ {
			f.push(float32(int16(uint16(b[fed*2])|uint16(b[fed*2+1])<<8)) / 32768)
		}
		due := now - sent
		if due < sysRate/50 {
			continue
		}
		sum = append(sum[:0], make([]float32, due)...)
		f.mixInto(sum)
		sent += due
		pcm = toInt16(sum, pcm)
		if emit(pcm) != nil {
			return nil
		}
	}
	return nil
}
