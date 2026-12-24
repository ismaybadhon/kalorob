// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

// Kalorob (কলরব) — portable Bangla/English meeting recorder & transcription.
// Made by Md Ismay Azam Badhon with Claude. (Versions 1 and 2 were called KothaLipi, 3.0 Mukhor, 3.1 Colorob.)
//
// The exe is a tiny local web server bound to 127.0.0.1. It opens Google Chrome
// in "app window" mode, where Chrome's built-in speech engine does the
// recognition; without internet a small offline model takes over (asr.go). Everything the user makes (audio, transcript, Word files) is
// saved in a "Kalorob-Files" folder next to the exe.
package main

import (
	"bytes"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
)

//go:embed web/index.html
var indexHTML []byte

const (
	appName  = "Kalorob"
	basePort = 47123
)

var appVersion = "3.2.0"

var (
	token         string
	dataDir       string
	fromTemp      bool
	listenPort    int
	lastBeat      atomic.Int64 // unix ms of the last heartbeat
	byeAt         atomic.Int64 // unix ms of the last "window closed" beacon
	everBeat      atomic.Bool
	isRecording   atomic.Bool
	activeWrites  atomic.Int64
	fakeTranslate bool
	logger        = log.New(io.Discard, "", log.LstdFlags)
	fileLocks     sync.Map // path -> *sync.Mutex
)

var (
	errBad      = errors.New("bad request")
	errNotFound = errors.New("not found")
)

func main() {
	noBrowser := flag.Bool("no-browser", false, "do not open a browser window (testing)")
	dataFlag := flag.String("data", "", "folder for saved files")
	portFlag := flag.Int("port", basePort, "first port to try")
	engineFlag := flag.String("engine", "", "folder with the speaker engine (default: engine next to the exe)")
	flag.Parse()
	fakeTranslate = os.Getenv("KL_FAKE_TRANSLATE") == "1"

	dataDir, fromTemp = resolveDataDir(*dataFlag)
	setupLog()
	logger.Printf("start %s v%s data=%s fromTemp=%v", appName, appVersion, dataDir, fromTemp)

	ln, port, existing := listen(*portFlag)
	if existing != "" {
		// Already running: just open another window and quit.
		logger.Printf("already running at %s", existing)
		if !*noBrowser {
			openApp(existing)
		}
		return
	}
	if ln == nil {
		msgBox("কলরব — Kalorob", "কলরব চালু করা যায়নি (কোনো খালি পোর্ট পাওয়া যায়নি)।\nCould not start Kalorob (no free local port).", true)
		return
	}
	listenPort = port
	fullSpeed()
	engineDir := findEngineDir(*engineFlag)
	findASR(engineDir)
	go loadSpeakerEngine(engineDir)
	token = randHex(16)
	appURL := fmt.Sprintf("http://127.0.0.1:%d/", port)

	mux := http.NewServeMux()
	mux.HandleFunc("/", handleIndex)
	mux.HandleFunc("/api/ping", handlePing)
	mux.HandleFunc("/api/hello", handleHello)
	mux.HandleFunc("/api/heartbeat", handleHeartbeat)
	mux.HandleFunc("/api/bye", handleBye)
	mux.HandleFunc("/api/session/new", handleSessionNew)
	mux.HandleFunc("/api/session/audio", handleAudio)
	mux.HandleFunc("/api/session/size", handleSize)
	mux.HandleFunc("/api/session/save", handleSave)
	mux.HandleFunc("/api/session/load", handleLoad)
	mux.HandleFunc("/api/sessions", handleSessions)
	mux.HandleFunc("/api/open", handleOpen)
	mux.HandleFunc("/api/translate", handleTranslate)
	mux.HandleFunc("/api/status", handleStatus)
	mux.HandleFunc("/api/embed", handleEmbed)
	mux.HandleFunc("/api/asr/start", handleASRStart)
	mux.HandleFunc("/api/asr/words", handleASRWords)
	mux.HandleFunc("/api/asr/feed", handleASRFeed)
	mux.HandleFunc("/api/asr/stop", handleASRStop)
	mux.HandleFunc("/api/net", handleNet)
	mux.HandleFunc("/api/old/find", handleOldFind)
	mux.HandleFunc("/api/old/import", handleOldImport)
	mux.HandleFunc("/api/session/file", handleFile)
	mux.HandleFunc("/api/session/rename", handleRename)
	mux.HandleFunc("/api/session/delete", handleDelete)
	mux.HandleFunc("/api/session/restore", handleRestore)
	mux.HandleFunc("/api/session/purge", handlePurge)
	mux.HandleFunc("/api/session/get", handleGet)
	mux.HandleFunc("/api/system/stream", handleSystemStream)
	mux.HandleFunc("/api/update", handleUpdate)
	mux.HandleFunc("/api/phone/scan", handlePhoneScan)
	mux.HandleFunc("/api/phone/info", handlePhoneInfo)
	mux.HandleFunc("/api/phone/stream", handlePhoneStream)

	srv := &http.Server{Handler: guard(mux), ReadHeaderTimeout: 20 * time.Second}
	go func() {
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Printf("server error: %v", err)
		}
	}()
	logger.Printf("listening on %s", appURL)
	fmt.Println("Kalorob running at", appURL)

	if !*noBrowser {
		go openApp(appURL)
		lifecycle()
	} else {
		select {}
	}
}

