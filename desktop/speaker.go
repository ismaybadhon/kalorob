// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Speaker voice fingerprints ("embeddings") using sherpa-onnx + a WeSpeaker ResNet34 model.
// The browser sends the audio of one transcript line; we return a vector that is similar
// for the same voice and different for different voices. Grouping happens in the app.

import (
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"sync"
	"unsafe"
)

// Voice-fingerprint models, best first. ResNet34-LM did best in our 15-22 voice room tests.
var speakerModelNames = []string{"wespeaker_en_voxceleb_resnet34_LM.onnx", "wespeaker_en_voxceleb_CAM++.onnx"}

// nativeLib is implemented per platform (Windows DLL / Linux .so for testing).
type nativeLib interface {
	call(name string, args ...uintptr) uintptr
}

type spkEngine struct {
	lib     nativeLib
	ex      uintptr // one thread, for a recording that is going on
	exFast  uintptr // up to four threads, for files; made when it is first needed
	dim     int
	mu      sync.Mutex // guards ex
	muFast  sync.Mutex // guards exFast
	keep    [][]byte   // C strings kept alive on the heap
	cfg     *cEmbCfg
	model   string
	version string
}

// Mirrors SherpaOnnxSpeakerEmbeddingExtractorConfig in c-api.h (v1.13.6).
type cEmbCfg struct {
	model      uintptr
	numThreads int32
	debug      int32
	provider   uintptr
}

var (
	spk       *spkEngine
	spkErr    error
	spkStatus = "loading"
	spkMu     sync.RWMutex
	errShort  = errors.New("too little speech")
)

func cstr(s string) []byte { return append([]byte(s), 0) }

func ptrOf(b []byte) uintptr { return uintptr(unsafe.Pointer(&b[0])) }

// cPtr turns an address returned by C into a Go pointer without upsetting go vet.
func cPtr(p uintptr) unsafe.Pointer { return *(*unsafe.Pointer)(unsafe.Pointer(&p)) }

// goBytes copies a zero-terminated C string.
func goBytes(p uintptr, limit int) []byte {
	if p == 0 {
		return nil
	}
	n := 0
	for n < limit && *(*byte)(unsafe.Add(cPtr(p), n)) != 0 {
		n++
	}
	return append([]byte(nil), unsafe.Slice((*byte)(cPtr(p)), n)...)
}

func goString(p uintptr) string { return string(goBytes(p, 64)) }

var (
	libOnce sync.Once
	libOne  nativeLib
	libErr  error
)

// sharedLib opens the sherpa-onnx library once for both the voice fingerprints and offline speech.
func sharedLib(dir string) (nativeLib, error) {
	libOnce.Do(func() { libOne, libErr = openNativeLib(dir) })
	return libOne, libErr
}

func findEngineDir(flagDir string) string {
	if flagDir != "" {
		return flagDir
	}
	exe, _ := os.Executable()
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	return filepath.Join(filepath.Dir(exe), "engine")
}

func loadSpeakerEngine(dir string) {
	e, err := newSpkEngine(dir)
	spkMu.Lock()
	defer spkMu.Unlock()
	if err != nil {
		spkErr, spkStatus = err, "error"
		logger.Printf("speaker engine not available: %v", err)
		return
	}
	spk, spkStatus = e, "ready"
	logger.Printf("speaker engine ready (sherpa-onnx %s, dim %d, model %s)", e.version, e.dim, e.model)
}

func newSpkEngine(dir string) (*spkEngine, error) {
	model := ""
	for _, name := range speakerModelNames {
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			model = filepath.Join(dir, name)
			break
		}
	}
	if model == "" {
		return nil, fmt.Errorf("model file missing in %s", dir)
	}
	lib, err := sharedLib(dir)
	if err != nil {
		return nil, err
	}
	model = asciiPath(model)
	e := &spkEngine{lib: lib, model: model}
	e.version = goString(lib.call("SherpaOnnxGetVersionStr"))
	m, prov := cstr(model), cstr("cpu")
	e.keep = append(e.keep, m, prov)
	e.cfg = &cEmbCfg{model: ptrOf(m), provider: ptrOf(prov)}
	if e.ex = e.extractor(1); e.ex == 0 {
		return nil, errors.New("could not load the speaker model")
	}
	e.dim = int(int32(lib.call("SherpaOnnxSpeakerEmbeddingExtractorDim", e.ex)))
	if e.dim <= 0 || e.dim > 4096 {
		return nil, fmt.Errorf("unexpected embedding size %d", e.dim)
	}
	return e, nil
}

func (e *spkEngine) extractor(threads int) uintptr {
	e.cfg.numThreads = int32(threads)
	defer runtime.KeepAlive(e)
	return e.lib.call("SherpaOnnxCreateSpeakerEmbeddingExtractor", uintptr(unsafe.Pointer(e.cfg)))
}

