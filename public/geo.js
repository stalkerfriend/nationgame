// Map geometry, shared by the browser and the tests. No DOM in here.
// Shapes are lists of rings; each ring is a flat [x0, y0, x1, y1, ...] array in map-image pixels.
// Rings are drawn and tested with the even-odd rule, so islands and holes both just work.

const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];

// ---------- filling a region on the map image ----------
// img: { data (RGBA), width, height }. Two ways to find a region's edge:
//   mode 'lines' (the usual): borders are drawn lines (black by default). Everything that isn't a line
//     is filled, so rivers, roads, shading and mountain marks don't stop it. Pass more colours in `borders`
//     where a river or coast also serves as a border; a fourth number in a colour is its own tolerance.
//   mode 'color': regions are flat colours with no drawn borders; the fill stops where the colour changes.
// Returns { rings, area, cover } or { error }.
export function fillRegion(img, sx, sy, o = {}) {
  const { data, width: w, height: h } = img;
  sx = Math.floor(sx); sy = Math.floor(sy);
  if (!(sx >= 0 && sy >= 0 && sx < w && sy < h)) return { error: 'That spot is off the map.' };
  const mode = o.mode === 'color' ? 'color' : 'lines';
  const si = (sy * w + sx) * 4;
  const refs = mode === 'lines' ? (o.borders?.length ? o.borders : [o.border || [0, 0, 0]]) : [[data[si], data[si + 1], data[si + 2]]];
  const tol = o.tol ?? (mode === 'lines' ? 100 : 40), tol2 = tol * tol;
  const wall = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < wall.length; i++, p += 4) {
    if (data[p + 3] < 128) { wall[i] = 1; continue; }   // transparent: off the edge of the map
    let near = false;
    for (const ref of refs) { const r = data[p] - ref[0], g = data[p + 1] - ref[1], b = data[p + 2] - ref[2], t2 = ref[3] ? ref[3] * ref[3] : tol2; if (r * r + g * g + b * b <= t2) { near = true; break; } }
    wall[i] = mode === 'lines' ? (near ? 1 : 0) : (near ? 0 : 1);
  }
  if (wall[sy * w + sx]) return { error: mode === 'lines' ? 'That spot is on a border line. Click inside the region.' : 'Click inside the region.' };

  // Rivers and roads drawn over a border leave gaps in it. To seal them, fill with the lines thickened by `gap`,
  // then grow the region back out to its real edges, no further than `gap` - which stops it halfway across each gap.
  const limit = (o.maxFrac ?? 0.45) * w * h;
  let gap = o.gap ?? Math.max(3, Math.round(Math.max(w, h) / 256)), fl = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const wd = gap > 0 ? dilate(wall, w, h, gap) : wall;
    const seed = nearestOpen(wd, wall, w, h, sx, sy, 2 * gap + 2);
    if (!seed) { fl = { error: 'That spot is too close to a border line. Click nearer the middle of the region.' }; break; }
    fl = flood(wd, w, h, seed[0], seed[1], limit);
    if (!fl.leak || o.gap != null) break;
    gap = Math.round(gap * 1.6) + 1;
  }
  if (fl.error) return fl;
  if (fl.leak) return { error: 'That fill spread over most of the map, so a border probably has a gap in it. Raise "Seal gaps", or trace this one by hand.', leak: true };
  const m = fl.m;
  let { area, x0, x1, y0, y1 } = fl;
  if (gap > 0) {
    // grow back over the thickened part, through open (non-line) pixels only
    const dist = new Uint8Array(w * h), q = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * w + x; if (!m[i]) continue;
      if ((x > 0 && !m[i - 1]) || (x < w - 1 && !m[i + 1]) || (y > 0 && !m[i - w]) || (y < h - 1 && !m[i + w])) q.push(i);
    }
    for (let k = 0; k < q.length; k++) {
      const i = q[k], x = i % w, y = (i - x) / w, dd = dist[i] + 1;
      if (dd > gap) continue;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
        const j = ny * w + nx; if (m[j] || wall[j]) continue;
        m[j] = 1; dist[j] = dd; q.push(j); area++;
        if (nx < x0) x0 = nx; if (nx > x1) x1 = nx; if (ny < y0) y0 = ny; if (ny > y1) y1 = ny;
      }
    }
  }
  if (area < (o.minArea ?? 12)) return { error: 'That region is tiny. Zoom in and click in the middle of it.' };

  // how thick are the border lines? Half of that is how far each region reaches into them, so neighbours meet.
  let cover = o.cover;
  if (cover == null) {
    if (mode === 'lines') {
      const runs = [];
      for (let y = y0; y <= y1 && runs.length < 400; y += Math.max(1, Math.floor((y1 - y0) / 60))) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          if (m[i] && x + 1 < w && wall[i + 1]) {
            let t = 0; while (x + 1 + t < w && wall[i + 1 + t] && t < 40) t++;
            if (x + 1 + t < w && t < 40) runs.push(t);
          }
        }
      }
      runs.sort((a, b) => a - b);
      const t = runs.length ? runs[runs.length >> 1] : 2;
      cover = Math.min(12, Math.ceil(t / 2) + 1);
    } else cover = 1;
  }
  const close = o.close ?? 1;

  // work in a crop around the region
  const pad = close + cover + 2;
  const bx0 = Math.max(0, x0 - pad), by0 = Math.max(0, y0 - pad), bx1 = Math.min(w - 1, x1 + pad), by1 = Math.min(h - 1, y1 + pad);
  const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
  let cm = new Uint8Array(bw * bh);
  const cw = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    const src = (y + by0) * w + bx0, dst = y * bw;
    for (let x = 0; x < bw; x++) { cm[dst + x] = m[src + x]; cw[dst + x] = wall[src + x]; }
  }
  if (close > 0) cm = erode(dilate(cm, bw, bh, close), bw, bh, close);
  if (cover > 0) {
    const g = dilate(cm, bw, bh, cover);
    for (let i = 0; i < cm.length; i++) if (g[i] && (cw[i] || mode === 'color')) cm[i] = 1;
  }
  cm = component(cm, bw, bh, sx - bx0, sy - by0);

  // holes: small ones (text, mountain marks, a town symbol) are filled in; big ones (another territory inside this one) stay holes
  const holes = [], reached = new Uint8Array(bw * bh), q = [];
  const push = i => { if (!cm[i] && !reached[i]) { reached[i] = 1; q.push(i); } };
  for (let x = 0; x < bw; x++) { push(x); push((bh - 1) * bw + x); }
  for (let y = 0; y < bh; y++) { push(y * bw); push(y * bw + bw - 1); }
  bfs(q, reached, cm, bw, bh, false);
  let filled = 0; for (let i = 0; i < cm.length; i++) if (cm[i]) filled++;
  const holeMax = o.holeFrac ?? 0.015;
  for (let i = 0; i < cm.length; i++) {
    if (cm[i] || reached[i]) continue;
    const comp = [i]; reached[i] = 1; bfs(comp, reached, cm, bw, bh, true);
    if (comp.length < holeMax * filled) { for (const j of comp) cm[j] = 1; }
    else holes.push(comp);
  }

  const eps = o.eps ?? 1;
  const rings = [];
  const outer = traceOuter(cm, bw, bh);
  if (outer) rings.push(offset(simplifyRing(outer, eps), bx0, by0));
  for (const comp of holes) {
    const hm = new Uint8Array(bw * bh); for (const j of comp) hm[j] = 1;
    const r = traceOuter(hm, bw, bh);
    if (r) rings.push(offset(simplifyRing(r, eps), bx0, by0));
  }
  let total = 0; for (let i = 0; i < cm.length; i++) total += cm[i];
  return { rings: rings.filter(r => r.length >= 6), area: total, cover, gap };
}

