// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Offline Bangla speech-to-text: a small streaming model (Vosk/Alpha Cephei zipformer, Apache-2.0)
// that runs on this computer through the same sherpa-onnx library as the voice fingerprints.
// No audio leaves the machine and no internet is needed.
//
//   POST /api/asr/start            body (optional): {"words":["special word or name", …]}  -> {"sid":"…"}
//   POST /api/asr/words?sid=…      same body: new words, used from the next sentence on
//   POST /api/asr/feed?sid=…       body: 16-bit little-endian mono PCM at 16 kHz
//                                  -> {"text":"sentence so far","finals":[{"text","s","e"}]}  (s/e = sample numbers)
//   POST /api/asr/stop?sid=…       -> same as feed, with whatever was still unfinished

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"
)

const asrRate = 16000

// Mirrors SherpaOnnxOnlineRecognizerConfig in c-api.h (v1.13.6); nested structs are written out flat.
type cAsrCfg struct {
	sampleRate, featureDim        int32
	encoder, decoder, joiner      uintptr // transducer
	paraEncoder, paraDecoder      uintptr // paraformer (unused)
	zip2Ctc                       uintptr // zipformer2_ctc (unused)
	tokens                        uintptr
	numThreads                    int32
	provider                      uintptr
	debug                         int32
	modelType                     uintptr
	modelingUnit                  uintptr
	bpeVocab                      uintptr
	tokensBuf                     uintptr
	tokensBufSize                 int32
	nemoCtc                       uintptr
	toneCtc                       uintptr
	decodingMethod                uintptr
	maxActivePaths                int32
	enableEndpoint                int32
	rule1, rule2, rule3           float32
	hotwordsFile                  uintptr
	hotwordsScore                 float32
	fstGraph                      uintptr
	fstMaxActive                  int32
	ruleFsts, ruleFars            uintptr
	blankPenalty                  float32
	hotwordsBuf                   uintptr
	hotwordsBufSize               int32
	hrDictDir, hrLexicon, hrRules uintptr
}

type asrEngine struct {
	lib  nativeLib
	rec  uintptr
	mu   sync.Mutex // one decode at a time
	keep [][]byte
	cfg  *cAsrCfg
	abc  map[rune]bool // the letters the model can write; nil if special words are not possible
	tail []float32     // lives here and not on a goroutine stack, because C reads it
}

type asrStream struct {
	mu     sync.Mutex
	st     uintptr
	last   time.Time
	closed bool
	words  []byte    // special words as a C string, or nil
	base   int64     // sample number where the current sentence's stream starts
	total  int64     // samples received so far
	hist   []float32 // the last seconds of audio, to start the next sentence with
}

type asrFinal struct {
	Text string `json:"text"`
	S    int64  `json:"s"`
	E    int64  `json:"e"`
}

type asrReply struct {
	Text   string     `json:"text"`
	Finals []asrFinal `json:"finals"`
}

var (
	asrDir     string // folder with the model, "" if it is not there
	asrOnce    sync.Once
	asrEng     *asrEngine
	asrErr     error
	asrFailed  atomic.Bool
	asrMu      sync.Mutex
	asrStreams = map[string]*asrStream{}
	errNoASR   = errors.New("offline model missing")
)

// findASR remembers where the offline model is; it is loaded only when first used.
func findASR(engineDir string) {
	d := filepath.Join(engineDir, "bangla")
	for _, f := range []string{"encoder.int8.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt"} {
		if _, err := os.Stat(filepath.Join(d, f)); err != nil {
			logger.Printf("offline speech model not found: %v", err)
			return
		}
	}
	asrDir = d
}

func getASR() (*asrEngine, error) {
	if asrDir == "" {
		return nil, errNoASR
	}
	asrOnce.Do(func() {
		t := time.Now()
		asrEng, asrErr = newASR(asrDir)
		if asrErr != nil {
			asrFailed.Store(true)
			logger.Printf("offline speech engine failed: %v", asrErr)
			return
		}
		logger.Printf("offline speech engine ready in %d ms", time.Since(t).Milliseconds())
	})
	return asrEng, asrErr
}

