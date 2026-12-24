// SPDX-FileCopyrightText: 2026 Md Ismay Azam Badhon
// SPDX-License-Identifier: GPL-3.0-or-later
/* =====================================================================
   Speaker grouping: spectral clustering with automatic speaker count
   (NME-SC: Park et al., "Auto-Tuning Spectral Clustering for Speaker Diarization
   Using Normalized Maximum Eigengap", 2019). Eigen-solver: symmetric Householder
   tridiagonalisation + implicit QL (JAMA / EISPACK tred2 + tql2, public domain).
   ===================================================================== */
function symEig(M, n, wantVectors) {
  // M: array of n Float64Array rows (symmetric). Returns { d: ascending eigenvalues, V: rows with eigenvector columns }.
  const V = M.map((r) => Float64Array.from(r));
  const d = new Float64Array(n), e = new Float64Array(n);
  for (let j = 0; j < n; j++) d[j] = V[n - 1][j];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0, hh = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) { d[j] = V[i - 1][j]; V[i][j] = 0; V[j][i] = 0; }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= scale; hh += d[k] * d[k]; }
      let f = d[i - 1], g = Math.sqrt(hh);
      if (f > 0) g = -g;
      e[i] = scale * g; hh -= f * g; d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        f = d[j]; V[j][i] = f; g = e[j] + V[j][j] * f;
        for (let k = j + 1; k <= i - 1; k++) { g += V[k][j] * d[k]; e[k] += V[k][j] * f; }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= hh; f += e[j] * d[j]; }
      const h2 = f / (hh + hh);
      for (let j = 0; j < i; j++) e[j] -= h2 * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j]; g = e[j];
        for (let k = j; k <= i - 1; k++) V[k][j] -= (f * e[k] + g * d[k]);
        d[j] = V[i - 1][j]; V[i][j] = 0;
      }
    }
    d[i] = hh;
  }
  for (let i = 0; i < n - 1; i++) {
    V[n - 1][i] = V[i][i]; V[i][i] = 1;
    const hh = d[i + 1];
    if (hh !== 0 && wantVectors) {
      for (let k = 0; k <= i; k++) d[k] = V[k][i + 1] / hh;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += V[k][i + 1] * V[k][j];
        for (let k = 0; k <= i; k++) V[k][j] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[k][i + 1] = 0;
  }
  for (let j = 0; j < n; j++) { d[j] = V[n - 1][j]; V[n - 1][j] = 0; }
  V[n - 1][n - 1] = 1; e[0] = 0;
  // tql2
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0, tst1 = 0;
  const eps = 2 ** -52;
  for (let l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
    if (m > l) {
      let iter = 0;
      do {
        iter++;
        let g = d[l];
        let p = (d[l + 1] - g) / (2 * e[l]);
        let r = Math.hypot(p, 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r);
        d[l + 1] = e[l] * (p + r);
        const dl1 = d[l + 1];
        let h = g - d[l];
        for (let i = l + 2; i < n; i++) d[i] -= h;
        f += h;
        p = d[m];
        let c = 1, c2 = 1, c3 = 1, s = 0, s2 = 0;
        const el1 = e[l + 1];
        for (let i = m - 1; i >= l; i--) {
          c3 = c2; c2 = c; s2 = s;
          g = c * e[i]; h = c * p; r = Math.hypot(p, e[i]);
          e[i + 1] = s * r; s = e[i] / r; c = p / r;
          p = c * d[i] - s * g;
          d[i + 1] = h + s * (c * g + s * d[i]);
          if (wantVectors) {
            for (let k = 0; k < n; k++) {
              const vk = V[k];
              h = vk[i + 1]; vk[i + 1] = s * vk[i] + c * h; vk[i] = c * vk[i] - s * h;
            }
          }
        }
        p = -s * s2 * c3 * el1 * e[l] / dl1;
        e[l] = s * p; d[l] = c * p;
      } while (Math.abs(e[l]) > eps * tst1 && iter < 60);
    }
    d[l] += f; e[l] = 0;
  }
  // sort ascending
  for (let i = 0; i < n - 1; i++) {
    let k = i, p = d[i];
    for (let j = i + 1; j < n; j++) if (d[j] < p) { k = j; p = d[j]; }
    if (k !== i) {
      d[k] = d[i]; d[i] = p;
      if (wantVectors) for (let j = 0; j < n; j++) { const t = V[j][i]; V[j][i] = V[j][k]; V[j][k] = t; }
    }
  }
  return { d, V };
}

