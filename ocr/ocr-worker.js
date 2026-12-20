/* 영수증 글자 인식 워커 (PP-OCRv5: 글자 영역 검출 → 한국어 글자 인식)
   - 모든 파일은 이 폴더(/ocr)에서만 받습니다. 사진은 이 워커 밖(네트워크)으로 나가지 않습니다.
   - onnxruntime-web의 wasm 백엔드를 스레드 1개로 씁니다 (GitHub Pages는 COOP/COEP를 못 켜므로). WebGPU는 쓰지 않습니다.
   - 받은 이미지는 인식이 끝나면 바로 버리고, 결과(글자·상자)만 돌려줍니다. */
'use strict';

const FILES = { // 이름: 크기(바이트). 진행률 표시에 씁니다
  wasm: ['ort-wasm-simd-threaded.wasm', 14848852],
  det: ['PP-OCRv5_mobile_det.onnx', 4826518],
  rec: ['korean_PP-OCRv5_mobile_rec.onnx', 13488748],
  dict: ['korean_dict.txt', 47451],
};
const DET_SIDE = 1600;   // 검출은 긴 변을 이 크기로 (32의 배수로 맞춤)
const DET_THRESH = 0.3, BOX_THRESH = 0.6, UNCLIP = 1.5, MIN_SIZE = 3;
const REC_H = 48, REC_MIN_W = 320, REC_MAX_W = 3200, REC_BATCH = 6;
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

let det = null, rec = null, chars = null, initP = null;
const url = (f) => new URL(f, self.location.href).href;

async function getBytes(name, size, prog) { // 같은 주소에서만 받습니다. 서비스워커가 캐시해 두면 두 번째부터는 기기에서 바로 읽습니다
  const res = await fetch(url(name));
  if (!res.ok) throw new Error('fetch ' + name + ' ' + res.status);
  if (!res.body || !res.body.getReader) { const b = new Uint8Array(await res.arrayBuffer()); prog(b.length, size); return b; }
  const rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; prog(got, size); }
  const out = new Uint8Array(got); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function init() {
  if (initP) return initP;
  initP = (async () => {
    const total = Object.values(FILES).reduce((s, f) => s + f[1], 0), done = {};
    const prog = (k) => (got) => { done[k] = got; const sum = Object.values(done).reduce((s, v) => s + v, 0); self.postMessage({ type: 'progress', loaded: Math.min(sum, total), total }); };
    const [wasmBin, detBin, recBin, dictBin] = await Promise.all(['wasm', 'det', 'rec', 'dict'].map((k) => getBytes(FILES[k][0], FILES[k][1], prog(k))));
    importScripts(url('ort.wasm.min.js'));
    const ort = self.ort;
    ort.env.wasm.numThreads = 1;       // 단일 스레드 (SharedArrayBuffer 없이)
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = { mjs: url('ort-wasm-simd-threaded.mjs'), wasm: url('ort-wasm-simd-threaded.wasm') };
    ort.env.wasm.wasmBinary = wasmBin.buffer;
    const opt = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    det = await ort.InferenceSession.create(detBin, opt);
    rec = await ort.InferenceSession.create(recBin, opt);
    const list = new TextDecoder().decode(dictBin).split(/\r?\n/);
    if (list.length && list[list.length - 1] === '') list.pop();
    chars = [''].concat(list, [' ']);  // 0번은 CTC 빈칸, 끝은 띄어쓰기
  })();
  initP.catch(() => { initP = null; });
  return initP;
}

