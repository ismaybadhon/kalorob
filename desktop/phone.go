// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later

package main

// Phone as microphone: the "Kalorob Mic" Android app (android/ folder) listens on the phone.
// The laptop only makes outgoing connections to it, so Windows Firewall never has to be opened:
//   - /api/phone/scan   asks "KLMIC?" by UDP broadcast and lists the phones that answer
//   - /api/phone/info   checks a phone whose address was typed by hand
//   - /api/phone/stream relays the phone's live 16-bit mono audio to the page

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	phoneUDPPort = 47151
	phoneProbe   = "KLMIC?1"
)

type phoneInfo struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	IP   string `json:"ip"`
	Port int    `json:"port"`
	Ver  int    `json:"ver"`
	Rate int    `json:"rate"`
	Busy bool   `json:"busy"`
}

var reCode = regexp.MustCompile(`^[0-9]{4,8}$`)
var reSession = regexp.MustCompile(`^[0-9a-f]{0,32}$`)

// Phones live on the local network (home/office Wi-Fi, a phone hotspot or USB tethering):
// private addresses, or any address on a network this laptop is directly connected to.
func allowedPhoneIP(ip net.IP) bool {
	ip4 := ip.To4()
	if ip4 == nil || ip4.IsUnspecified() || ip4.IsMulticast() || ip4.Equal(net.IPv4bcast) {
		return false
	}
	if ip4.IsPrivate() || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() || (ip4[0] == 100 && ip4[1]&0xC0 == 64) {
		return true
	}
	addrs, _ := net.InterfaceAddrs()
	for _, a := range addrs {
		if ipn, ok := a.(*net.IPNet); ok && ipn.IP.To4() != nil && ipn.Contains(ip4) {
			if ones, _ := ipn.Mask.Size(); ones >= 16 {
				return true
			}
		}
	}
	return false
}

func phoneAddr(q url.Values) (string, error) {
	ip := net.ParseIP(strings.TrimSpace(q.Get("ip")))
	port, _ := strconv.Atoi(q.Get("port"))
	if port == 0 {
		port = 47150
	}
	if ip == nil || !allowedPhoneIP(ip) || port < 1024 || port > 65535 {
		return "", errBad
	}
	return net.JoinHostPort(ip.To4().String(), strconv.Itoa(port)), nil
}

func broadcastTargets() []*net.UDPAddr {
	out := []*net.UDPAddr{{IP: net.IPv4bcast, Port: phoneUDPPort}}
	ifs, _ := net.Interfaces()
	for _, ifc := range ifs {
		if ifc.Flags&net.FlagUp == 0 || ifc.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := ifc.Addrs()
		for _, a := range addrs {
			ipn, ok := a.(*net.IPNet)
			if !ok {
				continue
			}
			ip4 := ipn.IP.To4()
			mask := ipn.Mask
			if len(mask) == 16 {
				mask = mask[12:]
			}
			if ip4 == nil || len(mask) != 4 {
				continue
			}
			b := make(net.IP, 4)
			for i := range b {
				b[i] = ip4[i] | ^mask[i]
			}
			out = append(out, &net.UDPAddr{IP: b, Port: phoneUDPPort})
		}
	}
	return out
}