// Embed returns a unit-length voice vector and the seconds of speech that were used.
// fast: for a file, when nothing else is waiting for the processor.
func (e *spkEngine) Embed(pcm []float32, fast bool) (v []float32, dur float64, err error) {
	voiced := trimSilence(pcm)
	dur = float64(len(voiced)) / 16000
	if dur < 0.35 {
		return nil, dur, errShort
	}
	if fast {
		e.muFast.Lock()
		defer e.muFast.Unlock()
		if e.exFast == 0 {
			e.mu.Lock()
			e.exFast = e.extractor(min(4, max(1, runtime.NumCPU())))
			e.mu.Unlock()
		}
		if e.exFast != 0 {
			v, err = e.embed(e.exFast, voiced)
			return v, dur, err
		}
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	quietly(func() { v, err = e.embed(e.ex, voiced) })
	return v, dur, err
}

func (e *spkEngine) embed(ex uintptr, voiced []float32) ([]float32, error) {
	st := e.lib.call("SherpaOnnxSpeakerEmbeddingExtractorCreateStream", ex)
	if st == 0 {
		return nil, errors.New("could not create stream")
	}
	defer e.lib.call("SherpaOnnxDestroyOnlineStream", st)
	e.lib.call("SherpaOnnxOnlineStreamAcceptWaveform", st, 16000, uintptr(unsafe.Pointer(&voiced[0])), uintptr(len(voiced)))
	runtime.KeepAlive(voiced)
	e.lib.call("SherpaOnnxOnlineStreamInputFinished", st)
	if int32(e.lib.call("SherpaOnnxSpeakerEmbeddingExtractorIsReady", ex, st)) == 0 {
		return nil, errShort
	}
	p := e.lib.call("SherpaOnnxSpeakerEmbeddingExtractorComputeEmbedding", ex, st)
	if p == 0 {
		return nil, errors.New("embedding failed")
	}
	out := make([]float32, e.dim)
	copy(out, unsafe.Slice((*float32)(cPtr(p)), e.dim))
	e.lib.call("SherpaOnnxSpeakerEmbeddingExtractorDestroyEmbedding", p)
	var n float64
	for _, v := range out {
		n += float64(v) * float64(v)
	}
	n = math.Sqrt(n)
	if n == 0 || math.IsNaN(n) {
		return nil, errors.New("empty embedding")
	}
	for i := range out {
		out[i] = float32(float64(out[i]) / n)
	}
	return out, nil
}

// trimSilence keeps the louder (speech) parts of a clip so pauses and room noise
// do not dilute the voice fingerprint.
func trimSilence(x []float32) []float32 {
	const fr = 320 // 20 ms at 16 kHz
	n := len(x) / fr
	if n < 5 {
		return append([]float32(nil), x...)
	}
	rms := make([]float64, n)
	for i := 0; i < n; i++ {
		var s float64
		for _, v := range x[i*fr : (i+1)*fr] {
			s += float64(v) * float64(v)
		}
		rms[i] = math.Sqrt(s / fr)
	}
	sorted := append([]float64(nil), rms...)
	sort.Float64s(sorted)
	// Relative to the clip's own loud parts, so quiet (far-away) speakers are kept.
	thr := math.Max(0.0015, sorted[n*95/100]*0.15)
	first, last := -1, -1
	for i, r := range rms {
		if r > thr {
			if first < 0 {
				first = i
			}
			last = i
		}
	}
	if first < 0 {
		return nil
	}
	first, last = max(0, first-3), min(n-1, last+3)
	// Drop long pauses inside the clip (keep 0.1 s of each), so two sentences with a gap
	// count as one stretch of voice.
	out := make([]float32, 0, len(x))
	quiet := 0
	for i := first; i <= last; i++ {
		if rms[i] <= thr {
			quiet++
			if quiet > 5 {
				continue
			}
		} else {
			quiet = 0
		}
		out = append(out, x[i*fr:(i+1)*fr]...)
	}
	return out
}

// asciiPath works around native code that opens files with narrow (ANSI) paths:
// if the path has non-ASCII characters, the model is copied to a plain-ASCII folder.
func asciiPath(p string) string {
	ascii := func(s string) bool {
		for _, r := range s {
			if r > 126 {
				return false
			}
		}
		return true
	}
	if ascii(p) {
		return p
	}
	for _, base := range []string{os.Getenv("PUBLIC"), os.Getenv("ProgramData"), os.TempDir()} {
		if base == "" || !ascii(base) {
			continue
		}
		dst := filepath.Join(base, "Kalorob", filepath.Base(p))
		if st, err := os.Stat(dst); err == nil {
			if src, err2 := os.Stat(p); err2 == nil && src.Size() == st.Size() {
				return dst
			}
		}
		if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
			continue
		}
		if copyFile(p, dst) == nil {
			logger.Printf("model copied to ASCII path %s", dst)
			return dst
		}
	}
	return p
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	out.Close()
	return os.Rename(tmp, dst)
}