/* ---------- 검출 ---------- */
function resizeGray(g, W, H, w, h) { // 양선형 축소/확대
  const out = new Float32Array(w * h), sx = W / w, sy = H / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(H - 1, Math.max(0, (y + 0.5) * sy - 0.5)), y0 = Math.floor(fy), y1 = Math.min(H - 1, y0 + 1), dy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(W - 1, Math.max(0, (x + 0.5) * sx - 0.5)), x0 = Math.floor(fx), x1 = Math.min(W - 1, x0 + 1), dx = fx - x0;
      const a = g[y0 * W + x0], b = g[y0 * W + x1], c = g[y1 * W + x0], d = g[y1 * W + x1];
      out[y * w + x] = (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy;
    }
  }
  return out;
}
function hull(pts) { // 볼록 껍질 (monotone chain). pts: [[x,y],...]
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop(); return lo.concat(up);
}
function minRect(h) { // 가장 작은 회전 사각형 → 중심, 글자 방향(가로에 가까운 축) 단위벡터, 폭, 높이
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const p = h[i], q = h[(i + 1) % h.length]; let ux = q[0] - p[0], uy = q[1] - p[1]; const L = Math.hypot(ux, uy); if (!L) continue; ux /= L; uy /= L;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const r of h) { const a = r[0] * ux + r[1] * uy, b = -r[0] * uy + r[1] * ux; if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b; }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) best = { area, ux, uy, a0, a1, b0, b1 };
  }
  if (!best) return null;
  let { ux, uy, a0, a1, b0, b1 } = best;
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2;
  const cx = ca * ux - cb * uy, cy = ca * uy + cb * ux;
  let w = a1 - a0, hh = b1 - b0;
  if (Math.abs(ux) < Math.abs(uy)) { const t = ux; ux = -uy; uy = t; const s = w; w = hh; hh = s; } // 가로에 가까운 축을 글자 방향으로
  if (ux < 0) { ux = -ux; uy = -uy; }
  return { cx, cy, ux, uy, w, h: hh };
}
function detect(g, W, H) {
  const s = Math.min(1, DET_SIDE / Math.max(W, H));
  const w = Math.max(32, Math.round(W * s / 32) * 32), h = Math.max(32, Math.round(H * s / 32) * 32);
  const small = resizeGray(g, W, H, w, h), n = w * h, x = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++) { const m = MEAN[c], d = STD[c], o = c * n; for (let i = 0; i < n; i++) x[o + i] = (small[i] / 255 - m) / d; }
  return { input: new self.ort.Tensor('float32', x, [1, 3, h, w]), w, h, rx: W / w, ry: H / h };
}
function boxesFrom(prob, w, h, rx, ry) {
  const lab = new Int32Array(w * h), stack = new Int32Array(w * h), out = [];
  let id = 0;
  for (let s0 = 0; s0 < w * h; s0++) {
    if (lab[s0] || prob[s0] <= DET_THRESH) continue;
    id++; let sp = 0, cnt = 0, sum = 0; stack[sp++] = s0; lab[s0] = id;
    const rows = new Map();
    while (sp) {
      const p = stack[--sp], py = (p / w) | 0, px = p - py * w; cnt++; sum += prob[p];
      const r = rows.get(py); if (!r) rows.set(py, [px, px]); else { if (px < r[0]) r[0] = px; if (px > r[1]) r[1] = px; }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue; const nx = px + dx, ny = py + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const q = ny * w + nx;
        if (!lab[q] && prob[q] > DET_THRESH) { lab[q] = id; stack[sp++] = q; }
      }
    }
    if (cnt < 4 || sum / cnt < BOX_THRESH) continue;
    const pts = []; for (const [y, r] of rows) pts.push([r[0], y], [r[0], y + 1], [r[1] + 1, y], [r[1] + 1, y + 1]);
    const b = minRect(hull(pts)); if (!b || Math.min(b.w, b.h) < MIN_SIZE) continue;
    const d = (b.w * b.h * UNCLIP) / (2 * (b.w + b.h)); b.w += 2 * d; b.h += 2 * d;   // 글자 가장자리까지 넓히기 (unclip)
    if (Math.min(b.w, b.h) < MIN_SIZE + 2) continue;
    // 원본 좌표로: 축마다 배율이 거의 같으므로 중심·방향·크기를 함께 옮깁니다
    const cx = b.cx * rx, cy = b.cy * ry, ux = b.ux * rx, uy = b.uy * ry, L = Math.hypot(ux, uy);
    const vx = -b.uy * rx, vy = b.ux * ry, M = Math.hypot(vx, vy);
    out.push({ cx, cy, ux: ux / L, uy: uy / L, vx: vx / M, vy: vy / M, w: b.w * L, h: b.h * M, score: sum / cnt });
  }
  return out;
}

