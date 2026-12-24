// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Speaker fingerprints, audio playback and recording-library actions.

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func handleStatus(w http.ResponseWriter, r *http.Request) {
	spkMu.RLock()
	e, st, se := spk, spkStatus, spkErr
	spkMu.RUnlock()
	out := map[string]any{"version": appVersion, "speaker": st, "offline": asrState(), "system": systemSupported}
	if e != nil {
		out["speakerDim"] = e.dim
		out["engineVersion"] = e.version
		out["speakerModel"] = strings.TrimSuffix(filepath.Base(e.model), ".onnx")
	}
	if se != nil {
		out["speakerError"] = se.Error()
	}
	writeJSON(w, 200, out)
}

// handleEmbed: body = 16 kHz mono 16-bit little-endian PCM of one transcript line. ?fast=1: it comes from a file.
func handleEmbed(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	spkMu.RLock()
	e, st, se := spk, spkStatus, spkErr
	spkMu.RUnlock()
	if e == nil {
		msg := st
		if se != nil {
			msg = se.Error()
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": msg, "status": st})
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 16000*2*120))
	if err != nil {
		writeErr(w, err)
		return
	}
	n := len(b) / 2
	if n < 1600 {
		writeJSON(w, 200, map[string]any{"error": errShort.Error(), "voiced": 0})
		return
	}
	pcm := make([]float32, n)
	for i := 0; i < n; i++ {
		pcm[i] = float32(int16(binary.LittleEndian.Uint16(b[2*i:]))) / 32768
	}
	emb, dur, err := e.Embed(pcm, r.URL.Query().Get("fast") == "1")
	if err != nil {
		writeJSON(w, 200, map[string]any{"error": err.Error(), "voiced": math.Round(dur*100) / 100})
		return
	}
	out := make([]float64, len(emb))
	for i, v := range emb {
		out[i] = math.Round(float64(v)*1e5) / 1e5
	}
	writeJSON(w, 200, map[string]any{"emb": out, "voiced": math.Round(dur*100) / 100})
}

var audioTypes = map[string]string{
	".mp3": "audio/mpeg", ".webm": "audio/webm", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg",
	".m4a": "audio/mp4", ".mp4": "video/mp4", ".wav": "audio/wav", ".aac": "audio/aac", ".flac": "audio/flac",
	".amr": "audio/amr", ".3gp": "video/3gpp", ".wma": "audio/x-ms-wma", ".mkv": "video/x-matroska", ".mov": "video/quicktime",
}

// handleFile streams a recording (with seeking support) to the in-app player.
func handleFile(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dir, err := sessionPath(q.Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	name := q.Get("name")
	if !reAudio.MatchString(strings.ToLower(name)) {
		writeErr(w, errBad)
		return
	}
	f, err := os.Open(filepath.Join(dir, name))
	if err != nil {
		writeErr(w, errNotFound)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeErr(w, err)
		return
	}
	ct := audioTypes[strings.ToLower(filepath.Ext(name))]
	if ct == "" {
		ct = "application/octet-stream"
	}
	w.Header().Set("Content-Type", ct)
	http.ServeContent(w, r, name, st.ModTime(), f)
}

func updateJSONTitle(path, title string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		return err
	}
	m["title"] = title
	out, err := json.Marshal(m)
	if err != nil {
		return err
	}
	return writeFileAtomic(path, out)
}

func handleRename(w http.ResponseWriter, r *http.Request) {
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
	title := strings.TrimSpace(q.Get("title"))
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:120])
	}
	activeWrites.Add(1)
	defer activeWrites.Add(-1)
	err1 := updateJSONTitle(filepath.Join(dir, "transcript.json"), title)
	err2 := updateJSONTitle(filepath.Join(dir, "meta.json"), title)
	if err1 != nil && err2 != nil {
		writeErr(w, err1)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func trashPath(id string) (string, error) {
	if id == "" || strings.Contains(id, "..") || strings.ContainsAny(id, `/\:*?"<>|`) {
		return "", errBad
	}
	p := filepath.Join(dataDir, ".trash", id)
	if st, err := os.Stat(p); err != nil || !st.IsDir() {
		return "", errNotFound
	}
	return p, nil
}

func freeName(parent, name string) string {
	p := filepath.Join(parent, name)
	if _, err := os.Stat(p); os.IsNotExist(err) {
		return p
	}
	return filepath.Join(parent, fmt.Sprintf("%s (%d)", name, time.Now().Unix()))
}

func handleDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	id := r.URL.Query().Get("id")
	dir, err := sessionPath(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	trash := filepath.Join(dataDir, ".trash")
	if err := os.MkdirAll(trash, 0o755); err != nil {
		writeErr(w, err)
		return
	}
	if err := os.Rename(dir, freeName(trash, id)); err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "in-use: " + err.Error()})
		return
	}
	logger.Printf("moved to trash: %s", id)
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func handleRestore(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	id := r.URL.Query().Get("id")
	src, err := trashPath(id)
	if err != nil {
		writeErr(w, err)
		return
	}
	dst := freeName(dataDir, id)
	if err := os.Rename(src, dst); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]string{"id": filepath.Base(dst)})
}

func handlePurge(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	src, err := trashPath(r.URL.Query().Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	if !isUnder(src, filepath.Join(dataDir, ".trash")) {
		writeErr(w, errors.New("refused"))
		return
	}
	if err := os.RemoveAll(src); err != nil {
		writeErr(w, err)
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// handleGet returns one of the session's small data files (transcript, meta, waveform peaks).
func handleGet(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	dir, err := sessionPath(q.Get("id"))
	if err != nil {
		writeErr(w, err)
		return
	}
	name := q.Get("name")
	switch name {
	case "transcript.json", "meta.json", "peaks.json":
	default:
		writeErr(w, errBad)
		return
	}
	b, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		writeErr(w, errNotFound)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(b)
}
