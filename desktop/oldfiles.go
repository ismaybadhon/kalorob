// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Recordings made with the earlier versions live in a "KothaLipi-Files" (versions 1 and 2),
// "Mukhor-Files" (3.0) or "Colorob-Files" (3.1) folder. When the new version is unpacked somewhere else, this finds
// those folders and, if the user agrees, copies the recordings in. The old folders are never changed.

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const filesName = "Kalorob-Files"

var oldFilesNames = []string{"KothaLipi-Files", "Mukhor-Files", "Colorob-Files"} // oldest first

type oldPlace struct {
	Path  string   `json:"path"`
	IDs   []string `json:"ids"`   // recordings that are not in the current folder yet
	Bytes int64    `json:"bytes"` // their total size
}

func exeDirectory() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	if r, e := filepath.EvalSymlinks(exe); e == nil {
		exe = r
	}
	return filepath.Dir(exe)
}

// filesRank tells whether a folder name is one of ours: 0 is the oldest name, -1 means no.
func filesRank(name string) int {
	for i, n := range oldFilesNames {
		if strings.EqualFold(name, n) {
			return i
		}
	}
	if strings.EqualFold(name, filesName) {
		return len(oldFilesNames)
	}
	return -1
}

// findOld looks in the usual places: near the exe, Desktop, Downloads and Documents (two levels deep).
func findOld() []oldPlace {
	home, _ := os.UserHomeDir()
	var roots []string
	if d := os.Getenv("KL_OLD_ROOT"); d != "" { // for tests
		roots = []string{d}
	} else {
		if d := exeDirectory(); d != "" {
			roots = append(roots, filepath.Dir(d))
		}
		one := os.Getenv("OneDrive")
		for _, n := range []string{"Desktop", "Downloads", "Documents"} {
			roots = append(roots, filepath.Join(home, n))
			if one != "" {
				roots = append(roots, filepath.Join(one, n))
			}
		}
	}
	type folder struct {
		dir  string
		rank int
	}
	var folders []folder
	stop := time.Now().Add(3 * time.Second)
	seen := map[string]bool{strings.ToLower(filepath.Clean(dataDir)): true}
	var walk func(dir string, depth int)
	walk = func(dir string, depth int) {
		if time.Now().After(stop) {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			full := filepath.Join(dir, e.Name())
			if rank := filesRank(e.Name()); rank >= 0 {
				if key := strings.ToLower(filepath.Clean(full)); !seen[key] {
					seen[key] = true
					folders = append(folders, folder{full, rank})
				}
			} else if depth > 0 {
				walk(full, depth-1)
			}
		}
	}
	for _, r := range roots {
		walk(r, 2)
	}

	// The same recording can be in two old folders, because version 3.0 copied those of version 2 in.
	// The copy that was saved last counts, and what was deleted in a newer folder stays deleted.
	type copyOf struct {
		folder int
		saved  time.Time
	}
	best := map[string]copyOf{}
	deleted := map[string]int{} // recording → rank + 1 of the newest folder that has it in its trash
	for i, f := range folders {
		trash, _ := os.ReadDir(filepath.Join(f.dir, ".trash"))
		for _, e := range trash {
			if e.IsDir() && deleted[e.Name()] < f.rank+1 {
				deleted[e.Name()] = f.rank + 1
			}
		}
		entries, _ := os.ReadDir(f.dir)
		for _, e := range entries {
			if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				continue
			}
			st, err := os.Stat(filepath.Join(f.dir, e.Name(), "transcript.json"))
			if err != nil {
				continue // not a recording
			}
			if _, err := os.Stat(filepath.Join(dataDir, e.Name())); err == nil {
				continue // already here
			}
			if _, err := os.Stat(filepath.Join(dataDir, ".trash", e.Name())); err == nil {
				continue // brought in before and deleted
			}
			if b, ok := best[e.Name()]; ok {
				if st.ModTime().Before(b.saved) || (st.ModTime().Equal(b.saved) && f.rank <= folders[b.folder].rank) {
					continue
				}
			}
			best[e.Name()] = copyOf{i, st.ModTime()}
		}
	}
	places := make([]oldPlace, len(folders))
	for id, b := range best {
		f := folders[b.folder]
		if deleted[id] > f.rank+1 {
			continue
		}
		places[b.folder].IDs = append(places[b.folder].IDs, id)
		places[b.folder].Bytes += dirSize(filepath.Join(f.dir, id))
	}
	var out []oldPlace
	for i, p := range places {
		if len(p.IDs) > 0 {
			p.Path = folders[i].dir
			sort.Strings(p.IDs)
			out = append(out, p)
		}
	}
	return out
}

func dirSize(dir string) int64 {
	var n int64
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if info, err := e.Info(); err == nil && !e.IsDir() {
			n += info.Size()
		}
	}
	return n
}

func handleOldFind(w http.ResponseWriter, r *http.Request) {
	list := findOld()
	if list == nil {
		list = []oldPlace{}
	}
	writeJSON(w, 200, map[string]any{"places": list})
}

// handleOldImport copies the recordings of every place named in the body ({"paths":[…]}).
func handleOldImport(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, errBad)
		return
	}
	var body struct {
		Paths []string `json:"paths"`
	}
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body) != nil {
		writeErr(w, errBad)
		return
	}
	want := map[string]bool{}
	for _, p := range body.Paths {
		want[p] = true
	}
	activeWrites.Add(1)
	defer activeWrites.Add(-1)
	done, failed := 0, 0
	for _, pl := range findOld() { // only folders that the search itself finds are ever read
		if !want[pl.Path] {
			continue
		}
		for _, id := range pl.IDs {
			beat()
			if err := copySession(filepath.Join(pl.Path, id), filepath.Join(dataDir, id)); err != nil {
				logger.Printf("import %s failed: %v", id, err)
				failed++
				continue
			}
			done++
		}
	}
	logger.Printf("imported %d old recordings (%d failed)", done, failed)
	writeJSON(w, 200, map[string]int{"done": done, "failed": failed})
}

func copySession(src, dst string) error {
	if _, err := os.Stat(dst); err == nil {
		return errors.New("already there")
	}
	part := dst + ".part"
	_ = os.RemoveAll(part)
	if err := os.MkdirAll(part, 0o755); err != nil {
		return err
	}
	entries, err := os.ReadDir(src)
	if err != nil {
		return err
	}
	for _, e := range entries {
		if e.IsDir() || strings.HasSuffix(e.Name(), ".tmp") {
			continue
		}
		if err := copyFile(filepath.Join(src, e.Name()), filepath.Join(part, e.Name())); err != nil {
			_ = os.RemoveAll(part)
			return err
		}
	}
	return os.Rename(part, dst)
}

func fileThere(p string) bool {
	st, err := os.Stat(p)
	return err == nil && !st.IsDir()
}