/* ---------- 인식 ---------- */
function cropInto(g, W, H, b, dst, dstW, outW, row) { // 회전 상자를 높이 48로 펴서 dst 의 row 번째 칸에 [-1,1] 값으로 채움
  const plane = REC_H * dstW, base = row * 3 * plane;
  const x0 = b.cx - b.ux * b.w / 2 - b.vx * b.h / 2, y0 = b.cy - b.uy * b.w / 2 - b.vy * b.h / 2;
  const su = b.w / outW, sv = b.h / REC_H;
  const n = Math.max(1, Math.min(4, Math.ceil(Math.max(su, sv)))), nn = n * n; // 줄일 때는 n×n 점을 평균 (계단 현상 방지)
  const sample = (a, c) => {
    let fx = x0 + b.ux * a + b.vx * c - 0.5, fy = y0 + b.uy * a + b.vy * c - 0.5;
    fx = Math.min(W - 1, Math.max(0, fx)); fy = Math.min(H - 1, Math.max(0, fy));
    const ix = Math.floor(fx), iy = Math.floor(fy), ix1 = Math.min(W - 1, ix + 1), iy1 = Math.min(H - 1, iy + 1), dx = fx - ix, dy = fy - iy;
    return (g[iy * W + ix] * (1 - dx) + g[iy * W + ix1] * dx) * (1 - dy) + (g[iy1 * W + ix] * (1 - dx) + g[iy1 * W + ix1] * dx) * dy;
  };
  for (let v = 0; v < REC_H; v++) {
    for (let u = 0; u < outW; u++) {
      let val = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) val += sample((u + (i + 0.5) / n) * su, (v + (j + 0.5) / n) * sv);
      val /= nn;
      const t = val / 127.5 - 1, k = v * dstW + u;
      dst[base + k] = t; dst[base + plane + k] = t; dst[base + 2 * plane + k] = t;
    }
  }
}
function decode(data, T, C, off) { // CTC: 가장 높은 글자를 고르고, 반복·빈칸을 뺍니다
  let s = '', last = 0, ps = 0, pn = 0, minp = 1;
  for (let t = 0; t < T; t++) {
    let bi = 0, bv = -1; const o = off + t * C;
    for (let c = 0; c < C; c++) { const v = data[o + c]; if (v > bv) { bv = v; bi = c; } }
    if (bi && bi !== last) { const ch = chars[bi] || ''; s += ch; ps += bv; pn++; if (ch.trim() && bv < minp) minp = bv; }
    last = bi;
  }
  return { text: s, score: pn ? ps / pn : 0, minp };
}
async function recognize(g, W, H, boxes, id) {
  const items = boxes.map((b) => ({ b, r: b.w / b.h })).sort((a, z) => a.r - z.r), out = [];
  for (let i = 0; i < items.length; i += REC_BATCH) {
    const batch = items.slice(i, i + REC_BATCH);
    const maxR = Math.max(REC_MIN_W / REC_H, ...batch.map((it) => it.r));
    const dstW = Math.min(REC_MAX_W, Math.ceil(REC_H * maxR));
    const x = new Float32Array(batch.length * 3 * REC_H * dstW);
    batch.forEach((it, k) => cropInto(g, W, H, it.b, x, dstW, Math.max(1, Math.min(dstW, Math.ceil(REC_H * it.r))), k));
    const res = await rec.run({ [rec.inputNames[0]]: new self.ort.Tensor('float32', x, [batch.length, 3, REC_H, dstW]) });
    const y = res[rec.outputNames[0]], [, T, C] = y.dims;
    batch.forEach((it, k) => { const d = decode(y.data, T, C, k * T * C); out.push({ ...d, b: it.b }); });
    self.postMessage({ type: 'step', id, phase: 'rec', done: Math.min(items.length, i + REC_BATCH), total: items.length });
  }
  return out;
}
const corners = (b) => {
  const hx = b.ux * b.w / 2, hy = b.uy * b.w / 2, vx = b.vx * b.h / 2, vy = b.vy * b.h / 2;
  return [[b.cx - hx - vx, b.cy - hy - vy], [b.cx + hx - vx, b.cy + hy - vy], [b.cx + hx + vx, b.cy + hy + vy], [b.cx - hx + vx, b.cy - hy + vy]].map((p) => p.map(Math.round));
};

async function run(msg) {
  const t0 = performance.now();
  await init();
  const t1 = performance.now();
  let g = new Uint8Array(msg.buf); const W = msg.w, H = msg.h;
  self.postMessage({ type: 'step', id: msg.id, phase: 'det' });
  const d = detect(g, W, H);
  const dr = await det.run({ [det.inputNames[0]]: d.input });
  const prob = dr[det.outputNames[0]].data;
  const boxes = boxesFrom(prob, d.w, d.h, d.rx, d.ry);
  const t2 = performance.now();
  const texts = await recognize(g, W, H, boxes, msg.id);
  g = null; msg.buf = null; // 사진 픽셀은 여기서 버립니다
  const t3 = performance.now();
  const items = texts.filter((t) => t.text.trim()).map((t) => ({ text: t.text, score: Math.round(t.score * 1000) / 1000, minp: Math.round(t.minp * 1000) / 1000, box: corners(t.b), cx: t.b.cx, cy: t.b.cy, w: t.b.w, h: t.b.h, ux: t.b.ux, uy: t.b.uy }));
  return { items, ms: { load: Math.round(t1 - t0), det: Math.round(t2 - t1), rec: Math.round(t3 - t2), boxes: boxes.length } };
}

self.onmessage = async (e) => {
  const m = e.data || {};
  try {
    if (m.type === 'init') { await init(); self.postMessage({ type: 'ready' }); }
    else if (m.type === 'run') { const r = await run(m); self.postMessage({ type: 'result', id: m.id, ...r }); }
  } catch (err) { self.postMessage({ type: 'error', id: m.id, message: String((err && err.message) || err) }); }
};
