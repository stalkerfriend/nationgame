// One Game = one Nation Game campaign. Cloudflare keeps each game in its own small server (a Durable Object):
// it holds the true state, checks who may see and do what, and runs the turn cycle.
//   setup  → the GM builds the world and invites players
//   open   → players draft and submit their turn sheets
//   processing → sheets are locked; the GM resolves, writes reports, checks the market, then releases every turn at once
import { DurableObject } from 'cloudflare:workers';
import * as G from '../public/shared.js';

const json = (o, status = 200) => Response.json(o, { status });
const str = (v, n = 200) => String(v ?? '').slice(0, n);
const KEY_CHARS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newKey = (n = 22) => { const b = crypto.getRandomValues(new Uint8Array(n)); return Array.from(b, x => KEY_CHARS[x % KEY_CHARS.length]).join(''); };
const MAX_DOC = 1_800_000;          // Cloudflare stores up to 2 MB per record
const fail = (msg, status = 400) => { const e = new Error(msg); e.status = status; throw e; };
const size = o => JSON.stringify(o).length;

export class Game extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.M = null;
    ctx.blockConcurrencyWhile(async () => { this.M = (await ctx.storage.get('meta')) || null; });
  }

  async saveMeta() { if (size(this.M) > MAX_DOC) fail('The game record is too large. Remove some old images or territories.'); await this.ctx.storage.put('meta', this.M); }
  get = k => this.ctx.storage.get(k);
  put = async (k, v) => { if (size(v) > MAX_DOC) fail('That is too large to save (2 MB limit per sheet). Shorten it or use fewer images.'); await this.ctx.storage.put(k, v); };

  async fetch(req) {
    const url = new URL(req.url);
    const img = url.pathname.match(/\/img\/([a-z0-9]{6,20})$/i);
    if (img) return this.image(img[1]);
    if (url.pathname.endsWith('/create')) return this.create(await req.json().catch(() => ({})));
    if (!this.M) return json({ error: 'There is no game with that code.' }, 404);
    const body = await req.json().catch(() => ({}));
    const key = req.headers.get('x-key') || '';
    const me = this.M.members.find(m => m.key && m.key === key);
    if (!me) return json({ error: 'That invite link isn’t valid for this game (it may have been replaced). Ask your GM for a new one.' }, 403);
    try {
      me.seen = Date.now();
      const out = await this.act(me, body);
      return json(out || { ok: true });
    } catch (e) {
      return json({ error: e.message || 'Something went wrong.' }, e.status || 400);
    }
  }

  async image(id) {
    const v = await this.get('img:' + id);
    if (!v) return new Response('Not found', { status: 404 });
    let bin;
    if (v.parts) {   // a big map image, stored in pieces
      const bits = [];
      for (let i = 0; i < v.parts; i++) bits.push(Uint8Array.from(atob((await this.get(`imgp:${id}:${i}`)) || ''), c => c.charCodeAt(0)));
      bin = new Uint8Array(bits.reduce((n, b) => n + b.length, 0));
      let o = 0; for (const b of bits) { bin.set(b, o); o += b.length; }
    } else bin = Uint8Array.from(atob(v.b64), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': v.type, 'cache-control': 'public, max-age=31536000, immutable' } });
  }

  async create({ code, name, gm }) {
    if (this.M) return json({ error: 'taken' }, 409);
    const gmName = str(gm, 40).trim() || 'Game Master';
    const key = newKey();
    this.M = {
      code, name: str(name, 80).trim() || 'Nation Game', created: Date.now(),
      phase: 'setup', turn: 0, deadlines: { trade: '', submit: '' },
      scenario: G.defaultScenario(), factions: [], territories: [], terrNext: null,
      members: [{ id: G.rid('m'), name: gmName, role: 'gm', faction: '', key, joined: Date.now() }],
      marketHistory: [], proc: null,
    };
    await this.saveMeta();
    return json({ ok: true, key });
  }

  // ---------- helpers ----------
  fac(fid) { return this.M.factions.find(f => f.id === fid) || fail('No such faction.'); }
  players() { return this.M.factions.filter(f => !f.npc); }
  sheetKey(n, fid) { return `sheet:${n}:${fid}`; }
  async sheet(n, fid) { return (await this.get(this.sheetKey(n, fid))) || null; }
  async factionState(fid) {
    const f = this.fac(fid), M = this.M;
    if (f.npc || M.phase === 'setup' || !M.turn) return (await this.get('state:' + fid)) || G.emptyState(M.scenario);
    if (M.phase === 'processing') { const p = await this.get(`proc:${M.turn}:${fid}`); if (p) return p.state; }
    return (await this.sheet(M.turn, fid))?.start || G.emptyState(M.scenario);
  }
  ctxFor(fid) { return { territories: this.M.territories, fid }; }
  // what's true now, before this turn's orders: what players see on the map
  async liveState(fid) {
    const f = this.fac(fid), M = this.M;
    if (f.npc || M.phase === 'setup' || !M.turn) return (await this.get('state:' + fid)) || G.emptyState(M.scenario);
    return (await this.sheet(M.turn, fid))?.start || G.emptyState(M.scenario);
  }
  async saveFactionState(fid, st) {
    const f = this.fac(fid), M = this.M;
    if (f.npc || M.phase === 'setup' || !M.turn) return this.put('state:' + f.id, st);
    if (M.phase === 'processing') {
      const k = `proc:${M.turn}:${f.id}`, p = (await this.get(k)) || {};
      p.state = st; p.edited = true; return this.put(k, p);
    }
    const k = this.sheetKey(M.turn, f.id), sh = await this.get(k);
    sh.start = st; return this.put(k, sh);
  }
  async mapDoc() { return (await this.get('map')) || G.emptyMap(); }
  // HQ moves the GM makes on the map while processing, kept so recomputing a sheet doesn't undo them
  applyMoves(st, moves) {
    for (const [hid, mv] of Object.entries(moves || {})) { const h = (st.hqs || []).find(x => x.id === hid); if (h) { if (mv.loc != null) h.loc = mv.loc; if (mv.pub != null) h.pub = mv.pub; } }
    return st;
  }
  // every HQ on the map, and which of them a nation can see
  async armies(viewer, gmView) {
    const M = this.M, doc = await this.mapDoc(), next = gmView && M.phase === 'processing';
    const terr = next ? (M.terrNext || M.territories) : M.territories;
    const find = G.terrFinder(terr), out = [];
    const findNow = G.terrFinder(M.territories);
    for (const f of M.factions) {
      const st = gmView ? await this.factionState(f.id) : await this.liveState(f.id);
      const now = next ? await this.liveState(f.id) : null;   // where each HQ started the turn, for the route arrows
      for (const h of st.hqs || []) {
        const was = now ? (now.hqs || []).find(x => x.id === h.id) : null;
        out.push({ fid: f.id, id: h.id, name: h.name || 'HQ', branch: h.branch || '', loc: find(h.loc), locText: h.loc || '', lv: G.levelOf(M.scenario, h), units: (st.units || []).filter(u => u.hq === h.id).length, pub: !!h.pub, ...(was ? { start: findNow(was.loc) } : {}) });
      }
    }
    if (gmView) return out;
    const fog = M.scenario.rules?.fog || 'near';
    if (fog === 'none') return out.map(h => (h.fid === viewer ? h : { ...h, units: undefined, locText: undefined }));
    const sight = new Set(terr.filter(t => t.owner === viewer).map(t => t.id));
    for (const h of out) if (h.fid === viewer && h.loc) sight.add(h.loc);
    if (fog === 'near') for (const t of [...sight]) for (const n of doc.adj?.[t] || []) sight.add(n);
    return out.filter(h => h.fid === viewer || h.pub || (fog === 'near' && h.loc && sight.has(h.loc))).map(h => (h.fid === viewer ? h : { ...h, units: undefined, locText: undefined }));
  }
  names() { return Object.fromEntries(this.M.factions.map(f => [f.id, f.name])); }
  async agrs() { return (await this.get('agr')) || []; }
  logAgr(a, text) { (a.history ||= []).push({ at: Date.now(), text }); if (a.history.length > 60) a.history = a.history.slice(-60); }
  activate(a) {
    const M = this.M;
    a.status = 'active'; a.pending = ''; a.accepted = Date.now();
    a.startTurn = M.phase === 'open' ? Math.max(1, M.turn) : M.turn + 1;   // during processing it starts with the next turn
  }
  // Every player nation's sheet for this turn, with agreements applied, and goods that never arrived taken back from the receiver.
  async computeTurn(log = false) {
    const M = this.M, n = M.turn, agrs = await this.agrs(), names = this.names(), res = {}, notes = {};
    const tmap = Object.fromEntries(this.players().map(f => [f.id, G.dueTransfers(agrs, f.id, n, names)]));
    for (const f of this.players()) {
      const s = await this.sheet(n, f.id);
      if (s) res[f.id] = { s, r: G.computeSheet(M.scenario, s.start, s.draft, { ...this.ctxFor(f.id), transfers: tmap[f.id] }) };
    }
    for (const [fid, { r }] of Object.entries(res)) for (const t of r.agreed || []) {
      if (t.dir !== 'out' || !(t.short > 0)) continue;
      const what = t.item ? `${t.short} ${G.itemName(M.scenario, t.item)}` : G.money(t.short, M.scenario.currency);
      const recv = res[t.other];
      if (recv) {
        if (t.item) recv.r.end.items[t.item] = (recv.r.end.items[t.item] || 0) - t.short; else recv.r.end.money -= t.short;
        (notes[t.other] ||= []).push(`${names[fid]} came up ${what} short on “${t.title}”, so that much was taken back out of these holdings.`);
      }
      (notes[fid] ||= []).push(`They came up ${what} short on “${t.title}” to ${names[t.other]}.`);
      const a = agrs.find(x => x.id === t.agr);
      if (a && log) this.logAgr(a, `Turn ${n}: ${names[fid]} came up ${what} short.`);
    }
    if (log) await this.put('agr', agrs);
    return { res, notes, tmap };
  }
  publicTerritory(t) { const { gm, ...o } = t; return o; }
  publicFaction(f) { const { gmNotes, ...o } = f; return o; }
  label(n) { return G.turnLabel(this.M.scenario, n, this.M.calendar); }

  async statusList() {
    const M = this.M, out = [];
    for (const f of this.players()) {
      const s = M.turn ? await this.sheet(M.turn, f.id) : null;
      out.push({ fid: f.id, name: f.name, status: s?.status || 'none', savedAt: s?.savedAt || 0, submittedAt: s?.submittedAt || 0 });
    }
    return out;
  }

  async view(me) {
    const M = this.M, gm = me.role === 'gm';
    const labels = {};
    for (let n = 1; n <= M.turn + 1; n++) labels[n] = this.label(n);
    const game = { code: M.code, name: M.name, phase: M.phase, turn: M.turn, label: M.turn ? this.label(M.turn) : 'Setup', deadlines: M.deadlines,
      labels, date: M.turn ? G.dateOf(M.scenario, M.turn, M.calendar) : G.startDate(M.scenario), advance: M.lastAdvance || G.defaultAdvance(M.scenario) };
    const newsTurns = [];
    for (let n = 1; n <= Math.max(M.turn, 1); n++) if (gm || n <= M.turn) newsTurns.push({ n, label: this.label(n) });
    const base = {
      me: { id: me.id, name: me.name, role: me.role, faction: me.faction },
      game, scenario: M.scenario, marketHistory: M.marketHistory,
      factions: gm ? M.factions : M.factions.map(f => this.publicFaction(f)),
      territories: gm ? M.territories : M.territories.map(t => this.publicTerritory(t)),
      status: await this.statusList(), newsTurns, mapReady: !!(await this.get('map'))?.img,
    };
    const agrs = await this.agrs();
    base.agreements = gm ? agrs : agrs.filter(a => a.parties.includes(me.faction) || (a.vis === 'public' && ['active', 'cancelled'].includes(a.status)));
    if (gm) {
      base.members = M.members;
      if (M.phase === 'processing') { const list = (await this.get('tasks:' + M.turn))?.list || []; base.taskCount = { open: list.filter(t => !t.done).length, total: list.length }; }
      base.terrNext = M.terrNext;
      base.proc = M.proc;
      base.unread = {};
      for (const f of M.factions) { const t = (await this.get('msgs:' + f.id)) || []; base.unread[f.id] = t.length && !t[t.length - 1].gm ? t.length : 0; }
    } else {
      base.members = M.members.filter(m => m.faction === me.faction).map(m => ({ id: m.id, name: m.name, role: m.role, faction: m.faction }));
    }
    return base;
  }

  // ---------- actions ----------
  async act(me, a) {
    const M = this.M, gm = me.role === 'gm', op = str(a.op, 40);
    const mine = fid => { if (!gm && fid !== me.faction) fail('That isn’t your faction.', 403); return fid; };
    const gmOnly = () => { if (!gm) fail('Only the GM can do that.', 403); };

    switch (op) {
      case 'load': {
        if (a.as) {   // the GM sees the game exactly as one nation's players do
          if (!gm) fail('Only the GM can do that.', 403);
          const f = this.fac(a.as);
          if (f.npc) fail('NPC nations don’t have player screens.');
          const v = await this.view({ id: me.id, name: me.name, role: 'player', faction: f.id });
          v.me.viewAs = true;
          return v;
        }
        await this.saveMeta(); return this.view(me);
      }

      // ----- the turn sheet -----
      case 'sheet.get': {
        const fid = mine(a.fid || me.faction), n = a.turn ? Number(a.turn) : M.turn;
        if (!n || n > M.turn) fail('That turn hasn’t happened yet.');
        const s = await this.sheet(n, fid);
        if (!s) return { sheet: null };
        const out = { sheet: s, turn: n, label: this.label(n) };
        if (gm && M.phase === 'processing' && n === M.turn) out.proc = await this.get(`proc:${n}:${fid}`);
        if (n < M.turn) out.next = { gmSide: (await this.sheet(n + 1, fid))?.gmSide || '' };
        return out;
      }
      case 'sheet.save': {
        const fid = mine(a.fid || me.faction), sec = str(a.section, 20);
        if (!G.DRAFT_SECTIONS.includes(sec)) fail('Unknown section.');
        if (M.phase !== 'open') fail(M.phase === 'processing' ? 'The GM is processing this turn: sheets are locked.' : 'No turn is open yet.');
        const k = this.sheetKey(M.turn, fid), s = await this.get(k);
        if (!s) fail('No sheet for this turn.');
        if (s.status === 'submitted') fail('This sheet is submitted. Retract it to make changes.');
        const cur = s.v?.[sec] || 0;
        if (Number(a.base) !== cur) return { conflict: true, section: sec, value: s.draft[sec], v: cur, by: s.savedBy?.[sec] || 'someone' };
        if (size(a.value) > 600_000) fail('That section is too long to save.');
        s.draft[sec] = a.value; s.v = { ...(s.v || {}), [sec]: cur + 1 };
        s.savedAt = Date.now(); s.savedBy = { ...(s.savedBy || {}), [sec]: me.name };
        await this.put(k, s);
        return { v: cur + 1, savedAt: s.savedAt };
      }
      case 'sheet.submit': case 'sheet.retract': {
        const fid = mine(a.fid || me.faction);
        if (M.phase !== 'open') fail('Sheets are locked while the GM processes the turn.');
        const k = this.sheetKey(M.turn, fid), s = await this.get(k);
        if (!s) fail('No sheet for this turn.');
        s.status = op === 'sheet.submit' ? 'submitted' : 'draft';
        s.submittedAt = op === 'sheet.submit' ? Date.now() : 0; s.submittedBy = me.name;
        await this.put(k, s);
        return { status: s.status };
      }
      case 'archive.get': {
        const fid = mine(a.fid || me.faction), n = Number(a.turn);
        if (!n || n >= M.turn + (gm ? 1 : 0)) fail('That turn isn’t in the archive yet.');
        return { sheet: await this.sheet(n, fid), report: (await this.sheet(n + 1, fid))?.gmSide || '', label: this.label(n),
          news: (await this.get('news:' + n))?.text || '', snap: (await this.get('snap:' + n)) || null };
      }

      // ----- news, messages, images, faction profile -----
      case 'news.get': {
        const n = Number(a.turn);
        if (!gm && (n < 1 || n > M.turn)) fail('Not published yet.');
        return { text: (await this.get('news:' + n))?.text || '', turn: n, label: this.label(n) };
      }
      case 'news.save': {
        gmOnly(); const n = Number(a.turn);
        if (n < 1 || n > M.turn + 1) fail('Bad turn.');
        await this.put('news:' + n, { text: str(a.text, 300_000) });
        return { ok: true };
      }
      case 'msg.list': {
        const fid = mine(a.fid || me.faction);
        return { msgs: (await this.get('msgs:' + fid)) || [] };
      }
      case 'msg.send': {
        const fid = mine(a.fid || me.faction), text = str(a.text, 8000).trim();
        if (!text) fail('Write something first.');
        const t = (await this.get('msgs:' + fid)) || [];
        t.push({ id: G.rid('g'), by: me.name, gm, text, at: Date.now() });
        await this.put('msgs:' + fid, t.slice(-400));
        return { msgs: t };
      }
      case 'img.put': {
        const m = /^data:(image\/(png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(a.data || ''));
        if (!m) fail('That isn’t an image.');
        if (m[3].length > 1_900_000) fail('That image is too large (keep it under about 1.4 MB).');
        const id = G.rid('').padEnd(8, '0') + G.rid('').slice(0, 4);
        await this.put('img:' + id, { type: m[1], b64: m[3], by: me.id, at: Date.now() });
        return { id, url: `/api/game/${M.code}/img/${id}` };
      }
      case 'img.part': {   // a big image (a map), sent in pieces of base64
        gmOnly();
        const i = Math.floor(Number(a.i)), n = Math.floor(Number(a.n));
        if (!(n >= 1 && n <= 16 && i >= 0 && i < n)) fail('Bad upload.');
        const type = /^image\/(png|jpeg|webp)$/.test(a.type) ? a.type : fail('That isn’t an image.');
        const chunk = String(a.data || '');
        if (!/^[A-Za-z0-9+/=]+$/.test(chunk) || chunk.length > 1_900_000) fail('Bad upload.');
        let id = str(a.id, 20);
        if (i === 0) { id = G.rid('').padEnd(8, '0') + G.rid('').slice(0, 4); await this.put('imgup:' + id, { n, type, at: Date.now() }); }
        else { const head = await this.get('imgup:' + id); if (!/^[a-z0-9]{6,20}$/i.test(id) || !head || head.n !== n) fail('That upload went stale. Try again.'); }
        await this.put(`imgp:${id}:${i}`, chunk);
        if (i < n - 1) return { id };
        await this.put('img:' + id, { type, parts: n, by: me.id, at: Date.now() });
        await this.ctx.storage.delete('imgup:' + id);
        return { id, url: `/api/game/${M.code}/img/${id}` };
      }
      case 'map.get': {
        const view = gm && a.as ? this.fac(a.as) : null;
        if (view?.npc) fail('NPC nations don’t have player screens.');
        const gmView = gm && !view, viewer = view ? view.id : me.faction;
        const doc = await this.mapDoc();
        const shown = f => gmView || ((f.vis === 'all' || (f.vis === 'some' && (f.who || []).includes(viewer))) && (!f.from || M.turn >= f.from));
        const map = { img: doc.img, w: doc.w, h: doc.h, shapes: doc.shapes, adj: doc.adj, style: doc.style || {}, features: (doc.features || []).filter(shown) };
        if (gmView) Object.assign(map, { extra: doc.extra || {}, pick: doc.pick || {}, v: doc.v || 0 });
        const out = { map, armies: await this.armies(viewer, gmView), next: gmView && M.phase === 'processing' };
        if (gmView && M.turn) {   // everyone's plotted routes, for the arrows
          out.orders = [];
          for (const f of this.players()) {
            const sh = await this.sheet(M.turn, f.id);
            for (const [hid, o] of Object.entries(sh?.draft?.mil?.hq || {})) if (Array.isArray(o?.route) && o.route.length) out.orders.push({ fid: f.id, hq: hid, route: o.route });
          }
        }
        return out;
      }
      case 'map.save': {
        gmOnly();
        const m = a.map || {}, doc = await this.mapDoc();
        if (a.base != null && doc.v && a.base !== doc.v) return { conflict: true, v: doc.v };
        const ring = r => (Array.isArray(r) ? r.slice(0, 40000).map(x => Math.round(Number(x) || 0)) : []);
        const shapes = {};
        for (const [tid, sh] of Object.entries(m.shapes || {}).slice(0, 3000)) {
          const rings = (sh?.rings || []).slice(0, 200).map(ring).filter(r => r.length >= 6 && r.length % 2 === 0);
          if (rings.length) shapes[str(tid, 40)] = { rings, ...(Array.isArray(sh.lp) && sh.lp.length === 2 ? { lp: sh.lp.map(x => Math.round(Number(x) || 0)) } : {}) };
        }
        const links = o => Object.fromEntries(Object.entries(o || {}).slice(0, 3000).map(([k, v]) => [str(k, 40), (Array.isArray(v) ? v : []).slice(0, 200).map(x => str(x, 40))]));
        const VIS = ['all', 'gm', 'some'];
        const out = {
          v: (doc.v || 0) + 1, img: m.img === `/api/game/${M.code}/img/${String(m.img).split('/').pop()}` && /^[a-z0-9]{6,20}$/i.test(String(m.img).split('/').pop()) ? m.img : '', w: Math.max(0, Math.round(Number(m.w) || 0)), h: Math.max(0, Math.round(Number(m.h) || 0)),
          shapes, adj: links(m.adj), extra: links(m.extra),
          features: (m.features || []).slice(0, 3000).map(f => ({ id: str(f.id, 40) || G.rid('m'), x: Math.round(Number(f.x) || 0), y: Math.round(Number(f.y) || 0), kind: str(f.kind, 20) || 'pin', label: str(f.label, 120), note: str(f.note, 2000), vis: VIS.includes(f.vis) ? f.vis : 'gm', who: (f.who || []).slice(0, 50).map(x => str(x, 20)), from: Math.max(0, Math.round(Number(f.from) || 0)) })),
          style: { tint: Math.min(1, Math.max(0, Number(m.style?.tint ?? 0.35))), names: m.style?.names !== false, flags: m.style?.flags !== false },
          pick: { borders: (m.pick?.borders || []).slice(0, 8).map(c => (Array.isArray(c) ? [...c.slice(0, 3).map(x => Math.min(255, Math.max(0, Math.round(Number(x) || 0)))), c[3] === 0 ? 0 : 1, Math.min(250, Math.max(0, Math.round(Number(c[4]) || 0)))] : [0, 0, 0, 1, 0])), tol: Math.min(250, Math.max(10, Number(m.pick?.tol) || 100)), gap: m.pick?.gap == null || m.pick?.gap === '' ? null : Math.min(40, Math.max(0, Math.round(Number(m.pick.gap)))), mode: m.pick?.mode === 'color' ? 'color' : 'lines' },
        };
        if (size(out) > MAX_DOC) fail('The map outlines are too detailed to store. Remove a few, or trace them with fewer points.');
        await this.put('map', out);
        return { ok: true, v: out.v };
      }
      case 'map.hq': {   // the GM puts an HQ somewhere, or shows it to everyone
        gmOnly();
        const f = this.fac(a.fid), st = await this.factionState(f.id), h = (st.hqs || []).find(x => x.id === a.hq) || fail('No such HQ.');
        const terr = M.phase === 'processing' ? (M.terrNext || M.territories) : M.territories;
        const mv = {};
        if (a.loc !== undefined) { const t = terr.find(x => x.id === a.loc); mv.loc = t ? t.name : ''; }
        if (a.pub !== undefined) mv.pub = !!a.pub;
        this.applyMoves(st, { [h.id]: mv });
        await this.saveFactionState(f.id, st);
        if (M.phase === 'processing' && !f.npc) {
          const k = `proc:${M.turn}:${f.id}`, p = await this.get(k);
          if (p) { p.moves = { ...(p.moves || {}), [h.id]: { ...(p.moves?.[h.id] || {}), ...mv } }; await this.put(k, p); }
        }
        return { ok: true, loc: h.loc, pub: !!h.pub };
      }
      case 'map.moves': {   // every plotted route goes through; the GM then fixes the exceptions
        gmOnly();
        if (M.phase !== 'processing') fail('Moves are applied while processing a turn.');
        const terr = M.terrNext || M.territories;
        let moved = 0;
        for (const f of this.players()) {
          const sh = await this.sheet(M.turn, f.id), k = `proc:${M.turn}:${f.id}`, p = await this.get(k);
          if (!p) continue;
          const mvs = {};
          for (const [hid, o] of Object.entries(sh?.draft?.mil?.hq || {})) {
            const last = Array.isArray(o?.route) ? o.route[o.route.length - 1] : null, t = terr.find(x => x.id === last);
            if (t && (p.state.hqs || []).some(h => h.id === hid)) { mvs[hid] = { ...(p.moves?.[hid] || {}), loc: t.name }; moved++; }
          }
          if (Object.keys(mvs).length) { p.moves = { ...(p.moves || {}), ...mvs }; this.applyMoves(p.state, mvs); p.edited = true; await this.put(k, p); }
        }
        return { moved };
      }
      case 'faction.profile': {
        const f = this.fac(mine(a.fid));
        const p = a.profile || {};
        for (const k of ['name', 'leaders', 'motto']) if (p[k] != null) f[k] = str(p[k], 200);
        if (p.bio != null) f.bio = str(p.bio, 50_000);
        if (p.color != null && /^#[0-9a-f]{6}$/i.test(p.color)) f.color = p.color;
        if (p.flag != null) f.flag = str(p.flag, 200);
        await this.saveMeta();
        return { ok: true };
      }

      // ----- GM: world building -----
      case 'game.save': {
        gmOnly();
        if (a.name != null) M.name = str(a.name, 80).trim() || M.name;
        if (a.deadlines) M.deadlines = { trade: str(a.deadlines.trade, 40), submit: str(a.deadlines.submit, 40) };
        await this.saveMeta(); return { ok: true };
      }
      case 'scenario.save': {
        gmOnly();
        if (!a.scenario || typeof a.scenario !== 'object') fail('Bad scenario.');
        if (size(a.scenario) > 400_000) fail('The scenario is too large.');
        M.scenario = a.scenario; await this.saveMeta(); return { ok: true };
      }
      case 'faction.add': {
        gmOnly();
        const f = { id: G.rid('f'), name: str(a.name, 80).trim() || 'New Faction', npc: !!a.npc, color: str(a.color, 7) || '#8a6d3b', leaders: '', motto: '', bio: '', flag: '', gmNotes: '' };
        M.factions.push(f);
        await this.put('state:' + f.id, G.emptyState(M.scenario));
        if (M.turn && !f.npc) {   // joining mid-game: give them a sheet for the current turn
          await this.put(this.sheetKey(M.turn, f.id), { start: G.emptyState(M.scenario), draft: G.emptyDraft(), v: {}, status: 'draft', gmSide: '' });
          if (M.phase === 'processing') await this.put(`proc:${M.turn}:${f.id}`, { state: G.emptyState(M.scenario), gmSide: '', submitted: false });
        }
        await this.saveMeta(); return { fid: f.id };
      }
      case 'faction.gm': {   // GM-only fields
        gmOnly(); const f = this.fac(a.fid);
        if (a.gmNotes != null) f.gmNotes = str(a.gmNotes, 50_000);
        if (a.npc != null && M.phase === 'setup') f.npc = !!a.npc;
        await this.saveMeta(); return { ok: true };
      }
      case 'faction.remove': {
        gmOnly();
        if (M.phase !== 'setup') fail('Factions can only be removed during setup. Later, mark them as eliminated in their GM notes.');
        M.factions = M.factions.filter(f => f.id !== a.fid);
        for (const m of M.members) if (m.faction === a.fid) m.faction = '';
        await this.ctx.storage.delete('state:' + a.fid);
        await this.saveMeta(); return { ok: true };
      }
      case 'member.add': {
        gmOnly();
        const role = a.role === 'gm' ? 'gm' : 'player', faction = role === 'player' ? str(a.faction, 20) : '';
        if (role === 'player') this.fac(faction);
        const m = { id: G.rid('m'), name: str(a.name, 40).trim() || 'Player', role, faction, key: newKey(), joined: Date.now() };
        M.members.push(m); await this.saveMeta(); return { member: m };
      }
      case 'member.update': {
        gmOnly(); const m = M.members.find(x => x.id === a.id) || fail('No such player.');
        if (a.name != null) m.name = str(a.name, 40).trim() || m.name;
        if (a.faction != null && m.role === 'player') { if (a.faction) this.fac(a.faction); m.faction = str(a.faction, 20); }
        if (a.rekey) m.key = newKey();
        await this.saveMeta(); return { member: m };
      }
      case 'member.remove': {
        gmOnly();
        if (a.id === me.id) fail('You can’t remove yourself.');
        const left = M.members.filter(x => x.id !== a.id);
        if (!left.some(x => x.role === 'gm')) fail('A game needs at least one GM.');
        M.members = left; await this.saveMeta(); return { ok: true };
      }
      case 'territories.save': {
        gmOnly();
        if (!Array.isArray(a.list)) fail('Bad territory list.');
        const list = a.list.slice(0, 2000).map(t => ({
          id: str(t.id, 40) || G.rid('t'), name: str(t.name, 80), kind: ['land', 'city', 'sea'].includes(t.kind) ? t.kind : 'land',
          pop: Number(t.pop) || 0, owner: str(t.owner, 20), status: str(t.status, 20), influence: str(t.influence, 20),
          features: str(t.features, 400), notes: str(t.notes, 2000), gm: str(t.gm, 4000),
          disr: Array.isArray(t.disr) ? t.disr.map(x => str(x, 300)).filter(Boolean).slice(0, 20) : [],
        }));
        if (M.phase === 'processing') M.terrNext = list; else M.territories = list;
        await this.saveMeta(); return { ok: true };
      }
      case 'state.get': {
        gmOnly(); return { state: await this.factionState(a.fid) };
      }
      case 'state.save': {
        gmOnly(); const f = this.fac(a.fid), st = a.state;
        if (!st || typeof st !== 'object') fail('Bad state.');
        await this.saveFactionState(f.id, st);
        return { ok: true };
      }

      // ----- GM: the turn cycle -----
      case 'turn.start': {
        gmOnly();
        if (M.phase !== 'setup') fail('The game has already started.');
        if (!this.players().length) fail('Add at least one player faction first.');
        M.turn = 1; M.phase = 'open';
        const d1 = G.startDate(M.scenario); M.calendar = d1 ? { 1: d1 } : {};
        for (const f of this.players()) {
          const st = (await this.get('state:' + f.id)) || G.emptyState(M.scenario);
          await this.put(this.sheetKey(1, f.id), { start: st, draft: G.emptyDraft(), v: {}, status: 'draft', gmSide: (await this.get('brief:' + f.id))?.text || '' });
        }
        M.marketHistory = [{ turn: 1, prices: Object.fromEntries(M.scenario.items.map(i => [i.id, i.price])) }];
        await this.saveMeta(); return { ok: true };
      }
      case 'brief.save': {   // the GM's opening report to a faction, shown on its Turn 1 sheet
        gmOnly(); this.fac(a.fid);
        if (M.phase === 'setup') await this.put('brief:' + a.fid, { text: str(a.text, 300_000) });
        else { const k = this.sheetKey(M.turn, a.fid), s = await this.get(k); if (s) { s.gmSide = str(a.text, 300_000); await this.put(k, s); } }
        return { ok: true };
      }
      case 'brief.get': {
        gmOnly(); this.fac(a.fid);
        if (M.phase === 'setup') return { text: (await this.get('brief:' + a.fid))?.text || '' };
        return { text: (await this.sheet(M.turn, a.fid))?.gmSide || '' };
      }
      case 'turn.process': {
        gmOnly();
        if (M.phase !== 'open') fail('No open turn to process.');
        // keep this turn's prices, rules and map, so the archive and PDFs show the numbers as they were
        const { res, notes, tmap } = await this.computeTurn(true);
        await this.put('snap:' + M.turn, { scenario: M.scenario, territories: M.territories.map(t => this.publicTerritory(t)), transfers: tmap });
        for (const [fid, { s, r }] of Object.entries(res)) {
          const k = `proc:${M.turn}:${fid}`, old = (await this.get(k)) || {};
          await this.put(k, { state: this.applyMoves(r.end, old.moves), moves: old.moves || {}, gmSide: old.gmSide || '', submitted: s.status === 'submitted', warnings: r.warnings.length, edited: false, notes: notes[fid] || [] });
        }
        // the GM's to-do list, keeping notes and ticks from an earlier pass at this turn
        const npcStates = {};
        for (const f of M.factions.filter(x => x.npc)) npcStates[f.id] = (await this.get('state:' + f.id)) || G.emptyState(M.scenario);
        const sheets = Object.fromEntries(Object.entries(res).map(([fid, { s, r }]) => [fid, { draft: s.draft, start: s.start, status: s.status, r }]));
        const fresh = G.buildTasks({ scen: M.scenario, factions: M.factions, territories: M.territories, sheets, npcStates, adj: (await this.mapDoc()).adj });
        await this.put('tasks:' + M.turn, { list: G.mergeTasks(fresh, (await this.get('tasks:' + M.turn))?.list || []) });
        const totals = G.marketTotals(Object.values(res).map(x => x.r));
        M.proc = { totals, overrides: M.proc?.overrides || {}, at: Date.now() };
        M.terrNext = G.clone(M.territories);
        M.phase = 'processing';
        await this.saveMeta(); return { ok: true };
      }
      case 'turn.reopen': {
        gmOnly();
        if (M.phase !== 'processing') fail('The turn isn’t being processed.');
        M.phase = 'open'; M.terrNext = null;   // proc records keep the GM's written reports; states are recomputed on the next Process
        await this.saveMeta(); return { ok: true };
      }
      case 'proc.save': {
        gmOnly();
        if (M.phase !== 'processing') fail('The turn isn’t being processed.');
        const k = `proc:${M.turn}:${a.fid}`, p = (await this.get(k)) || fail('No processing record for that faction.');
        if (a.gmSide != null) p.gmSide = str(a.gmSide, 300_000);
        if (a.recompute) {
          const { res, notes } = await this.computeTurn();
          p.state = this.applyMoves(res[a.fid]?.r.end || p.state, p.moves); p.notes = notes[a.fid] || []; p.edited = false;
        }
        await this.put(k, p); return { proc: p };
      }
      case 'market.override': {
        gmOnly();
        if (M.phase !== 'processing') fail('Market prices are set while processing a turn.');
        const id = str(a.item, 60);
        if (a.price === null || a.price === '') delete M.proc.overrides[id];
        else M.proc.overrides[id] = Math.max(0, Number(a.price) || 0);
        await this.saveMeta(); return { ok: true };
      }
      case 'turn.release': {
        gmOnly();
        if (M.phase !== 'processing') fail('Process the turn before releasing it.');
        const n = M.turn;
        for (const f of this.players()) {
          const p = await this.get(`proc:${n}:${f.id}`);
          const st = p?.state || (await this.sheet(n, f.id))?.start || G.emptyState(M.scenario);
          await this.put(this.sheetKey(n + 1, f.id), { start: st, draft: G.emptyDraft(), v: {}, status: 'draft', gmSide: p?.gmSide || '' });
        }
        // the market moves
        const preview = G.marketPreview(M.scenario, M.proc?.totals);
        const prices = {};
        for (const r of preview) {
          const item = M.scenario.items.find(i => i.id === r.id);
          const o = M.proc?.overrides?.[r.id];
          item.price = o != null ? o : r.next; prices[r.id] = item.price;
        }
        M.marketHistory.push({ turn: n + 1, prices, totals: M.proc?.totals });
        if (M.marketHistory.length > 200) M.marketHistory = M.marketHistory.slice(-200);
        if (M.terrNext) M.territories = M.terrNext;
        M.terrNext = null; M.proc = null;
        // the clock moves on by however much time the GM says this turn covered
        const now = G.dateOf(M.scenario, n, M.calendar);
        if (now) {
          const adv = { n: Math.min(1000, Math.max(0, Math.round(Number(a.advance?.n) || 0))), unit: G.UNITS.includes(a.advance?.unit) ? a.advance.unit : 'months' };
          if (!a.advance) Object.assign(adv, M.lastAdvance || G.defaultAdvance(M.scenario));
          M.calendar ||= {}; M.calendar[n] = now; M.calendar[n + 1] = G.advanceDate(now, adv); M.lastAdvance = adv;
        }
        M.turn = n + 1; M.phase = 'open'; M.deadlines = { trade: '', submit: '' };
        await this.saveMeta(); return { ok: true, turn: M.turn };
      }
      // ----- diplomacy: agreements between nations -----
      case 'agr.propose': {
        const x = a.agreement || {}, agrs = await this.agrs();
        const from = gm ? str(x.from, 20) : me.faction, to = str(x.with, 20);
        const F = this.fac(from), T = this.fac(to);
        if (from === to) fail('Pick another nation to make an agreement with.');
        if (!gm && F.npc) fail('That isn’t your nation.', 403);
        const terms = (Array.isArray(x.terms) ? x.terms : []).slice(0, 24).map(t => ({
          id: str(t.id, 20) || G.rid('t'), from: t.from === to ? to : from, to: t.from === to ? from : to,
          item: str(t.item, 60), qty: Math.max(0, Math.round(Number(t.qty) || 0)), amount: Math.max(0, Math.round(Number(t.amount) || 0)),
          later: !!t.later, when: str(t.when, 200),
        })).filter(t => (t.item ? t.qty > 0 : t.amount > 0));
        if (!terms.length) fail('Add at least one term with an amount.');
        const ag = {
          id: G.rid('a'), title: str(x.title, 120).trim() || `${F.name} and ${T.name}`, parties: [from, to], proposer: from, pending: to, by: me.name,
          status: 'proposed', schedule: x.schedule === 'every' ? 'every' : 'once', turns: Math.max(0, Math.round(Number(x.turns) || 0)),
          vis: x.vis === 'public' ? 'public' : 'secret', text: str(x.text, 30_000), terms, settled: {}, history: [], created: Date.now(),
        };
        this.logAgr(ag, `${me.name}${gm ? ' (GM)' : ''} proposed it for ${F.name}.`);
        if (gm && x.activate) { this.activate(ag); this.logAgr(ag, `Put in force by the GM, from Turn ${ag.startTurn}.`); }
        agrs.push(ag); await this.put('agr', agrs);
        return { id: ag.id, status: ag.status };
      }
      case 'agr.respond': case 'agr.withdraw': case 'agr.cancel': case 'agr.settle': case 'agr.void': {
        const agrs = await this.agrs(), ag = agrs.find(x => x.id === a.id) || fail('No such agreement.');
        const mine = ag.parties.includes(me.faction), who = `${me.name}${gm ? ' (GM)' : ''}`;
        if (op === 'agr.respond') {
          if (ag.status !== 'proposed') fail('That proposal has already been answered.');
          if (!gm && me.faction !== ag.pending) fail('It’s up to the other nation to answer that.', 403);
          const answering = this.fac(ag.pending).name;
          if (a.accept) { this.activate(ag); this.logAgr(ag, `${who} accepted for ${answering}. In force from Turn ${ag.startTurn}.`); }
          else { ag.status = 'declined'; ag.pending = ''; this.logAgr(ag, `${who} declined.`); }
        } else if (op === 'agr.withdraw') {
          if (ag.status !== 'proposed') fail('Only open proposals can be withdrawn.');
          if (!gm && me.faction !== ag.proposer) fail('Only the nation that proposed it can withdraw it.', 403);
          ag.status = 'withdrawn'; ag.pending = ''; this.logAgr(ag, `${who} withdrew the proposal.`);
        } else if (op === 'agr.cancel') {
          if (ag.status !== 'active') fail('Only agreements in force can be cancelled.');
          if (!gm && !mine) fail('That isn’t your agreement.', 403);
          ag.status = 'cancelled'; ag.endTurn = M.turn;
          this.logAgr(ag, `${who} cancelled it. ${ag.startTurn <= M.turn ? `Turn ${M.turn} is the last turn it applies.` : 'It never took effect.'}`);
        } else if (op === 'agr.settle') {
          const t = ag.terms.find(x => x.id === a.term) || fail('No such term.');
          if (!t.later) fail('That term isn’t deferred.');
          if (!gm && me.faction !== t.from) fail('Only the nation that owes it can settle it.', 403);
          if (M.phase !== 'open') fail('Settle it while a turn is open.');
          if (!['active', 'cancelled'].includes(ag.status)) fail('That agreement isn’t in force.');
          if (a.undo) { if (ag.settled[t.id] !== M.turn) fail('It wasn’t settled this turn.'); delete ag.settled[t.id]; this.logAgr(ag, `${who} took back the settlement.`); }
          else { if (ag.settled[t.id]) fail(`Already settled in Turn ${ag.settled[t.id]}.`); ag.settled[t.id] = M.turn; this.logAgr(ag, `${who} settled a deferred term in Turn ${M.turn}.`); }
        } else {
          gmOnly(); ag.status = 'void'; ag.pending = ''; this.logAgr(ag, `Voided by the GM.`);
        }
        await this.put('agr', agrs);
        return { ok: true, status: ag.status };
      }

      // ----- the GM's to-do list for the turn being processed -----
      case 'tasks.get': {
        gmOnly();
        const list = (await this.get('tasks:' + M.turn))?.list || [];
        const forces = {};   // for the dice roller: every nation's HQs and units, as they stand
        for (const f of M.factions) {
          const st = await this.factionState(f.id), sc = M.scenario;
          const units = st.units || [], hqs = [...(st.hqs || []), { id: 'reserve', name: 'Supreme HQ and reserve' }];
          forces[f.id] = hqs.map(h => ({ id: h.id, name: h.name, units: units.filter(u => (h.id === 'reserve' ? !(st.hqs || []).some(x => x.id === u.hq) : u.hq === h.id))
            .map(u => ({ name: u.name, type: G.unitTypeOf(sc, u.type).name, lv: G.levelOf(sc, u), tags: G.unitTypeOf(sc, u.type).tags || '' })) })).filter(h => h.units.length);
        }
        return { tasks: list, forces, turn: M.turn };
      }
      case 'task.save': case 'task.add': case 'task.remove': case 'tasks.mark': {
        gmOnly();
        const k = 'tasks:' + M.turn, doc = (await this.get(k)) || { list: [] };
        if (op === 'task.add') {
          if (a.fid) this.fac(a.fid);
          const t = { id: G.rid('m'), fid: str(a.fid, 20), kind: 'mine', ref: '', title: str(a.title, 200).trim() || 'Untitled task', target: str(a.target, 120), text: '', helper: [], done: false, note: '', inReport: false, group: '', groupName: str(a.target, 120) };
          doc.list.push(t); await this.put(k, doc); return { task: t };
        }
        if (op === 'tasks.mark') {
          const ids = new Set((a.ids || []).map(x => str(x, 120)));
          for (const t of doc.list) if (ids.has(t.id)) t.inReport = !!a.inReport;
          await this.put(k, doc); return { ok: true };
        }
        const t = doc.list.find(x => x.id === a.id) || fail('That task is no longer on the list.');
        if (op === 'task.remove') { if (t.kind !== 'mine') fail('Only tasks you added can be removed. Tick it done instead.'); doc.list = doc.list.filter(x => x !== t); }
        else { if (a.note != null) t.note = str(a.note, 30_000); if (a.done != null) t.done = !!a.done; }
        await this.put(k, doc); return { ok: true };
      }

      case 'calendar.set': {   // correct the date of the current turn
        gmOnly();
        if (!M.turn) fail('Set the starting date under Rules and scenario.');
        const d = a.date || {}, y = Math.round(Number(d.y)), m = Math.round(Number(d.m)), w = Math.round(Number(d.w) || 0);
        if (!Number.isFinite(y) || m < 1 || m > 12 || w < 0 || w > 4) fail('That isn’t a valid date.');
        M.calendar ||= {}; M.calendar[M.turn] = { y, m, w };
        await this.saveMeta(); return { ok: true };
      }
      case 'sheet.unlock': {
        gmOnly();
        const k = this.sheetKey(M.turn, a.fid), s = (await this.get(k)) || fail('No sheet.');
        s.status = 'draft'; await this.put(k, s); return { ok: true };
      }
      case 'game.export': {
        gmOnly();
        const all = await this.ctx.storage.list();
        const out = {};
        for (const [k, v] of all) if (!/^img(p|up)?:/.test(k)) out[k] = v;
        return { backup: out, exported: Date.now() };
      }
      default: fail('Unknown action: ' + op);
    }
  }
}