func newASR(dir string) (*asrEngine, error) {
	lib, err := sharedLib(filepath.Dir(dir))
	if err != nil {
		return nil, err
	}
	e := &asrEngine{lib: lib, tail: make([]float32, asrRate)}
	str := func(s string) uintptr {
		b := cstr(s)
		e.keep = append(e.keep, b)
		return ptrOf(b)
	}
	threads := int32(runtime.NumCPU() / 2)
	if threads < 1 {
		threads = 1
	}
	if threads > 3 {
		threads = 3
	}
	e.cfg = &cAsrCfg{
		sampleRate: asrRate, featureDim: 80,
		encoder:    str(asciiPath(filepath.Join(dir, "encoder.int8.onnx"))),
		decoder:    str(asciiPath(filepath.Join(dir, "decoder.onnx"))),
		joiner:     str(asciiPath(filepath.Join(dir, "joiner.onnx"))),
		tokens:     str(asciiPath(filepath.Join(dir, "tokens.txt"))),
		numThreads: threads, provider: str("cpu"),
		decodingMethod: str("modified_beam_search"), maxActivePaths: 4,
		enableEndpoint: 1, rule1: 2.4, rule2: 0.7, rule3: 3600,
	}
	if vocab := filepath.Join(dir, "bpe.vocab"); fileThere(vocab) { // lets the user give special words and names
		e.cfg.modelingUnit, e.cfg.bpeVocab, e.cfg.hotwordsScore = str("bpe"), str(asciiPath(vocab)), 2
		e.abc = loadLetters(filepath.Join(dir, "tokens.txt"))
	}
	e.rec = lib.call("SherpaOnnxCreateOnlineRecognizer", uintptr(unsafe.Pointer(e.cfg)))
	runtime.KeepAlive(e)
	if e.rec == 0 {
		return nil, errors.New("could not load the offline speech model")
	}
	return e, nil
}

// loadLetters reads which letters the model knows, from its token list.
func loadLetters(path string) map[rune]bool {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	m := map[rune]bool{}
	for _, line := range strings.Split(string(b), "\n") {
		f := strings.Fields(line)
		if len(f) != 2 || strings.HasPrefix(f[0], "<") || strings.HasPrefix(f[0], "_") {
			continue
		}
		for _, r := range f[0] {
			if r >= 0x980 && r <= 0x9FF {
				m[r] = true
			}
		}
	}
	return m
}

// Bangla has two ways to store য়, ড় and ঢ়; the model writes the single-letter one.
var oneLetter = strings.NewReplacer("\u09af\u09bc", "\u09df", "\u09a1\u09bc", "\u09dc", "\u09a2\u09bc", "\u09dd")

// withEndings gives a word with its usual endings: পরিষদ is mostly said as পরিষদের, পরিষদে or পরিষদকে.
func withEndings(w string) []string {
	r := []rune(w)
	switch c := r[len(r)-1]; {
	case c >= 'ক' && c <= 'হ', c >= 0x9dc && c <= 0x9df, c == 'ৎ', c == 'ং':
		return []string{w, w + "ের", w + "ে", w + "কে"}
	case c == 'া':
		return []string{w, w + "র", w + "\u09df", w + "কে"}
	case c >= 'ি' && c <= 'ৌ':
		return []string{w, w + "র", w + "তে", w + "কে"}
	case c >= 'অ' && c <= 'ঔ':
		return []string{w, w + "\u09dfের", w + "\u09dfে", w + "কে"}
	}
	return []string{w}
}

// setWords keeps the words that the model can write at all (Bangla letters only).
func (e *asrEngine) setWords(s *asrStream, words []string) {
	if e.abc == nil {
		return
	}
	var ok []string
	seen := map[string]bool{}
	for _, w := range words {
		w = oneLetter.Replace(strings.Join(strings.Fields(w), " "))
		n := len([]rune(w))
		if n < 3 || n > 60 || seen[w] || len(seen) >= 300 {
			continue
		}
		good := true
		for _, r := range w {
			if r != ' ' && !e.abc[r] {
				good = false
				break
			}
		}
		if good {
			seen[w] = true
			ok = append(ok, withEndings(w)...)
		}
	}
	s.words = nil
	if len(ok) > 0 {
		s.words = cstr(strings.Join(ok, "/"))
	}
}

func (e *asrEngine) create(words []byte) uintptr {
	if len(words) > 0 {
		st := e.lib.call("SherpaOnnxCreateOnlineStreamWithHotwords", e.rec, ptrOf(words))
		runtime.KeepAlive(words)
		if st != 0 {
			return st
		}
	}
	return e.lib.call("SherpaOnnxCreateOnlineStream", e.rec)
}