// scanline flood fill over the pixels that aren't walls, 4-connected
function flood(wall, w, h, sx, sy, limit) {
  const m = new Uint8Array(w * h), stack = [sx, sy];
  let area = 0, x0 = sx, x1 = sx, y0 = sy, y1 = sy;
  while (stack.length) {
    const y = stack.pop(), x = stack.pop(), row = y * w;
    if (m[row + x] || wall[row + x]) continue;
    let l = x, r = x;
    while (l > 0 && !m[row + l - 1] && !wall[row + l - 1]) l--;
    while (r < w - 1 && !m[row + r + 1] && !wall[row + r + 1]) r++;
    for (let k = l; k <= r; k++) m[row + k] = 1;
    area += r - l + 1;
    if (area > limit) return { leak: true };
    if (l < x0) x0 = l; if (r > x1) x1 = r; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= h) continue;
      const nr = ny * w; let run = false;
      for (let k = l; k <= r; k++) {
        const ok = !m[nr + k] && !wall[nr + k];
        if (ok && !run) { stack.push(k, ny); run = true; } else if (!ok) run = false;
      }
    }
  }
  return { m, area, x0, x1, y0, y1 };
}
// the nearest pixel to (sx, sy) that's open in `wd`, reached without crossing a real line
function nearestOpen(wd, wall, w, h, sx, sy, maxD) {
  if (!wd[sy * w + sx]) return [sx, sy];
  const seen = new Set([sy * w + sx]), q = [[sx, sy, 0]];
  for (let k = 0; k < q.length; k++) {
    const [x, y, d] = q[k];
    if (!wd[y * w + x]) return [x, y];
    if (d >= maxD) continue;
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx; if (seen.has(j) || wall[j]) continue;
      seen.add(j); q.push([nx, ny, d + 1]);
    }
  }
  return null;
}
function bfs(q, seen, cm, bw, bh, collect) {
  // walks the zeros of cm (4-connected) from the starting cells in q; with collect, q grows into the whole component
  for (let k = 0; k < q.length; k++) {
    const i = q[k], x = i % bw, y = (i - x) / bw;
    const n = [x > 0 ? i - 1 : -1, x < bw - 1 ? i + 1 : -1, y > 0 ? i - bw : -1, y < bh - 1 ? i + bw : -1];
    for (const j of n) if (j >= 0 && !cm[j] && !seen[j]) { seen[j] = 1; q.push(j); }
  }
  return collect ? q : null;
}
function component(cm, bw, bh, x, y) {
  // keeps only the piece of the mask joined to (x, y)
  const out = new Uint8Array(bw * bh), s = y * bw + x;
  if (!cm[s]) return cm;
  const q = [s]; out[s] = 1;
  for (let k = 0; k < q.length; k++) {
    const i = q[k], cx = i % bw, cy = (i - cx) / bw;
    if (cx > 0 && cm[i - 1] && !out[i - 1]) { out[i - 1] = 1; q.push(i - 1); }
    if (cx < bw - 1 && cm[i + 1] && !out[i + 1]) { out[i + 1] = 1; q.push(i + 1); }
    if (cy > 0 && cm[i - bw] && !out[i - bw]) { out[i - bw] = 1; q.push(i - bw); }
    if (cy < bh - 1 && cm[i + bw] && !out[i + bw]) { out[i + bw] = 1; q.push(i + bw); }
  }
  return out;
}
// square dilation, separable, with prefix sums; outside the crop counts as empty
export function dilate(src, bw, bh, r) {
  const tmp = new Uint8Array(bw * bh), out = new Uint8Array(bw * bh), pre = new Int32Array(Math.max(bw, bh) + 1);
  for (let y = 0; y < bh; y++) {
    const row = y * bw;
    for (let x = 0; x < bw; x++) pre[x + 1] = pre[x] + src[row + x];
    for (let x = 0; x < bw; x++) tmp[row + x] = pre[Math.min(bw, x + r + 1)] - pre[Math.max(0, x - r)] > 0 ? 1 : 0;
  }
  for (let x = 0; x < bw; x++) {
    for (let y = 0; y < bh; y++) pre[y + 1] = pre[y] + tmp[y * bw + x];
    for (let y = 0; y < bh; y++) out[y * bw + x] = pre[Math.min(bh, y + r + 1)] - pre[Math.max(0, y - r)] > 0 ? 1 : 0;
  }
  return out;
}
// erosion is dilation of the gaps; outside the crop counts as filled, so a region on the map's edge keeps its edge
export function erode(src, bw, bh, r) {
  const inv = new Uint8Array(bw * bh); for (let i = 0; i < inv.length; i++) inv[i] = src[i] ? 0 : 1;
  const d = dilate(inv, bw, bh, r);
  for (let i = 0; i < d.length; i++) d[i] = d[i] ? 0 : 1;
  return d;
}