func handlePhoneScan(w http.ResponseWriter, r *http.Request) {
	lc := net.ListenConfig{Control: allowBroadcast}
	pc, err := lc.ListenPacket(context.Background(), "udp4", ":0")
	if err != nil {
		writeJSON(w, 500, map[string]string{"error": err.Error()})
		return
	}
	defer pc.Close()
	targets := broadcastTargets()
	for _, hnt := range strings.Split(r.URL.Query().Get("hint"), ",") {
		if ip := net.ParseIP(strings.TrimSpace(hnt)); ip != nil && allowedPhoneIP(ip) {
			targets = append(targets, &net.UDPAddr{IP: ip.To4(), Port: phoneUDPPort})
		}
	}
	found := map[string]phoneInfo{}
	buf := make([]byte, 2048)
	start := time.Now()
	sent := 0
	for time.Since(start) < 1300*time.Millisecond {
		if sent < 3 && time.Since(start) >= time.Duration(sent)*350*time.Millisecond {
			for _, t := range targets {
				_, _ = pc.WriteTo([]byte(phoneProbe), t)
			}
			sent++
		}
		_ = pc.SetReadDeadline(time.Now().Add(100 * time.Millisecond))
		n, from, err := pc.ReadFrom(buf)
		if err != nil {
			if ne, ok := err.(net.Error); ok && ne.Timeout() {
				continue
			}
			break
		}
		msg := string(buf[:n])
		if !strings.HasPrefix(msg, "KLMIC!") {
			continue
		}
		var p phoneInfo
		if json.Unmarshal([]byte(msg[6:]), &p) != nil || p.ID == "" || p.Port <= 0 {
			continue
		}
		ua, ok := from.(*net.UDPAddr)
		if !ok || !allowedPhoneIP(ua.IP) {
			continue
		}
		p.IP = ua.IP.To4().String()
		if old, seen := found[p.ID]; seen && !net.ParseIP(old.IP).IsLoopback() {
			continue // first answer wins (a phone with Wi-Fi + hotspot may answer twice)
		}
		found[p.ID] = p
	}
	list := make([]phoneInfo, 0, len(found))
	for _, p := range found {
		list = append(list, p)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	writeJSON(w, 200, map[string]any{"phones": list})
}

func handlePhoneInfo(w http.ResponseWriter, r *http.Request) {
	addr, err := phoneAddr(r.URL.Query())
	if err != nil {
		writeErr(w, err)
		return
	}
	c := http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{Proxy: nil}}
	resp, err := c.Get("http://" + addr + "/info")
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": "unreachable"})
		return
	}
	defer resp.Body.Close()
	var p phoneInfo
	if json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&p) != nil || p.ID == "" {
		writeJSON(w, 502, map[string]string{"error": "not-a-phone"})
		return
	}
	host, _, _ := net.SplitHostPort(addr)
	p.IP = host
	writeJSON(w, 200, p)
}

func hostLabel() string {
	h, _ := os.Hostname()
	var b strings.Builder
	for _, c := range h {
		if c >= 32 && c < 127 && c != '"' {
			b.WriteRune(c)
		}
	}
	if b.Len() == 0 {
		return "Kalorob"
	}
	return b.String()
}

func handlePhoneStream(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	addr, err := phoneAddr(q)
	code, sess := q.Get("code"), q.Get("session")
	from, ferr := strconv.ParseInt(q.Get("from"), 10, 64)
	if err != nil || !reCode.MatchString(code) || !reSession.MatchString(sess) || ferr != nil {
		writeErr(w, errBad)
		return
	}
	d := net.Dialer{Timeout: 4 * time.Second}
	c, err := d.DialContext(r.Context(), "tcp4", addr)
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": "unreachable"})
		return
	}
	defer c.Close()
	go func() { <-r.Context().Done(); c.Close() }()
	_ = c.SetDeadline(time.Now().Add(6 * time.Second))
	req := fmt.Sprintf("GET /audio?code=%s&from=%d&session=%s&raw=1 HTTP/1.1\r\nHost: %s\r\nX-KL-Host: %s\r\nConnection: close\r\n\r\n",
		code, from, sess, addr, hostLabel())
	if _, err := io.WriteString(c, req); err != nil {
		writeJSON(w, 502, map[string]string{"error": "unreachable"})
		return
	}
	br := bufio.NewReaderSize(c, 32*1024)
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": "no-answer"})
		return
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 200:
	case 403:
		writeJSON(w, 403, map[string]string{"error": "code"})
		return
	case 429:
		writeJSON(w, 429, map[string]string{"error": "locked"})
		return
	default:
		writeJSON(w, 502, map[string]string{"error": "phone-" + strconv.Itoa(resp.StatusCode)})
		return
	}
	h := w.Header()
	h.Set("Content-Type", "application/octet-stream")
	for _, k := range []string{"X-KL-Rate", "X-KL-From", "X-KL-Session", "X-KL-Name", "X-KL-Raw"} {
		h.Set(k, resp.Header.Get(k))
	}
	w.WriteHeader(200)
	fl, _ := w.(http.Flusher)
	if fl != nil {
		fl.Flush()
	}
	buf := make([]byte, 16*1024)
	for {
		_ = c.SetReadDeadline(time.Now().Add(4 * time.Second))
		n, rerr := resp.Body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil {
				return
			}
			if fl != nil {
				fl.Flush()
			}
			beat()
		}
		if rerr != nil {
			return
		}
	}
}