func (e *asrEngine) newStream(words []string) (*asrStream, error) {
	s := &asrStream{last: time.Now()}
	e.setWords(s, words)
	e.mu.Lock()
	defer e.mu.Unlock()
	if s.st = e.create(s.words); s.st == 0 {
		return nil, errors.New("could not create stream")
	}
	return s, nil
}

type asrJSON struct {
	Text       string    `json:"text"`
	Tokens     []string  `json:"tokens"`
	Timestamps []float64 `json:"timestamps"`
}

func (e *asrEngine) result(s *asrStream) asrJSON {
	var j asrJSON
	p := e.lib.call("SherpaOnnxGetOnlineStreamResultAsJson", e.rec, s.st)
	if p == 0 {
		return j
	}
	b := goBytes(p, 1<<20)
	e.lib.call("SherpaOnnxDestroyOnlineStreamResultJson", p)
	_ = json.Unmarshal(b, &j)
	j.Text = strings.TrimSpace(j.Text)
	return j
}

// final turns the first n tokens (all of them if n < 0) into a finished sentence with its place in the recording.
func (s *asrStream) final(j asrJSON, n int) asrFinal {
	f := asrFinal{Text: j.Text}
	if n >= 0 && n < len(j.Tokens) {
		f.Text = strings.TrimSpace(strings.Join(j.Tokens[:n], ""))
	} else {
		n = len(j.Timestamps)
	}
	if n > 0 && n <= len(j.Timestamps) {
		// measured on test speech: the first token comes with the first sound, the last one a little before the end
		f.S = s.base + int64((j.Timestamps[0]-0.1)*asrRate)
		f.E = min(s.total, s.base+int64((j.Timestamps[n-1]+0.25)*asrRate))
	}
	f.S = max(f.S, 0)
	return f
}

// restart begins a new sentence with a clean stream, replaying the audio from sample number `from`.
// (Resetting the old stream instead makes the model miss the first words of the next sentence.)
func (e *asrEngine) restart(s *asrStream, from int64) {
	st := e.create(s.words)
	if st == 0 { // out of memory: carry on with the old one
		e.lib.call("SherpaOnnxOnlineStreamReset", e.rec, s.st)
		return
	}
	e.lib.call("SherpaOnnxDestroyOnlineStream", s.st)
	s.st = st
	from = max(from, s.total-int64(len(s.hist)))
	s.base = from
	if n := int(s.total - from); n > 0 {
		e.accept(s, s.hist[len(s.hist)-n:])
	}
}

func (e *asrEngine) accept(s *asrStream, pcm []float32) {
	e.lib.call("SherpaOnnxOnlineStreamAcceptWaveform", s.st, asrRate, uintptr(unsafe.Pointer(&pcm[0])), uintptr(len(pcm)))
	runtime.KeepAlive(pcm)
	for int32(e.lib.call("SherpaOnnxIsOnlineStreamReady", e.rec, s.st)) != 0 {
		e.lib.call("SherpaOnnxDecodeOnlineStream", e.rec, s.st)
	}
}

const (
	asrPre     = 0.5  // seconds of audio before a sentence that the model hears again
	asrMaxLine = 16.0 // longer talk without a real pause is cut at its longest short one
	asrHistLen = asrRate * 26
)

// dither is a whisper of noise (about -66 dB). On perfectly silent audio, which noise removal and
// edited files produce, the model otherwise adds words that nobody said.
func dither() float32 { return (rand.Float32() - 0.5) * 0.0017 }

// bestCut looks for the longest gap between two words in the later part of a long sentence.
// It returns how many tokens belong to the first part (0 = no good place).
func bestCut(j asrJSON) int {
	n := len(j.Tokens)
	if n < 8 || n != len(j.Timestamps) {
		return 0
	}
	t0, t1 := j.Timestamps[0], j.Timestamps[n-1]
	best, at := 0.0, 0
	for i := 1; i < n; i++ {
		t := j.Timestamps[i]
		if !strings.HasPrefix(j.Tokens[i], " ") || t < t0+(t1-t0)*0.35 || t > t1-0.8 {
			continue
		}
		if g := t - j.Timestamps[i-1]; g > best {
			best, at = g, i
		}
	}
	return at
}

