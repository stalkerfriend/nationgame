// The map: the GM's map image with each territory's outline traced on it, tinted and flagged by whoever
// holds it, plus markers, HQ counters and movement routes. The GM has tools for borders, markers and
// armies; players plot routes for their HQs, which land on their turn sheet.
import * as G from './shared.js';
import * as GEO from './geo.js';

const { num } = G;
const KINDS = [['city', 'City or town'], ['capital', 'Capital'], ['port', 'Port'], ['fort', 'Fort or base'], ['resource', 'Resource'], ['battle', 'Battle'], ['pin', 'Note'], ['label', 'Text only']];
const PROC_MAX = 4096;            // fills run on a copy of the map no bigger than this
const GAPS = [0, 2, 4, 6, 8, 10, 14, 18, 24, 30];
const INK = '#1D2B3A';

export function createMap(X) {
  const { S, api, e, fac, flagImg, opt, toast, render, schedule, isGM, scen } = X;
  const M = S.map = {
    doc: null, armies: [], orders: [], next: false, view: null, fitK: 1,
    mode: 'view', tool: 'fill', sel: null, pending: null, draw: null, target: '', placing: '', route: null,
    layers: { names: true, flags: true, tint: true, hqs: true, marks: true, orders: true, ...JSON.parse(localStorage.getItem('ng:layers') || '{}') },
    px: null, cache: new Map(), auto: null, busy: false, chain: Promise.resolve(),
  };
  const $ = s => document.querySelector(s);
  const vp = () => document.getElementById('mapview');
  const gmEdit = () => isGM() && !S.as;
  const terrs = () => ((gmEdit() && S.D.game.phase === 'processing' ? S.D.terrNext : null) || S.D.territories || []);
  const tById = id => terrs().find(t => t.id === id);
  const colOf = fid => fac(fid)?.color || '';
  const myFid = () => S.D.me.faction;

  // ---------- geometry, cached per outline ----------
  function geom(id) {
    const sh = M.doc?.shapes?.[id]; if (!sh) return null;
    let c = M.cache.get(id);
    if (!c || c.rings !== sh.rings) {
      c = { rings: sh.rings, d: GEO.pathD(sh.rings), bb: GEO.bbox(sh.rings), lp: GEO.labelPoint(sh.rings), area: GEO.shapeArea(sh.rings) };
      M.cache.set(id, c);
    }
    return sh.lp ? { ...c, lp: sh.lp } : c;
  }
  function terrAt(x, y) {
    let best = null, ba = Infinity;
    for (const t of terrs()) {
      const g = geom(t.id); if (!g) continue;
      const [a, b, c, d] = g.bb; if (x < a || x > c || y < b || y > d) continue;
      if (GEO.inShape(x, y, g.rings) && g.area < ba) { best = t.id; ba = g.area; }
    }
    return best;
  }
  function recomputeAdj() {
    const D = M.doc, rings = {};
    for (const [id, sh] of Object.entries(D.shapes || {})) rings[id] = sh.rings;
    M.auto = GEO.neighbours(rings, Math.max(6, Math.round(Math.max(D.w, D.h) / 256)));
    const adj = {}, link = (a, b) => { if (a === b) return; (adj[a] ||= new Set()).add(b); (adj[b] ||= new Set()).add(a); };
    for (const [a, l] of Object.entries(M.auto)) for (const b of l) link(a, b);
    for (const [a, l] of Object.entries(D.extra || {})) for (const b of l) link(a, b);
    D.adj = Object.fromEntries(Object.entries(adj).map(([k, s]) => [k, [...s].sort()]));
  }
  const nbrs = id => M.doc?.adj?.[id] || [];

  // ---------- loading and saving ----------
  async function load() {
    const r = await api('map.get', S.as ? { as: S.as } : {});
    const same = M.doc?.img === r.map.img;
    M.doc = { ...G.emptyMap(), ...r.map }; M.armies = r.armies || []; M.orders = r.orders || []; M.next = !!r.next;
    if (!same) { M.view = null; M.px = null; }
    if (!gmEdit()) M.mode = 'view';
    if (gmEdit() && M.doc.img) recomputeAdj();
    M.pending = null; M.draw = null; M.placing = '';
    if (M.sel?.t && !tById(M.sel.t)) M.sel = null;
  }
  function saveDoc() {
    schedule('map', () => (M.chain = M.chain.then(async () => {
      const r = await api('map.save', { map: M.doc, base: M.doc.v });
      if (r.conflict) { toast('Another GM changed the map at the same time. Reloading it.', true); await load(); render(); return; }
      M.doc.v = r.v;
    })));
  }
  const saveLayers = () => localStorage.setItem('ng:layers', JSON.stringify(M.layers));

  // ---------- pan and zoom ----------
  function apply() {
    const el = document.getElementById('mapinner'); if (!el || !M.view) return;
    el.style.transform = `translate(${M.view.x}px,${M.view.y}px) scale(${M.view.k})`;
    el.style.setProperty('--k', M.view.k); el.style.visibility = 'visible';
    vp()?.classList.toggle('near', M.view.k > M.fitK * 1.7);
  }
  function fit() {
    const v = vp(); if (!v || !M.doc?.w) return;
    const W = v.clientWidth, H = v.clientHeight, k = Math.min(W / M.doc.w, H / M.doc.h);
    M.fitK = k; M.view = { k, x: (W - M.doc.w * k) / 2, y: (H - M.doc.h * k) / 2 }; apply();
  }
  function zoomAt(cx, cy, f) {
    const V = M.view; if (!V) return;
    const k = Math.min(10, Math.max(M.fitK * 0.5, V.k * f));
    V.x = cx - ((cx - V.x) * k) / V.k; V.y = cy - ((cy - V.y) * k) / V.k; V.k = k; apply();
  }
  function toMap(ev) { const r = vp().getBoundingClientRect(), V = M.view; return { x: (ev.clientX - r.left - V.x) / V.k, y: (ev.clientY - r.top - V.y) / V.k }; }
  function mount() {
    const v = vp(); if (!v) return;
    if (!M.view) fit(); else apply();
    if (M.view && !M.fitK) fit();
  }

  // ---------- drawing ----------
  function shade(hex, f) {
    const n = parseInt(String(hex).slice(1), 16); if (Number.isNaN(n)) return INK;
    const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(f > 1 ? v + (255 - v) * (f - 1) : v * f))));
    return '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
  }
  const light = hex => { const n = parseInt(String(hex).slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 160; };
  function counter(h) {
    const c = colOf(h.fid) || '#8A8F94', fg = light(c) ? INK : '#fff', b = String(h.branch || '').toLowerCase();
    const sym = /nav|sea|fleet/.test(b) ? '<path d="M-9 2q4.5-5 9 0t9 0"/><path d="M0-6v6"/>'
      : /air/.test(b) ? '<path d="M-10 2q5-8 10 0q5-8 10 0"/>'
      : '<path d="M-15-10L15 10M-15 10L15-10"/>';
    const own = h.fid === myFid();
    return `<rect x="-15" y="-10" width="30" height="20" rx="1.5" fill="${c}" stroke="${INK}" stroke-width="1.5"/><g fill="none" stroke="${fg}" stroke-width="1.6" stroke-linecap="round">${sym}</g>`
      + `${h.lv ? `<text class="echelon" y="-13">${G.ROMAN(h.lv)}</text>` : ''}${own && h.units ? `<text class="badge" x="18" y="-4">${h.units}</text>` : ''}`
      + `<text class="hqname" y="22">${e(h.name)}</text><title>${e(h.name)}, ${e(fac(h.fid)?.name || '')}${own && h.units ? ` (${h.units} unit${h.units === 1 ? '' : 's'})` : ''}${h.pub ? '. Everyone can see it.' : ''}</title>`;
  }
  function icon(kind) {
    switch (kind) {
      case 'city': return '<circle r="6" class="ic"/><circle r="2.2" class="icd"/>';
      case 'capital': return '<path class="ic" d="M0-9L2.6-2.8L9.2-2.8L3.9 1.3L5.9 7.8L0 4L-5.9 7.8L-3.9 1.3L-9.2-2.8L-2.6-2.8Z"/>';
      case 'port': return '<circle r="7.5" class="ic"/><path class="icl" d="M0-4.5V4.5M-2.8-2.2H2.8M-4.2 1.2Q0 6.5 4.2 1.2"/>';
      case 'fort': return '<path class="ic" d="M-7-6H-3.5V-3H-1.5V-6H1.5V-3H3.5V-6H7V7H-7Z"/>';
      case 'resource': return '<path class="ic" d="M0-8L7 0L0 8L-7 0Z"/>';
      case 'battle': return '<path class="ic" d="M0-9.5L2.3-3.3L8.8-4.7L4.2-0.4L8.3 5.2L1.9 3.5L0 9.8L-1.9 3.5L-8.3 5.2L-4.2-0.4L-8.8-4.7L-2.3-3.3Z"/>';
      case 'label': return '';
      default: return '<path class="ic" d="M0 0C-2-9-7-10.5-7-16A7 7 0 1 1 7-16C7-10.5 2-9 0 0Z"/><circle cy="-16" r="2.4" class="icd"/>';
    }
  }
  function myRoutes() {
    if (gmEdit()) return M.orders;
    const hq = S.cur?.sheet?.draft?.mil?.hq || {};
    return Object.entries(hq).filter(([, o]) => Array.isArray(o?.route) && o.route.length).map(([hid, o]) => ({ fid: S.cur.fid, hq: hid, route: o.route }));
  }

  function svgBody(o = {}) {
    const D = M.doc, L = M.layers, T = terrs(), tint = D.style?.tint ?? 0.35, sel = M.sel || {};
    const hs = Math.max(6, Math.round(D.w / 220));
    const defs = [], terrP = [], over = [], arrows = [], heads = [], labels = [], marks = [], hqs = [], tools = [];
    const hatched = new Set();
    for (const t of T) {
      const g = geom(t.id); if (!g) continue;
      const c = colOf(t.owner);
      terrP.push(`<path class="terr${M.target === t.id ? ' tgt' : ''}" data-t="${e(t.id)}" d="${g.d}" fill="${c || '#fff'}" fill-opacity="${c && L.tint ? tint : 0}" stroke="${c ? shade(c, 0.62) : 'none'}"/>`);
      if (t.status === 'contested' && c) { hatched.add(t.owner); over.push(`<path class="hatch" d="${g.d}" fill="url(#hatch-${e(t.owner)})"/>`); }
      if (t.influence && colOf(t.influence)) over.push(`<path class="infl" d="${g.d}" stroke="${colOf(t.influence)}"/>`);
      if (sel.t === t.id) over.push(`<path class="selring" d="${g.d}"/>`);
      if ((L.names || L.flags) && g.lp) {
        const f = fac(t.owner), flag = L.flags && f ? (f.flag ? `<image href="${e(f.flag)}" x="-13" y="-21" width="26" height="17" preserveAspectRatio="xMidYMid slice"/><rect class="flagedge" x="-13" y="-21" width="26" height="17"/>` : `<rect x="-13" y="-21" width="26" height="17" fill="${c}" class="flagedge"/>`) : '';
        labels.push(`<g class="lbl" data-lbl="${e(t.id)}" transform="translate(${g.lp[0]} ${g.lp[1]})"><g class="ui">${flag}${L.names ? `<text class="tname" y="${flag ? 9 : 4}">${e(t.name)}</text>` : ''}</g></g>`);
      }
    }
    for (const fid of hatched) { const c = shade(colOf(fid), 0.5); defs.push(`<pattern id="hatch-${e(fid)}" width="${hs}" height="${hs}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="${(hs * 0.32).toFixed(1)}" height="${hs}" fill="${c}"/></pattern>`); }
    // routes
    if (L.orders) {
      for (const r of myRoutes()) {
        const h = M.armies.find(x => x.fid === r.fid && x.id === r.hq);
        const from = h?.start ?? h?.loc;
        const pts = [from ? geom(from)?.lp : null, ...r.route.map(t => geom(t)?.lp)].filter(Boolean);
        if (pts.length < 2) continue;
        const c = colOf(r.fid) || INK, P = pts.map(p => p.join(',')).join(' ');
        arrows.push(`<polyline class="route-case" points="${P}"/><polyline class="route" points="${P}" stroke="${c}"/>`);
        const [a, b] = pts.slice(-2), ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
        heads.push(`<g transform="translate(${b[0]} ${b[1]}) rotate(${ang.toFixed(1)})"><path class="ui head" d="M2 0L-13-7L-13 7Z" fill="${c}"/></g>`);
      }
    }
    // markers
    if (L.marks) {
      for (const f of D.features || []) {
        const cls = f.vis === 'gm' ? ' gm' : f.vis === 'some' ? ' some' : '';
        marks.push(`<g class="mk${cls}${sel.f === f.id ? ' on' : ''}" data-mk="${e(f.id)}" transform="translate(${f.x} ${f.y})"><g class="ui">${icon(f.kind)}${f.label ? `<text class="mklabel${f.kind === 'label' ? ' big' : ''}" x="${f.kind === 'label' ? 0 : 11}" y="${f.kind === 'label' ? 5 : 4}">${e(f.label)}</text>` : ''}<title>${e(f.label || KINDS.find(k => k[0] === f.kind)?.[1] || 'Marker')}${f.note ? ': ' + e(f.note.slice(0, 200)) : ''}</title></g></g>`);
      }
    }
    // HQ counters, in rows under each territory's name
    if (L.hqs) {
      const byT = {};
      for (const h of M.armies) if (h.loc && geom(h.loc)) (byT[h.loc] ||= []).push(h);
      for (const [tid, list] of Object.entries(byT)) {
        const lp = geom(tid).lp, top = L.names || L.flags ? 32 : 14;
        const cells = list.map((h, i) => {
          const row = Math.floor(i / 4), inRow = Math.min(4, list.length - row * 4), col = i % 4, dx = (col - (inRow - 1) / 2) * 36, dy = top + row * 38;
          return `<g class="hq${h.fid === myFid() ? ' own' : ''}${sel.h === h.fid + ':' + h.id ? ' on' : ''}${M.placing === h.fid + ':' + h.id ? ' placing' : ''}" data-hq="${e(h.fid + ':' + h.id)}" transform="translate(${dx} ${dy})">${counter(h)}</g>`;
        }).join('');
        hqs.push(`<g transform="translate(${lp[0]} ${lp[1]})"><g class="ui">${cells}</g></g>`);
      }
    }
    if (!o.export) {
      if (M.pending) tools.push(`<path class="pending" d="${GEO.pathD(M.pending.rings)}"/>`);
      if (M.draw?.length) {
        tools.push(`<polyline class="drawline" points="${M.draw.map(p => p.join(',')).join(' ')}"/><line id="drawlive" class="drawline live" x1="${M.draw.at(-1)[0]}" y1="${M.draw.at(-1)[1]}" x2="${M.draw.at(-1)[0]}" y2="${M.draw.at(-1)[1]}"/>`);
        M.draw.forEach((p, i) => tools.push(`<g transform="translate(${p[0]} ${p[1]})"><circle class="ui vtx${i === 0 ? ' first' : ''}" r="${i === 0 ? 6 : 4}"/></g>`));
      }
    }
    return `<defs>${defs.join('')}</defs><g class="l-terr">${terrP.join('')}</g><g class="l-over">${over.join('')}</g><g class="l-route">${arrows.join('')}</g><g class="l-lbl">${labels.join('')}</g><g class="l-mk">${marks.join('')}</g><g class="l-hq">${hqs.join('')}</g><g class="l-head">${heads.join('')}</g><g class="l-tool">${tools.join('')}</g>`;
  }

  // ---------- the page ----------
  function page() {
    const D = M.doc;
    if (!D) return '<div class="paper narrow"><p class="muted">Loading the map…</p></div>';
    if (!D.img) {
      return gmEdit()
        ? `<div class="paper narrow"><h1>The map</h1><p class="prose">Upload your campaign map: a PNG, JPEG or WebP, up to about 6,000 pixels across. Then click inside each region to outline its territory. The site follows the borders drawn on your map, so rivers, roads and mountain symbols inside a region don’t get in the way.</p><p class="prose">Once territories are outlined, they’re tinted in the colour of whoever holds them, with their flag on top, and HQs show up wherever they’re stationed.</p><button class="btn" data-a="mupload">Upload the map</button></div>`
        : '<div class="paper narrow"><h1>The map</h1><p class="hint">Your GM hasn’t put up a map yet.</p></div>';
    }
    const cls = ['mapview', `mode-${gmEdit() ? M.mode : 'view'}`, M.mode === 'borders' ? `tool-${M.tool}` : '', M.route ? 'routing' : '', M.placing ? 'placing' : ''].join(' ');
    return `<div class="mapwrap">
      <div class="${cls}" id="mapview" tabindex="0" aria-label="Map. Drag to move it, scroll to zoom.">
        <div class="mapinner" id="mapinner" style="width:${D.w}px;height:${D.h}px;visibility:hidden">
          <img src="${e(D.img)}" width="${D.w}" height="${D.h}" alt="" draggable="false">
          <svg id="mapsvg" viewBox="0 0 ${D.w} ${D.h}" width="${D.w}" height="${D.h}" xmlns="http://www.w3.org/2000/svg">${svgBody()}</svg>
        </div>
        <div class="mapctl"><button data-a="mzoom" data-v="1.5" aria-label="Zoom in">+</button><button data-a="mzoom" data-v="0.667" aria-label="Zoom out">−</button><button data-a="mfit">Fit</button></div>
        <div class="maphint" id="maphint">${hint()}</div>
      </div>
      <aside class="mappanel">${panel()}</aside></div>`;
  }
  function hint() {
    if (M.busy) return 'Working…';
    if (M.route) return 'Click territories in the order the HQ moves through them. Esc when done.';
    if (M.placing) return 'Click the territory to put this HQ in. Esc to cancel.';
    if (!gmEdit()) return 'Drag to move, scroll to zoom. Click a territory, marker or HQ for details.';
    if (M.mode === 'borders') {
      if (M.pending) return 'Check the blue outline, then create or assign it on the right.';
      return { fill: 'Click inside a region to outline it. Click an outlined territory to select it.', draw: 'Click to place points; click the first point (or press Enter) to close. Backspace removes a point, Esc cancels.', pick: 'Click a line to make fills stop at its colour. Zoom in to hit thin lines.', label: 'Drag a flag or name to move it.' }[M.tool];
    }
    if (M.mode === 'marks') return 'Click the map to add a marker. Drag a marker to move it.';
    if (M.mode === 'armies') return 'Drag an HQ to another territory to move it. Click one for details.';
    return 'Drag to move, scroll to zoom. Click a territory, marker or HQ for details.';
  }
  const setHint = () => { const h = $('#maphint'); if (h) h.textContent = hint(); };

  function panel() {
    const gm = gmEdit();
    const modes = gm ? `<div class="subtabs">${[['view', 'View'], ['borders', 'Borders'], ['marks', 'Markers'], ['armies', 'Armies']].map(([k, l]) => `<button data-a="mmode" data-v="${k}"${M.mode === k ? ' aria-current="true"' : ''}>${l}</button>`).join('')}</div>` : '';
    const nextNote = gm && M.next ? '<div class="gm-only"><span class="gml">Next turn</span>You’re seeing territories and HQs as they’ll be after you release this turn. Players still see this turn’s map.</div>' : '';
    let body = '';
    if (gm && M.mode === 'borders') body = bordersPanel();
    else if (gm && M.mode === 'marks') body = marksPanel();
    else if (gm && M.mode === 'armies') body = armiesPanel();
    else body = viewPanel();
    return `<div class="paper mp">${modes}<span id="savestate" class="savestate"></span>${nextNote}${body}</div>`;
  }

  // what's selected, for the view panel
  function selCard() {
    const s = M.sel || {};
    if (s.t) return terrCard(s.t);
    if (s.f) { const f = (M.doc.features || []).find(x => x.id === s.f); if (f) return `<div class="mcard"><h3>${e(f.label || KINDS.find(k => k[0] === f.kind)?.[1] || 'Marker')}</h3>${f.note ? `<div class="prose small">${G.md(f.note)}</div>` : ''}${f.vis !== 'all' && gmEdit() ? `<p class="note">${f.vis === 'gm' ? 'Only the GM sees this.' : 'Seen by: ' + e((f.who || []).map(id => fac(id)?.name).filter(Boolean).join(', '))}</p>` : ''}</div>`; }
    if (s.h) return hqCard(s.h);
    return '';
  }
  function terrCard(tid) {
    const t = tById(tid); if (!t) return '';
    const f = fac(t.owner), here = M.armies.filter(h => h.loc === tid), g = geom(tid);
    const marks = g ? (M.doc.features || []).filter(m => GEO.inShape(m.x, m.y, g.rings) && m.label) : [];
    const nb = nbrs(tid).map(id => tById(id)?.name).filter(Boolean);
    return `<div class="mcard"><h3>${e(t.name)}</h3>
      <p class="small">${t.kind === 'sea' ? 'Sea zone' : `Population ${num(t.pop)}${t.kind === 'city' ? ', a city' : ''}`}</p>
      <p>${f ? `${flagImg(f)} ${e(f.name)}` : '<span class="muted">Held by nobody</span>'}${t.status && t.status !== 'controlled' ? ` <span class="chip">${e(t.status)}</span>` : ''}</p>
      ${t.influence ? `<p class="small">Influenced by ${e(fac(t.influence)?.name || '?')}</p>` : ''}
      ${t.features ? `<p class="small">${e(t.features)}</p>` : ''}
      ${(t.disr || []).length ? `<p class="small neg">${t.disr.map(e).join('<br>')}</p>` : ''}
      ${here.length ? `<h4>HQs here</h4><ul class="small">${here.map(h => `<li>${e(fac(h.fid)?.name || '?')}: ${e(h.name)}</li>`).join('')}</ul>` : ''}
      ${marks.length ? `<h4>On the map</h4><ul class="small">${marks.map(m => `<li>${e(m.label)}</li>`).join('')}</ul>` : ''}
      ${nb.length ? `<p class="small"><b>Borders</b> ${e(nb.join(', '))}</p>` : ''}
      ${gmEdit() && t.gm ? `<div class="gm-only"><span class="gml">GM notes</span>${e(t.gm)}</div>` : ''}</div>`;
  }
  function hqCard(key) {
    const [fid, hid] = key.split(':'), h = M.armies.find(x => x.fid === fid && x.id === hid); if (!h) return '';
    const own = fid === myFid() && !gmEdit();
    return `<div class="mcard"><h3>${e(h.name)}</h3><p>${flagImg(fac(fid))} ${e(fac(fid)?.name || '?')}</p>
      <p class="small">${h.loc ? `At ${e(tById(h.loc)?.name || h.locText)}` : `Not on the map${h.locText ? ` (“${e(h.locText)}”)` : ''}`}${h.lv ? `. Level ${G.ROMAN(h.lv)}` : ''}${h.units != null ? `. ${h.units} unit${h.units === 1 ? '' : 's'}` : ''}.</p>
      ${own ? routeBox(hid) : ''}</div>`;
  }
  function routeBox(hid) {
    const o = S.cur?.sheet?.draft?.mil?.hq?.[hid] || {}, route = o.route || [], ro = !S.cur || S.cur.ro;
    const h = M.armies.find(x => x.fid === myFid() && x.id === hid), c = G.checkRoute(route, h?.loc, M.doc.adj, scen().rules.moveRange);
    const names = route.map(t => tById(t)?.name || '?');
    const warn = [...c.broken.map(i => `${i ? names[i - 1] : tById(h?.loc)?.name || 'Its position'} and ${names[i]} don’t share a border.`), c.tooFar ? `That’s ${c.steps} moves; the rules allow ${scen().rules.moveRange}.` : ''].filter(Boolean);
    const plotting = M.route?.hq === hid;
    return `<div class="routebox"><h4>Movement orders</h4>
      ${route.length ? `<p class="small">${e([tById(h?.loc)?.name || 'Here', ...names].join(' → '))}</p>` : '<p class="small muted">No route plotted.</p>'}
      ${warn.map(w => `<p class="small warn">${e(w)}</p>`).join('')}
      ${ro ? '<p class="note">Your sheet is locked, so routes can’t change now.</p>' : plotting
        ? `<p class="note">Click territories on the map in order.</p><div class="row"><button class="btn sm" data-a="mrdone">Done</button><button class="btn q sm" data-a="mrundo"${route.length ? '' : ' disabled'}>Undo last</button><button class="btn q sm" data-a="mrclear"${route.length ? '' : ' disabled'}>Clear</button></div>`
        : `<div class="row"><button class="btn sm" data-a="mroute" data-v="${e(hid)}">${route.length ? 'Change route' : 'Plot a route'}</button>${route.length ? '<button class="btn q sm" data-a="mrclear" data-v="' + e(hid) + '">Clear</button>' : ''}</div>`}
      <p class="note">The route goes on your turn sheet with this HQ’s orders. Write anything else the GM should know there.</p></div>`;
  }
  function legend() {
    const held = {};
    for (const t of terrs()) if (t.owner && geom(t.id)) held[t.owner] = (held[t.owner] || 0) + 1;
    const rows = Object.entries(held).sort((a, b) => b[1] - a[1]).map(([fid, n]) => `<li>${flagImg(fac(fid))}<span>${e(fac(fid)?.name || '?')}</span><span class="muted">${n}</span></li>`).join('');
    const L = M.layers, cb = (k, l) => `<label class="cb"><input type="checkbox" data-mf="l.${k}"${L[k] ? ' checked' : ''}> ${l}</label>`;
    return `${rows ? `<ul class="legend">${rows}</ul><p class="note">Hatched: contested. Dashed edge: influenced by another nation.</p>` : ''}
      <h4>Show</h4><div class="layers">${cb('tint', 'Colours')}${cb('flags', 'Flags')}${cb('names', 'Names')}${cb('hqs', 'HQs')}${cb('marks', 'Markers')}${cb('orders', 'Routes')}</div>`;
  }
  function viewPanel() {
    const mine = gmEdit() ? [] : M.armies.filter(h => h.fid === myFid());
    const unplaced = M.armies.filter(h => !h.loc && h.fid === myFid());
    return `${selCard()}
      ${mine.length ? `<h3>Your HQs</h3><ul class="hqlist">${mine.map(h => { const r = S.cur?.sheet?.draft?.mil?.hq?.[h.id]?.route || []; return `<li><button class="linkish" data-a="msel" data-v="h:${e(h.fid + ':' + h.id)}">${e(h.name)}</button> <span class="small muted">${h.loc ? e(tById(h.loc)?.name || '') : 'not on the map'}${r.length ? ` → ${e(tById(r.at(-1))?.name || '?')}` : ''}</span></li>`; }).join('')}</ul>${unplaced.length ? `<p class="note">An HQ whose location doesn’t match a territory’s name isn’t shown. Ask your GM to place it.</p>` : ''}` : ''}
      ${legend()}
      <p><button class="btn q sm" data-a="mpng">Download a picture of this map</button></p>`;
  }

  function bordersPanel() {
    const D = M.doc, T = terrs(), done = T.filter(t => geom(t.id)).length, P = D.pick || {};
    const orphans = Object.keys(D.shapes || {}).filter(id => !tById(id));
    const borders = P.borders?.length ? P.borders : [[0, 0, 0, 1]];
    const tools = [['fill', 'Fill a region'], ['draw', 'Trace by hand'], ['label', 'Move labels']].map(([k, l]) => `<button class="btn ${M.tool === k ? '' : 'q'} sm" data-a="mtool" data-v="${k}">${l}</button>`).join('');
    let top = '';
    if (M.pending) {
      const free = T.filter(t => !geom(t.id)), rest = T.filter(t => geom(t.id));
      top = `<div class="mcard pend"><h3>New outline</h3><p class="small">It’s outlined in blue on the map. If it covers too much, discard it and raise “Seal gaps”, or trace it by hand.</p>
        <h4>Make it a new territory</h4>
        <div class="fgrid two"><label>Name<input id="nt-name" autocomplete="off"></label><label>Population<input id="nt-pop" type="number" value="1" min="0"></label>
        <label>Kind<select id="nt-kind">${opt('land', 'land', 'land')}${opt('city', 'city', '')}${opt('sea', 'sea', '')}</select></label>
        <label>Held by<select id="nt-owner">${opt('', '—', '')}${S.D.factions.map(f => opt(f.id, f.name, '')).join('')}</select></label></div>
        <button class="btn sm" data-a="mnewterr">Create territory</button>
        ${T.length ? `<h4>Or add it to a territory</h4><div class="row"><select id="nt-to">${free.length ? `<optgroup label="Not outlined yet">${free.map(t => opt(t.id, t.name, '')).join('')}</optgroup>` : ''}${rest.length ? `<optgroup label="Add another part (an island)">${rest.map(t => opt(t.id, t.name, '')).join('')}</optgroup>` : ''}</select><button class="btn q sm" data-a="maddto">Add</button></div>` : ''}
        <p><button class="btn q sm" data-a="mdiscard">Discard</button></p></div>`;
    } else if (M.sel?.t && geom(M.sel.t)) {
      const t = tById(M.sel.t), auto = new Set(M.auto?.[t.id] || []), extra = D.extra?.[t.id] || [];
      const nb = nbrs(t.id);
      top = `<div class="mcard"><h3>${e(t.name)}</h3><p class="small">Outline in ${D.shapes[t.id].rings.length} part${D.shapes[t.id].rings.length === 1 ? '' : 's'}. <button class="linkish" data-a="mrmshape">Remove outline</button>${D.shapes[t.id].lp ? ' · <button class="linkish" data-a="mlblreset">Put the label back</button>' : ''}</p>
        <h4>Borders</h4><p class="small">${nb.length ? nb.map(id => `${e(tById(id)?.name || '?')}${extra.includes(id) || !auto.has(id) ? ` <button class="x" data-a="madjrm" data-v="${e(id)}" aria-label="Remove this border">×</button>` : ''}`).join(', ') : 'None found.'}</p>
        <p class="note">Worked out from the outlines. Add links across water or mountain passes here; fog of war and route checks use them.</p>
        <label class="small">Also borders <select data-mf="adj.add">${opt('', 'choose…', '')}${T.filter(x => x.id !== t.id && !nb.includes(x.id)).map(x => opt(x.id, x.name, '')).join('')}</select></label></div>`;
    }
    const nextOpts = `${opt('', 'a new territory (you name it)', M.target)}${T.map(t => opt(t.id, `${t.name}${geom(t.id) ? ' (outlined)' : ''}`, M.target)).join('')}`;
    return `${top}
      <h3>Outlines</h3><p class="small"><b>${done}</b> of ${T.length} territories outlined.</p>
      <div class="row wrap">${tools}${M.last && D.shapes ? `<button class="btn q sm" data-a="mundo">Undo last outline</button>` : ''}</div>
      ${M.tool === 'fill' || M.tool === 'draw' ? `<label class="small">Next outline goes to <select data-mf="target">${nextOpts}</select></label><p class="note">Pick a territory here, and each new outline goes straight to it, moving on to the next one without an outline.</p>` : ''}
      ${M.tool === 'fill' || M.tool === 'pick' ? `<h4>Fill settings</h4>
        <p class="small">Stop at lines of these colours:</p>
        <div class="swatches">${borders.map((c, i) => `<span class="sw"><label><input type="checkbox" data-mf="p.on:${i}"${c[3] !== 0 ? ' checked' : ''}><i style="background:rgb(${c[0]},${c[1]},${c[2]})"></i></label>${i ? `<button class="x" data-a="mswrm" data-i="${i}" aria-label="Remove colour">×</button>` : ''}</span>`).join('')}
        <button class="btn q sm${M.tool === 'pick' ? ' on' : ''}" data-a="mtool" data-v="pick">Pick a colour from the map</button></div>
        <p class="note">Rivers and roads usually run through territories, so leave their colours off. Tick a river’s colour for fills where the river is the border.</p>
        <div class="fgrid two"><label class="small">Line colour tolerance <input type="range" min="30" max="200" step="5" data-mf="p.tol" value="${num(P.tol) || 100}"></label>
        <label class="small">Seal gaps up to <select data-mf="p.gap">${opt('', 'automatic', P.gap ?? '')}${GAPS.map(g => opt(g, g ? `${g} px` : 'none', P.gap ?? '')).join('')}</select></label>
        <label class="small">Borders are <select data-mf="p.mode">${opt('lines', 'drawn lines', P.mode || 'lines')}${opt('color', 'colour changes', P.mode)}</select></label></div>` : ''}
      ${orphans.length ? `<p class="small warn">${orphans.length} outline${orphans.length === 1 ? '' : 's'} belong${orphans.length === 1 ? 's' : ''} to territories that no longer exist. <button class="linkish" data-a="morphans">Remove</button></p>` : ''}
      <h4>Look</h4><label class="small">Colour strength <input type="range" min="0" max="0.8" step="0.05" data-mf="s.tint" value="${D.style?.tint ?? 0.35}"></label>
      <details class="small"><summary>The map image</summary><p class="note">${D.w} × ${D.h} pixels. A replacement with the same shape keeps every outline and marker in place.</p><button class="btn q sm" data-a="mupload">Replace the map image</button></details>`;
  }

  function marksPanel() {
    const D = M.doc, f = (D.features || []).find(x => x.id === M.sel?.f);
    const counts = { all: 0, gm: 0, some: 0 }; for (const x of D.features || []) counts[x.vis]++;
    let ed = '<p class="hint">Click anywhere on the map to add a marker: a city, a port, a battle, a secret base, or just a note. Each one can be public, GM-only, or seen only by the nations you choose.</p>';
    if (f) {
      const proc = S.D.game.phase === 'processing';
      ed = `<div class="mcard"><h3>Marker</h3>
        <div class="fgrid two"><label>Kind<select data-mf="f.kind">${KINDS.map(([k, l]) => opt(k, l, f.kind)).join('')}</select></label><label>Label<input data-mf="f.label" value="${e(f.label)}" autocomplete="off"></label></div>
        <label>Note<textarea data-mf="f.note" rows="3">${e(f.note)}</textarea></label>
        <h4>Who sees it</h4><div class="radios">${[['all', 'Everyone'], ['gm', 'Only the GM'], ['some', 'Some nations']].map(([k, l]) => `<label class="cb"><input type="radio" name="fvis" data-mf="f.vis" value="${k}"${f.vis === k ? ' checked' : ''}> ${l}</label>`).join('')}</div>
        ${f.vis === 'some' ? `<div class="radios">${S.D.factions.filter(x => !x.npc).map(x => `<label class="cb"><input type="checkbox" data-mf="f.who:${e(x.id)}"${(f.who || []).includes(x.id) ? ' checked' : ''}> ${e(x.name)}</label>`).join('')}</div>` : ''}
        ${proc || f.from ? `<label class="cb small"><input type="checkbox" data-mf="f.from"${f.from ? ' checked' : ''}> Players see it from Turn ${f.from || S.D.game.turn + 1}, when you release this turn</label>` : ''}
        <p><button class="btn q sm" data-a="mmkdel">Delete marker</button></p></div>`;
    }
    return `${ed}<p class="small">${(D.features || []).length} markers: ${counts.all} public, ${counts.gm} GM-only, ${counts.some} for chosen nations.</p>${legend()}`;
  }

  function armiesPanel() {
    const rules = scen().rules, fog = { none: 'everyone sees every HQ', near: 'nations see HQs in or next to their own land, or next to their own HQs', gm: 'nations see only their own HQs, and any you reveal' }[rules.fog || 'near'];
    const sel = M.sel?.h ? M.armies.find(h => h.fid + ':' + h.id === M.sel.h) : null;
    const routes = M.orders.length;
    let card = '';
    if (sel) {
      card = `<div class="mcard"><h3>${e(sel.name)}</h3><p>${flagImg(fac(sel.fid))} ${e(fac(sel.fid)?.name || '?')}</p>
        <p class="small">${sel.loc ? `At ${e(tById(sel.loc)?.name || '?')}` : `Not on the map${sel.locText ? ` (its location reads “${e(sel.locText)}”)` : ''}`}. ${sel.units} unit${sel.units === 1 ? '' : 's'}${sel.lv ? `, level ${G.ROMAN(sel.lv)}` : ''}.</p>
        <div class="row"><button class="btn sm" data-a="mplace" data-v="${e(sel.fid + ':' + sel.id)}">Put it somewhere</button>${sel.loc ? `<button class="btn q sm" data-a="munplace" data-v="${e(sel.fid + ':' + sel.id)}">Take it off the map</button>` : ''}</div>
        <label class="cb small"><input type="checkbox" data-mf="h.pub:${e(sel.fid + ':' + sel.id)}"${sel.pub ? ' checked' : ''}> Everyone can see it, whatever the fog of war</label></div>`;
    }
    const groups = S.D.factions.map(f => {
      const list = M.armies.filter(h => h.fid === f.id); if (!list.length) return '';
      return `<h4>${flagImg(f)} ${e(f.name)}</h4><ul class="hqlist">${list.map(h => `<li${h.loc ? '' : ' class="off"'}><button class="linkish" data-a="msel" data-v="h:${e(h.fid + ':' + h.id)}">${e(h.name)}</button> <span class="small muted">${h.loc ? e(tById(h.loc)?.name || '') : 'not on the map'}</span>${h.pub ? ' <span class="chip">public</span>' : ''}</li>`).join('')}</ul>`;
    }).join('');
    return `${card}
      ${M.next ? `<div class="mcard"><h3>Plotted routes</h3><p class="small">${routes ? `${routes} HQ${routes === 1 ? ' has' : 's have'} a route plotted. Moving them all puts each one at the end of its route; then drag any that were stopped back where they belong.` : 'No routes were plotted this turn.'}</p>${routes ? '<button class="btn sm" data-a="mmoves">Move them all</button>' : ''}<p class="note">You can also move them one at a time from the To do list.</p></div>`
        : routes ? `<p class="small">${routes} route${routes === 1 ? '' : 's'} plotted so far. You can move the HQs while processing the turn.</p>` : ''}
      <p class="note">Fog of war: ${fog}. Change it in Rules and scenario.</p>
      ${groups || '<p class="muted">No nation has an HQ yet.</p>'}`;
  }

  // ---------- doing things ----------
  async function pixels() {
    const D = M.doc;
    if (M.px?.src === D.img) return M.px;
    const img = new Image(); img.src = D.img; await img.decode();
    const nw = img.naturalWidth, nh = img.naturalHeight, ps = Math.min(1, PROC_MAX / Math.max(nw, nh)) * (D.w / nw);
    const w = Math.round(D.w * ps), h = Math.round(D.h * ps);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h);
    M.px = { src: D.img, ps, data: ctx.getImageData(0, 0, w, h) };
    return M.px;
  }
  async function fillAt(p) {
    if (M.busy) return;
    M.busy = true; setHint();
    try {
      const px = await pixels(), P = M.doc.pick || {};
      const borders = (P.borders?.length ? P.borders : [[0, 0, 0, 1]]).filter(c => c[3] !== 0).map(c => [c[0], c[1], c[2], c[4] || 0]);
      if (!borders.length && P.mode !== 'color') { toast('Tick at least one border colour.', true); return; }
      const r = GEO.fillRegion(px.data, p.x * px.ps, p.y * px.ps, { mode: P.mode, borders, tol: num(P.tol) || 100, ...(P.gap != null ? { gap: P.gap } : {}), eps: Math.max(0.8, 1 * px.ps) });
      if (r.error) { toast(r.error, true); return; }
      offer(r.rings.map(ring => ring.map(v => Math.round(v / px.ps))));
    } catch (err) { toast(err.message, true); }
    finally { M.busy = false; setHint(); }
  }
  function offer(rings) {
    if (!rings.length) return;
    if (M.target && tById(M.target)) return assign(M.target, rings);
    M.pending = { rings }; M.sel = null; render();
    setTimeout(() => document.getElementById('nt-name')?.focus(), 30);
  }
  function assign(tid, rings) {
    const D = M.doc, sh = D.shapes[tid];
    M.last = { tid, prev: sh ? G.clone(sh) : null, target: M.target };
    D.shapes[tid] = { rings: sh ? [...sh.rings, ...rings] : rings, ...(sh?.lp ? { lp: sh.lp } : {}) };
    M.pending = null; recomputeAdj(); saveDoc();
    if (M.target === tid) { const T = terrs(), i = T.findIndex(t => t.id === tid); M.target = (T.slice(i + 1).find(t => !geom(t.id)) || T.find(t => !geom(t.id)))?.id || ''; }
    M.sel = { t: tid }; render();
    // much bigger than the rest usually means the fill spilled through a border
    const areas = Object.keys(D.shapes).filter(id => id !== tid && tById(id) && tById(id).kind !== 'sea').map(id => geom(id).area);
    const big = tById(tid)?.kind !== 'sea' && areas.length >= 5 && geom(tid).area > 2 * Math.max(...areas);
    if (big) toast(`${tById(tid)?.name} came out much bigger than the other territories. If it spilled into a neighbour, press Undo, then tick the colour of the line it crossed (often a river) or raise “Seal gaps”.`, true);
    else toast(`Outlined ${tById(tid)?.name || 'the territory'}.${M.target ? ` Next: ${tById(M.target)?.name}.` : ''}`);
  }
  function snap(p) {
    // snaps a traced point onto a nearby corner of another outline, so neighbours share their border
    const r = 9 / M.view.k; let best = null, bd = r * r;
    for (const t of terrs()) {
      const g = geom(t.id); if (!g) continue;
      const [a, b, c, d] = g.bb; if (p.x < a - r || p.x > c + r || p.y < b - r || p.y > d + r) continue;
      for (const ring of g.rings) for (let i = 0; i < ring.length; i += 2) { const dd = (ring[i] - p.x) ** 2 + (ring[i + 1] - p.y) ** 2; if (dd < bd) { bd = dd; best = [ring[i], ring[i + 1]]; } }
    }
    return best || [Math.round(p.x), Math.round(p.y)];
  }
  function drawClick(p) {
    M.draw ||= [];
    if (M.draw.length >= 3) { const [fx, fy] = M.draw[0]; if ((fx - p.x) ** 2 + (fy - p.y) ** 2 <= (10 / M.view.k) ** 2) return closeDraw(); }
    M.draw.push(snap(p)); redraw();
  }
  function closeDraw() {
    if (!M.draw || M.draw.length < 3) { M.draw = null; redraw(); return; }
    const ring = M.draw.flat(); M.draw = null; offer([ring]);
  }
  async function pickAt(p) {
    // The exact pixel clicked (the hint shows it live, so zoom in and aim). Its tolerance comes from how different
    // it is from what's around it: half way to the nearby colour furthest from it, so the land beside a river isn't caught.
    const px = await pixels(), W = px.data.width, H = px.data.height, d = px.data.data;
    const cx = Math.floor(p.x * px.ps), cy = Math.floor(p.y * px.ps);
    if (cx < 0 || cy < 0 || cx >= W || cy >= H) return;
    const ci = (cy * W + cx) * 4, rgb = [d[ci], d[ci + 1], d[ci + 2]], r = Math.max(8, Math.round(20 * px.ps));
    const near = [], dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) { if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue; const i = (y * W + x) * 4; near.push([d[i], d[i + 1], d[i + 2]]); }
    let A = rgb, B = near.reduce((m, q) => (dist(q, rgb) > dist(m, rgb) ? q : m), rgb);
    for (let it = 0; it < 8; it++) {
      const ga = [], gb = []; for (const q of near) (dist(q, A) <= dist(q, B) ? ga : gb).push(q);
      if (!ga.length || !gb.length) break;
      A = [0, 1, 2].map(k => ga.reduce((s, q) => s + q[k], 0) / ga.length); B = [0, 1, 2].map(k => gb.reduce((s, q) => s + q[k], 0) / gb.length);
    }
    const far = Math.sqrt(Math.max(dist(rgb, A), dist(rgb, B)));
    if (far < 30) { toast('That colour is much like everything around it. Zoom in and click right on the line.', true); return; }
    const c = [...rgb, 1, Math.max(20, Math.min(num(M.doc.pick?.tol) || 100, Math.round(far * 0.5)))], P = (M.doc.pick ||= { borders: [[0, 0, 0, 1]], tol: 100, gap: null, mode: 'lines' });
    if (!P.borders?.length) P.borders = [[0, 0, 0, 1]];
    if (P.borders.some(b => (b[0] - c[0]) ** 2 + (b[1] - c[1]) ** 2 + (b[2] - c[2]) ** 2 < 900)) toast('That colour is already on the list.');
    else { P.borders.push(c); toast('Fills now stop at that colour too. Untick it where it isn’t a border.'); }
    M.tool = 'fill'; saveDoc(); render();
  }
  async function newTerr() {
    const name = $('#nt-name')?.value.trim(); if (!name) { toast('Give the territory a name first.', true); return; }
    const t = { id: G.rid('t'), name, kind: $('#nt-kind').value, pop: Number($('#nt-pop').value) || 0, owner: $('#nt-owner').value, status: $('#nt-owner').value ? 'controlled' : '', influence: '', features: '', notes: '', gm: '', disr: [] };
    const next = S.D.game.phase === 'processing', list = G.clone(terrs()); list.push(t);
    await api('territories.save', { list });
    if (next) S.D.terrNext = list; else S.D.territories = list;
    S.terr = null;
    assign(t.id, M.pending.rings);
  }
  function redraw() {
    const svg = document.getElementById('mapsvg'); if (svg) svg.innerHTML = svgBody();
    setHint();
  }
  async function placeHQ(key, tid) {
    const [fid, hid] = key.split(':');
    const r = await api('map.hq', { fid, hq: hid, loc: tid || '' });
    const h = M.armies.find(x => x.fid === fid && x.id === hid);
    if (h) { h.loc = tid || ''; h.locText = r.loc; }
    M.placing = ''; M.sel = { h: key }; render();
    toast(tid ? `${h?.name || 'HQ'} is now at ${tById(tid)?.name}.` : `${h?.name || 'HQ'} is off the map.`);
  }
  function setRoute(hid, route) {
    const d = S.cur.sheet.draft; d.mil ||= {}; d.mil.hq ||= {};
    d.mil.hq[hid] = { ...(d.mil.hq[hid] || {}), route };
    schedule('d:mil', () => X.saveSection('mil'));
  }

  // ---------- a picture to keep or post ----------
  async function toDataURL(url) {
    const b = await (await fetch(url)).blob();
    return new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
  }
  async function exportPng() {
    const D = M.doc; toast('Drawing the picture…');
    try {
      let body = svgBody({ export: true });
      const urls = [...new Set([...body.matchAll(/href="([^"]+)"/g)].map(m => m[1]))];
      for (const u of urls) { try { body = body.split(`href="${u}"`).join(`href="${await toDataURL(u.replaceAll('&amp;', '&'))}"`); } catch {} }
      const css = [...document.styleSheets].flatMap(s => { try { return [...s.cssRules].map(r => r.cssText); } catch { return []; } }).filter(t => /#mapsvg|\.mapinner/.test(t)).join('\n');
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" id="mapsvg" viewBox="0 0 ${D.w} ${D.h}" width="${D.w}" height="${D.h}" style="--k:${Math.min(1, 1400 / Math.max(D.w, D.h)).toFixed(3)}"><style>${css.replace(/\.mapinner\s*/g, '')}</style>${body}</svg>`;
      const over = new Image(); over.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); await over.decode();
      const base = new Image(); base.src = D.img; await base.decode();
      const c = document.createElement('canvas'); c.width = D.w; c.height = D.h;
      const ctx = c.getContext('2d'); ctx.drawImage(base, 0, 0, D.w, D.h); ctx.drawImage(over, 0, 0, D.w, D.h);
      const blob = await new Promise(res => c.toBlob(res, 'image/png'));
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      const who = gmEdit() ? '' : ` - ${fac(myFid())?.name || ''}`;
      a.download = `${S.D.game.name} - Map${who} - Turn ${S.D.game.turn || 0}.png`.replace(/[^\p{L}\p{N} ._-]+/gu, ''); a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (err) { toast('Couldn’t draw the picture: ' + err.message, true); }
  }

  // ---------- uploading the map image ----------
  function pickFile() {
    return new Promise(res => { const inp = document.getElementById('filepick'); inp.value = ''; inp.onchange = () => res(inp.files[0] || null); inp.click(); });
  }
  async function upload() {
    const file = await pickFile(); if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      let s = Math.min(1, 6000 / Math.max(bmp.width, bmp.height)), blob, c;
      for (let tries = 0; tries < 6; tries++) {
        c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        blob = await new Promise(res => c.toBlob(res, 'image/webp', 0.9));
        if (!blob || blob.type !== 'image/webp') blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
        if (blob.size < 18e6) break;
        s *= 0.8;
      }
      const b64 = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
      const size = 1_800_000, n = Math.ceil(b64.length / size);
      let id = '', url = '';
      for (let i = 0; i < n; i++) {
        toast(n > 1 ? `Uploading the map: part ${i + 1} of ${n}…` : 'Uploading the map…');
        const r = await api('img.part', { id, i, n, type: blob.type, data: b64.slice(i * size, (i + 1) * size) });
        id = r.id; url = r.url || url;
      }
      const D = M.doc, w = c.width, h = c.height;
      if (D.img && D.w && D.h) {   // a replacement: keep everything where it was
        const fx = w / D.w, fy = h / D.h;
        for (const sh of Object.values(D.shapes || {})) { sh.rings = sh.rings.map(r => r.map((v, j) => Math.round(v * (j % 2 ? fy : fx)))); if (sh.lp) sh.lp = [Math.round(sh.lp[0] * fx), Math.round(sh.lp[1] * fy)]; }
        for (const f of D.features || []) { f.x = Math.round(f.x * fx); f.y = Math.round(f.y * fy); }
      }
      Object.assign(D, { img: url, w, h }); M.view = null; M.px = null; M.cache.clear(); recomputeAdj();
      await (M.chain = M.chain.then(async () => { const r = await api('map.save', { map: D, base: D.v }); if (r.v) D.v = r.v; }));
      if (gmEdit()) { M.mode = 'borders'; M.tool = 'fill'; M.target = terrs().find(t => !geom(t.id))?.id || ''; }
      render(); toast('Map uploaded. Now click inside a region to outline it.');
    } catch (err) { toast(err.message, true); }
  }

  // ---------- events ----------
  let drag = null;
  document.addEventListener('pointerdown', ev => {
    const v = ev.target.closest?.('#mapview'); if (!v || ev.button !== 0 || ev.target.closest('.mapctl') || !M.view) return;
    const gm = gmEdit();
    const mk = ev.target.closest('[data-mk]'), hq = ev.target.closest('[data-hq]'), lbl = ev.target.closest('[data-lbl]');
    drag = { sx: ev.clientX, sy: ev.clientY, x0: M.view.x, y0: M.view.y, moved: false, target: ev.target, kind: 'pan' };
    if (gm && M.mode === 'marks' && mk) Object.assign(drag, { kind: 'mk', id: mk.dataset.mk, el: mk });
    else if (gm && M.mode === 'armies' && hq) Object.assign(drag, { kind: 'hq', key: hq.dataset.hq, el: hq });
    else if (gm && M.mode === 'borders' && M.tool === 'label' && lbl) Object.assign(drag, { kind: 'lbl', id: lbl.dataset.lbl, el: lbl });
    v.setPointerCapture(ev.pointerId); v.classList.add('grabbing');
  });
  document.addEventListener('pointermove', ev => {
    if (!drag) {
      if (M.draw?.length && ev.target.closest?.('#mapview') && M.view) { const l = document.getElementById('drawlive'); if (l) { const p = toMap(ev); l.setAttribute('x2', p.x); l.setAttribute('y2', p.y); } }
      if (M.mode === 'borders' && M.tool === 'pick' && M.px?.src === M.doc?.img && ev.target.closest?.('#mapview') && M.view) {
        const p = toMap(ev), x = Math.floor(p.x * M.px.ps), y = Math.floor(p.y * M.px.ps), W = M.px.data.width, h = $('#maphint');
        if (h && x >= 0 && y >= 0 && x < W && y < M.px.data.height) { const i = (y * W + x) * 4, c = M.px.data.data; h.innerHTML = `Click a line to make fills stop at its colour. Under the pointer: <i class="swlive" style="background:rgb(${c[i]},${c[i + 1]},${c[i + 2]})"></i>`; }
      }
      return;
    }
    const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) > 4) {
      drag.moved = true;
      if (drag.kind === 'hq') { drag.ghost = drag.el.cloneNode(true); drag.ghost.classList.add('ghost'); const w = document.createElementNS('http://www.w3.org/2000/svg', 'g'); w.innerHTML = '<g class="ui"></g>'; w.firstChild.appendChild(drag.ghost); drag.ghost.setAttribute('transform', ''); document.querySelector('#mapsvg .l-head').appendChild(w); drag.gw = w; drag.el.style.opacity = 0.35; }
    }
    if (!drag.moved) return;
    const p = toMap(ev);
    if (drag.kind === 'pan') { M.view.x = drag.x0 + dx; M.view.y = drag.y0 + dy; apply(); }
    else if (drag.kind === 'mk' || drag.kind === 'lbl') drag.el.setAttribute('transform', `translate(${Math.round(p.x)} ${Math.round(p.y)})`);
    else if (drag.kind === 'hq') { drag.gw.setAttribute('transform', `translate(${p.x} ${p.y})`); const t = terrAt(p.x, p.y); document.querySelectorAll('#mapsvg .terr.drop').forEach(x => x.classList.remove('drop')); if (t) document.querySelector(`#mapsvg .terr[data-t="${CSS.escape(t)}"]`)?.classList.add('drop'); }
  });
  document.addEventListener('pointerup', async ev => {
    if (!drag) return;
    const d = drag; drag = null; vp()?.classList.remove('grabbing');
    const p = M.view ? toMap(ev) : null;
    if (d.moved) {
      if (d.kind === 'mk') { const f = M.doc.features.find(x => x.id === d.id); if (f) { f.x = Math.round(p.x); f.y = Math.round(p.y); M.sel = { f: f.id }; saveDoc(); render(); } }
      else if (d.kind === 'lbl') { const sh = M.doc.shapes[d.id]; if (sh) { sh.lp = [Math.round(p.x), Math.round(p.y)]; saveDoc(); redraw(); } }
      else if (d.kind === 'hq') { d.gw?.remove(); d.el.style.opacity = ''; const t = terrAt(p.x, p.y); if (t) await placeHQ(d.key, t).catch(err => { toast(err.message, true); render(); }); else render(); }
      return;
    }
    if (p) await click(p, d.target, ev).catch(err => toast(err.message, true));
  });
  document.addEventListener('wheel', ev => {
    const v = ev.target.closest?.('#mapview'); if (!v || !M.view) return;
    ev.preventDefault();
    const r = v.getBoundingClientRect(); zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });
  document.addEventListener('keydown', ev => {
    if (S.tab !== 'map' || /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
    if (M.draw) {
      if (ev.key === 'Enter') { ev.preventDefault(); closeDraw(); }
      else if (ev.key === 'Escape') { M.draw = null; redraw(); }
      else if (ev.key === 'Backspace') { ev.preventDefault(); M.draw.pop(); if (!M.draw.length) M.draw = null; redraw(); }
      return;
    }
    if (ev.key === 'Escape' && (M.route || M.placing || M.pending)) { M.route = null; M.placing = ''; render(); }
  });
  window.addEventListener('resize', () => { if (S.tab === 'map' && M.view && Math.abs(M.view.k - M.fitK) < 1e-6) fit(); });

  async function click(p, target) {
    const gm = gmEdit(), hq = target.closest?.('[data-hq]'), mk = target.closest?.('[data-mk]');
    if (M.route) {
      const tid = terrAt(p.x, p.y); if (!tid) return;
      const o = S.cur.sheet.draft.mil?.hq?.[M.route.hq] || {}, route = [...(o.route || [])];
      if (route.at(-1) === tid) return;
      route.push(tid); setRoute(M.route.hq, route); render(); return;
    }
    if (M.placing) { const tid = terrAt(p.x, p.y); if (tid) await placeHQ(M.placing, tid); return; }
    if (gm && M.mode === 'borders') {
      if (M.tool === 'pick') return pickAt(p);
      if (M.tool === 'draw') return drawClick(p);
      if (M.tool === 'label') return;
      if (M.pending) { toast('Create or discard the outline in blue first.', true); return; }
      const tid = terrAt(p.x, p.y);
      if (tid) { M.sel = { t: tid }; render(); return; }
      return fillAt(p);
    }
    if (gm && M.mode === 'marks') {
      if (mk) { M.sel = { f: mk.dataset.mk }; render(); return; }
      const f = { id: G.rid('m'), x: Math.round(p.x), y: Math.round(p.y), kind: 'city', label: '', note: '', vis: 'all', who: [], from: M.next ? S.D.game.turn + 1 : 0 };
      (M.doc.features ||= []).push(f); M.sel = { f: f.id }; saveDoc(); render();
      setTimeout(() => document.querySelector('[data-mf="f.label"]')?.focus(), 30); return;
    }
    if (hq) { M.sel = { h: hq.dataset.hq }; render(); return; }
    if (mk) { M.sel = { f: mk.dataset.mk }; render(); return; }
    const tid = terrAt(p.x, p.y);
    M.sel = tid ? { t: tid } : null; render();
  }

  const curF = () => (M.doc.features || []).find(x => x.id === M.sel?.f);
  // form fields in the panel: data-mf="what"
  function onInput(el) {
    const k = el.dataset?.mf; if (!k) return false;
    if (k === 'f.label' || k === 'f.note') { const f = curF(); if (f) { f[k.slice(2)] = el.value; saveDoc(); if (k === 'f.label') redraw(); } return true; }
    if (k === 'p.tol') { M.doc.pick.tol = Number(el.value); saveDoc(); return true; }
    if (k === 's.tint') { (M.doc.style ||= {}).tint = Number(el.value); saveDoc(); redraw(); return true; }
    return k.startsWith('l.') || k.startsWith('p.') || k.startsWith('f.') || k.startsWith('h.') || k === 'target' || k === 'adj.add';
  }
  async function onChange(el) {
    const k = el.dataset?.mf; if (!k) return false;
    const D = M.doc;
    if (k.startsWith('l.')) { M.layers[k.slice(2)] = el.checked; saveLayers(); redraw(); return true; }
    if (k === 'target') { M.target = el.value; render(); return true; }
    if (k.startsWith('p.on:')) { const i = Number(k.slice(5)); D.pick.borders ||= [[0, 0, 0, 1]]; D.pick.borders[i][3] = el.checked ? 1 : 0; saveDoc(); return true; }
    if (k === 'p.gap') { D.pick.gap = el.value === '' ? null : Number(el.value); saveDoc(); return true; }
    if (k === 'p.mode') { D.pick.mode = el.value; saveDoc(); return true; }
    if (k === 'p.tol' || k === 's.tint' || k === 'f.label' || k === 'f.note') return true;
    if (k === 'adj.add') {
      const a = M.sel?.t, b = el.value; if (!a || !b) return true;
      D.extra ||= {}; (D.extra[a] ||= []).push(b); recomputeAdj(); saveDoc(); render(); return true;
    }
    const f = curF();
    if (k === 'f.kind' && f) { f.kind = el.value; saveDoc(); redraw(); return true; }
    if (k === 'f.vis' && f) { f.vis = el.value; saveDoc(); render(); return true; }
    if (k.startsWith('f.who:') && f) { const id = k.slice(6); f.who = (f.who || []).filter(x => x !== id); if (el.checked) f.who.push(id); saveDoc(); return true; }
    if (k === 'f.from' && f) { f.from = el.checked ? S.D.game.turn + 1 : 0; saveDoc(); render(); return true; }
    if (k.startsWith('h.pub:')) {
      const key = k.slice(6), [fid, hid] = key.split(':');
      await api('map.hq', { fid, hq: hid, pub: el.checked });
      const h = M.armies.find(x => x.fid === fid && x.id === hid); if (h) h.pub = el.checked;
      render(); return true;
    }
    return true;
  }

  const actions = {
    mzoom(el) { const v = vp(); if (v) zoomAt(v.clientWidth / 2, v.clientHeight / 2, Number(el.dataset.v)); },
    mfit() { fit(); },
    mmode(el) { M.mode = el.dataset.v; M.pending = null; M.draw = null; M.placing = ''; if (M.mode === 'borders' && !M.auto) recomputeAdj(); if (M.mode === 'borders' && !M.target) M.target = terrs().find(t => !geom(t.id))?.id || ''; render(); },
    mtool(el) { M.tool = el.dataset.v; M.draw = null; render(); if (M.tool === 'pick') pixels().catch(() => {}); },
    mupload() { return upload(); },
    msel(el) { const [k, v] = [el.dataset.v.slice(0, 1), el.dataset.v.slice(2)]; M.sel = { [k]: v }; render(); },
    async mnewterr() { try { await newTerr(); } catch (err) { toast(err.message, true); } },
    maddto() { const tid = $('#nt-to')?.value; if (tid && M.pending) assign(tid, M.pending.rings); },
    mdiscard() { M.pending = null; render(); },
    mundo() {
      const L = M.last; if (!L) return;
      if (L.prev) M.doc.shapes[L.tid] = L.prev; else delete M.doc.shapes[L.tid];
      M.target = L.target || L.tid; M.last = null; M.sel = null; recomputeAdj(); saveDoc(); render();
      toast(`Undone. The next outline goes to ${tById(M.target)?.name || 'a new territory'} again.`);
    },
    mrmshape() { const id = M.sel?.t; if (!id || !confirm(`Remove the outline of ${tById(id)?.name}? The territory itself stays.`)) return; delete M.doc.shapes[id]; recomputeAdj(); saveDoc(); render(); },
    mlblreset() { const sh = M.doc.shapes[M.sel?.t]; if (sh) { delete sh.lp; saveDoc(); render(); } },
    madjrm(el) {
      const a = M.sel?.t, b = el.dataset.v, D = M.doc; if (!a) return;
      const had = (D.extra?.[a] || []).includes(b) || (D.extra?.[b] || []).includes(a);
      if (had) { D.extra[a] = (D.extra[a] || []).filter(x => x !== b); D.extra[b] = (D.extra[b] || []).filter(x => x !== a); }
      recomputeAdj(); saveDoc(); render();
      if (!had) toast('That border comes from the outlines touching, so it can’t be removed here.', true);
    },
    morphans() { for (const id of Object.keys(M.doc.shapes)) if (!tById(id)) delete M.doc.shapes[id]; recomputeAdj(); saveDoc(); render(); },
    mswrm(el) { M.doc.pick.borders.splice(Number(el.dataset.i), 1); saveDoc(); render(); },
    mmkdel() { const f = curF(); if (!f) return; M.doc.features = M.doc.features.filter(x => x !== f); M.sel = null; saveDoc(); render(); },
    mplace(el) { M.placing = el.dataset.v; render(); },
    async munplace(el) { await placeHQ(el.dataset.v, '').catch(err => toast(err.message, true)); },
    async mmoves() {
      try { const r = await api('map.moves'); await load(); render(); toast(`Moved ${r.moved} HQ${r.moved === 1 ? '' : 's'} to the end of their routes.`); }
      catch (err) { toast(err.message, true); }
    },
    mroute(el) { M.route = { hq: el.dataset.v }; M.sel = { h: myFid() + ':' + el.dataset.v }; render(); },
    mrdone() { M.route = null; render(); },
    mrundo() { const hid = M.route?.hq; if (!hid) return; const r = [...(S.cur.sheet.draft.mil?.hq?.[hid]?.route || [])]; r.pop(); setRoute(hid, r); render(); },
    mrclear(el) { const hid = M.route?.hq || el.dataset.v; if (!hid) return; setRoute(hid, []); render(); },
    mpng() { return exportPng(); },
  };

  return { load, page, mount, onInput, onChange, actions, routeText: (hid, draft) => (draft?.mil?.hq?.[hid]?.route || []).map(t => (S.D.territories || []).find(x => x.id === t)?.name || '?') };
}