// ---------- outlines ----------
// Follows the edge of a mask around its pixel corners, keeping the inside on the right. Corners only where it turns.
export function traceOuter(mask, bw, bh) {
  let start = -1;
  for (let i = 0; i < mask.length; i++) if (mask[i]) { start = i; break; }
  if (start < 0) return null;
  const px = start % bw, py = (start - px) / bw;
  const inside = (x, y) => x >= 0 && y >= 0 && x < bw && y < bh && mask[y * bw + x] === 1;
  let cx = px, cy = py, d = 0, guard = 0;
  const pts = [cx, cy], cap = 4 * (bw + 1) * (bh + 1) + 8;
  do {
    cx += DX[d]; cy += DY[d];
    let L, R;
    if (d === 0) { L = inside(cx, cy - 1); R = inside(cx, cy); }
    else if (d === 1) { L = inside(cx, cy); R = inside(cx - 1, cy); }
    else if (d === 2) { L = inside(cx - 1, cy); R = inside(cx - 1, cy - 1); }
    else { L = inside(cx - 1, cy - 1); R = inside(cx, cy - 1); }
    const nd = L ? (d + 3) % 4 : R ? d : (d + 1) % 4;
    if (nd !== d) pts.push(cx, cy);
    d = nd;
  } while (!(cx === px && cy === py && d === 0) && ++guard < cap);
  if (pts.length > 2 && pts[pts.length - 2] === pts[0] && pts[pts.length - 1] === pts[1]) pts.length -= 2;
  return pts;
}
// Douglas-Peucker on a closed ring
export function simplifyRing(flat, eps = 1) {
  const n = flat.length / 2;
  if (n <= 4) return flat.slice();
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) { const d = (flat[2 * i] - flat[0]) ** 2 + (flat[2 * i + 1] - flat[1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n); keep[0] = 1; keep[far] = 1;
  const e2 = eps * eps, st = [[0, far], [far, n]];
  while (st.length) {
    const [a, b] = st.pop(); if (b - a < 2) continue;
    const ax = flat[2 * a], ay = flat[2 * a + 1], bi = b % n, bx = flat[2 * bi], by = flat[2 * bi + 1];
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist2(flat[2 * i], flat[2 * i + 1], ax, ay, bx, by); if (d > md) { md = d; mi = i; } }
    if (md > e2) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(flat[2 * i], flat[2 * i + 1]);
  return out;
}
function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0; t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px, y = ay + t * dy - py; return x * x + y * y;
}
const offset = (r, ox, oy) => r.map((v, i) => v + (i % 2 ? oy : ox));

