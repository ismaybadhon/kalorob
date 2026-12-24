// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// How sound goes from this program to its page: over a WebSocket. Some virus scanners hold back the first five
// seconds of an ordinary HTTP answer that has no end; a WebSocket they let through. (Only the small part of
// RFC 6455 that is needed for that.) A page that cannot open one still gets the endless HTTP answer.

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

type sound struct {
	ctx    context.Context
	w      http.ResponseWriter
	cancel context.CancelFunc
	c      net.Conn // nil: plain HTTP
	bw     *bufio.Writer
	mu     sync.Mutex
	on     bool
}

// openSound takes over the request. After an error the answer has already been given.
func openSound(w http.ResponseWriter, r *http.Request) (*sound, error) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" || !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		return &sound{ctx: r.Context(), w: w, cancel: func() {}}, nil
	}
	hj, ok := w.(http.Hijacker)
	if !ok || r.Header.Get("Origin") != "http://"+r.Host { // only our own page
		http.Error(w, "forbidden", http.StatusForbidden)
		return nil, errBad
	}
	c, rw, err := hj.Hijack()
	if err != nil {
		http.Error(w, "no", http.StatusInternalServerError)
		return nil, err
	}
	sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	_ = c.SetDeadline(time.Time{})
	fmt.Fprintf(rw, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", base64.StdEncoding.EncodeToString(sum[:]))
	if err := rw.Flush(); err != nil {
		c.Close()
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &sound{ctx: ctx, cancel: cancel, c: c, bw: rw.Writer}
	go func() { s.listen(rw.Reader); s.close() }()
	return s, nil
}

// start tells the page what is coming; info also become HTTP headers.
func (s *sound) start(info map[string]string) error {
	s.on = true
	if s.c != nil {
		return s.text(200, info)
	}
	h := s.w.Header()
	h.Set("Content-Type", "application/octet-stream")
	for k, v := range info {
		h.Set(k, v)
	}
	s.w.WriteHeader(200)
	return s.flush()
}

func (s *sound) write(p []byte) error {
	if s.c != nil {
		return s.frame(2, p)
	}
	if _, err := s.w.Write(p); err != nil {
		return err
	}
	return s.flush()
}

// fail says why there is no sound.
func (s *sound) fail(status int, msg string) {
	if s.on {
		return
	}
	if s.c == nil {
		writeJSON(s.w, status, map[string]string{"error": msg})
		return
	}
	_ = s.text(status, map[string]string{"error": msg})
}

func (s *sound) close() {
	s.cancel()
	if s.c != nil {
		s.c.Close()
	}
}

func (s *sound) flush() error {
	if f, ok := s.w.(http.Flusher); ok {
		f.Flush()
	}
	return nil
}

func (s *sound) text(status int, info map[string]string) error {
	b, _ := json.Marshal(map[string]any{"status": status, "info": info})
	return s.frame(1, b)
}

func (s *sound) frame(op byte, p []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := []byte{0x80 | op, 0}
	switch n := len(p); {
	case n < 126:
		h[1] = byte(n)
	case n < 1<<16:
		h[1] = 126
		h = binary.BigEndian.AppendUint16(h, uint16(n))
	default:
		h[1] = 127
		h = binary.BigEndian.AppendUint64(h, uint64(n))
	}
	_ = s.c.SetWriteDeadline(time.Now().Add(20 * time.Second))
	_, _ = s.bw.Write(h)
	_, _ = s.bw.Write(p)
	return s.bw.Flush()
}

// listen reads what the page sends (nothing but "ping" and "close") until the connection ends.
func (s *sound) listen(r *bufio.Reader) error {
	for {
		var h [2]byte
		if _, err := io.ReadFull(r, h[:]); err != nil {
			return err
		}
		n, mask := int64(h[1]&127), [4]byte{}
		if n == 126 {
			var x [2]byte
			if _, err := io.ReadFull(r, x[:]); err != nil {
				return err
			}
			n = int64(binary.BigEndian.Uint16(x[:]))
		}
		if n > 4096 || h[1]&128 == 0 {
			return errors.New("unexpected message")
		}
		if _, err := io.ReadFull(r, mask[:]); err != nil {
			return err
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(r, p); err != nil {
			return err
		}
		for i := range p {
			p[i] ^= mask[i&3]
		}
		switch h[0] & 15 {
		case 8:
			_ = s.frame(8, p)
			return nil
		case 9:
			_ = s.frame(10, p)
		}
	}
}