// feed decodes new audio and returns the unfinished sentence plus every sentence that just ended.
func (e *asrEngine) feed(s *asrStream, pcm []float32, end bool) asrReply {
	out := asrReply{Finals: []asrFinal{}}
	e.mu.Lock()
	defer e.mu.Unlock()
	const step = asrRate / 5
	for len(pcm) > 0 {
		n := min(step, len(pcm))
		part := pcm[:n]
		pcm = pcm[n:]
		s.hist = append(s.hist, part...)
		if len(s.hist) > asrHistLen+asrRate*8 {
			s.hist = append(s.hist[:0], s.hist[len(s.hist)-asrHistLen:]...)
		}
		s.total += int64(n)
		e.accept(s, part)
		if int32(e.lib.call("SherpaOnnxOnlineStreamIsEndpoint", e.rec, s.st)) != 0 {
			if j := e.result(s); j.Text != "" {
				out.Finals = append(out.Finals, s.final(j, -1))
			}
			e.restart(s, s.total-int64(asrPre*asrRate))
		} else if s.total-s.base > int64(asrMaxLine*asrRate) && (s.total/int64(step))%4 == 0 {
			j := e.result(s)
			if k := bestCut(j); k > 0 {
				out.Finals = append(out.Finals, s.final(j, k))
				gap := j.Timestamps[k] - j.Timestamps[k-1]
				e.restart(s, s.base+int64((j.Timestamps[k]-min(0.45, gap*0.6))*asrRate))
			}
		}
	}
	if end {
		for i := range e.tail { // one second of quiet, so that the last word comes out of the model
			e.tail[i] = dither()
		}
		e.accept(s, e.tail)
	}
	out.Text = e.result(s).Text
	return out
}

func (e *asrEngine) close(s *asrStream) {
	if s.closed {
		return
	}
	s.closed = true
	e.mu.Lock()
	e.lib.call("SherpaOnnxDestroyOnlineStream", s.st)
	e.mu.Unlock()
}

// ---------- HTTP ----------

func asrState() string {
	switch {
	case asrDir == "":
		return "missing"
	case asrFailed.Load():
		return "error"
	default:
		return "ready"
	}
}

func handleASRStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	e, err := getASR()
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	if r.URL.Query().Get("warm") == "1" { // only load the model, so the first sentence is not late
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	s, err := e.newStream(readWords(r))
	if err != nil {
		writeErr(w, err)
		return
	}
	sid := randHex(8)
	asrMu.Lock()
	for k, old := range asrStreams { // forget streams of windows that went away
		if time.Since(old.last) > 10*time.Minute && old.mu.TryLock() {
			e.close(old)
			old.mu.Unlock()
			delete(asrStreams, k)
		}
	}
	asrStreams[sid] = s
	asrMu.Unlock()
	writeJSON(w, 200, map[string]string{"sid": sid})
}

func readWords(r *http.Request) []string {
	var body struct {
		Words []string `json:"words"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<18)).Decode(&body)
	return body.Words
}

func handleASRWords(w http.ResponseWriter, r *http.Request) {
	asrMu.Lock()
	s := asrStreams[r.URL.Query().Get("sid")]
	asrMu.Unlock()
	if r.Method != http.MethodPost || s == nil {
		writeErr(w, errNotFound)
		return
	}
	words := readWords(r)
	s.mu.Lock()
	asrEng.setWords(s, words)
	s.mu.Unlock()
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func handleASRFeed(w http.ResponseWriter, r *http.Request) { asrIO(w, r, false) }
func handleASRStop(w http.ResponseWriter, r *http.Request) { asrIO(w, r, true) }

func asrIO(w http.ResponseWriter, r *http.Request, stop bool) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	sid := r.URL.Query().Get("sid")
	asrMu.Lock()
	s := asrStreams[sid]
	if stop {
		delete(asrStreams, sid)
	}
	asrMu.Unlock()
	if s == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no-stream"})
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 2*asrRate*120)) // at most two minutes per call
	if err != nil {
		writeErr(w, fmt.Errorf("read: %w", err))
		return
	}
	pcm := make([]float32, len(b)/2)
	for i := range pcm {
		pcm[i] = float32(int16(binary.LittleEndian.Uint16(b[2*i:])))/32768 + dither()
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no-stream"})
		return
	}
	s.last = time.Now()
	out := asrEng.feed(s, pcm, stop)
	if stop {
		if out.Text != "" { // the last sentence has no pause after it
			out.Finals = append(out.Finals, s.final(asrEng.result(s), -1))
			out.Text = ""
		}
		asrEng.close(s)
	}
	beat()
	writeJSON(w, 200, out)
}