// ---------- measuring shapes ----------
export function ringArea(r) {
  let a = 0; for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += r[i] * r[j + 1] - r[j] * r[i + 1]; }
  return a / 2;
}
export function shapeArea(rings) { return Math.abs((rings || []).reduce((s, r) => s + Math.abs(ringArea(r)) * (isHole(r, rings) ? -1 : 1), 0)); }
function isHole(r, rings) { return rings.some(o => o !== r && o.length >= 6 && Math.abs(ringArea(o)) > Math.abs(ringArea(r)) && inRing(r[0], r[1], o)); }
export function bbox(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings || []) for (let i = 0; i < r.length; i += 2) { if (r[i] < x0) x0 = r[i]; if (r[i] > x1) x1 = r[i]; if (r[i + 1] < y0) y0 = r[i + 1]; if (r[i + 1] > y1) y1 = r[i + 1]; }
  return [x0, y0, x1, y1];
}
function inRing(x, y, r) {
  let c = false;
  for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export function inShape(x, y, rings) { let c = false; for (const r of rings || []) if (inRing(x, y, r)) c = !c; return c; }
function edgeDist(x, y, rings) {
  let m = Infinity;
  for (const r of rings) for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) { const d = segDist2(x, y, r[j], r[j + 1], r[i], r[i + 1]); if (d < m) m = d; }
  return Math.sqrt(m);
}

