// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"math"
	"testing"
)

func TestSilent(t *testing.T) {
	const min = int64(60_000)
	for _, c := range []struct {
		name            string
		now, last, beat int64
		rec             bool
		woke, tooLong   bool
	}{
		{"all is well", 100 * min, 100*min - 3000, 100*min - 9000, false, false, false},
		{"window gone for 9 minutes", 100 * min, 100*min - 3000, 91 * min, false, false, true},
		{"the same while recording", 100 * min, 100*min - 3000, 91 * min, true, false, false},
		{"recording, gone for 31 minutes", 100 * min, 100*min - 3000, 69 * min, true, false, true},
		{"laptop slept for two hours", 220 * min, 100 * min, 100*min - 5000, false, true, false},
	} {
		if woke, tooLong := silent(c.now, c.last, c.beat, c.rec); woke != c.woke || tooLong != c.tooLong {
			t.Errorf("%s: woke %v, too long %v", c.name, woke, tooLong)
		}
	}
}

// Two playback devices with different rates come out as one 48 kHz stream, in tune and without holes.
func TestSysFeedMix(t *testing.T) {
	a, b := &sysFeed{step: 1}, &sysFeed{step: 44100.0 / sysRate}
	tone := func(f *sysFeed, rate float64, n, from int) {
		for i := from; i < from+n; i++ {
			f.push(float32(0.25 * math.Sin(2*math.Pi*440*float64(i)/rate)))
		}
	}
	var out []float32
	for k := 0; k < 100; k++ { // one second in pieces of 10 ms
		tone(a, sysRate, sysRate/100, k*sysRate/100)
		tone(b, 44100, 441, k*441)
		sum := make([]float32, sysRate/100)
		a.mixInto(sum)
		b.mixInto(sum)
		out = append(out, sum...)
	}
	crossings, peak := 0, 0.0
	for i := sysRate / 4; i < len(out); i++ {
		if (out[i-1] < 0) != (out[i] < 0) {
			crossings++
		}
		peak = math.Max(peak, math.Abs(float64(out[i])))
	}
	if hz := float64(crossings) / 2 / 0.75; math.Abs(hz-440) > 6 {
		t.Errorf("expected 440 Hz, got %.0f", hz)
	}
	if peak < 0.05 || peak > 0.55 {
		t.Errorf("peak %.2f", peak)
	}
}
