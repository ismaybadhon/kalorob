// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// "Tell me about new versions" is off until the user says yes. Then, at most once a day, the small file version.json
// of the latest release on GitHub is fetched, and first-run.json once per computer. GitHub shows publicly how often each
// file was fetched; that is the only way to see how many people use Kalorob. Nothing about the user, the
// recordings or the texts is sent, and nothing at all while the offline engine is chosen (the page sees to that).

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
)

var releaseBase = "https://github.com/ismaybadhon/kalorob/releases/latest/download/"

func fetchRelease(name string) ([]byte, error) {
	req, err := http.NewRequest(http.MethodGet, releaseBase+name, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Kalorob/"+appVersion)
	resp, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, errors.New(resp.Status)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 1<<16))
}

func handleUpdate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	first := false
	if r.URL.Query().Get("first") == "1" {
		_, err := fetchRelease("first-run.json")
		first = err == nil
	}
	b, err := fetchRelease("version.json")
	var v struct {
		Version string `json:"version"`
		Bn      string `json:"bn"`
	}
	if err == nil {
		err = json.Unmarshal(b, &v)
	}
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]any{"version": v.Version, "bn": v.Bn, "first": first})
}