// The spot deepest inside a shape: where its flag and name go. (Polylabel, after Mapbox.)
export function labelPoint(rings) {
  rings = (rings || []).filter(r => r.length >= 6);
  if (!rings.length) return null;
  const [x0, y0, x1, y1] = bbox(rings), W = x1 - x0, H = y1 - y0, size = Math.min(W, H);
  if (size <= 0) return [x0, y0];
  const prec = Math.max(0.5, size / 120);
  const cell = (x, y, h) => { const d = (inShape(x, y, rings) ? 1 : -1) * edgeDist(x, y, rings); return { x, y, h, d, max: d + h * Math.SQRT2 }; };
  const heap = [];
  const hpush = c => { heap.push(c); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].max >= heap[i].max) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const hpop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let b = i; if (l < heap.length && heap[l].max > heap[b].max) b = l; if (r < heap.length && heap[r].max > heap[b].max) b = r; if (b === i) break; [heap[b], heap[i]] = [heap[i], heap[b]]; i = b; } } return top; };
  const h0 = size / 2;
  for (let x = x0; x < x1; x += size) for (let y = y0; y < y1; y += size) hpush(cell(x + h0, y + h0, h0));
  // start from the biggest ring's centroid, which is usually close
  const big = rings.reduce((a, b) => (Math.abs(ringArea(b)) > Math.abs(ringArea(a)) ? b : a));
  let best = cell(...centroid(big), 0);
  const bc = cell(x0 + W / 2, y0 + H / 2, 0); if (bc.d > best.d) best = bc;
  let guard = 0;
  while (heap.length && guard++ < 20000) {
    const c = hpop();
    if (c.d > best.d) best = c;
    if (c.max - best.d <= prec) continue;
    const h = c.h / 2;
    hpush(cell(c.x - h, c.y - h, h)); hpush(cell(c.x + h, c.y - h, h)); hpush(cell(c.x - h, c.y + h, h)); hpush(cell(c.x + h, c.y + h, h));
  }
  return [Math.round(best.x), Math.round(best.y)];
}
function centroid(r) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n, f = r[i] * r[j + 1] - r[j] * r[i + 1]; a += f; cx += (r[i] + r[j]) * f; cy += (r[i + 1] + r[j + 1]) * f; }
  if (!a) return [r[0], r[1]];
  return [cx / (3 * a), cy / (3 * a)];
}

// ---------- which territories border each other ----------
// Samples every outline every few pixels; two territories border if enough of their edges run within tol of each other,
// so a single touching corner doesn't count.
export function neighbours(shapes, tol = 8, minHits = 3) {
  const step = Math.max(1, tol / 2), cell = tol, grid = new Map(), pts = [];
  for (const [id, rings] of Object.entries(shapes || {})) {
    for (const r of rings || []) {
      for (let i = 0, n = r.length, j = n - 2; i < n; j = i, i += 2) {
        const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1], len = Math.hypot(bx - ax, by - ay), k = Math.max(1, Math.ceil(len / step));
        for (let s = 0; s < k; s++) {
          const x = ax + ((bx - ax) * s) / k, y = ay + ((by - ay) * s) / k, key = Math.floor(x / cell) + ',' + Math.floor(y / cell);
          const p = { id, x, y }; pts.push(p);
          let g = grid.get(key); if (!g) grid.set(key, (g = [])); g.push(p);
        }
      }
    }
  }
  const hits = new Map(), t2 = tol * tol;
  for (const p of pts) {
    const gx = Math.floor(p.x / cell), gy = Math.floor(p.y / cell), seen = new Set();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const q of grid.get(gx + dx + ',' + (gy + dy)) || []) {
        if (q.id === p.id || seen.has(q.id)) continue;
        if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= t2) { seen.add(q.id); const k = p.id + '|' + q.id; hits.set(k, (hits.get(k) || 0) + 1); }
      }
    }
  }
  const out = {};
  for (const [k, n] of hits) {
    if (n < minHits) continue;
    const [a, b] = k.split('|');
    (out[a] ||= new Set()).add(b); (out[b] ||= new Set()).add(a);
  }
  return Object.fromEntries(Object.entries(out).map(([k, s]) => [k, [...s].sort()]));
}

// SVG path data for a shape
export function pathD(rings) {
  return (rings || []).filter(r => r.length >= 6).map(r => {
    let s = 'M' + r[0] + ' ' + r[1];
    for (let i = 2; i < r.length; i += 2) s += 'L' + r[i] + ' ' + r[i + 1];
    return s + 'Z';
  }).join('');
}