function kmeansRows(X, k, restarts = 8, iters = 40) {
  const n = X.length, dim = X[0].length;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const dist2 = (a, b) => { let s = 0; for (let i = 0; i < dim; i++) { const t = a[i] - b[i]; s += t * t; } return s; };
  let bestLab = null, bestIn = Infinity;
  for (let r = 0; r < restarts; r++) {
    const C = [Float64Array.from(X[Math.floor(rnd() * n)])];
    const d2 = new Float64Array(n);
    while (C.length < k) {
      let sum = 0;
      for (let i = 0; i < n; i++) { let m = Infinity; for (const c of C) m = Math.min(m, dist2(X[i], c)); d2[i] = m; sum += m; }
      let t = rnd() * sum, pick = n - 1;
      for (let i = 0; i < n; i++) { t -= d2[i]; if (t <= 0) { pick = i; break; } }
      C.push(Float64Array.from(X[pick]));
    }
    const lab = new Int32Array(n);
    for (let it = 0; it < iters; it++) {
      let moved = false;
      for (let i = 0; i < n; i++) {
        let b = 0, bd = Infinity;
        for (let c = 0; c < k; c++) { const dd = dist2(X[i], C[c]); if (dd < bd) { bd = dd; b = c; } }
        if (lab[i] !== b) { lab[i] = b; moved = true; }
      }
      const sums = Array.from({ length: k }, () => new Float64Array(dim)), cnt = new Int32Array(k);
      for (let i = 0; i < n; i++) { cnt[lab[i]]++; const s = sums[lab[i]]; for (let j = 0; j < dim; j++) s[j] += X[i][j]; }
      for (let c = 0; c < k; c++) if (cnt[c]) for (let j = 0; j < dim; j++) C[c][j] = sums[c][j] / cnt[c];
      if (!moved && it > 0) break;
    }
    let inertia = 0;
    for (let i = 0; i < n; i++) inertia += dist2(X[i], C[lab[i]]);
    if (inertia < bestIn) { bestIn = inertia; bestLab = lab; }
  }
  return bestLab;
}

function simMatrix(vecs) {
  const n = vecs.length, dim = vecs[0].length, S = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    const a = vecs[i];
    S[i * n + i] = 1;
    for (let j = i + 1; j < n; j++) {
      const b = vecs[j]; let s = 0;
      for (let t = 0; t < dim; t++) s += a[t] * b[t];
      S[i * n + j] = S[j * n + i] = s;
    }
  }
  return S;
}

// S: n*n cosine similarities. K: number of speakers, or 0 to find it automatically (eigengap).
function spectralGroups(S, n, K, maxK = 30) {
  if (n <= 2) return { labels: Int32Array.from({ length: n }, (_, i) => (K === 1 ? 0 : i)), k: Math.min(n, K || n) };
  const order = Array.from({ length: n }, (_, i) => {
    const row = S.subarray(i * n, i * n + n);
    return Array.from({ length: n }, (_, j) => j).filter((j) => j !== i).sort((x, y) => row[y] - row[x]);
  });
  const lap = (p) => {
    const B = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) for (let q = 0; q < p && q < n - 1; q++) B[i][order[i][q]] = 1;
    const L = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      let deg = 0;
      for (let j = 0; j < n; j++) { const w = (B[i][j] + B[j][i]) / 2; if (j !== i) { L[i][j] = -w; deg += w; } }
      L[i][i] = deg;
    }
    return L;
  };
  const mk = Math.max(2, Math.min(maxK, n - 1));
  const hi = Math.max(3, Math.floor(n / 4));
  const step = Math.max(1, Math.floor(n / 40));
  let best = null;
  for (let p = 2; p < hi; p += step) {
    const { d } = symEig(lap(p), n, false);
    let g = -1, kp = 1;
    for (let i = 0; i < mk; i++) { const gap = d[i + 1] - d[i]; if (gap > g) { g = gap; kp = i + 1; } }
    const ratio = (p / n) / (g + 1e-9);
    if (!best || ratio < best.ratio) best = { ratio, p, kp };
  }
  const k = Math.max(1, Math.min(K || best.kp, n));
  const { V } = symEig(lap(best.p), n, true);
  const X = Array.from({ length: n }, (_, i) => {
    const r = new Float64Array(k); let nn = 0;
    for (let j = 0; j < k; j++) { r[j] = V[i][j]; nn += r[j] * r[j]; }
    nn = Math.sqrt(nn) || 1;
    for (let j = 0; j < k; j++) r[j] /= nn;
    return r;
  });
  return { labels: k === 1 ? new Int32Array(n) : kmeansRows(X, k), k, p: best.p };
}