// silent looks at the window's heartbeats (all times in ms). last is when this was checked before: after a long gap
// the computer was asleep, the window could not report either, and it gets its time again.
func silent(now, last, beat int64, recording bool) (woke, tooLong bool) {
	if now-last > 30_000 {
		return true, false
	}
	limit := int64(8 * 60_000)
	if recording {
		limit = 30 * 60_000
	}
	return false, now-beat > limit
}

// lifecycle quits the program after the app window has been closed.
func lifecycle() {
	started, last := time.Now(), time.Now().UnixMilli()
	for {
		time.Sleep(3 * time.Second)
		now := time.Now().UnixMilli()
		woke, tooLong := silent(now, last, lastBeat.Load(), isRecording.Load())
		if woke {
			logger.Printf("woke up after %d s", (now-last)/1000)
			lastBeat.Store(now)
		}
		last = now
		lb := lastBeat.Load()
		if !everBeat.Load() {
			if time.Since(started) > 5*time.Minute {
				quit("no window connected")
			}
			continue
		}
		if b := byeAt.Load(); b > 0 && b >= lb && now-b > 30_000 {
			quit("window closed")
		}
		if tooLong {
			quit("heartbeat timeout")
		}
	}
}

func quit(reason string) {
	logger.Printf("exit: %s", reason)
	deadline := time.Now().Add(6 * time.Second)
	for activeWrites.Load() > 0 && time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
	}
	os.Exit(0)
}

func listen(start int) (net.Listener, int, string) {
	for p := start; p < start+15; p++ {
		ln, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", p))
		if err == nil {
			return ln, p, ""
		}
		if isOurs(p) {
			return nil, p, fmt.Sprintf("http://127.0.0.1:%d/", p)
		}
	}
	return nil, 0, ""
}

func isOurs(p int) bool {
	c := http.Client{Timeout: 1500 * time.Millisecond}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/api/ping", p))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	var v map[string]string
	_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&v)
	return v["app"] == appName
}

// ---------- security guard ----------

func guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if host != fmt.Sprintf("127.0.0.1:%d", listenPort) && host != fmt.Sprintf("localhost:%d", listenPort) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		if strings.HasPrefix(r.URL.Path, "/api/") && r.URL.Path != "/api/ping" {
			t := r.Header.Get("X-KL-Token")
			if t == "" {
				t = r.URL.Query().Get("t")
			}
			if t != token {
				writeJSON(w, http.StatusForbidden, map[string]string{"error": "token"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// ---------- handlers ----------

func handleIndex(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" && r.URL.Path != "/index.html" {
		http.NotFound(w, r)
		return
	}
	page := bytes.Replace(indexHTML, []byte("__KL_TOKEN__"), []byte(token), 1)
	page = bytes.Replace(page, []byte("__KL_SERVER__"), []byte("1"), 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'")
	_, _ = w.Write(page)
}

func handlePing(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]string{"app": appName, "version": appVersion})
}

func beat() {
	lastBeat.Store(time.Now().UnixMilli())
	everBeat.Store(true)
}

func handleHello(w http.ResponseWriter, r *http.Request) {
	beat()
	writeJSON(w, 200, map[string]any{
		"app": appName, "version": appVersion, "dataDir": dataDir,
		"fromTemp": fromTemp, "os": runtime.GOOS,
	})
}

func handleHeartbeat(w http.ResponseWriter, r *http.Request) {
	beat()
	isRecording.Store(r.URL.Query().Get("rec") == "1")
	w.WriteHeader(http.StatusNoContent)
}

func handleBye(w http.ResponseWriter, r *http.Request) {
	byeAt.Store(time.Now().UnixMilli())
	w.WriteHeader(http.StatusNoContent)
}

func handleSessionNew(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	var body struct {
		Title string `json:"title"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body)
	id, err := makeSessionDir(body.Title)
	if err != nil {
		writeErr(w, err)
		return
	}
	logger.Printf("new session %s", id)
	writeJSON(w, 200, map[string]string{"id": id, "dir": filepath.Join(dataDir, id)})
}

var reAudio = regexp.MustCompile(`^(audio(-[0-9]{1,3})?|source)\.(mp3|webm|ogg|oga|opus|m4a|mp4|wav|aac|flac|amr|3gp|wma|mkv|mov)$`)

func handleAudio(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	q := r.URL.Query()
	dir, err := sessionPath(q.Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	name := strings.ToLower(q.Get("name"))
	if !reAudio.MatchString(name) {
		writeErr(w, errBad)
		return
	}
	path := filepath.Join(dir, name)
	mu := lockFor(path)
	mu.Lock()
	defer mu.Unlock()
	activeWrites.Add(1)
	defer activeWrites.Add(-1)

	limit := int64(256 << 20)
	if strings.HasPrefix(name, "source.") {
		limit = 8 << 30
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		writeErr(w, err)
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	size := st.Size()
	pos := size
	if off := q.Get("offset"); off != "" {
		// The client says where this chunk belongs. Re-sent chunks overwrite
		// instead of duplicating audio.
		if o, e := strconv.ParseInt(off, 10, 64); e == nil && o >= 0 && o < size {
			if e := f.Truncate(o); e == nil {
				pos = o
			}
		}
	}
	if _, err := f.Seek(pos, io.SeekStart); err != nil {
		writeErr(w, err)
		return
	}
	n, err := io.Copy(f, io.LimitReader(r.Body, limit))
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]int64{"size": pos + n})
}

func handleSize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dir, err := sessionPath(q.Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	name := strings.ToLower(q.Get("name"))
	if !reAudio.MatchString(name) {
		writeErr(w, errBad)
		return
	}
	var size int64
	if st, err := os.Stat(filepath.Join(dir, name)); err == nil {
		size = st.Size()
	}
	writeJSON(w, 200, map[string]int64{"size": size})
}

func handleSave(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	q := r.URL.Query()
	dir, err := sessionPath(q.Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	name, err := safeFileName(q.Get("name"))
	if err != nil {
		writeErr(w, err)
		return
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, 128<<20))
	if err != nil {
		writeErr(w, err)
		return
	}
	activeWrites.Add(1)
	defer activeWrites.Add(-1)

	final := name
	path := filepath.Join(dir, final)
	mu := lockFor(path)
	mu.Lock()
	err = writeFileAtomic(path, data)
	mu.Unlock()
	if err != nil && strings.EqualFold(filepath.Ext(name), ".docx") {
		// Most likely the file is open in Word. Save next to it instead.
		base := strings.TrimSuffix(name, filepath.Ext(name))
		for i := 2; i < 50 && err != nil; i++ {
			final = fmt.Sprintf("%s (%d).docx", base, i)
			path = filepath.Join(dir, final)
			err = writeFileAtomic(path, data)
		}
	}
	if err != nil {
		logger.Printf("save %s failed: %v", name, err)
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"name": final, "path": path})
}

func handleLoad(w http.ResponseWriter, r *http.Request) {
	dir, err := sessionPath(r.URL.Query().Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	b, err := os.ReadFile(filepath.Join(dir, "transcript.json"))
	if err != nil {
		writeErr(w, errNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(b)
}

func handleSessions(w http.ResponseWriter, r *http.Request) {
	base := dataDir
	if r.URL.Query().Get("trash") == "1" {
		base = filepath.Join(dataDir, ".trash")
	}
	entries, _ := os.ReadDir(base)
	var names []string
	for _, e := range entries {
		if e.IsDir() && !strings.HasPrefix(e.Name(), ".") {
			names = append(names, e.Name())
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	var buf bytes.Buffer
	buf.WriteByte('[')
	n := 0
	for _, name := range names {
		if n >= 1000 {
			break
		}
		dir := filepath.Join(base, name)
		b, err := os.ReadFile(filepath.Join(dir, "meta.json"))
		if err != nil || !json.Valid(b) {
			continue
		}
		var size int64
		if files, err := os.ReadDir(dir); err == nil {
			for _, f := range files {
				if reAudio.MatchString(strings.ToLower(f.Name())) {
					if info, err := f.Info(); err == nil {
						size += info.Size()
					}
				}
			}
		}
		if n > 0 {
			buf.WriteByte(',')
		}
		idj, _ := json.Marshal(name)
		buf.WriteString(`{"id":`)
		buf.Write(idj)
		buf.WriteString(`,"size":` + strconv.FormatInt(size, 10) + `,"meta":`)
		buf.Write(bytes.TrimSpace(b))
		buf.WriteString(`}`)
		n++
	}
	buf.WriteByte(']')
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(buf.Bytes())
}

func handleOpen(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	q := r.URL.Query()
	target := dataDir
	if q.Get("what") == "apk" { // the phone app that ships next to Kalorob.exe
		exe, err := os.Executable()
		if err != nil {
			writeErr(w, err)
			return
		}
		apk := filepath.Join(filepath.Dir(exe), "Kalorob-Mic.apk")
		if _, err := os.Stat(apk); err != nil {
			writeErr(w, errNotFound)
			return
		}
		if err := revealInFolder(apk); err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	if id := q.Get("id"); id != "" {
		dir, err := sessionPath(id)
		if err != nil {
			writeErr(w, err)
			return
		}
		target = dir
		if name := q.Get("name"); name != "" {
			if strings.ContainsAny(name, `/\:*?"<>|`) || strings.Contains(name, "..") {
				writeErr(w, errBad)
				return
			}
			target = filepath.Join(dir, name)
		}
	}
	var err error
	switch q.Get("mode") {
	case "file":
		err = shellOpen(target)
	case "reveal":
		err = revealInFolder(target)
	default:
		err = openFolder(target)
	}
	if err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

var httpc = &http.Client{Timeout: 20 * time.Second}

// handleNet answers "is the internet back?" — asked by the page only while it writes offline.
func handleNet(w http.ResponseWriter, r *http.Request) {
	c := http.Client{Timeout: 4 * time.Second}
	ok := false
	if resp, err := c.Get("https://www.google.com/generate_204"); err == nil {
		resp.Body.Close()
		ok = resp.StatusCode == http.StatusNoContent
	}
	writeJSON(w, 200, map[string]bool{"ok": ok})
}

func handleTranslate(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	sl, tl, text := q.Get("sl"), q.Get("tl"), q.Get("q")
	if r.Method == http.MethodPost {
		b, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		text = string(b)
	}
	if text == "" || len(sl) > 8 || len(tl) > 8 {
		writeErr(w, errBad)
		return
	}
	out, err := translate(sl, tl, text)
	if err != nil {
		logger.Printf("translate failed: %v", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]string{"text": out})
}

func translate(sl, tl, q string) (string, error) {
	if fakeTranslate {
		return "[" + tl + "] " + q, nil
	}
	base := "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" +
		url.QueryEscape(sl) + "&tl=" + url.QueryEscape(tl)
	var req *http.Request
	if len(q) < 1800 {
		req, _ = http.NewRequest("GET", base+"&q="+url.QueryEscape(q), nil)
	} else {
		req, _ = http.NewRequest("POST", base, strings.NewReader("q="+url.QueryEscape(q)))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8")
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
	resp, err := httpc.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("translate status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	var arr []any
	if err := json.Unmarshal(body, &arr); err != nil {
		return "", err
	}
	var sb strings.Builder
	if len(arr) > 0 {
		if parts, ok := arr[0].([]any); ok {
			for _, p := range parts {
				if pp, ok := p.([]any); ok && len(pp) > 0 {
					if s, ok := pp[0].(string); ok {
						sb.WriteString(s)
					}
				}
			}
		}
	}
	if sb.Len() == 0 {
		return "", errors.New("empty translation")
	}
	return sb.String(), nil
}

// ---------- files & folders ----------

func lockFor(path string) *sync.Mutex {
	m, _ := fileLocks.LoadOrStore(strings.ToLower(path), &sync.Mutex{})
	return m.(*sync.Mutex)
}

func sessionPath(id string) (string, error) {
	if id == "" || id == "." || strings.Contains(id, "..") || strings.ContainsAny(id, `/\:*?"<>|`) {
		return "", errBad
	}
	p := filepath.Join(dataDir, id)
	st, err := os.Stat(p)
	if err != nil || !st.IsDir() {
		return "", errNotFound
	}
	return p, nil
}

var reserved = map[string]bool{"con": true, "prn": true, "aux": true, "nul": true,
	"com1": true, "com2": true, "com3": true, "com4": true, "com5": true, "com6": true, "com7": true, "com8": true, "com9": true,
	"lpt1": true, "lpt2": true, "lpt3": true, "lpt4": true, "lpt5": true, "lpt6": true, "lpt7": true, "lpt8": true, "lpt9": true}

func safeFileName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 200 || strings.HasPrefix(name, ".") || strings.Contains(name, "..") ||
		strings.ContainsAny(name, `/\:*?"<>|`) {
		return "", errBad
	}
	for _, r := range name {
		if r < 32 {
			return "", errBad
		}
	}
	ext := strings.ToLower(filepath.Ext(name))
	switch ext {
	case ".json", ".txt", ".docx", ".srt":
	default:
		return "", errBad
	}
	base := strings.TrimSuffix(name, filepath.Ext(name))
	if reserved[strings.ToLower(strings.TrimSpace(base))] {
		name = "_" + name
	}
	return name, nil
}

func cleanTitle(s string) string {
	var b strings.Builder
	n := 0
	for _, r := range s {
		if n >= 48 {
			break
		}
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Mn, r) || unicode.Is(unicode.Mc, r) || r == 0x200C || r == 0x200D:
			b.WriteRune(r)
		case r == ' ' || r == '-' || r == '_' || r == ',' || r == '(' || r == ')' || r == '&' || r == '+':
			b.WriteRune(r)
		default:
			b.WriteRune('-')
		}
		n++
	}
	out := strings.Join(strings.Fields(b.String()), " ")
	return strings.Trim(out, " .-")
}