// Average-linkage (UPGMA) grouping. Merges the closest groups until the best pair is below th,
// or until K groups are left. Keeps each row's best partner cached, so it is about O(n^2).
function avgLinkGroups(S0, n, K, th) {
  const S = Float32Array.from(S0);
  const size = new Float64Array(n).fill(1), alive = new Uint8Array(n).fill(1);
  const best = new Int32Array(n).fill(-1), bestS = new Float64Array(n).fill(-Infinity);
  const members = Array.from({ length: n }, (_, i) => [i]);
  const rowBest = (i) => {
    let b = -1, bs = -Infinity; const o = i * n;
    for (let j = 0; j < n; j++) if (j !== i && alive[j] && S[o + j] > bs) { bs = S[o + j]; b = j; }
    best[i] = b; bestS[i] = bs;
  };
  for (let i = 0; i < n; i++) rowBest(i);
  let count = n;
  while (count > 1) {
    let a = -1, s = -Infinity;
    for (let i = 0; i < n; i++) if (alive[i] && best[i] >= 0 && bestS[i] > s) { s = bestS[i]; a = i; }
    if (a < 0 || (K ? count <= K : s < th)) break;
    const b = best[a], sa = size[a], sb = size[b];
    for (let j = 0; j < n; j++) {
      if (!alive[j] || j === a || j === b) continue;
      const v = (sa * S[a * n + j] + sb * S[b * n + j]) / (sa + sb);
      S[a * n + j] = S[j * n + a] = v;
    }
    size[a] = sa + sb; alive[b] = 0; members[a] = members[a].concat(members[b]); members[b] = null; count--;
    rowBest(a);
    for (let j = 0; j < n; j++) {
      if (!alive[j] || j === a) continue;
      if (best[j] === a || best[j] === b) rowBest(j);
      else if (S[j * n + a] > bestS[j]) { best[j] = a; bestS[j] = S[j * n + a]; }
    }
  }
  const labels = new Int32Array(n); let k = 0;
  for (let i = 0; i < n; i++) if (alive[i]) { for (const m of members[i]) labels[m] = k; k++; }
  return { labels, k };
}

// Mean silhouette (cosine distance). Single-member groups count as 0.
function silhouetteScore(S, n, labels) {
  let k = 0; for (let i = 0; i < n; i++) k = Math.max(k, labels[i] + 1);
  if (k < 2) return 0;
  const cnt = new Float64Array(k); for (let i = 0; i < n; i++) cnt[labels[i]]++;
  let tot = 0;
  const sum = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    sum.fill(0); const o = i * n;
    for (let j = 0; j < n; j++) if (j !== i) sum[labels[j]] += 1 - S[o + j];
    const li = labels[i];
    if (cnt[li] < 2) continue;
    const a = sum[li] / (cnt[li] - 1);
    let b = Infinity;
    for (let c = 0; c < k; c++) if (c !== li && cnt[c]) b = Math.min(b, sum[c] / cnt[c]);
    tot += (b - a) / Math.max(a, b);
  }
  return tot / n;
}

// Main entry: vecs = unit voice fingerprints. K = known number of people (0 = find out). th = average-linkage cut.
function groupVoices(vecs, K, th) {
  const n = vecs.length;
  if (n < 2) return { labels: new Int32Array(n), k: n, method: 'none' };
  const S = simMatrix(vecs);
  const ahc = avgLinkGroups(S, n, K, th);
  ahc.method = 'avg';
  const kk = K || ahc.k;
  if (n < 30 || n > 360 || kk < 2 || kk >= n - 1) return ahc;
  const sp = spectralGroups(S, n, K, Math.min(30, n - 2));
  sp.method = 'spectral';
  if (!K && (sp.k < Math.max(2, Math.floor(ahc.k * 0.6)) || sp.k > Math.ceil(ahc.k * 1.5) + 1)) return ahc; // implausible count
  const a = silhouetteScore(S, n, ahc.labels), b = silhouetteScore(S, n, sp.labels);
  const pick = b >= a - 0.005 ? sp : ahc;
  pick.sil = [a, b];
  return pick;
}