func makeSessionDir(title string) (string, error) {
	base := time.Now().Format("2006-01-02_1504")
	if t := cleanTitle(title); t != "" {
		base += "_" + t
	}
	id := base
	for i := 2; i < 1000; i++ {
		p := filepath.Join(dataDir, id)
		if _, err := os.Stat(p); os.IsNotExist(err) {
			if err := os.MkdirAll(p, 0o755); err != nil {
				return "", err
			}
			return id, nil
		}
		id = fmt.Sprintf("%s (%d)", base, i)
	}
	return "", errors.New("could not create folder")
}

func writeFileAtomic(path string, data []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}

func resolveDataDir(flagDir string) (string, bool) {
	if flagDir != "" {
		_ = os.MkdirAll(flagDir, 0o755)
		abs, _ := filepath.Abs(flagDir)
		return abs, false
	}
	exeDir := exeDirectory()
	tmp := isUnder(exeDir, os.TempDir())
	if !tmp {
		d := filepath.Join(exeDir, filesName)
		if _, err := os.Stat(d); err != nil { // unpacked over an old version: keep using its folder
			for i := len(oldFilesNames) - 1; i >= 0; i-- {
				if st, err := os.Stat(filepath.Join(exeDir, oldFilesNames[i])); err == nil && st.IsDir() {
					d = filepath.Join(exeDir, oldFilesNames[i])
					break
				}
			}
		}
		if canWrite(d) {
			return d, false
		}
	}
	home, _ := os.UserHomeDir()
	docs := ""
	for _, c := range []string{filepath.Join(home, "Documents"), filepath.Join(os.Getenv("OneDrive"), "Documents"), home} {
		if c == "" || c == "Documents" {
			continue
		}
		if st, err := os.Stat(c); err == nil && st.IsDir() {
			docs = c
			break
		}
	}
	d := filepath.Join(docs, filesName)
	_ = os.MkdirAll(d, 0o755)
	return d, tmp
}

func isUnder(p, parent string) bool {
	if parent == "" {
		return false
	}
	a := strings.ToLower(filepath.Clean(p)) + string(filepath.Separator)
	b := strings.ToLower(filepath.Clean(parent)) + string(filepath.Separator)
	return strings.HasPrefix(a, b)
}

func canWrite(dir string) bool {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false
	}
	f, err := os.CreateTemp(dir, ".write-test-*")
	if err != nil {
		return false
	}
	name := f.Name()
	f.Close()
	_ = os.Remove(name)
	return true
}

func setupLog() {
	p := filepath.Join(dataDir, "kalorob.log")
	if st, err := os.Stat(p); err == nil && st.Size() > 2<<20 {
		_ = os.Rename(p, p+".old")
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err == nil {
		logger = log.New(f, "", log.LstdFlags)
	}
}

// ---------- helpers ----------

func randHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	code := http.StatusInternalServerError
	switch {
	case errors.Is(err, errBad):
		code = http.StatusBadRequest
	case errors.Is(err, errNotFound):
		code = http.StatusNotFound
	}
	writeJSON(w, code, map[string]string{"error": err.Error()})
}
