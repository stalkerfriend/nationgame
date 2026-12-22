// Nation Game in the browser: the turn sheet with its running ledger, and the GM's tools.
import * as G from './shared.js';
import { createMap } from './map.js';

const { esc: e, num, money, rid } = G;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LEVEL_DIE = ['—', 'd6', 'd8', 'd10', 'd12', 'd20', 'd20+'];

const S = {
  code: '', key: '', D: null, tab: '', cur: null, as: '', gmTab: '',
  dirty: {}, timers: {}, saving: 0, err: '',
  scen: null, terr: null, st: null, stFid: '', pf: null, tx: {}, dl: null,
  sel: {}, pv: {}, msgs: [], news: null, showAll: false,
  tasks: [], taskMap: {}, forces: {}, justDone: new Set(), dice: { fac: '', hq: '', armor: false }, rolls: [],
};

// ---------- server ----------
async function api(op, args = {}) {
  if (S.as) {
    if (op === 'load') args = { as: S.as, ...args };
    else if (['sheet.get', 'msg.list', 'archive.get'].includes(op) && args.fid === undefined) args = { ...args, fid: S.as };
  }
  const r = await fetch(`/api/game/${S.code}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-key': S.key }, body: JSON.stringify({ op, ...args }),
  });
  const j = await r.json().catch(() => ({ error: 'The server sent back something unreadable. Try again in a moment.' }));
  if (!r.ok || j.error) throw new Error(j.error || `The server said ${r.status}.`);
  return j;
}

// ---------- small view helpers ----------
const isGM = () => S.D?.me.role === 'gm';
const fac = id => S.D?.factions.find(f => f.id === id);
const facName = id => (id === '?' ? 'Unknown' : fac(id)?.name || '—');
const players = () => S.D.factions.filter(f => !f.npc);
const scen = () => S.D.scenario;
const opt = (v, l, cur) => `<option value="${e(v)}"${String(v) === String(cur ?? '') ? ' selected' : ''}>${e(l)}</option>`;
const flagImg = (f, cls = '') => f?.flag
  ? `<img class="flag ${cls}" src="${e(f.flag)}" alt="Flag of ${e(f.name)}">`
  : `<span class="flag ${cls}" style="--fc:${e(f?.color || '#999')}" aria-hidden="true"></span>`;
const tlabel = n => S.D.game.labels?.[n] || G.turnLabel(scen(), n);
const unitOpts = cur => G.UNITS.map(u => opt(u, u, cur)).join('');
const when = ts => ts ? new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
function deadline(v) {
  if (!v) return '';
  const t = new Date(v), d = t - Date.now(), days = Math.round(d / 864e5), hrs = Math.round(d / 36e5);
  const rel = d < 0 ? 'passed' : hrs < 36 ? `in ${Math.max(1, hrs)} hour${hrs === 1 ? '' : 's'}` : `in ${days} days`;
  return `${t.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (${rel})`;
}
const ro = root => !!S.as || (root === 'd' && S.cur?.ro);
const dis = root => (ro(root) ? ' disabled' : '');

function fIn(root, path, val, o = {}) {
  const t = o.n ? 'number' : o.type || 'text';
  return `<input type="${t}" data-b="${root}:${path}"${o.names ? ` data-names="${e(o.names)}"` : ''}${o.n ? ` data-t="${o.n}" step="any"` : ''} value="${e(val ?? '')}"${o.ph ? ` placeholder="${e(o.ph)}"` : ''}${o.w ? ` style="width:${o.w}"` : ''}${o.list ? ` list="${o.list}"` : ''}${o.label ? ` aria-label="${e(o.label)}"` : ''}${dis(root)}>`;
}
const fNum = (root, path, val, o = {}) => fIn(root, path, val, { ...o, n: o.blank ? 'n?' : 'n' });
const fSel = (root, path, val, opts, o = {}) =>
  `<select data-b="${root}:${path}"${o.kind ? ` data-kind="${o.kind}"` : ''}${o.r ? ' data-r' : ''}${o.label ? ` aria-label="${e(o.label)}"` : ''}${dis(root)}>${opts}</select>`;
const fCb = (root, path, val, label) =>
  `<label class="cb"><input type="checkbox" data-b="${root}:${path}"${val ? ' checked' : ''}${dis(root)}> ${e(label)}</label>`;
const fTa = (root, path, val, o = {}) =>
  `<textarea data-b="${root}:${path}"${o.t ? ` data-t="${o.t}"` : ''} rows="${o.rows || 3}"${o.ph ? ` placeholder="${e(o.ph)}"` : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.label ? ` aria-label="${e(o.label)}"` : ''}${dis(root)}>${e(Array.isArray(val) ? val.join('\n') : val ?? '')}</textarea>`;
const lab = (text, field, cls = '') => `<label class="f ${cls}">${e(text)}${field}</label>`;

function mdbox(root, path, val, o = {}) {
  const k = `${root}:${path}`, show = S.pv[k] || ro(root);
  return `<div class="mdbox"><div class="bar2"><span class="small muted">${e(o.label || '')}</span><span class="spacer"></span>
    ${ro(root) ? '' : `<button class="btn q sm" data-a="img" data-k="${e(k)}"${show ? ' disabled' : ''}>Add image</button>
    <button class="btn q sm" data-a="pv" data-k="${e(k)}">${show ? 'Edit' : 'Preview'}</button>`}</div>
    ${show ? `<div class="preview prose">${G.md(val) || '<p class="muted">Nothing written.</p>'}</div>`
      : fTa(root, path, val, { rows: o.rows || 8, cls: 'prose-in', ph: o.ph || 'Write here. **Bold**, *italics*, # headings, - lists and > quotes all work.', label: o.label })}</div>`;
}

// option lists
function itemOpts(cur, filter = () => true, blank = 'Pick an item') {
  const by = {};
  for (const i of scen().items) if (filter(i)) (by[i.group || 'Other'] ||= []).push(i);
  return opt('', blank, cur) + Object.entries(by).map(([g, list]) => `<optgroup label="${e(g)}">${list.map(i => opt(i.id, i.name, cur)).join('')}</optgroup>`).join('')
    + (cur && !scen().items.some(i => i.id === cur) ? opt(cur, G.itemName(scen(), cur), cur) : '');
}
const indexOpts = (cur, blank = 'Pick an index') => opt('', blank, cur) + scen().indices.map(x => opt(x.id, x.name, cur)).join('');
const branchOpts = cur => scen().branches.map(b => opt(b.id, b.name, cur)).join('');
const typeOpts = cur => opt('', 'Pick an asset type', cur)
  + `<optgroup label="Civilian">${scen().assetTypes.filter(t => !t.military).map(t => opt(t.id, t.name, cur)).join('')}</optgroup>`
  + `<optgroup label="Military">${scen().assetTypes.filter(t => t.military).map(t => opt(t.id, t.name, cur)).join('')}</optgroup>`;
const utypeOpts = cur => opt('', 'Pick a unit type', cur) + scen().branches.map(b =>
  `<optgroup label="${e(b.name)}">${scen().unitTypes.filter(u => u.branch === b.id).map(u => opt(u.id, u.name, cur)).join('')}</optgroup>`).join('');
const facOpts = (cur, blank = 'Nobody') => opt('', blank, cur) + opt('?', 'Unknown', cur) + S.D.factions.map(f => opt(f.id, f.name + (f.npc ? ' (NPC)' : ''), cur)).join('');
const terrList = () => `<datalist id="terrs">${S.D.territories.map(t => `<option value="${e(t.name)}">`).join('')}</datalist>`;

function rows(root, path, list, cols, o = {}) {
  const R = ro(root), L = list || [];
  const head = cols.map(c => `<th class="${c.num ? 'num' : ''}">${e(c.h)}</th>`).join('') + (o.calc ? `<th class="num">${e(o.calc.h)}</th>` : '') + (R ? '' : '<th aria-label="Remove"></th>');
  const body = L.map((r, i) => `<tr>${cols.map(c => `<td class="${c.cls || ''}${c.num ? ' num' : ''}">${c.f(r, `${path}.${i}`, i)}</td>`).join('')}${o.calc ? `<td class="calc" data-calc="${o.calc.k}:${e(r.id)}"></td>` : ''}${R ? '' : `<td><button class="x" data-a="del" data-b="${root}:${path}" data-i="${i}" aria-label="Remove this row" title="Remove">×</button></td>`}</tr>`).join('');
  const empty = !L.length ? `<tr><td colspan="${cols.length + 2}" class="muted small">${e(o.empty || 'Nothing here yet.')}</td></tr>` : '';
  return `<div class="tbl-wrap"><table class="t"><thead><tr>${head}</tr></thead><tbody>${body || empty}</tbody></table></div>`
    + (R || !o.add ? '' : `<button class="add" data-a="add" data-b="${root}:${path}" data-tpl="${o.tpl}">${e(o.add)}</button>`);
}
function blocks(root, path, list, inner, o = {}) {
  const R = ro(root), L = list || [];
  const out = L.map((r, i) => `<div class="blk">${R ? '' : `<button class="x" style="float:right" data-a="del" data-b="${root}:${path}" data-i="${i}" aria-label="Remove">×</button>`}${inner(r, `${path}.${i}`, i)}</div>`).join('');
  return (out || (R ? `<p class="muted small">${e(o.empty || 'None.')}</p>` : ''))
    + (R || !o.add ? '' : `<button class="add" data-a="add" data-b="${root}:${path}" data-tpl="${o.tpl}">${e(o.add)}</button>`);
}
const sec = (n, id, title, body, tail = '') => `<section class="sec" id="sec-${id}"><h2><span class="n">${n}</span>${e(title)}${tail ? `<span class="tail">${tail}</span>` : ''}</h2>${body}</section>`;
const paperMsg = (title, text, extra = '') => `<div class="paper narrow"><h1>${e(title)}</h1><p class="hint">${text}</p>${extra}</div>`;

// ---------- paths, binding and saving ----------
function getPath(o, p) { return p.split('.').reduce((x, k) => (x == null ? x : x[k]), o); }
function setPath(o, p, v) {
  const ks = p.split('.'); let x = o;
  ks.slice(0, -1).forEach((k, i) => { if (x[k] == null || typeof x[k] !== 'object') x[k] = /^\d+$/.test(ks[i + 1]) ? [] : {}; x = x[k]; });
  x[ks[ks.length - 1]] = v;
}
const top = p => p.split('.')[0];
const ROOTS = {
  d: { obj: () => S.cur.sheet.draft, key: p => 'd:' + top(p), saver: p => { const sec = top(p); return () => saveSection(sec); } },
  sc: { obj: () => S.scen, key: () => 'sc', saver: () => { const sc = S.scen; return async () => { await api('scenario.save', { scenario: sc }); S.D.scenario = G.clone(sc); }; } },
  tr: { obj: () => S.terr, key: () => 'tr', saver: () => { const list = S.terr, next = S.D.game.phase === 'processing'; return async () => { await api('territories.save', { list }); if (next) S.D.terrNext = G.clone(list); else S.D.territories = G.clone(list); }; } },
  st: { obj: () => S.st, key: () => 'st:' + S.stFid, saver: () => { const fid = S.stFid, state = S.st; return () => api('state.save', { fid, state }); } },
  pf: { after: () => Object.assign(fac(S.pf.id) || {}, S.pf), obj: () => S.pf, key: () => 'pf:' + S.pf.id, saver: () => { const p = S.pf; return async () => { await api('faction.profile', { fid: p.id, profile: p }); Object.assign(fac(p.id), p); }; } },
  tx: { obj: () => S.tx, key: p => 'tx:' + top(p) + ':' + (S.sel.proc || '') + (S.sel.fac || '') + (S.sel.newsTurn || ''), saver: p => TX[top(p)]() },
  tk: { obj: () => S.taskMap, key: p => 'tk:' + p.split('.')[0], saver: p => { const id = p.split('.')[0], t = S.taskMap[id]; return () => api('task.save', { id, note: t.note, done: t.done }); } },
  na: { local: true, obj: () => (S.na ||= newAgr()), key: () => 'na', saver: () => () => {} },
  dl: { obj: () => S.dl, key: () => 'dl', saver: () => { const dl = S.dl; return async () => { await api('game.save', { deadlines: dl }); S.D.game.deadlines = G.clone(dl); }; } },
};
const TX = {
  gmSide: () => { const fid = S.sel.proc, t = S.tx.gmSide; return () => api('proc.save', { fid, gmSide: t }); },
  news: () => { const turn = S.sel.newsTurn, text = S.tx.news; return () => api('news.save', { turn, text }); },
  brief: () => { const fid = S.sel.fac, text = S.tx.brief; return () => api('brief.save', { fid, text }); },
  gmNotes: () => { const fid = S.sel.fac, t = S.tx.gmNotes; return async () => { await api('faction.gm', { fid, gmNotes: t }); fac(fid).gmNotes = t; }; },
};

async function saveSection(sec) {
  const s = S.cur.sheet, base = s.v?.[sec] || 0;
  const r = await api('sheet.save', { fid: S.cur.fid, section: sec, value: s.draft[sec], base });
  if (r.conflict) {
    const mine = confirm(`${r.by} changed the "${SECTION_NAME[sec] || sec}" part of this sheet while you were editing it.\n\nOK keeps your version and replaces theirs.\nCancel loads their version instead.`);
    s.v = { ...s.v, [sec]: r.v };
    if (mine) return saveSection(sec);
    s.draft[sec] = r.value; render(); return;
  }
  s.v = { ...s.v, [sec]: r.v }; s.savedAt = r.savedAt;
}
const SECTION_NAME = { income: 'One-off income', mods: 'Index adjustments', trade: 'Trade', make: 'Factory orders', build: 'Industry', mil: 'Military', recon: 'Recon', ops: 'Military operations', inf: 'Influence', infBuy: 'Influence', infSell: 'Influence', intr: 'Intrigue', agents: 'Agents', projects: 'Special projects', narrative: 'Narrative', press: 'Press releases', summary: 'Notes to the GM' };

function schedule(key, fn, delay = 900) {
  S.dirty[key] = fn; clearTimeout(S.timers[key]);
  S.timers[key] = setTimeout(() => runSave(key), delay);
  setSave();
}
async function runSave(key) {
  const fn = S.dirty[key]; if (!fn) return;
  delete S.dirty[key]; clearTimeout(S.timers[key]);
  S.saving++; setSave();
  try { await fn(); S.err = ''; }
  catch (err) { S.err = err.message; toast(err.message, true); }
  finally { S.saving--; setSave(); }
}
const flushAll = () => Promise.all(Object.keys(S.dirty).map(runSave));
function setSave() {
  const el = $('#savestate'); if (!el) return;
  const pending = Object.keys(S.dirty).length;
  el.className = 'savestate' + (S.err ? ' err' : '');
  el.textContent = S.saving ? 'Saving…' : pending ? 'Unsaved changes' : S.err ? 'Not saved: ' + S.err : 'All changes saved';
}
window.addEventListener('beforeunload', ev => { if (Object.keys(S.dirty).length || S.saving) { ev.preventDefault(); ev.returnValue = ''; } });

function bind(el) {
  if (S.as) return;   // looking, not touching
  const i = el.dataset.b.indexOf(':'), root = el.dataset.b.slice(0, i), path = el.dataset.b.slice(i + 1), R = ROOTS[root];
  if (!R) return;
  const t = el.dataset.t;
  let v;
  if (el.type === 'checkbox') v = el.checked;
  else if (t === 'n') v = el.value === '' ? 0 : Number(el.value);
  else if (t === 'n?') v = el.value === '' ? '' : Number(el.value);
  else if (t === 'lines') v = el.value.split('\n').map(s => s.trim()).filter(Boolean);
  else if (el.tagName === 'SELECT' && el.dataset.b === 'sc:startWeek') v = Number(el.value);
  else if (el.tagName === 'SELECT' && /^na:terms\.\d+\.later$/.test(el.dataset.b)) v = el.value === 'later';
  else v = el.value;
  setPath(R.obj(), path, v);
  R.after?.();
  if (!R.local) schedule(R.key(path), R.saver(path));
  if (root === 'd') recalc();
  if (root === 'tk' && path.endsWith('.done')) S.justDone.add(path.slice(0, -5));
}

// ---------- the ledger ----------
function compute() {
  const c = S.cur; if (!c?.sheet) return null;
  return G.computeSheet(c.snap?.scenario || scen(), c.sheet.start, c.sheet.draft, { territories: c.snap?.territories || S.D.territories, fid: c.fid, transfers: transfersFor(c) });
}
const names = () => Object.fromEntries(S.D.factions.map(f => [f.id, f.name]));
function transfersFor(c) {
  if (c.mode === 'archive') return c.snap?.transfers?.[c.fid] || [];
  return G.dueTransfers(S.D.agreements || [], c.fid, c.turn, names());
}
function recalc() {
  if (!S.cur?.sheet) return;
  S.cur.res = compute();
  for (const el of $$('[data-calc]')) {
    const [k, arg] = el.dataset.calc.split(':');
    if (CALC[k]) el.innerHTML = CALC[k](arg);
  }
}
const PHASE_SEC = { finance: 'finance', trade: 'trade', generation: 'gen', industry: 'industry', military: 'military', influence: 'influence', intrigue: 'intrigue', agents: 'agents' };
const PHASE_NAME = { finance: 'Finance', trade: 'Trade', generation: 'Asset generation', industry: 'Industry', military: 'Military', influence: 'Influence', intrigue: 'Intrigue', agents: 'Agents' };
const CALC = {
  agreed() {
    const A = S.cur.res.agreed || [], sc = scen();
    if (!A.length) return '';
    return `<h4>Agreements this turn</h4><p class="hint">From Diplomacy. They happen automatically, on both nations’ sheets, before your own trades.</p>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Agreement</th><th>With</th><th>What</th><th class="num">Result</th></tr></thead><tbody>${A.map(t => `<tr><td>${e(t.title)}${t.later ? ' <span class="flagline">settling an IOU</span>' : ''}</td><td>${e(t.party)}</td><td>${t.dir === 'out' ? 'You give' : 'You receive'}</td>
      <td class="num"><span class="${t.dir === 'out' ? 'neg' : 'pos'}">${t.item ? `${t.dir === 'out' ? '−' : '+'}${t.qty} ${e(G.itemName(sc, t.item))}` : G.signed(t.dir === 'out' ? -t.amount : t.amount, sc.currency)}</span>${t.short ? `<div class="neg small">${t.item ? `${t.short} short` : `${money(t.short, sc.currency)} short`}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  },
  ledger() {
    const r = S.cur.res, sc = scen(), cur = sc.currency || '$';
    const cols = [['start', 'Start'], ['finance', 'Fin.'], ['trade', 'Trade'], ['generation', 'Stock'], ['industry', 'Ind.'], ['military', 'Mil.'], ['end', 'End']];
    const at = Object.fromEntries(r.snaps.map(s => [s.phase, s]));
    const keys = [...new Set(r.snaps.flatMap(s => Object.entries(s.items).filter(([, q]) => q).map(([k]) => k)))]
      .sort((a, b) => G.itemName(sc, a).localeCompare(G.itemName(sc, b)));
    const cell = (v, isMoney) => `<td class="${v < 0 ? 'neg' : ''}">${isMoney ? (v < 0 ? '−' : '') + Math.abs(Math.round(v)).toLocaleString() : v}</td>`;
    const rowsHtml = `<tr class="money"><td>${e(cur)} Money</td>${cols.map(([k]) => cell(at[k]?.money ?? 0, true)).join('')}</tr>`
      + keys.map(k => `<tr><td title="${e(G.itemName(sc, k))}">${e(G.itemName(sc, k))}</td>${cols.map(([p]) => cell(num(at[p]?.items[k]), false)).join('')}</tr>`).join('');
    const W = r.warnings;
    const warns = W.length
      ? `<h4>${W.length} thing${W.length === 1 ? '' : 's'} to check</h4>${W.map(w => `<button class="w" data-a="goto" data-v="sec-${PHASE_SEC[w.phase] || 'finance'}">${e(w.msg)} <em>${e(PHASE_NAME[w.phase] || '')}</em></button>`).join('')}`
      : '<h4 class="ok">Everything balances</h4>';
    return `<h3 data-a="ledger">Ledger <span class="small muted">${W.length ? `${W.length} to check` : 'balanced'}</span></h3>
      <div class="tbl-wrap" style="margin:0"><table><thead><tr><th>After</th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>${rowsHtml}</tbody></table></div>
      <div class="warns">${warns}</div>
      <div class="foot">Each column is what you hold after that step. Shortfalls are flagged, not blocked: the GM has the final say.</div>`;
  },
  indices() {
    const r = S.cur.res;
    return scen().indices.map(x => {
      const b = num(r.base[x.id]), f = num(r.eff[x.id]);
      return `<span class="chip" title="${e((r.why[x.id] || []).join(', ') || 'No boosts')}">${e(x.name)} <b>${b}</b>${f !== b ? ` (${f})` : ''}</span>`;
    }).join('');
  },
  finance() {
    const f = S.cur.res.finance, cur = scen().currency;
    return `<div class="tbl-wrap"><table class="t"><tbody>
      <tr><td>Carried over from last turn</td><td></td><td class="num">${money(f.start, cur)}</td></tr>
      ${f.lines.map(l => `<tr><td>${e(l.label)}</td><td class="note">${e(l.note || '')}</td><td class="num ${l.amount < 0 ? 'neg' : ''}">${G.signed(l.amount, cur)}</td></tr>`).join('')}
      <tr class="total"><td>Available after Finance</td><td></td><td class="num">${money(f.total, cur)}</td></tr></tbody></table></div>`;
  },
  tradeRow(id) {
    const row = S.cur.res.trade.find(t => t.id === id); if (!row) return '';
    const w = S.cur.res.warnings.filter(x => x.ref === id);
    return `${row.cash ? `<span class="${row.cash < 0 ? 'neg' : 'pos'}">${G.signed(row.cash, scen().currency)}</span>` : '<span class="muted">—</span>'}
      ${row.unit != null ? `<div class="note">@ ${money(row.unit, scen().currency)} each</div>` : ''}
      ${row.flags.map(f => `<div class="flagline">${e(f)}</div>`).join('')}${w.map(x => `<div class="neg small">${e(x.msg.replace(/^Trade: [^:]+: /, ''))}</div>`).join('')}`;
  },
  gen() {
    const r = S.cur.res, sc = scen();
    const lines = r.gen.map(g => `<tr><td>${e(g.label)}</td><td class="note">${e(g.note || '')}</td><td class="num">${g.cash ? G.signed(g.cash, sc.currency) : `+${g.qty} ${e(G.itemName(sc, g.item))}`}</td></tr>`).join('');
    const food = r.food ? `<tr><td>Feeding your people</td><td class="note">${r.food.need} needed, ${r.food.had} on hand</td><td class="num ${r.food.had < r.food.need ? 'neg' : ''}">−${r.food.need} ${e(G.itemName(sc, r.food.item))}</td></tr>` : '';
    return lines || food ? `<div class="tbl-wrap"><table class="t"><tbody>${lines}${food}</tbody></table></div>` : '<p class="muted small">None of your assets produce anything automatically.</p>';
  },
  makeRow(id) {
    const m = S.cur.res.make.find(x => x.id === id); if (!m) return '';
    const out = Object.entries(m.out).map(([k, q]) => `+${q} ${e(G.itemName(scen(), k))}`).join(', ');
    const w = S.cur.res.warnings.filter(x => x.ref === id).map(x => `<div class="neg small">${e(x.msg)}</div>`).join('');
    return (out || (m.cash ? G.signed(m.cash, scen().currency) : '<span class="muted">—</span>')) + w;
  },
  stock() {
    const s = S.cur.res.snaps.find(x => x.phase === 'generation'), sc = scen();
    const items = Object.entries(s.items).filter(([, q]) => q).map(([k, q]) => `<span class="chip ${q < 0 ? 'neg' : ''}">${e(G.itemName(sc, k))} <b>${q}</b></span>`).join('');
    return `<p><b>${money(s.money, sc.currency)}</b> in the treasury.</p><div class="chips">${items || '<span class="muted">No resources or equipment on hand.</span>'}</div>`;
  },
  buildRow(id) {
    const b = S.cur.res.build.find(x => x.id === id); if (!b) return '';
    const cur = scen().currency, w = S.cur.res.warnings.filter(x => x.ref === id).map(x => `<div class="neg small">${e(x.msg.replace(/^[^:]+: /, ''))}</div>`).join('');
    const mats = G.matsText(scen(), b.mats);
    return `<b>${money(b.cost, cur)}</b>${b.pct && !b.manual ? `<div class="note">${money(b.base, cur)} − ${b.pct}%</div>` : ''}${b.manual ? '<div class="note">cost set by hand</div>' : ''}${mats ? `<div class="note">+ ${e(mats)}</div>` : ''}${w}`;
  },
  hq(id) {
    const h = S.cur.res.military.hqs.find(x => x.id === id); if (!h) return '';
    return `level ${G.ROMAN(h.lv)}: <span class="${h.count > h.cap ? 'neg' : ''}">${h.count} of ${h.cap} units</span>`;
  },
  bases() {
    const b = S.cur.res.military.bases;
    if (!b.length) return '<p class="muted small">You have no bases that can train units.</p>';
    return `<div class="chips">${b.map(x => `<span class="chip ${x.used.length > x.slots ? 'neg' : ''}">${e(x.name || 'Base')} <span class="muted">(${e(G.branchOf(scen(), x.branch).name)})</span> <b>${x.used.length}/${x.slots}</b> slots</span>`).join('')}</div>`;
  },
  inf() {
    const i = S.cur.res.influence;
    return `<p>${i.sources.map(s => `${e(s.label)} ${s.amount}`).join(' + ')} = <b>${i.available} Influence</b>. Operations use ${i.ops}${i.sold ? `, ${i.sold} sold` : ''}.
      <span class="${i.left < 0 ? 'neg' : i.left > 0 ? 'flagline' : 'pos'}">${i.left < 0 ? `${-i.left} over` : i.left > 0 ? `${i.left} left to spend or sell` : 'All allocated.'}</span></p>`;
  },
  intr() {
    const i = S.cur.res.intrigue;
    return `<p>${i.sources.map(s => `${e(s.label)} ${s.amount}`).join(' + ')} = <b>${i.available} Intrigue</b>. Operations use ${i.spent}.
      Your standing Counter-Intrigue is <b>${i.counter}</b>${i.counterOps ? `, plus ${i.counterOps} put into counter-intelligence` : ''}.</p>`;
  },
  agents() { const a = S.cur.res.agents; return `${a.active} of ${a.max} active`; },
  end() {
    const r = S.cur.res, sc = scen(), E = r.end, st = S.cur.sheet.start;
    const items = Object.entries(E.items).map(([k, q]) => `<span class="chip ${q < 0 ? 'neg' : ''}">${e(G.itemName(sc, k))} <b>${q}</b></span>`).join('');
    const ix = Object.entries(E.indices).filter(([k, v]) => num(v) !== num(st.indices?.[k])).map(([k, v]) => `${e(G.indexName(sc, k))} ${num(st.indices?.[k])} → ${v}`);
    const newA = E.assets.filter(a => !st.assets.some(x => x.id === a.id)).map(a => `${e(a.name)}${a.territory ? ` in ${e(a.territory)}` : ''}${a.status === 'building' ? ` (${a.turnsLeft} more turn${a.turnsLeft === 1 ? '' : 's'})` : ''}`);
    const up = E.assets.filter(a => { const o = st.assets.find(x => x.id === a.id); return o && (o.level !== a.level || o.type !== a.type); }).map(a => `${e(a.name)} to level ${a.level}`);
    const newU = E.units.filter(u => !st.units.some(x => x.id === u.id)).map(u => e(u.name));
    return `<p><b>${money(E.money, sc.currency)}</b> carried into next turn.</p><div class="chips">${items || '<span class="muted">No stockpile.</span>'}</div>
      ${ix.length ? `<p>Indices: ${ix.join(', ')}.</p>` : ''}${newA.length ? `<p>New assets: ${newA.join(', ')}.</p>` : ''}${up.length ? `<p>Upgrades: ${up.join(', ')}.</p>` : ''}${newU.length ? `<p>New units: ${newU.join(', ')}.</p>` : ''}
      <p class="hint">This is where your next sheet starts, before the GM applies the results of your operations, battles and intrigue.</p>`;
  },
};

// ---------- the turn sheet ----------
function sheetLayout(top = '', bottom = '') {
  return `<div class="with-ledger"><div>${top}<div class="paper">${sheetBody()}</div>${bottom}</div><aside class="ledger" id="ledger" data-calc="ledger" aria-label="Ledger"></aside></div>`;
}
function sheetHead() {
  const c = S.cur, s = c.sheet, f = fac(c.fid) || { name: '?' }, g = S.D.game, sub = s.status === 'submitted';
  let act = '';
  if (c.mode === 'live' && S.as) {
    act = sub ? '<span class="stamp">SUBMITTED</span>' : `<span class="muted">${g.phase === 'open' ? `Not submitted. Last saved ${when(s.savedAt) || 'never'}${s.savedBy ? ` by ${e(Object.values(s.savedBy).pop())}` : ''}` : 'Not submitted'}</span>`;
  } else if (c.mode === 'live' && g.phase === 'open') {
    act = sub ? `<div class="row end"><span class="stamp${S.justStamped ? ' thunk' : ''}">SUBMITTED</span><button class="btn q" data-a="retract">Retract to make changes</button></div>`
      : `<div class="row end"><span id="savestate" class="savestate"></span><button class="btn big" data-a="submit">Submit turn ${c.turn}</button></div>`;
  } else if (c.mode === 'live' && g.phase === 'processing') {
    act = sub ? '<span class="stamp">SUBMITTED</span>' : '<span class="muted">Locked while the GM processes the turn</span>';
  } else if (c.mode === 'process') {
    act = sub ? `<span class="stamp">SUBMITTED</span>` : '<span class="neg">Not submitted: this is their last saved draft</span>';
  } else if (c.mode === 'archive') act = '<span class="muted">Archived sheet</span>';
  if (c.mode !== 'archive') act += `<div class="row end" style="margin-top:6px"><button class="btn q sm" data-a="pdfnow">Save a PDF copy</button></div>`;
  S.justStamped = false;
  const dl = g.deadlines || {};
  const dls = c.mode === 'live' && g.phase === 'open' && (dl.trade || dl.submit)
    ? `<p class="small">${dl.trade ? `Reach Trade by <b>${e(deadline(dl.trade))}</b>. ` : ''}${dl.submit ? `Submit by <b>${e(deadline(dl.submit))}</b>.` : ''}</p>` : '';
  return `<div class="sheet-head">${flagImg(f)}<div><h1>${e(f.name)}</h1><div class="sub">Turn ${c.turn}: ${e(c.label)}${f.leaders ? `. Led by ${e(f.leaders)}` : ''}</div>${dls}</div><div class="head-act">${act}</div></div>`;
}
function sheetBody() {
  const c = S.cur, s = c.sheet, st = s.start, d = s.draft, sc = scen();
  d.mil ||= { hq: {}, u: {}, hqt: {}, raise: [] };
  const report = s.gmSide ? `<div class="report"><h3>Report from the GM</h3><div class="prose">${G.md(s.gmSide)}</div></div>` : '';
  const factories = st.assets.filter(a => G.typeOf(sc, a.type).factory);
  const bases = st.assets.filter(a => G.typeOf(sc, a.type).train);
  const agents = st.agents || [];
  const agentOpts = cur => opt('', 'No agent', cur) + agents.map(a => opt(a.id, a.name, cur)).join('');
  const hqOpts = (cur, blank) => opt('', blank, cur) + st.hqs.map(h => opt(h.id, h.name, cur)).join('') + opt('reserve', 'Reserve', cur) + opt('shq', 'Supreme HQ', cur);
  const baseOpts = cur => opt('', '—', cur) + bases.map(a => opt(a.id, `${a.name || G.typeOf(sc, a.type).name}${a.territory ? ` (${a.territory})` : ''}`, cur)).join('');
  const others = S.D.factions.filter(f => f.id !== c.fid);

  const finance = sec(1, 'finance', 'Finance', `
    <div class="chips" data-calc="indices"></div>
    <div data-calc="finance"></div>
    <h4>One-off income this turn</h4>
    ${rows('d', 'income', d.income, [
      { h: 'Source', f: (r, p) => fIn('d', p + '.label', r.label, { ph: 'e.g. Sale of rail bonds' }) },
      { h: 'Amount', num: 1, f: (r, p) => fNum('d', p + '.amount', r.amount) }], { add: 'Add income', tpl: 'income', empty: 'None this turn.' })}
    <details${d.mods?.length ? ' open' : ''}><summary class="small">Temporary index adjustments (${(d.mods || []).length})</summary>
      <p class="hint">For character abilities, like shifting an index point for one turn. The GM checks these.</p>
      ${rows('d', 'mods', d.mods, [
        { h: 'Index', f: (r, p) => fSel('d', p + '.index', r.index, indexOpts(r.index)) },
        { h: 'Change', num: 1, f: (r, p) => fNum('d', p + '.amount', r.amount) },
        { h: 'Why', f: (r, p) => fIn('d', p + '.note', r.note, { ph: 'e.g. Dragolinas: Internal Affairs' }) }], { add: 'Add adjustment', tpl: 'mod', empty: 'None.' })}
    </details>`);

  const partyCell = (r, p) => r.with === 'market' ? '<span class="muted">Open market</span>'
    : r.with === 'player' ? fSel('d', p + '.who', r.who, opt('', 'Pick a nation', r.who) + others.map(f => opt(f.name, f.name, r.who)).join(''))
    : fIn('d', p + '.who', r.who, { ph: 'Who? e.g. PRPC' });
  const trade = sec(2, 'trade', 'Trade', `
    <div data-calc="agreed"></div>
    <p class="hint">Trade uses only what you hold after Finance. Market prices are this turn’s; buying Tricky or Hard items needs the GM to confirm a supplier. Trading with another nation? Make an agreement under Diplomacy so it shows on both sheets.</p>
    ${rows('d', 'trade', d.trade, [
      { h: 'With', f: (r, p) => fSel('d', p + '.with', r.with, opt('market', 'Market', r.with) + opt('player', 'Another nation', r.with) + opt('npc', 'NPC / other', r.with), { r: 1 }) },
      { h: 'Party', f: partyCell },
      { h: 'Action', f: (r, p) => fSel('d', p + '.dir', r.dir, [['sell', 'Sell'], ['buy', 'Buy'], ['send', 'Send (no payment)'], ['receive', 'Receive (no payment)'], ['pay', 'Pay money'], ['collect', 'Receive money']].map(([v, l]) => opt(v, l, r.dir)).join(''), { r: 1 }) },
      { h: 'Item', f: (r, p) => ['pay', 'collect'].includes(r.dir) ? '' : fSel('d', p + '.item', r.item, itemOpts(r.item)) },
      { h: 'Qty', num: 1, f: (r, p) => ['pay', 'collect'].includes(r.dir) ? '' : fNum('d', p + '.qty', r.qty) },
      { h: 'Price (total)', num: 1, f: (r, p) => ['send', 'receive'].includes(r.dir) ? '' : fNum('d', p + '.price', r.price, { blank: 1, ph: r.with === 'market' ? 'market' : r.with === 'npc' ? 'GM sets' : 'agreed' }) },
    ], { add: 'Add trade', tpl: 'trade', calc: { h: 'Result', k: 'tradeRow' }, empty: 'No trades this turn.' })}`);

  const genBody = `<div data-calc="gen"></div>` + (factories.length ? `<h4>Factory orders</h4>
    <p class="hint">Each factory works one item per level. Manufacturing uses the item’s recipe; trade goods turn 1 resource into one trade good per factory level; idle factories earn a little.</p>
    ${rows('d', 'make', d.make, [
      { h: 'Factory', f: (r, p) => fSel('d', p + '.asset', r.asset, opt('', 'Pick a factory', r.asset) + factories.map(a => opt(a.id, `${a.name}${a.territory ? ` (${a.territory})` : ''}, level ${a.level || 1}`, r.asset)).join('')) },
      { h: 'Work', f: (r, p) => fSel('d', p + '.mode', r.mode, opt('item', 'Manufacture', r.mode) + opt('goods', 'Trade goods', r.mode) + opt('domestic', 'Domestic products', r.mode), { r: 1 }) },
      { h: 'What', f: (r, p) => r.mode === 'goods' ? fSel('d', p + '.input', r.input, itemOpts(r.input, i => i.kind === 'resource', 'Resource to work')) : r.mode === 'domestic' ? '<span class="muted">Money</span>' : fSel('d', p + '.item', r.item, itemOpts(r.item, i => i.kind !== 'resource', 'Item to make')) },
      { h: 'Slots', num: 1, f: (r, p) => fNum('d', p + '.qty', r.qty) },
    ], { add: 'Add factory order', tpl: 'make', calc: { h: 'Makes', k: 'makeRow' } })}` : '');

  const disc = sc.rules.discount || {};
  const buildDetail = (r, p) => {
    const t = G.typeOf(sc, r.type);
    if (r.kind === 'new') return `<div class="row">${fSel('d', p + '.type', r.type, typeOpts(r.type), { r: 1, label: 'Asset type' })}
        ${fIn('d', p + '.territory', r.territory, { ph: 'Where', list: 'terrs', label: 'Territory', w: '130px' })}
        ${t.produce === '*' ? fSel('d', p + '.target', r.target, itemOpts(r.target, i => i.kind === 'resource', 'Resource at this site')) : ''}
        ${t.boost === '*' ? fSel('d', p + '.target', r.target, indexOpts(r.target, 'Index to boost')) : ''}
        ${t.train === '*' ? fSel('d', p + '.target', r.target, opt('', 'Branch', r.target) + branchOpts(r.target)) : ''}
        ${fIn('d', p + '.label', r.label, { ph: 'Name (optional)', w: '150px' })}</div>`;
    if (r.kind === 'upgrade' || r.kind === 'repair') return fSel('d', p + '.asset', r.asset, opt('', 'Pick an asset', r.asset) + st.assets.map(a => opt(a.id, `${a.name || G.typeOf(sc, a.type).name}${a.territory ? ` (${a.territory})` : ''}${G.typeOf(sc, a.type).fixed ? '' : `, level ${a.level || 1}`}${a.status && a.status !== 'ok' ? ` [${a.status}]` : ''}`, r.asset)).join(''));
    if (r.kind === 'index') return fSel('d', p + '.index', r.index, indexOpts(r.index));
    if (r.kind === 'clear') return fSel('d', p + '.disaster', r.disaster, opt('', 'Pick a disaster', r.disaster) + (st.disasters || []).map(x => opt(x.id, x.name, r.disaster)).join(''));
    return fIn('d', p + '.label', r.label, { ph: 'Describe the project' });
  };
  const industry = sec(5, 'industry', 'Industry', `
    <p class="hint">Asset levels cost ${sc.rules.assetGrowth}× the level before. Industry gives ${disc.perPoint || 0}% off construction for each point above ${disc.above || 0}${disc.max ? ` (up to ${disc.max}%)` : ''}. Leave the cost blank to use the rules; type one in if the GM quoted you a price.</p>
    ${rows('d', 'build', d.build, [
      { h: 'Project', f: (r, p) => fSel('d', p + '.kind', r.kind, [['new', 'Build new asset'], ['upgrade', 'Upgrade asset'], ['index', 'Raise an index'], ['repair', 'Repair asset'], ['clear', 'Clear a disaster'], ['custom', 'Special project']].map(([v, l]) => opt(v, l, r.kind)).join(''), { r: 1 }) },
      { h: 'Details', f: buildDetail },
      { h: 'Turns', num: 1, f: (r, p) => r.kind === 'new' ? fNum('d', p + '.turns', r.turns || 1, { w: '56px' }) : '' },
      { h: 'Extra % off', num: 1, f: (r, p) => fNum('d', p + '.disc', r.disc, { blank: 1, ph: '0', w: '64px' }) },
      { h: 'Materials', f: (r, p) => fIn('d', p + '.mats', r.mats, { ph: 'e.g. 2 iron', w: '120px' }) },
      { h: 'Cost', num: 1, f: (r, p) => fNum('d', p + '.cost', r.cost, { blank: 1, ph: 'auto' }) },
    ], { add: 'Add project', tpl: 'build', calc: { h: 'Pays', k: 'buildRow' }, empty: 'Nothing under construction this turn.' })}`);

  const unitRows = list => rows('d', '__units', list, [
    { h: 'Unit', f: u => { const ut = G.unitTypeOf(sc, u.type); return `<b>${e(u.name)}</b><div class="note">${e(ut.name)}${ut.atk || ut.def ? ` (atk ${e(ut.atk || '–')}, def ${e(ut.def || '–')}${ut.tags ? `; ${e(ut.tags)}` : ''})` : ''}${u.notes ? `. ${e(u.notes)}` : ''}</div>`; } },
    { h: 'Steps', num: 1, f: u => `${num(u.steps)}/${num(u.max) || num(u.steps)}` },
    { h: 'Level', f: u => { const lv = G.levelOf(sc, u); return `${G.ROMAN(lv)} <span class="muted">${LEVEL_DIE[Math.min(lv, 6)] || ''}</span>`; } },
    { h: 'Orders', f: u => fIn('d', `mil.u.${u.id}.orders`, d.mil.u[u.id]?.orders, { ph: u.loc ? `at ${u.loc}` : 'Orders' }) },
    { h: 'Transfer to', f: u => fSel('d', `mil.u.${u.id}.to`, d.mil.u[u.id]?.to, hqOpts(d.mil.u[u.id]?.to, 'Stay')) },
    { h: 'Train at', f: u => fSel('d', `mil.u.${u.id}.train`, d.mil.u[u.id]?.train, baseOpts(d.mil.u[u.id]?.train)) },
    { h: 'Bonus', num: 1, f: u => fNum('d', `mil.u.${u.id}.bonus`, d.mil.u[u.id]?.bonus || '', { blank: 1, w: '56px', ph: '0' }) },
  ], { empty: 'No units.' }).replace(/<th aria-label="Remove"><\/th>|<td><button class="x"[^]*?<\/td>/g, '');
  const hqBlocks = st.hqs.map(h => `<div class="blk"><div class="row"><b>${e(h.name)}</b><span class="muted">${e(G.branchOf(sc, h.branch).name)}</span>
      <span>${num(h.steps)}/${num(h.max) || num(h.steps)} steps</span><span data-calc="hq:${e(h.id)}"></span>${h.loc ? `<span>at ${e(h.loc)}</span>` : ''}
      <span class="spacer"></span><span class="small">Train HQ at</span>${fSel('d', `mil.hqt.${h.id}.train`, d.mil.hqt[h.id]?.train, baseOpts(d.mil.hqt[h.id]?.train))}</div>
      ${lab('Orders', fIn('d', `mil.hq.${h.id}.orders`, d.mil.hq[h.id]?.orders, { ph: 'e.g. Move to Trezit; defend; join Operation Storm' }))}
      ${(() => { const r = MAP.routeText(h.id, d); return r.length ? `<p class="small">Route on the map: <b>${e([h.loc || 'here', ...r].join(' → '))}</b> <button class="linkish" data-a="tab" data-v="map">Change it on the map</button></p>` : (S.D.mapReady ? '<p class="note">You can also plot this HQ’s route on the Map tab.</p>' : ''); })()}
      ${unitRows(st.units.filter(u => u.hq === h.id))}</div>`).join('');
  const loose = st.units.filter(u => !st.hqs.some(h => h.id === u.hq));
  const military = sec(6, 'military', 'Military', `
    ${!st.hqs.length && !st.units.length ? '<p class="hint">No forces on the books. The GM sets up your order of battle.</p>' : ''}
    ${hqBlocks}
    ${loose.length ? `<div class="blk"><b>Supreme HQ and reserve</b>${unitRows(loose)}</div>` : ''}
    <h4>Bases</h4><div data-calc="bases"></div>
    <h4>Raise new units</h4>
    <p class="hint">Takes a free slot at a base and the unit type’s equipment from your stockpile.</p>
    ${rows('d', 'mil.raise', d.mil.raise, [
      { h: 'Name', f: (r, p) => fIn('d', p + '.name', r.name, { ph: 'e.g. 4th Rifle Battalion' }) },
      { h: 'Type', f: (r, p) => fSel('d', p + '.type', r.type, utypeOpts(r.type)) },
      { h: 'Base', f: (r, p) => fSel('d', p + '.base', r.base, baseOpts(r.base)) },
      { h: 'Assign to', f: (r, p) => fSel('d', p + '.to', r.to, hqOpts(r.to, 'Reserve')) },
      { h: 'Turns', num: 1, f: (r, p) => fNum('d', p + '.turns', r.turns || 1, { w: '56px' }) },
    ], { add: 'Raise a unit', tpl: 'raise', empty: 'No new units this turn.' })}`);

  const recon = sec(7, 'recon', 'Recon', `<p class="hint">Which territories are you scouting, and with what? The GM answers in your report.</p>${fTa('d', 'recon', d.recon, { rows: 3, ph: 'e.g. Recon aircraft over Vir and Mordenia from our airspace.' })}`);
  const ops = sec(8, 'ops', 'Military operations', `<p class="hint">Name the operation, its target, the HQs involved and what you expect. Clever planning counts for more than raw numbers.</p>
    ${blocks('d', 'ops', d.ops, (r, p) => `<div class="fgrid">${lab('Operation', fIn('d', p + '.name', r.name, { ph: 'Operation Storm' }))}${lab('Target', fIn('d', p + '.target', r.target, { list: 'terrs' }))}${lab('Forces', fIn('d', p + '.forces', r.forces, { ph: 'HQs, ships, strategic weapons' }))}${lab('Influence used', fNum('d', p + '.inf', r.inf))}${lab('Intrigue used', fNum('d', p + '.intr', r.intr))}</div>${mdbox('d', p + '.text', r.text, { rows: 4, label: 'The plan' })}`, { add: 'Add operation', tpl: 'op', empty: 'No operations.' })}`);
  const influence = sec(9, 'influence', 'Influence', `<div data-calc="inf"></div>
    <div class="row">${lab(`Buy (${money(sc.rules.influenceBuy, sc.currency)} each)`, fNum('d', 'infBuy', d.infBuy))}${lab(`Sell (${money(sc.rules.influenceSell, sc.currency)} each)`, fNum('d', 'infSell', d.infSell))}</div>
    ${blocks('d', 'inf', d.inf, (r, p) => `<div class="fgrid">${lab('Effort', fIn('d', p + '.name', r.name, { ph: 'e.g. Bordelais equipment licensing' }))}${lab('Target', fIn('d', p + '.target', r.target))}${lab('Points', fNum('d', p + '.points', r.points))}${lab('Agent', fSel('d', p + '.agent', r.agent, agentOpts(r.agent)))}</div>${mdbox('d', p + '.text', r.text, { rows: 4, label: 'What you want and how' })}`, { add: 'Add influence effort', tpl: 'inf', empty: 'No influence efforts.' })}`,
    'Public: everyone can see your hand');
  const intrigue = sec(10, 'intrigue', 'Intrigue', `<div data-calc="intr"></div>
    ${blocks('d', 'intr', d.intr, (r, p) => `<div class="fgrid">${lab('Operation', fIn('d', p + '.name', r.name, { ph: 'e.g. Broken Arrow' }))}${lab('Target', fIn('d', p + '.target', r.target))}${lab('Points', fNum('d', p + '.points', r.points))}${lab('Agent', fSel('d', p + '.agent', r.agent, agentOpts(r.agent)))}<div>${fCb('d', p + '.counter', r.counter, 'Counter-intelligence')}</div></div>${mdbox('d', p + '.text', r.text, { rows: 4, label: 'The plan, including what to do if it goes wrong' })}`, { add: 'Add intrigue operation', tpl: 'intr', empty: 'No intrigue operations.' })}`,
    'Secret: only you and the GM');
  const agentSec = sec(11, 'agents', 'Agents', agents.length ? agents.map(a => `<div class="blk"><div class="row"><b>${e(a.name)}</b>${a.active === false ? '<span class="muted">in reserve</span>' : ''}</div>
      ${a.text ? `<div class="prose small" style="font-size:15px">${G.md(a.text)}</div>` : ''}
      ${lab('Orders this turn', fTa('d', `agents.${a.id}`, d.agents?.[a.id], { rows: 2 }))}</div>`).join('')
    : '<p class="hint">You have no agents yet. Propose one to the GM in your notes below.</p>', `<span data-calc="agents"></span>`);
  const narrative = sec(12, 'narrative', 'Special projects and narrative', `
    <h4>Special projects</h4>${fTa('d', 'projects', d.projects, { rows: 3, ph: 'Wonders, secret programs, anything the sheet has no room for.' })}
    <h4>Narrative</h4>${mdbox('d', 'narrative', d.narrative, { rows: 12, label: 'Speeches, scenes, orders of the day. Only the GM reads this unless you publish it.' })}
    <h4>Press releases</h4><p class="hint">For the inter-turn newspaper. The GM decides what runs.</p>
    ${blocks('d', 'press', d.press, (r, p) => `${lab('Headline', fIn('d', p + '.title', r.title))}${mdbox('d', p + '.text', r.text, { rows: 5 })}`, { add: 'Add press release', tpl: 'press', empty: 'None.' })}
    <h4>Notes to the GM</h4>${fTa('d', 'summary', d.summary, { rows: 4, ph: 'Questions, a summary of the turn, a new agent proposal…' })}`);
  const end = sec('', 'end', 'End of turn', `<div data-calc="end"></div>`);

  return sheetHead() + report + terrList() + finance + trade + sec(3, 'gen', 'Asset generation', genBody)
    + sec(4, 'stock', 'Stockpile', `<div data-calc="stock"></div>`) + industry + military + recon + ops + influence + intrigue + agentSec + narrative + end;
}

// ---------- holdings (read-only) ----------
function holdings(st) {
  const sc = scen();
  const items = Object.entries(st.items || {}).filter(([, q]) => q).map(([k, q]) => `<span class="chip">${e(G.itemName(sc, k))} <b>${q}</b></span>`).join('');
  const eff = G.effIndices(sc, st);
  return `<h3>Treasury and stockpile</h3><p><b>${money(st.money, sc.currency)}</b></p><div class="chips">${items || '<span class="muted">Nothing stockpiled.</span>'}</div>
    <h3>Indices</h3><div class="chips">${sc.indices.map(x => `<span class="chip">${e(x.name)} <b>${num(eff.base[x.id])}</b>${num(eff.eff[x.id]) !== num(eff.base[x.id]) ? ` (${num(eff.eff[x.id])})` : ''}</span>`).join('')}</div>
    ${st.income?.length ? `<h3>Standing income and upkeep</h3><ul>${st.income.map(l => `<li>${e(l.label)}: ${G.signed(l.amount, sc.currency)}</li>`).join('')}</ul>` : ''}
    ${st.characters?.length ? `<h3>Characters</h3>${st.characters.map(c => `<p><b>${e(c.name)}</b>: ${e(c.text)}</p>`).join('')}` : ''}
    <h3>Assets</h3>${st.assets?.length ? `<div class="tbl-wrap"><table class="t"><thead><tr><th>Asset</th><th>Where</th><th>Level</th><th>Status</th><th>Does</th></tr></thead><tbody>${st.assets.map(a => { const t = G.typeOf(sc, a.type); return `<tr><td>${e(a.name || t.name)}</td><td>${e(a.territory)}</td><td>${t.fixed ? '' : num(a.level) || 1}</td><td>${e(a.status || 'ok')}${a.status === 'building' ? `, ${a.turnsLeft} turn${a.turnsLeft === 1 ? '' : 's'} left` : ''}</td><td class="note">${e(assetDoes(a))}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="muted">None.</p>'}
    ${st.disasters?.length ? `<h3>Disasters</h3>${st.disasters.map(d => `<p><b class="neg">${e(d.name)}</b> (${e(d.where)}): ${e(d.text)}. Clearing it costs ${money(d.cost, sc.currency)}${d.mats ? ` and ${e(d.mats)}` : ''}.</p>`).join('')}` : ''}
    <h3>Order of battle</h3>${st.hqs?.length || st.units?.length ? [...st.hqs.map(h => ({ h, list: st.units.filter(u => u.hq === h.id) })), { h: { name: 'Supreme HQ and reserve' }, list: st.units.filter(u => !st.hqs.some(h => h.id === u.hq)) }].filter(x => x.h.id || x.list.length).map(x => `<h4>${e(x.h.name)}${x.h.id ? ` <span class="muted">${num(x.h.steps)}/${num(x.h.max) || num(x.h.steps)}${x.h.loc ? `, ${e(x.h.loc)}` : ''}</span>` : ''}</h4><ul>${x.list.map(u => `<li>${e(u.name)}: ${e(G.unitTypeOf(sc, u.type).name)}, ${num(u.steps)}/${num(u.max) || num(u.steps)} steps, level ${G.ROMAN(G.levelOf(sc, u))}${u.notes ? `. ${e(u.notes)}` : ''}</li>`).join('')}</ul>`).join('') : '<p class="muted">No forces.</p>'}
    ${st.agents?.length ? `<h3>Agents</h3>${st.agents.map(a => `<p><b>${e(a.name)}</b>${a.active === false ? ' (reserve)' : ''}: ${e(a.text)}</p>`).join('')}` : ''}
    ${st.notes ? `<h3>Notes</h3><div class="prose">${G.md(st.notes)}</div>` : ''}`;
}
function assetDoes(a) {
  const sc = scen(), t = G.typeOf(sc, a.type), out = [];
  if (t.produce) out.push(`produces ${G.itemName(sc, t.produce === '*' ? a.item : t.produce)} (level × ${G.indexName(sc, t.by)})`);
  if (t.money) out.push(`${money(t.money, sc.currency)} × level × ${G.indexName(sc, t.moneyBy)}`);
  if (t.flat?.money) out.push(`+${money(t.flat.money, sc.currency)}`);
  if (t.flat?.influence) out.push(`+${t.flat.influence} Influence`);
  if (t.flat?.intrigue) out.push(`+${t.flat.intrigue} Intrigue`);
  if (t.boost) out.push(`+1 ${t.boost === '*' ? (a.target || '?').split(',').map(x => G.indexName(sc, x.trim())).join(', ') : G.indexName(sc, t.boost)}`);
  if (t.factory) out.push('works items');
  if (t.train) out.push(`trains ${G.branchOf(sc, t.train === '*' ? a.target || 'army' : t.train).name}`);
  if (!out.length && t.note) out.push(t.note);
  return out.join('; ');
}

// ---------- printable copies: a clean document per turn, saved through the browser's "Save as PDF" ----------
function dossier(c) {
  const sc = c.snap?.scenario || scen(), s = c.sheet, st = s.start, f = fac(c.fid) || { name: '?' };
  const d = { ...G.emptyDraft(), ...s.draft }; d.mil = { hq: {}, u: {}, hqt: {}, raise: [], ...(d.mil || {}) };
  const r = G.computeSheet(sc, st, d, { territories: c.snap?.territories || S.D.territories, fid: c.fid, transfers: transfersFor(c) });
  const cur = sc.currency, M = v => money(v, cur), nm = k => G.itemName(sc, k);
  const part = (title, body) => body ? `<section class="d-sec"><h2>${e(title)}</h2>${body}</section>` : '';
  const tbl = (head, list, numCols = []) => list.length ? `<table class="d-t"><thead><tr>${head.map((h, i) => `<th class="${numCols.includes(i) ? 'n' : ''}">${e(h)}</th>`).join('')}</tr></thead><tbody>${list.map(row => `<tr>${row.map((x, i) => `<td class="${numCols.includes(i) ? 'n' : ''}">${x ?? ''}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const prose = t => (t && String(t).trim() ? `<div class="prose">${G.md(t)}</div>` : '');
  const chips = items => Object.entries(items || {}).filter(([, q]) => q).map(([k, q]) => `${e(nm(k))} <b>${q}</b>`).join(', ') || 'nothing';
  const flags = ref => r.warnings.filter(w => w.ref === ref).map(w => `<div class="d-flag">${e(w.msg)}</div>`).join('');
  const assetName = id => { const a = st.assets.find(x => x.id === id); return a ? `${a.name || G.typeOf(sc, a.type).name}${a.territory ? ` (${a.territory})` : ''}` : ''; };
  const hqName = id => st.hqs.find(h => h.id === id)?.name || { reserve: 'Reserve', shq: 'Supreme HQ' }[id] || '';
  const status = s.status === 'submitted' ? `Submitted ${s.submittedAt ? when(s.submittedAt) : ''}${s.submittedBy ? ` by ${e(s.submittedBy)}` : ''}` : c.mode === 'live' ? `Draft as of ${when(Date.now())}` : 'Not submitted (last saved draft)';

  const finance = tbl(['', '', 'Amount'], [['Carried over', '', M(r.finance.start)], ...r.finance.lines.map(l => [e(l.label), `<span class="d-note">${e(l.note || '')}</span>`, G.signed(l.amount, cur)]), ['<b>Available after Finance</b>', '', `<b>${M(r.finance.total)}</b>`]], [2]);
  const DIR = { sell: 'Sell', buy: 'Buy', send: 'Send', receive: 'Receive', pay: 'Pay', collect: 'Collect' };
  const trade = tbl(['With', 'Action', 'Item', 'Qty', 'Result'], [...(r.agreed || []).map(t => [`${e(t.party)} <span class="d-note">(agreement: ${e(t.title)})</span>`, t.dir === 'out' ? 'Give' : 'Receive', t.item ? e(nm(t.item)) : 'Money', t.item ? t.qty : '',
      (t.item ? '' : G.signed(t.dir === 'out' ? -t.amount : t.amount, cur)) + (t.short ? `<div class="d-flag">${t.item ? t.short : M(t.short)} short</div>` : '')]), ...d.trade.map(t => { const x = r.trade.find(y => y.id === t.id) || {};
    return [e(t.with === 'market' ? 'Market' : t.who || 'Another nation'), DIR[t.dir] || e(t.dir), ['pay', 'collect'].includes(t.dir) ? '' : e(nm(t.item)), ['pay', 'collect'].includes(t.dir) ? '' : num(t.qty), (x.cash ? G.signed(x.cash, cur) : '—') + (x.flags || []).map(fl => `<div class="d-note">${e(fl)}</div>`).join('') + flags(t.id)]; })], [3, 4]);
  const gen = tbl(['Source', '', 'Produced'], [...r.gen.map(g => [e(g.label), `<span class="d-note">${e(g.note || '')}</span>`, g.cash ? G.signed(g.cash, cur) : `+${g.qty} ${e(nm(g.item))}`]),
    ...r.make.map(m => { const o = d.make.find(x => x.id === m.id) || {}; return [`${e(assetName(o.asset))}: ${{ item: 'manufacture', goods: 'trade goods', domestic: 'domestic products' }[m.mode] || ''}`, `${m.qty} slot${m.qty === 1 ? '' : 's'}`, Object.entries(m.out).map(([k, q]) => `+${q} ${e(nm(k))}`).join(', ') || (m.cash ? G.signed(m.cash, cur) : '—')]; }),
    ...(r.food ? [['Feeding the people', `<span class="d-note">${r.food.need} needed</span>`, `−${r.food.need} ${e(nm(r.food.item))}`]] : [])], [2]);
  const stock = r.snaps.find(x => x.phase === 'generation');
  const industry = tbl(['Project', 'Cost', 'Materials'], r.build.map(b => [e(b.label) + flags(b.id), M(b.cost), e(G.matsText(sc, b.mats))]), [1]);
  const unitRow = u => { const o = d.mil.u[u.id] || {}, ut = G.unitTypeOf(sc, u.type);
    return [e(u.name), e(ut.name), `${num(u.steps)}/${num(u.max) || num(u.steps)}`, G.ROMAN(G.levelOf(sc, u)), e(o.orders || ''), [o.to ? `to ${e(hqName(o.to))}` : '', o.train ? `trains at ${e(assetName(o.train))}${num(o.bonus) ? ` (+${num(o.bonus)})` : ''}` : ''].filter(Boolean).join('; ')]; };
  const units = list => tbl(['Unit', 'Type', 'Steps', 'Level', 'Orders', 'Moves and training'], list.map(unitRow));
  const military = st.hqs.map(h => `<div class="d-blk"><h3>${e(h.name)} <span class="d-note">${num(h.steps)}/${num(h.max) || num(h.steps)} steps${h.loc ? `, ${e(h.loc)}` : ''}</span></h3>${d.mil.hq[h.id]?.orders ? `<p><b>Orders:</b> ${e(d.mil.hq[h.id].orders)}</p>` : ''}${MAP.routeText(h.id, d).length ? `<p><b>Route:</b> ${e([h.loc || 'here', ...MAP.routeText(h.id, d)].join(' → '))}</p>` : ''}${units(st.units.filter(u => u.hq === h.id))}</div>`).join('')
    + (() => { const loose = st.units.filter(u => !st.hqs.some(h => h.id === u.hq)); return loose.length ? `<div class="d-blk"><h3>Supreme HQ and reserve</h3>${units(loose)}</div>` : ''; })()
    + (d.mil.raise.length ? `<h3>New units</h3>` + tbl(['Name', 'Type', 'Raised at', 'Assigned to'], d.mil.raise.map(x => [e(x.name || 'New unit'), e(G.unitTypeOf(sc, x.type).name), e(assetName(x.base)), e(hqName(x.to || 'reserve'))])) : '')
    + r.warnings.filter(w => w.phase === 'military').map(w => `<div class="d-flag">${e(w.msg)}</div>`).join('');
  const opBlk = (title, meta, text) => `<div class="d-blk"><h3>${e(title || 'Untitled')}</h3>${meta ? `<p class="d-note">${meta}</p>` : ''}${prose(text)}</div>`;
  const ops = d.ops.map(o => opBlk(o.name, [o.target && `Target: ${e(o.target)}`, o.forces && `Forces: ${e(o.forces)}`, num(o.inf) && `${num(o.inf)} Influence`, num(o.intr) && `${num(o.intr)} Intrigue`].filter(Boolean).join('. '), o.text)).join('');
  const agentName = id => st.agents.find(a => a.id === id)?.name;
  const inf = `<p>${r.influence.available} Influence available; ${r.influence.ops} used on operations${r.influence.sold ? `, ${r.influence.sold} sold` : ''}${r.influence.bought ? `, ${r.influence.bought} bought` : ''}.</p>`
    + d.inf.map(o => opBlk(o.name, [o.target && `Target: ${e(o.target)}`, `${num(o.points)} points`, agentName(o.agent) && `Agent: ${e(agentName(o.agent))}`].filter(Boolean).join('. '), o.text)).join('');
  const intr = `<p>${r.intrigue.available} Intrigue available; ${r.intrigue.spent} used. Counter-Intrigue ${r.intrigue.counter}.</p>`
    + d.intr.map(o => opBlk(o.name, [o.target && `Target: ${e(o.target)}`, `${num(o.points)} points`, o.counter && 'counter-intelligence', agentName(o.agent) && `Agent: ${e(agentName(o.agent))}`].filter(Boolean).join('. '), o.text)).join('');
  const agents = st.agents.filter(a => d.agents?.[a.id]).map(a => `<div class="d-blk"><h3>${e(a.name)}</h3>${prose(d.agents[a.id])}</div>`).join('');
  const press = d.press.map(p => `<div class="d-blk"><h3>${e(p.title || 'Press release')}</h3>${prose(p.text)}</div>`).join('');
  const E = r.end;
  const endPart = `<p><b>${M(E.money)}</b> carried forward. Stockpile: ${chips(E.items)}.</p>`;
  const cols = [['start', 'Start'], ['finance', 'Finance'], ['trade', 'Trade'], ['generation', 'Stockpile'], ['industry', 'Industry'], ['military', 'Military'], ['end', 'End']];
  const at = Object.fromEntries(r.snaps.map(x => [x.phase, x]));
  const keys = [...new Set(r.snaps.flatMap(x => Object.entries(x.items).filter(([, q]) => q).map(([k]) => k)))];
  const ledger = tbl(['', ...cols.map(([, l]) => l)], [[`<b>Money</b>`, ...cols.map(([k]) => `<b>${Math.round(at[k]?.money ?? 0).toLocaleString()}</b>`)], ...keys.map(k => [e(nm(k)), ...cols.map(([p]) => num(at[p]?.items[k]))])], [1, 2, 3, 4, 5, 6, 7])
    + (r.warnings.length ? `<h3>Flagged at the time</h3>${r.warnings.map(w => `<div class="d-flag">${e(w.msg)}</div>`).join('')}` : '');

  return `<article class="dossier">
    <header class="d-cover">${flagImg(f, 'lg')}<div><div class="d-game">${e(S.D.game.name)}</div><h1>${e(f.name)}</h1>
      <div class="d-game">Turn ${c.turn}: ${e(c.label)}${f.leaders ? `. Led by ${e(f.leaders)}` : ''}</div><div class="d-note">${status}</div></div></header>
    ${part('Report from the GM', prose(s.gmSide))}
    ${part('Finance', finance)}${part('Trade', trade)}${part('Asset generation', gen)}
    ${part('Stockpile', stock ? `<p><b>${M(stock.money)}</b>. ${chips(stock.items)}.</p>` : '')}
    ${part('Industry', industry)}${part('Military', military)}${part('Recon', prose(d.recon))}${part('Military operations', ops)}
    ${part('Influence', inf)}${part('Intrigue', intr)}${part('Agents', agents)}
    ${part('Special projects', prose(d.projects))}${part('Narrative', prose(d.narrative))}${part('Press releases', press)}${part('Notes to the GM', prose(d.summary))}
    ${part('End of turn', endPart)}${part('Ledger', ledger)}
    ${c.report ? part(`What happened: the GM’s report after Turn ${c.turn}`, prose(c.report)) : ''}
    ${c.news ? part(`The newspaper, Turn ${c.turn}`, prose(c.news)) : ''}
  </article>`;
}
async function printDocs(docs, title) {
  const area = $('#printarea');
  area.innerHTML = docs.map(dossier).join('');
  const t0 = document.title; document.title = title.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ');
  await document.fonts.ready;
  await Promise.all([...area.querySelectorAll('img')].map(i => (i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))));
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); area.innerHTML = ''; document.title = t0; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  toast('In the print window, choose “Save as PDF” as the destination.');
  window.print();
}

// ---------- GM: the faction state editor ----------
function stateEditor() {
  const st = S.st, sc = scen();
  st.items ||= {}; st.indices ||= {};
  const groups = {};
  for (const i of sc.items) (groups[i.group || 'Other'] ||= []).push(i);
  const itemGrid = Object.entries(groups).map(([g, list]) => `<details${list.some(i => num(st.items[i.id])) || g === 'Resources' ? ' open' : ''}><summary>${e(g)}</summary><div class="fgrid">${list.map(i => lab(i.name, fNum('st', `items.${i.id}`, st.items[i.id] || 0))).join('')}</div></details>`).join('');
  const assetTarget = (a, p) => { const t = G.typeOf(sc, a.type);
    if (t.produce === '*') return fSel('st', p + '.item', a.item, itemOpts(a.item, i => i.kind === 'resource', 'Resource'));
    if (t.boost === '*') return fIn('st', p + '.target', a.target, { ph: 'index ids, e.g. industry', w: '130px' });
    if (t.train === '*') return fSel('st', p + '.target', a.target, opt('', 'Branch', a.target) + branchOpts(a.target));
    return ''; };
  const hqSel = (cur, p) => fSel('st', p, cur, st.hqs.map(h => opt(h.id, h.name, cur)).join('') + opt('reserve', 'Reserve', cur) + opt('shq', 'Supreme HQ', cur), { kind: 'hq' });
  return `${terrList()}
    <h3>Treasury and stockpile</h3>${lab(`Money (${sc.currency})`, fNum('st', 'money', st.money))}${itemGrid}
    <h3>Indices</h3><div class="fgrid">${sc.indices.map(x => lab(x.name, fNum('st', `indices.${x.id}`, st.indices[x.id] || 0))).join('')}</div>
    <h3>Standing income and upkeep</h3><p class="hint">Paid every turn at Finance. Use a negative amount for upkeep, like mercenary pay.</p>
    ${rows('st', 'income', st.income, [{ h: 'Label', f: (r, p) => fIn('st', p + '.label', r.label) }, { h: 'Amount', num: 1, f: (r, p) => fNum('st', p + '.amount', r.amount) }, { h: 'Note', f: (r, p) => fIn('st', p + '.note', r.note) }], { add: 'Add line', tpl: 'sincome' })}
    <h3>Characters</h3>${rows('st', 'characters', st.characters, [{ h: 'Name', f: (r, p) => fIn('st', p + '.name', r.name) }, { h: 'Ability', f: (r, p) => fIn('st', p + '.text', r.text) }, { h: `${sc.currency}/turn`, num: 1, f: (r, p) => fNum('st', p + '.money', r.money || 0, { w: '70px' }) }, { h: 'Inf', num: 1, f: (r, p) => fNum('st', p + '.influence', r.influence || 0, { w: '56px' }) }, { h: 'Int', num: 1, f: (r, p) => fNum('st', p + '.intrigue', r.intrigue || 0, { w: '56px' }) }], { add: 'Add character', tpl: 'char' })}
    <h3>Assets</h3>${rows('st', 'assets', st.assets, [
      { h: 'Name', f: (r, p) => fIn('st', p + '.name', r.name) },
      { h: 'Type', f: (r, p) => fSel('st', p + '.type', r.type, typeOpts(r.type), { r: 1 }) },
      { h: 'Where', f: (r, p) => fIn('st', p + '.territory', r.territory, { list: 'terrs', w: '120px' }) },
      { h: 'Level', num: 1, f: (r, p) => fNum('st', p + '.level', r.level || 1, { w: '56px' }) },
      { h: 'Status', f: (r, p) => fSel('st', p + '.status', r.status || 'ok', ['ok', 'damaged', 'disrupted', 'building', 'disabled', 'destroyed'].map(v => opt(v, v, r.status || 'ok')).join('')) },
      { h: 'Resource / index / branch', f: assetTarget },
      { h: 'Extra slots', num: 1, f: (r, p) => G.typeOf(sc, r.type).train ? fNum('st', p + '.extraSlots', r.extraSlots || 0, { w: '56px' }) : '' },
    ], { add: 'Add asset', tpl: 'asset' })}
    <h3>Disasters</h3>${rows('st', 'disasters', st.disasters, [{ h: 'Disaster', f: (r, p) => fIn('st', p + '.name', r.name) }, { h: 'Where', f: (r, p) => fIn('st', p + '.where', r.where, { list: 'terrs' }) }, { h: 'Effect', f: (r, p) => fIn('st', p + '.text', r.text) }, { h: 'Clear for', num: 1, f: (r, p) => fNum('st', p + '.cost', r.cost) }, { h: 'and materials', f: (r, p) => fIn('st', p + '.mats', r.mats, { ph: 'e.g. 2 iron' }) }], { add: 'Add disaster', tpl: 'disaster' })}
    <h3>Headquarters</h3>${rows('st', 'hqs', st.hqs, [{ h: 'Name', f: (r, p) => fIn('st', p + '.name', r.name, { names: 'hq:' + r.id }) }, { h: 'Branch', f: (r, p) => fSel('st', p + '.branch', r.branch, branchOpts(r.branch)) }, { h: 'Steps', num: 1, f: (r, p) => fNum('st', p + '.steps', r.steps, { w: '60px' }) }, { h: 'Max', num: 1, f: (r, p) => fNum('st', p + '.max', r.max, { w: '60px' }) }, { h: 'Level (blank = auto)', num: 1, f: (r, p) => fNum('st', p + '.lv', r.lv || '', { blank: 1, w: '60px' }) }, { h: 'Location', f: (r, p) => fIn('st', p + '.loc', r.loc, { list: 'terrs' }) }], { add: 'Add HQ', tpl: 'hq' })}
    <h3>Units</h3>${rows('st', 'units', st.units, [{ h: 'Name', f: (r, p) => fIn('st', p + '.name', r.name) }, { h: 'Type', f: (r, p) => fSel('st', p + '.type', r.type, utypeOpts(r.type)) }, { h: 'HQ', f: (r, p) => hqSel(r.hq, p + '.hq') }, { h: 'Steps', num: 1, f: (r, p) => fNum('st', p + '.steps', r.steps, { w: '60px' }) }, { h: 'Max', num: 1, f: (r, p) => fNum('st', p + '.max', r.max, { w: '60px' }) }, { h: 'Level', num: 1, f: (r, p) => fNum('st', p + '.lv', r.lv || '', { blank: 1, w: '56px', ph: 'auto' }) }, { h: 'Location', f: (r, p) => fIn('st', p + '.loc', r.loc, { list: 'terrs', w: '110px' }) }, { h: 'Equipment and notes', f: (r, p) => fIn('st', p + '.notes', r.notes) }], { add: 'Add unit', tpl: 'unit' })}
    <h3>Agents</h3>${blocks('st', 'agents', st.agents, (r, p) => `<div class="row">${lab('Name', fIn('st', p + '.name', r.name))}${fCb('st', p + '.active', r.active !== false, 'Active')}</div>${lab('Background and abilities', fTa('st', p + '.text', r.text, { rows: 3 }))}`, { add: 'Add agent', tpl: 'agent' })}
    <h3>Notes on their sheet</h3><p class="hint">The player sees these with their holdings.</p>${fTa('st', 'notes', st.notes, { rows: 3 })}`;
}

// ---------- pages ----------
const TABS = () => isGM()
  ? [['dash', 'Dashboard'], ...(S.D.game.phase === 'processing' ? [['todo', 'To do', openTasks() || ''], ['process', 'Process turn']] : []), ['factions', 'Factions and players'], ['map', 'Map'], ['world', 'Territories and news'], ['diplo', 'Diplomacy', awaiting().length || ''], ['market', 'Market'], ['scenario', 'Rules and scenario'], ['desk', 'Desk', Object.values(S.D.unread || {}).filter(Boolean).length || ''], ['archive', 'Archive']]
  : [['sheet', 'Turn sheet'], ['nation', 'My nation'], ['map', 'Map'], ['world', 'World'], ['diplo', 'Diplomacy', awaiting().length || ''], ['market', 'Market'], ['desk', 'GM desk'], ['archive', 'Archive']];
const openTasks = () => (S.tasks.length ? S.tasks.filter(t => !t.done).length : S.D.taskCount?.open || 0);
// Proposals waiting on this viewer: a player's own nation, or for the GM, any NPC nation.
const awaiting = () => (S.D.agreements || []).filter(a => a.status === 'proposed' && (isGM() ? fac(a.pending)?.npc : a.pending === S.D.me.faction && !S.as));

function header() {
  const D = S.D, g = D.game, gm = isGM(), f = gm ? null : fac(D.me.faction);
  const phase = { setup: 'setting up', open: 'turn open', processing: 'GM processing' }[g.phase];
  return `<header class="top"><div class="bar"><a class="brand" href="/">Nation Game</a><span class="gname">${e(g.name)}</span>
    <span class="turninfo">${g.turn ? `<b>Turn ${g.turn}</b>, ${e(g.label)}` : '<b>Setup</b>'} (${phase})</span>
    <span class="me">${gm && players().length ? `<select id="asfac" class="viewas" aria-label="View the game as a nation">${opt('', 'View as a nation…', '')}${players().map(x => opt(x.id, x.name, '')).join('')}</select> ` : ''}${e(D.me.name)}${gm ? ', <span class="gmtag">Game Master</span>' : f && !D.me.viewAs ? `, ${e(f.name)}` : ''}</span></div>
    <nav class="tabs">${TABS().map(([k, l, dot]) => `<button data-a="tab" data-v="${k}"${S.tab === k ? ' aria-current="page"' : ''}>${e(l)}${dot ? `<span class="dot">${dot}</span>` : ''}</button>`).join('')}</nav>
    ${D.me.viewAs ? `<div class="viewbar">${flagImg(f)} <span>Viewing as <b>${e(f?.name || '?')}</b>: this is exactly what their players see. Nothing here can be changed.</span><span class="spacer"></span>
      <select id="asfac" aria-label="Switch nation">${(S.D.allPlayers || [{ id: f?.id, name: f?.name }]).map(x => opt(x.id, x.name, f?.id)).join('')}</select><button class="btn sm" data-a="exitview">Back to GM view</button></div>` : ''}</header>`;
}

function view() {
  switch (S.tab) {
    case 'sheet': return playerSheetPage();
    case 'nation': return nationPage();
    case 'world': return isGM() ? gmWorldPage() : worldPage();
    case 'market': return marketPage();
    case 'diplo': return diploPage();
    case 'desk': return deskPage();
    case 'archive': return archivePage();
    case 'dash': return dashPage();
    case 'process': return processPage();
    case 'todo': return todoPage();
    case 'factions': return factionsPage();
    case 'scenario': return scenarioPage();
    case 'map': return MAP.page();
  }
  return '';
}

function playerSheetPage() {
  const g = S.D.game;
  if (g.phase === 'setup') return paperMsg('The game hasn’t started yet', 'Your GM is still setting up the world. Your first turn sheet appears here when they start Turn 1. Meanwhile, set up your flag and introduce your nation under <b>My nation</b>.');
  if (!S.cur?.sheet) return paperMsg('No sheet yet', 'There’s no turn sheet for your nation this turn. Ask your GM on the GM desk.');
  return sheetLayout();
}

function nationPage() {
  const f = fac(S.D.me.faction);
  if (!f) return paperMsg('No nation yet', 'Your GM hasn’t assigned you to a nation.');
  const st = S.cur?.sheet?.start;
  return `<div class="paper narrow"><h1>${e(f.name)}</h1><p class="hint">Everyone in the game sees your flag, name, leaders, motto and introduction.</p>${profileEditor()}
    <span id="savestate" class="savestate"></span></div>
    <div class="paper narrow"><h2>Holdings at the start of Turn ${S.D.game.turn || 1}</h2>${st ? holdings(st) : '<p class="muted">Your GM is setting up your starting holdings.</p>'}</div>`;
}
function profileEditor() {
  const p = S.pf;
  return `<div class="row" style="margin:12px 0">${flagImg(p, 'lg')}${S.as ? '' : `<div class="row"><button class="btn q" data-a="flag">Upload a flag</button>${p.flag ? '<button class="btn q" data-a="flagclear">Remove flag</button>' : ''}</div>`}</div>
    <div class="fgrid wide">${lab('Name', fIn('pf', 'name', p.name, { names: 'fac:' + p.id }))}${lab('Leaders', fIn('pf', 'leaders', p.leaders, { ph: 'e.g. Chairman Sagones, Col. Mihalis Kelleas' }))}${lab('Motto', fIn('pf', 'motto', p.motto))}${lab('Map color', `<input type="color" data-b="pf:color" value="${e(p.color || '#888888')}"${S.as ? ' disabled' : ''}>`)}</div>
    ${mdbox('pf', 'bio', p.bio, { rows: 6, label: 'Introduce your nation' })}`;
}

function worldPage() {
  const D = S.D, sc = scen();
  const facs = D.factions.map(f => `<div class="blk"><div class="row">${flagImg(f)}<b>${e(f.name)}</b>${f.npc ? '<span class="muted">NPC</span>' : ''}${f.leaders ? `<span class="muted">${e(f.leaders)}</span>` : ''}</div>${f.motto ? `<p class="prose" style="font-style:italic">${e(f.motto)}</p>` : ''}${f.bio ? `<details><summary class="small">Introduction</summary><div class="prose">${G.md(f.bio)}</div></details>` : ''}</div>`).join('');
  const nt = S.sel.newsTurn;
  return `<div class="paper narrow"><div class="row"><h1>The world</h1><span class="spacer"></span>${D.newsTurns.length ? `<label class="small">News from ${`<select data-nav="newsTurn">${D.newsTurns.map(t => opt(t.n, `Turn ${t.n}, ${t.label}`, nt)).join('')}</select>`}</label>` : ''}</div>
    ${S.news?.text ? `<div class="report"><h3>${e(S.news.label)}</h3><div class="prose">${G.md(S.news.text)}</div></div>` : '<p class="muted">No newspaper for this turn.</p>'}</div>
    <div class="paper narrow"><h2>Nations</h2>${facs || '<p class="muted">None yet.</p>'}</div>
    ${(() => { const pub = (D.agreements || []).filter(a => a.vis === 'public' && ['active', 'cancelled'].includes(a.status)); return pub.length ? `<div class="paper narrow"><h2>Public treaties</h2>${pub.map(a => agrCard(a)).join('')}</div>` : ''; })()}
    <div class="paper narrow"><h2>Territories</h2>${terrTable(D.territories)}</div>
    <div class="paper narrow"><h2>Rules of this game</h2>${rulesSummary()}${sc.houseRules ? `<div class="prose">${G.md(sc.houseRules)}</div>` : ''}</div>`;
}
function terrTable(list) {
  if (!list.length) return '<p class="muted">The GM hasn’t added any territories yet.</p>';
  return `<div class="tbl-wrap"><table class="t"><thead><tr><th>Territory</th><th>Kind</th><th class="num">Pop.</th><th>Controlled by</th><th>Status</th><th>Features</th><th>Disruptions</th></tr></thead><tbody>${list.map(t => { const f = fac(t.owner);
    return `<tr><td><b>${e(t.name)}</b></td><td>${e(t.kind)}</td><td class="num">${num(t.pop)}</td><td>${f ? `${flagImg(f)} ${e(f.name)}` : e(facName(t.owner))}${t.influence ? `<div class="note">influenced by ${e(facName(t.influence))}</div>` : ''}</td><td>${e(t.status || '')}</td><td class="note">${e(t.features)}</td><td class="small neg">${(t.disr || []).map(e).join('<br>')}</td></tr>`; }).join('')}</tbody></table></div>`;
}
function rulesSummary() {
  const r = scen().rules, c = scen().currency;
  return `<ul class="small">
    <li>Tax: ${money(r.taxPerPop, c)} per point of population${num(r.cityTaxMult) > 1 ? `, cities ×${r.cityTaxMult}` : ''}; each disruption takes ${r.disruptionTax ?? 1} off a territory’s tax base; influenced territories give ${Math.round(num(r.influencedShare) * 100)}%.</li>
    <li>Assets double in cost each level (×${r.assetGrowth}); Industry takes ${r.discount?.perPoint || 0}% off construction per point above ${r.discount?.above || 0}.</li>
    <li>Influence: buy ${money(r.influenceBuy, c)}, sell ${money(r.influenceSell, c)}; it can’t be banked. Counter-Intrigue is ${Math.round(num(r.counterRatio) * 100)}% of your Intrigue, rounded up.</li>
    <li>Units gain a level every ${r.stepsPerLevel} steps; an HQ commands ${r.hqBase} units, +${r.hqPerLevel} per level above 1; bases train ${r.trainBase} units, +${r.trainPerLevel} per level above 1.</li>
    ${num(r.foodPerPop) ? `<li>Every point of population eats ${r.foodPerPop} ${e(G.itemName(scen(), r.foodItem))} a turn.</li>` : ''}
    <li>Market prices move each turn with supply and demand, within floors and ceilings set by the GM.</li></ul>`;
}

function marketPage() {
  const sc = scen(), hist = S.D.marketHistory || [], prev = hist.length >= 2 ? hist[hist.length - 2].prices : null, c = sc.currency;
  let top = '';
  if (isGM() && S.D.game.phase === 'processing' && S.D.proc) {
    const ov = S.D.proc.overrides || {}, rowsP = G.marketPreview(sc, S.D.proc.totals).filter(r => S.showAll || r.sold || r.bought || r.next !== r.old || ov[r.id] != null);
    top = `<div class="paper"><div class="row"><h2>Next turn’s prices</h2><span class="spacer"></span>${fCbPlain('showall', S.showAll, 'Show every item')}</div>
      <p class="hint">From every sheet’s market trades this turn. Pressure is (bought − sold) ÷ (bought + sold + depth). Type a price to override it; clear the box to go back to the formula. Prices change when you release the turn.</p>
      <div class="tbl-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Now</th><th class="num">Sold</th><th class="num">Bought</th><th class="num">Formula</th><th class="num">Release at</th><th>Why</th></tr></thead><tbody>
      ${rowsP.map(r => `<tr><td>${e(r.name)}</td><td class="num">${money(r.old, c)}</td><td class="num">${r.sold || ''}</td><td class="num">${r.bought || ''}</td><td class="num ${r.next < r.old ? 'neg' : r.next > r.old ? 'pos' : ''}">${money(r.next, c)}</td>
        <td class="num"><input type="number" data-ov="${e(r.id)}" value="${ov[r.id] ?? ''}" placeholder="${r.next}" aria-label="Override price for ${e(r.name)}"></td><td class="note">${e(r.why)}${r.pct ? ` (${r.pct > 0 ? '+' : ''}${Math.round(r.pct * 100)}%)` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nobody traded on the market this turn.</td></tr>'}
      </tbody></table></div></div>`;
  }
  const groups = {};
  for (const i of sc.items) (groups[i.group || 'Other'] ||= []).push(i);
  const spark = id => {
    const v = hist.map(h => h.prices?.[id]).filter(x => x != null);
    if (v.length < 2) return '';
    const lo = Math.min(...v), hi = Math.max(...v), w = 80, h = 20, step = w / (v.length - 1);
    const pts = v.map((x, i) => `${(i * step).toFixed(1)},${(h - 2 - ((x - lo) / (hi - lo || 1)) * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg class="trend" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="Price history"><polyline points="${pts}" fill="none" stroke="#23527C" stroke-width="1.5"/></svg>`;
  };
  const tables = Object.entries(groups).map(([g, list]) => `<h3>${e(g)}</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Item</th><th class="num">Price</th><th class="num">Change</th><th>Trend</th><th>Availability</th><th class="num">Floor</th><th class="num">Ceiling</th><th>Recipe</th></tr></thead><tbody>
    ${list.map(i => { const p0 = prev?.[i.id], d = p0 != null ? i.price - p0 : 0;
      return `<tr><td>${e(i.name)}${i.locked ? ' <span class="note">(fixed)</span>' : ''}</td><td class="num"><b>${money(i.price, c)}</b></td><td class="num ${d < 0 ? 'neg' : d > 0 ? 'pos' : 'muted'}">${d ? `${d > 0 ? '▲' : '▼'} ${money(Math.abs(d), c)}` : '–'}</td><td>${spark(i.id)}</td>
        <td>${i.avail ? `<span class="avail ${e(i.avail)}">${e(i.avail)}</span>` : ''}</td><td class="num muted">${i.min ? money(i.min, c) : ''}</td><td class="num muted">${i.max ? money(i.max, c) : ''}</td><td class="note">${e(i.recipe)}</td></tr>`; }).join('')}</tbody></table></div>`).join('');
  return `${top}<div class="paper"><h1>Market</h1><p class="hint">Prices for Turn ${S.D.game.turn || 1}. They move each turn with what everyone buys and sells on the open market: a glut pushes prices down, a rush pushes them up, balanced trade leaves them alone. Sales get ${Math.round(num(sc.rules.market?.sellRatio ?? 1) * 100)}% of the listed price.${isGM() ? ' Edit prices, floors and ceilings under Rules and scenario.' : ''}</p>${tables}</div>`;
}
const fCbPlain = (k, v, label) => `<label class="cb small"><input type="checkbox" data-a="${k}"${v ? ' checked' : ''}> ${e(label)}</label>`;

function deskPage() {
  const gm = isGM(), fid = gm ? S.sel.desk : S.D.me.faction;
  const list = S.msgs.map(m => `<div class="msg${m.gm ? ' from-gm' : ''}"><span class="who">${e(m.by)}${m.gm ? ' (GM)' : ''}</span><span class="when">${when(m.at)}</span><div class="prose" style="font-size:16px">${G.md(m.text)}</div></div>`).join('');
  const box = `<div class="paper"><h2>${gm ? `Desk: ${e(facName(fid))}` : 'Your desk with the GM'}</h2>
    <p class="hint">${gm ? 'Only this nation’s players and the GMs see this thread.' : 'Questions, recon requests, “what would this cost?” — only your nation and the GM see this.'}</p>
    ${list || '<p class="muted">No messages yet.</p>'}
    ${S.as ? '<p class="hint">Reply to this thread from your own Desk tab.</p>' : `<div style="margin-top:12px"><textarea id="msgbox" rows="4" placeholder="Write a message…" aria-label="Message"></textarea><div class="row end" style="margin-top:6px"><button class="btn" data-a="send">Send</button></div></div>`}</div>`;
  if (!gm) return `<div class="narrow">${box}</div>`;
  return `<div class="split"><div class="side"><h3>Nations</h3>${S.D.factions.map(f => `<button class="it" data-a="seldesk" data-v="${f.id}" aria-current="${f.id === fid}">${flagImg(f)} ${e(f.name)}${S.D.unread?.[f.id] ? '<span class="meta neg">new</span>' : ''}</button>`).join('')}</div>${fid ? box : paperMsg('No nations yet', 'Add nations first.')}</div>`;
}

function archivePage() {
  const g = S.D.game, last = g.turn - 1;
  if (last < 1) return paperMsg('Nothing archived yet', 'Released turns appear here, with each sheet and the GM’s report on what happened.');
  const turns = Array.from({ length: last }, (_, i) => last - i);
  const gm = isGM();
  const side = `<div class="side"><h3>Turns</h3>${turns.map(n => `<button class="it" data-a="selarch" data-v="${n}" aria-current="${n === S.sel.arch}">Turn ${n}<span class="meta">${e(tlabel(n))}</span></button>`).join('')}
    ${gm ? `<h3>Nation</h3><div class="actions"><select data-nav="archFac">${players().map(f => opt(f.id, f.name, S.sel.archFac)).join('')}</select></div>` : ''}</div>`;
  const c = S.cur;
  const body = c?.mode === 'archive' && c.sheet
    ? sheetLayout(`<div class="paper"><div class="row"><h2>What happened after Turn ${c.turn}</h2><span class="spacer"></span><button class="btn q sm" data-a="pdfturn">Save Turn ${c.turn} as PDF</button><button class="btn q sm" data-a="pdfall">Save every turn as one PDF</button></div>${c.report ? `<div class="prose">${G.md(c.report)}</div>` : '<p class="muted">The GM didn’t write a report for this turn.</p>'}</div>`)
    : paperMsg('No sheet', 'There’s no sheet for that turn.');
  return `<div class="split">${side}<div>${body}</div></div>`;
}

// ----- GM pages -----
function dashPage() {
  const D = S.D, g = D.game, link = inviteLink(D.me.key || (D.members.find(m => m.id === D.me.id) || {}).key);
  const keep = `<div class="gm-only"><span class="gml">Your GM link</span><p class="small">This link is your key to the game. Bookmark it or keep it somewhere safe; anyone with it can run the game.</p><button class="btn q sm" data-a="copy" data-v="${e(link)}">Copy my GM link</button> <button class="btn q sm" data-a="export">Download a backup</button></div>`;
  if (g.phase === 'setup') {
    const np = players().length, nn = D.factions.length - np, nm = D.members.filter(m => m.role === 'player').length;
    const step = (n, done, title, text, tab) => `<li class="${done ? 'pos' : ''}" style="margin:8px 0"><b>${title}</b>${done ? ' ✓' : ''}<div class="hint">${text} <button class="btn q sm" data-a="tab" data-v="${tab}">Open</button></div></li>`;
    return `<div class="paper narrow"><h1>Set up ${e(g.name)}</h1><p class="hint">Build the world, invite your players, then start Turn 1. You can change anything later.</p>${keep}
      <ol>${step(1, true, 'Check the rules, market and calendar', `Starts from the 1973 template. Adjust prices, assets, indices, house rules and the starting date (now ${e(G.fmtDate(G.startDate(scen())) || 'not set')}).`, 'scenario')}
      ${step(2, np > 0, `Add nations (${np} player, ${nn} NPC)`, 'Player nations get turn sheets. NPC nations are run by you.', 'factions')}
      ${step(3, nm > 0, `Invite players (${nm})`, 'Each player gets a private link. Send it by DM, not in a public channel.', 'factions')}
      ${step(4, D.territories.length > 0, `Add territories (${D.territories.length})`, 'Population, owner, features and disruptions drive taxes.', 'world')}
      ${step(5, !!D.mapReady, 'Put up the map (optional)', 'Upload your map and click each region to outline its territory. Territories get their owner’s colour and flag; HQs appear where they’re stationed.', 'map')}
      ${step(6, false, 'Set starting holdings and opening reports', 'Money, stockpile, indices, assets, forces and agents for each nation. An HQ’s location should match a territory’s name to show on the map.', 'factions')}</ol>
      <div class="row"><button class="btn big" data-a="start"${np ? '' : ' disabled'}>Start Turn 1</button><span class="hint">Creates a turn sheet for every player nation.</span></div></div>`;
  }
  const st = D.status, subN = st.filter(s => s.status === 'submitted').length;
  const board = `<div class="tbl-wrap"><table class="t"><thead><tr><th>Nation</th><th>Sheet</th><th>Last saved</th><th>Submitted</th><th></th></tr></thead><tbody>${st.map(s => `<tr><td>${flagImg(fac(s.fid))} ${e(s.name)}</td><td class="state ${s.status}">${s.status === 'none' ? 'no sheet' : s.status}</td><td>${when(s.savedAt) || '<span class="muted">never</span>'}</td><td>${when(s.submittedAt)}</td><td class="right nowrap"><button class="btn q sm" data-a="viewas" data-v="${s.fid}">View as</button>${s.status === 'submitted' && g.phase === 'open' ? ` <button class="btn q sm" data-a="unlock" data-v="${s.fid}">Unlock</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
  if (g.phase === 'open') {
    return `<div class="paper narrow"><h1>Turn ${g.turn}: ${e(g.label)}</h1><p class="hint">${subN} of ${st.length} sheets submitted.</p>${board}${dateFixer()}
      <h3>Deadlines</h3><div class="fgrid wide">${lab('Everyone reaches Trade by', `<input type="datetime-local" data-b="dl:trade" value="${e(S.dl?.trade || '')}">`)}${lab('Sheets submitted by', `<input type="datetime-local" data-b="dl:submit" value="${e(S.dl?.submit || '')}">`)}</div>
      <p class="hint">Players see these on their sheets. <span id="savestate" class="savestate"></span></p>
      <div class="row" style="margin-top:18px"><button class="btn big" data-a="process">Close the turn and start processing</button><span class="hint">Locks every sheet. Unsubmitted sheets are processed as last saved.</span></div>${keep}</div>`;
  }
  return `<div class="paper narrow"><h1>Processing Turn ${g.turn}: ${e(g.label)}</h1><p class="hint">Sheets are locked. Work through these, then release every nation’s next turn at once.</p>${board}
    <ol><li style="margin:8px 0"><b>Work through the to-do list</b><div class="hint">${S.D.taskCount ? `${S.D.taskCount.total - openTasks()} of ${S.D.taskCount.total} done. ` : ''}Every operation, intrigue effort, recon request and loose end from this turn’s sheets. <button class="btn q sm" data-a="tab" data-v="todo">To do</button></div></li>
    <li style="margin:8px 0"><b>Write each nation’s report and adjust holdings</b><div class="hint">Pull your to-do notes into the report, then apply losses, captures and surprises. <button class="btn q sm" data-a="tab" data-v="process">Process turn</button></div></li>
    <li style="margin:8px 0"><b>Update the map</b><div class="hint">Territories that changed hands, new disruptions. Changes apply on release. <button class="btn q sm" data-a="tab" data-v="world">Map and news</button></div></li>
    <li style="margin:8px 0"><b>Check next turn’s prices</b><div class="hint">See what moved and override anything. <button class="btn q sm" data-a="tab" data-v="market">Market</button></div></li>
    <li style="margin:8px 0"><b>Write the newspaper</b><div class="hint">Published to everyone with Turn ${g.turn + 1}. <button class="btn q sm" data-a="tab" data-v="world">Map and news</button></div></li></ol>
    <h3>How much time does this turn cover?</h3>
    <div class="row"><span>Advance the calendar by</span><input type="number" min="0" data-adv="n" value="${num(S.adv?.n ?? g.advance?.n ?? 1)}" style="width:70px" aria-label="Amount of time">
      <select data-adv="unit" aria-label="Unit of time">${unitOpts(S.adv?.unit ?? g.advance?.unit ?? 'months')}</select>
      <span>so Turn ${g.turn + 1} is <b id="advpreview"></b></span></div>
    <div class="row" style="margin-top:18px"><button class="btn big red" data-a="release">Release Turn ${g.turn + 1} to everyone</button><button class="btn q" data-a="reopen">Reopen Turn ${g.turn} instead</button></div>${keep}</div>`;
}

// Correct the in-game date of the current turn.
function dateFixer() {
  const d = S.D.game.date;
  if (!d) return '<p class="hint">No in-game calendar: set a first-turn month under Rules and scenario to date your turns.</p>';
  return `<h3>In-game date</h3><div class="row"><select id="fixmonth" aria-label="Month">${G.MONTHS.map((m, i) => opt(i + 1, m, d.m)).join('')}</select>
    <input id="fixyear" type="number" value="${d.y}" style="width:84px" aria-label="Year"><select id="fixweek" aria-label="Week">${opt(0, 'no week', d.w) + [1, 2, 3, 4].map(w => opt(w, `Week ${w}`, d.w)).join('')}</select>
    <button class="btn q sm" data-a="fixdate">Change this turn’s date</button></div>`;
}
function advPreview() {
  const el = $('#advpreview'); if (!el) return;
  S.adv = { n: num($('[data-adv="n"]')?.value), unit: $('[data-adv="unit"]')?.value || 'months' };
  const d = S.D.game.date;
  el.textContent = d ? G.fmtDate(G.advanceDate(d, S.adv)) : `Turn ${S.D.game.turn + 1} (no calendar set)`;
}
function processPage() {
  const list = players(), fid = S.sel.proc;
  const side = `<div class="side"><h3>Nations</h3>${list.map(f => { const s = S.D.status.find(x => x.fid === f.id); return `<button class="it" data-a="selproc" data-v="${f.id}" aria-current="${f.id === fid}">${flagImg(f)} ${e(f.name)}<span class="meta state ${s?.status}">${s?.status === 'submitted' ? 'submitted' : 'draft'}</span></button>`; }).join('')}</div>`;
  if (!fid || !S.cur?.sheet) return `<div class="split">${side}${paperMsg('Pick a nation', 'Read their sheet, then write their results.')}</div>`;
  const tab = S.sel.procTab || 'sheet';
  const tabs = `<div class="subtabs">${[['sheet', 'Their sheet'], ['results', 'Results and report']].map(([k, l]) => `<button data-a="subtab" data-k="procTab" data-v="${k}" aria-current="${tab === k}">${l}</button>`).join('')}</div>`;
  const body = tab === 'sheet' ? sheetLayout(`<div class="paper" style="padding:10px 24px">${tabs}</div>`)
    : `<div class="paper" style="padding:10px 24px">${tabs}</div><div class="paper"><div class="row"><h2>Report to ${e(facName(fid))}</h2><span class="spacer"></span>${(() => { const n = S.tasks.filter(t => t.fid === fid && String(t.note || '').trim() && !t.inReport).length; return `<button class="btn q sm" data-a="notes2report"${n ? '' : ' disabled'}>Add notes from the to-do list${n ? ` (${n})` : ''}</button>`; })()}</div>
      <p class="hint">Shown at the top of their Turn ${S.D.game.turn + 1} sheet. Results of operations, intrigue, battles, diplomacy. Images welcome.</p>${mdbox('tx', 'gmSide', S.tx.gmSide, { rows: 16 })}</div>
      <div class="paper"><div class="row"><h2>Holdings for Turn ${S.D.game.turn + 1}</h2><span class="spacer"></span><span id="savestate" class="savestate"></span><button class="btn q sm" data-a="recompute">Recompute from their sheet</button></div>
      <p class="hint">Calculated from their sheet. Apply sabotage, losses, captures and other surprises here.${S.cur.proc?.edited ? ' <b>You’ve edited these.</b>' : ''}</p>
      ${S.cur.proc?.notes?.length ? `<div class="gm-only"><span class="gml">Agreements that came up short</span>${S.cur.proc.notes.map(n => `<p class="small">${e(n)}</p>`).join('')}</div>` : ''}${stateEditor()}</div>`;
  return `<div class="split">${side}<div>${body}</div></div>`;
}

function factionsPage() {
  const D = S.D, fid = S.sel.fac, f = fac(fid);
  const item = x => `<button class="it" data-a="selfac" data-v="${x.id}" aria-current="${x.id === fid}">${flagImg(x)} <span data-name-of="fac:${x.id}">${e(x.name)}</span><span class="meta">${D.members.filter(m => m.faction === x.id).length || ''}</span></button>`;
  const side = `<div class="side"><h3>Player nations</h3>${players().map(item).join('') || '<p class="muted small" style="padding:0 12px">None yet.</p>'}
    <h3>NPC nations</h3>${D.factions.filter(x => x.npc).map(item).join('') || '<p class="muted small" style="padding:0 12px">None yet.</p>'}
    <button class="it" data-a="selfac" data-v="__gm" aria-current="${fid === '__gm'}">Game masters</button>
    <div class="actions"><button class="btn q sm" data-a="addfac">Add a player nation</button><button class="btn q sm" data-a="addnpc">Add an NPC nation</button></div></div>`;
  if (fid === '__gm') {
    const gms = D.members.filter(m => m.role === 'gm');
    return `<div class="split">${side}<div class="paper"><h1>Game masters</h1><p class="hint">Co-GMs see everything and can run the turn. Since your group rotates GMs, add next game’s GM here only if they should see this one too.</p>
      ${memberTable(gms)}<div class="row">${`<input id="newgm" placeholder="Name">`}<button class="btn q" data-a="addmember" data-role="gm">Add a co-GM</button></div></div></div>`;
  }
  if (!f) return `<div class="split">${side}${paperMsg('Add your first nation', 'Player nations get turn sheets and invite links. NPC nations are great powers, warlords and neighbors you run yourself.')}</div>`;
  const tab = S.sel.facTab || 'profile', phase = D.game.phase;
  const tabs = [['profile', 'Profile'], ...(f.npc ? [] : [['players', 'Players and invites']]), ['holdings', f.npc ? 'Holdings and forces' : phase === 'processing' ? 'Holdings (next turn)' : phase === 'open' ? 'Holdings (this turn)' : 'Starting holdings'], ...(f.npc ? [] : [['report', phase === 'setup' ? 'Opening report' : 'Current report']]), ['notes', 'GM notes']];
  let body = '';
  if (tab === 'profile') body = profileEditor() + (phase === 'setup' ? `<p style="margin-top:20px"><button class="btn q sm" data-a="removefac">Remove this nation</button></p>` : '');
  if (tab === 'players') body = `<p class="hint">Send each player their own link privately. If a link leaks, replace it: the old one stops working.</p>${memberTable(D.members.filter(m => m.faction === fid))}
    <div class="row"><input id="newplayer" placeholder="Player name"><button class="btn q" data-a="addmember" data-role="player">Add a player</button></div>`;
  if (tab === 'holdings') body = `<p class="hint">${f.npc ? 'NPC nations don’t submit sheets; keep their numbers here.' : phase === 'setup' ? 'What they start Turn 1 with.' : phase === 'open' ? 'Changes show on their current sheet right away.' : 'What they start next turn with. Same as the Process turn tab.'}</p>${S.st ? stateEditor() : '<p class="muted">Loading…</p>'}`;
  if (tab === 'report') body = phase === 'processing' ? '<p class="hint">Write this turn’s report in Process turn.</p>' : `<p class="hint">${phase === 'setup' ? 'Shown at the top of their Turn 1 sheet: the state of their nation, the situation, their opening secrets.' : 'The report at the top of their current sheet. Edit it to correct or add something.'}</p>${mdbox('tx', 'brief', S.tx.brief, { rows: 14 })}`;
  if (tab === 'notes') body = `<div class="gm-only"><span class="gml">Only GMs see this</span>${fTa('tx', 'gmNotes', S.tx.gmNotes, { rows: 10, ph: 'Secret plans, hidden forces, what they don’t know yet…' })}</div>`;
  return `<div class="split">${side}<div class="paper"><div class="row">${flagImg(f, 'lg')}<div><h1 data-name-of="fac:${f.id}">${e(f.name)}</h1><span class="muted">${f.npc ? 'NPC nation' : 'Player nation'}</span></div><span class="spacer"></span><span id="savestate" class="savestate"></span>${f.npc ? '' : `<button class="btn q sm" data-a="viewas" data-v="${f.id}">See what they see</button>`}</div>
    <div class="subtabs">${tabs.map(([k, l]) => `<button data-a="subtab" data-k="facTab" data-v="${k}" aria-current="${tab === k}">${l}</button>`).join('')}</div>${body}</div></div>`;
}
const inviteLink = key => `${location.origin}/?g=${S.code}#k=${key}`;
function memberTable(list) {
  if (!list.length) return '<p class="muted">Nobody yet.</p>';
  return `<div class="tbl-wrap"><table class="t"><thead><tr><th>Name</th><th>Last seen</th><th></th></tr></thead><tbody>${list.map(m => `<tr><td>${e(m.name)}${m.id === S.D.me.id ? ' (you)' : ''}</td><td>${when(m.seen) || '<span class="muted">never</span>'}</td>
    <td class="right"><button class="btn q sm" data-a="copy" data-v="${e(inviteLink(m.key))}">Copy invite link</button> <button class="btn q sm" data-a="rekey" data-v="${m.id}">Replace link</button>${m.id === S.D.me.id ? '' : ` <button class="btn q sm" data-a="rmmember" data-v="${m.id}">Remove</button>`}</td></tr>`).join('')}</tbody></table></div>`;
}

function gmWorldPage() {
  const D = S.D, next = D.game.phase === 'processing', nt = S.sel.newsTurn;
  const T = S.terr || [];
  return `<div class="paper">${next ? '<div class="gm-only"><span class="gml">Editing next turn’s map</span>Changes take effect for everyone when you release the turn.</div>' : ''}
    <div class="row"><h1>Territories</h1><span class="spacer"></span><span id="savestate" class="savestate"></span></div>
    <p class="hint">Population is the tax base. Each disruption takes ${scen().rules.disruptionTax ?? 1} off it; write one per line, with what fixes it. Brass columns are for GMs only.</p>
    ${rows('tr', '', T, [
      { h: 'Name', f: (r, p) => fIn('tr', p + '.name', r.name) },
      { h: 'Kind', f: (r, p) => fSel('tr', p + '.kind', r.kind, opt('land', 'land', r.kind) + opt('city', 'city', r.kind) + opt('sea', 'sea', r.kind)) },
      { h: 'Pop.', num: 1, f: (r, p) => fNum('tr', p + '.pop', r.pop, { w: '56px' }) },
      { h: 'Controlled by', f: (r, p) => fSel('tr', p + '.owner', r.owner, facOpts(r.owner)) },
      { h: 'Status', f: (r, p) => fSel('tr', p + '.status', r.status, ['controlled', 'occupied', 'contested', ''].map(v => opt(v, v || 'none', r.status)).join('')) },
      { h: 'Influenced by', f: (r, p) => fSel('tr', p + '.influence', r.influence, facOpts(r.influence, '—')) },
      { h: 'Features', f: (r, p) => fIn('tr', p + '.features', r.features, { ph: 'Iron site, port…' }) },
      { h: 'Disruptions', f: (r, p) => fTa('tr', p + '.disr', r.disr, { t: 'lines', rows: 1, ph: 'one per line' }) },
      { h: 'GM notes', cls: 'gm-cell', f: (r, p) => fIn('tr', p + '.gm', r.gm) },
    ], { add: 'Add territory', tpl: 'terr' }).replaceAll('data-b="tr:.', 'data-b="tr:')}
    <details><summary class="small">Add many at once</summary><p class="hint">One per line: name, population, kind (land, city or sea). Example: <i>Huiyi, 3, land</i></p><textarea id="bulkterr" rows="5"></textarea><button class="btn q sm" data-a="bulkterr">Add these</button></details></div>
    <div class="paper"><div class="row"><h1>Newspaper</h1><span class="spacer"></span><label class="small">For <select data-nav="newsTurn">${Array.from({ length: Math.max(1, D.game.turn + (next ? 1 : 0)) }, (_, i) => i + 1).map(n => opt(n, `Turn ${n}, ${tlabel(n)}`, nt)).join('')}</select></label></div>
    <p class="hint">${nt > D.game.turn ? 'Published to everyone when you release this turn.' : 'Everyone can read this now.'} Press releases from this turn’s sheets are on each nation’s sheet under Narrative.</p>
    ${mdbox('tx', 'news', S.tx.news, { rows: 18 })}</div>`;
}

function scenarioPage() {
  const sc = S.scen, tab = S.sel.scenTab || 'rules', R = sc.rules;
  const n = (label, path, o = {}) => lab(label, fNum('sc', path, getPath(sc, path), o));
  const tabs = [['rules', 'General and rules'], ['items', 'Items and market'], ['indices', 'Indices and branches'], ['assets', 'Asset types'], ['units', 'Unit types'], ['house', 'House rules']];
  let body = '';
  sc.advance ||= G.defaultAdvance(sc);
  if (tab === 'rules') body = `<div class="fgrid wide">${lab('Scenario name', fIn('sc', 'name', sc.name))}${lab('Currency symbol', fIn('sc', 'currency', sc.currency))}</div>
    <h3>Calendar</h3><p class="hint">Turn 1’s date. After that, you choose how much time passes each time you release a turn${S.D.game.turn ? '; to fix the current turn’s date, use the Dashboard' : ''}.</p>
    <div class="fgrid">${lab('First turn: month', `<input type="month" data-b="sc:start" value="${e(sc.start || '')}">`)}${lab('First turn: week', fSel('sc', 'startWeek', sc.startWeek || 0, opt(0, 'Don’t track weeks', sc.startWeek || 0) + [1, 2, 3, 4].map(w => opt(w, `Week ${w}`, sc.startWeek || 0)).join(''), { r: 1 }))}
      ${lab('Usual time per turn', `<span class="row">${fNum('sc', 'advance.n', sc.advance.n, { w: '64px' })}${fSel('sc', 'advance.unit', sc.advance.unit, unitOpts(sc.advance.unit))}</span>`)}<div class="note" style="align-self:end">Turn 1: <b>${e(G.fmtDate(G.startDate(sc)) || 'no date set')}</b></div></div>
    <h3>Money and territory</h3><div class="fgrid">${n('Tax per population point', 'rules.taxPerPop')}${n('City tax multiplier', 'rules.cityTaxMult')}${n('Tax lost per disruption', 'rules.disruptionTax')}${n('Influenced territory share (0–1)', 'rules.influencedShare')}${n('Food eaten per population (0 = off)', 'rules.foodPerPop')}${lab('Food item', fSel('sc', 'rules.foodItem', R.foodItem, itemOpts(R.foodItem), { kind: 'item' }))}</div>
    <h3>Construction</h3><div class="fgrid">${n('Each asset level costs × last', 'rules.assetGrowth')}${lab('Discount index', fSel('sc', 'rules.discount.index', R.discount.index, indexOpts(R.discount.index), { kind: 'index' }))}${n('% off per point', 'rules.discount.perPoint')}${n('…for each point above', 'rules.discount.above')}${n('Maximum % off', 'rules.discount.max')}<div>${fCb('sc', 'rules.discount.onIndices', R.discount.onIndices, 'Also discounts index raises')}</div></div>
    <h3>Factories</h3><div class="fgrid">${n('Domestic products: per Industry', 'rules.factory.domesticPerIndex')}${n('Idle factory: per Industry per level', 'rules.factory.idlePerIndexLevel')}${lab('Trade goods item', fSel('sc', 'rules.factory.goodsItem', R.factory.goodsItem, itemOpts(R.factory.goodsItem), { kind: 'item' }))}</div>
    <h3>Influence and intrigue</h3><div class="fgrid">${n('Buy Influence for', 'rules.influenceBuy')}${n('Sell Influence for', 'rules.influenceSell')}${n('Counter-Intrigue share (0–1)', 'rules.counterRatio')}${n('Base points every turn', 'rules.poolBase')}${n('Points per territory held', 'rules.poolPerTerritory')}<div>${fCb('sc', 'rules.poolUseIndex', R.poolUseIndex !== false, 'Plus 1 per index level')}</div>${n('Active agents allowed', 'rules.maxAgents')}</div>
    <h3>Military</h3><div class="fgrid">${n('Steps per unit level', 'rules.stepsPerLevel')}${lab('Round levels', fSel('sc', 'rules.levelRounding', R.levelRounding, opt('down', 'down (10 steps = II)', R.levelRounding) + opt('up', 'up (7 steps = II)', R.levelRounding)))}${n('HQ commands (level I)', 'rules.hqBase')}${n('+ units per HQ level', 'rules.hqPerLevel')}${n('Base training slots', 'rules.trainBase')}${n('+ slots per base level', 'rules.trainPerLevel')}${n('+ slots per branch index', 'rules.trainPerIndex')}${n('New unit steps (0 = branch index)', 'rules.newUnitSteps')}${n('Combat dice hit on (or higher)', 'rules.hitOn')}</div>
    <h3>The map</h3><div class="fgrid">${lab('Fog of war: other nations’ HQs show', fSel('sc', 'rules.fog', R.fog || 'near', opt('near', 'in or next to your land and HQs', R.fog || 'near') + opt('gm', 'only when the GM reveals them', R.fog || 'near') + opt('none', 'always (no fog)', R.fog || 'near')))}${n('Territories an HQ can move per turn (0 = no limit)', 'rules.moveRange')}</div>
    <h3>Market</h3><div class="fgrid">${n('Sensitivity (0.3 = 30%)', 'rules.market.sensitivity')}${n('Largest move per turn (0.35 = 35%)', 'rules.market.maxStep')}${n('Drift back to base when idle', 'rules.market.reversion')}${n('Round prices to', 'rules.market.roundTo')}${n('Sellers get (1 = full price)', 'rules.market.sellRatio')}</div>`;
  if (tab === 'items') body = `<p class="hint">Price is this turn’s price. Floor and ceiling cap where the market can push it; depth is how many units it takes to move the price noticeably; frozen items never move. Recipes use names, like “1 iron, 1 aluminum”.</p>
    ${rows('sc', 'items', sc.items, [
      { h: 'Name', f: (r, p) => fIn('sc', p + '.name', r.name, { names: 'item:' + r.id }) },
      { h: 'Group', f: (r, p) => fIn('sc', p + '.group', r.group, { w: '100px' }) },
      { h: 'Kind', f: (r, p) => fSel('sc', p + '.kind', r.kind, ['resource', 'good', 'equipment'].map(v => opt(v, v, r.kind)).join('')) },
      { h: 'Price', num: 1, f: (r, p) => fNum('sc', p + '.price', r.price, { w: '70px' }) },
      { h: 'Base', num: 1, f: (r, p) => fNum('sc', p + '.base', r.base, { w: '70px' }) },
      { h: 'Floor', num: 1, f: (r, p) => fNum('sc', p + '.min', r.min, { w: '70px' }) },
      { h: 'Ceiling', num: 1, f: (r, p) => fNum('sc', p + '.max', r.max, { w: '70px' }) },
      { h: 'Depth', num: 1, f: (r, p) => fNum('sc', p + '.depth', r.depth, { w: '56px' }) },
      { h: 'Availability', f: (r, p) => fSel('sc', p + '.avail', r.avail, ['', 'easy', 'tricky', 'hard', 'restricted'].map(v => opt(v, v || '—', r.avail)).join('')) },
      { h: 'Recipe', f: (r, p) => fIn('sc', p + '.recipe', r.recipe, { w: '130px' }) },
      { h: 'Frozen', f: (r, p) => fCb('sc', p + '.locked', r.locked, '') },
    ], { add: 'Add item', tpl: 'item' })}`;
  if (tab === 'indices') body = `${rows('sc', 'indices', sc.indices, [{ h: 'Index', f: (r, p) => fIn('sc', p + '.name', r.name, { names: 'index:' + r.id }) }, { h: 'Raise cost × new level', num: 1, f: (r, p) => fNum('sc', p + '.cost', r.cost) }, { h: 'What it does', f: (r, p) => fIn('sc', p + '.note', r.note) }], { add: 'Add index', tpl: 'index' })}
    <h3>Military branches</h3>${rows('sc', 'branches', sc.branches, [{ h: 'Branch', f: (r, p) => fIn('sc', p + '.name', r.name, { names: 'branch:' + r.id }) }, { h: 'Training index', f: (r, p) => fSel('sc', p + '.index', r.index, indexOpts(r.index), { kind: 'index' }) }], { add: 'Add branch', tpl: 'branch' })}`;
  if (tab === 'assets') body = `<p class="hint">Production is level × index. Money is the amount × level × index. “Chosen per site” lets each asset pick its resource, boosted index or branch.</p>
    ${rows('sc', 'assetTypes', sc.assetTypes, [
      { h: 'Asset', f: (r, p) => fIn('sc', p + '.name', r.name, { names: 'atype:' + r.id }) },
      { h: 'Cost', num: 1, f: (r, p) => fNum('sc', p + '.cost', r.cost, { w: '70px' }) },
      { h: 'Produces', f: (r, p) => fSel('sc', p + '.produce', r.produce, opt('', '—', r.produce) + opt('*', 'chosen per site', r.produce) + scen().items.filter(i => i.kind === 'resource' || i.kind === 'good').map(i => opt(i.id, i.name, r.produce)).join(''), { kind: 'item' }) },
      { h: 'by index', f: (r, p) => fSel('sc', p + '.by', r.by, indexOpts(r.by, '—'), { kind: 'index' }) },
      { h: 'Money', num: 1, f: (r, p) => fNum('sc', p + '.money', r.money || 0, { w: '64px' }) },
      { h: 'by index', f: (r, p) => fSel('sc', p + '.moneyBy', r.moneyBy, indexOpts(r.moneyBy, '—'), { kind: 'index' }) },
      { h: 'Flat $', num: 1, f: (r, p) => fNum('sc', p + '.flat.money', r.flat?.money || 0, { w: '64px' }) },
      { h: 'Inf', num: 1, f: (r, p) => fNum('sc', p + '.flat.influence', r.flat?.influence || 0, { w: '50px' }) },
      { h: 'Int', num: 1, f: (r, p) => fNum('sc', p + '.flat.intrigue', r.flat?.intrigue || 0, { w: '50px' }) },
      { h: 'Boosts', f: (r, p) => fSel('sc', p + '.boost', r.boost, opt('', '—', r.boost) + opt('*', 'chosen per site', r.boost) + scen().indices.map(x => opt(x.id, x.name, r.boost)).join(''), { kind: 'index' }) },
      { h: 'Needs', f: (r, p) => fIn('sc', p + '.needs', r.needs, { w: '90px', ph: 'coal, oil' }) },
      { h: 'Factory', f: (r, p) => fCb('sc', p + '.factory', r.factory, '') },
      { h: 'Trains', f: (r, p) => fSel('sc', p + '.train', r.train, opt('', '—', r.train) + opt('*', 'chosen per site', r.train) + branchOpts(r.train), { kind: 'branch' }) },
      { h: 'Upgrades into', f: (r, p) => fSel('sc', p + '.next', r.next, opt('', 'next level', r.next) + scen().assetTypes.map(t => opt(t.id, t.name, r.next)).join(''), { kind: 'atype' }) },
      { h: 'Military', f: (r, p) => fCb('sc', p + '.military', r.military, '') },
      { h: 'Note', f: (r, p) => fIn('sc', p + '.note', r.note) },
    ], { add: 'Add asset type', tpl: 'atype' })}`;
  if (tab === 'units') body = `<p class="hint">Attack and defense are free text, so “2”, “2/1” (ground/air) and “5S 3A 1G” (sea, air, ground) all work. Points are for building nations by point-buy. Equipment is used up when a unit is raised.</p>`
    + rows('sc', 'unitTypes', sc.unitTypes, [{ h: 'Unit type', f: (r, p) => fIn('sc', p + '.name', r.name) }, { h: 'Branch', f: (r, p) => fSel('sc', p + '.branch', r.branch, branchOpts(r.branch), { kind: 'branch' }) }, { h: 'Role', f: (r, p) => fSel('sc', p + '.role', r.role, ['tactical', 'support', 'ship'].map(v => opt(v, v, r.role)).join('')) },
      { h: 'Points', num: 1, f: (r, p) => fNum('sc', p + '.pts', r.pts || 0, { w: '56px' }) }, { h: 'Attack', f: (r, p) => fIn('sc', p + '.atk', r.atk, { w: '80px' }) }, { h: 'Defense', f: (r, p) => fIn('sc', p + '.def', r.def, { w: '60px' }) },
      { h: 'Special rules', f: (r, p) => fIn('sc', p + '.tags', r.tags) }, { h: 'Equipment', f: (r, p) => fIn('sc', p + '.equip', r.equip, { ph: '1 infantry weapons, 1 apc' }) }], { add: 'Add unit type', tpl: 'utype' });
  if (tab === 'house') body = `<p class="hint">Shown to every player under World. Special rules, setting notes, the turn calendar.</p>${mdbox('sc', 'houseRules', sc.houseRules, { rows: 16 })}`;
  return `<div class="paper"><div class="row"><h1>Rules and scenario</h1><span class="spacer"></span><span id="savestate" class="savestate"></span></div>
    <p class="hint">Every number the sheets use comes from here. Changes apply to every sheet straight away${S.D.game.turn ? ', including sheets players are filling in now' : ''}.</p>
    <div class="subtabs">${tabs.map(([k, l]) => `<button data-a="subtab" data-k="scenTab" data-v="${k}" aria-current="${tab === k}">${l}</button>`).join('')}</div>${body}</div>`;
}

// ---------- templates for new rows ----------
const TPL = {
  income: () => ({ id: rid('i'), label: '', amount: 0 }),
  mod: () => ({ id: rid('m'), index: '', amount: 1, note: '' }),
  trade: () => ({ id: rid('t'), with: 'market', who: '', dir: 'sell', item: '', qty: 1, price: '', note: '' }),
  make: () => ({ id: rid('k'), asset: S.cur.sheet.start.assets.find(a => G.typeOf(scen(), a.type).factory)?.id || '', mode: 'item', item: '', input: '', qty: 1 }),
  build: () => ({ id: rid('b'), kind: 'new', type: '', territory: '', target: '', label: '', cost: '', disc: '', mats: '', turns: 1 }),
  raise: () => ({ id: rid('r'), name: '', type: '', base: '', to: 'reserve', turns: 1 }),
  op: () => ({ id: rid('o'), name: '', target: '', forces: '', inf: 0, intr: 0, text: '' }),
  inf: () => ({ id: rid('n'), name: '', target: '', points: 1, agent: '', text: '' }),
  intr: () => ({ id: rid('x'), name: '', target: '', points: 1, counter: false, agent: '', text: '' }),
  press: () => ({ id: rid('p'), title: '', text: '' }),
  term: () => ({ id: rid('t'), give: 'us', what: 'money', n: 0, later: false, when: '' }),
  sincome: () => ({ id: rid('i'), label: '', amount: 0, note: '' }),
  char: () => ({ id: rid('c'), name: '', text: '', money: 0, influence: 0, intrigue: 0 }),
  asset: () => ({ id: rid('a'), type: 'mine', name: '', territory: '', level: 1, status: 'ok', item: '', target: '', extraSlots: 0 }),
  disaster: () => ({ id: rid('z'), name: '', where: '', text: '', cost: 0, mats: '' }),
  hq: () => ({ id: rid('h'), name: 'New HQ', branch: 'army', steps: 5, max: 5, lv: '', loc: '' }),
  unit: () => ({ id: rid('u'), name: '', type: 'infantry', hq: S.st?.hqs?.[0]?.id || 'reserve', steps: 5, max: 5, lv: '', loc: '', notes: '' }),
  agent: () => ({ id: rid('g'), name: '', active: true, text: '' }),
  terr: () => ({ id: rid('t'), name: '', kind: 'land', pop: 1, owner: '', status: 'controlled', influence: '', features: '', disr: [], notes: '', gm: '' }),
  item: () => ({ id: rid('i'), name: 'New item', group: 'Resources', kind: 'resource', price: 100, base: 100, min: 40, max: 300, avail: '', depth: 10, recipe: '', locked: false, note: '' }),
  index: () => ({ id: rid('x'), name: 'New index', cost: 600, note: '' }),
  branch: () => ({ id: rid('b'), name: 'New branch', index: '' }),
  atype: () => ({ id: rid('a'), name: 'New asset', cost: 500, note: '' }),
  utype: () => ({ id: rid('u'), name: 'New unit type', branch: 'army', role: 'tactical', equip: '' }),
};

// ---------- loading what each page needs ----------
async function enterTab(tab, fresh = false) {
  const D = S.D, g = D.game, gm = isGM();
  S.tab = tab; if (!S.as) sessionStorage.setItem('ng:tab:' + S.code, tab);
  if (tab === 'sheet' || tab === 'nation' || (tab === 'map' && (!gm || S.as))) {
    if (g.turn && (fresh || S.cur?.mode !== 'live')) {
      const r = await api('sheet.get');
      S.cur = r.sheet ? { sheet: r.sheet, fid: D.me.faction, turn: r.turn, label: r.label, mode: 'live', ro: !!S.as || g.phase !== 'open' || r.sheet.status === 'submitted' } : null;
    }
    if (tab === 'nation') S.pf = G.clone(fac(D.me.faction) || {});
  }
  if (tab === 'world') {
    const turns = Array.from({ length: Math.max(1, g.turn + (gm && g.phase === 'processing' ? 1 : 0)) }, (_, i) => i + 1);
    if (!S.sel.newsTurn || fresh || !turns.includes(S.sel.newsTurn)) S.sel.newsTurn = turns[turns.length - 1];
    if (gm) { S.terr = G.clone(g.phase === 'processing' ? D.terrNext || D.territories : D.territories); }
    await loadNews();
  }
  if (tab === 'scenario') S.scen = G.clone(D.scenario);
  if (tab === 'dash') S.dl = G.clone(g.deadlines || { trade: '', submit: '' });
  if (tab === 'factions') { if (!S.sel.fac || (S.sel.fac !== '__gm' && !fac(S.sel.fac))) S.sel.fac = D.factions[0]?.id || '__gm'; await loadFaction(); }
  if (tab === 'process') { if (!S.sel.proc || !fac(S.sel.proc)) S.sel.proc = players()[0]?.id; await Promise.all([loadProc(), loadTasks()]); }
  if (tab === 'todo') await loadTasks();
  if (tab === 'map') await MAP.load();
  if (tab === 'desk') { if (gm && (!S.sel.desk || !fac(S.sel.desk))) S.sel.desk = D.factions.find(f => D.unread?.[f.id])?.id || D.factions[0]?.id; await loadMsgs(); }
  if (tab === 'archive') { if (!S.sel.arch || S.sel.arch >= g.turn) S.sel.arch = g.turn - 1; if (gm && !S.sel.archFac) S.sel.archFac = players()[0]?.id; await loadArchive(); }
}
async function loadNews() {
  const r = await api('news.get', { turn: S.sel.newsTurn }).catch(() => ({ text: '' }));
  if (isGM()) S.tx.news = r.text; else S.news = r;
}
async function loadFaction() {
  const fid = S.sel.fac; S.st = null;
  if (!fid || fid === '__gm') return;
  const f = fac(fid); S.pf = G.clone(f); S.tx.gmNotes = f.gmNotes || '';
  const [st, br] = await Promise.all([api('state.get', { fid }), f.npc ? { text: '' } : api('brief.get', { fid })]);
  S.st = st.state; S.stFid = fid; S.tx.brief = br.text;
}
async function loadProc() {
  const fid = S.sel.proc; if (!fid) return;
  const r = await api('sheet.get', { fid });
  S.cur = r.sheet ? { sheet: r.sheet, fid, turn: r.turn, label: r.label, mode: 'process', ro: true, proc: r.proc } : null;
  S.tx.gmSide = r.proc?.gmSide || ''; S.st = r.proc?.state || null; S.stFid = fid;
}
async function loadTasks() {
  const r = await api('tasks.get');
  S.tasks = r.tasks; S.forces = r.forces; S.taskMap = Object.fromEntries(S.tasks.map(t => [t.id, t]));
}
async function loadMsgs() {
  const fid = isGM() ? S.sel.desk : S.D.me.faction; if (!fid) { S.msgs = []; return; }
  S.msgs = (await api('msg.list', { fid })).msgs;
}
async function loadArchive() {
  const n = S.sel.arch; if (!n || n < 1) { S.cur = null; return; }
  const fid = isGM() ? S.sel.archFac : S.D.me.faction;
  const r = await api('archive.get', { turn: n, fid });
  S.cur = r.sheet ? { sheet: r.sheet, fid, turn: n, label: r.label, mode: 'archive', ro: true, report: r.report, news: r.news, snap: r.snap } : null;
}

// ---------- the GM's to-do list ----------
function todoPage() {
  const T = S.tasks, done = T.filter(t => t.done).length, showDone = !!S.sel.todoDone, by = S.sel.todoBy || 'nation';
  const visible = T.filter(t => showDone || !t.done || S.justDone.has(t.id));   // a card ticked just now stays put until the view changes
  const card = t => {
    const f = fac(t.fid), long = String(t.text || '').length > 500;
    return `<div class="task${t.done ? ' done' : ''}"><div class="row">
      <input type="checkbox" data-b="tk:${e(t.id)}.done" data-r${t.done ? ' checked' : ''} aria-label="Done">
      <span class="kind">${e(G.TASK_KINDS[t.kind] || t.kind)}</span>${f ? `${flagImg(f)}<span class="muted">${e(f.name)}</span>` : ''}
      <b>${e(t.title)}</b>${t.target ? `<span class="muted">→ ${e(t.target)}</span>` : ''}<span class="spacer"></span>
      ${t.inReport ? '<span class="note">in the report</span>' : ''}${t.kind === 'mine' ? btn('Remove', 'taskrm', t.id) : ''}</div>
      ${t.helper?.length ? `<div class="helper">${t.helper.map(h => `<p>${e(h)}</p>`).join('')}</div>` : ''}
      ${t.kind === 'move' && t.to ? `<p><button class="btn q sm" data-a="taskmove" data-v="${e(t.id)}">Move it to ${e(t.target)}</button></p>` : ''}
      ${t.text ? (long ? `<details><summary class="small">Their write-up (${Math.round(t.text.length / 5)} words)</summary><div class="prose">${G.md(t.text)}</div></details>` : `<div class="prose small-prose">${G.md(t.text)}</div>`) : ''}
      ${fTa('tk', `${t.id}.note`, t.note, { rows: 2, ph: 'What happens? Notes can go straight into this nation’s report.', label: 'Your notes' })}</div>`;
  };
  let groups = [];
  if (by === 'nation') {
    groups = [...S.D.factions.filter(f => !f.npc), { id: '', name: 'General' }].map(f => ({ key: f.id, title: f.name, flag: f.id ? f : null, list: visible.filter(t => (t.fid || '') === f.id) }));
  } else if (by === 'target') {
    const m = {};
    for (const t of visible) (m[t.group || '~'] ||= { key: t.group || '~', title: t.group ? t.groupName : 'No particular target', list: [] }).list.push(t);
    groups = Object.values(m).map(g => ({ ...g, nations: new Set(g.list.map(t => t.fid).filter(Boolean)).size }))
      .sort((a, b) => (a.key === '~') - (b.key === '~') || (b.nations > 1) - (a.nations > 1) || a.title.localeCompare(b.title));
  } else {
    groups = Object.entries(G.TASK_KINDS).map(([k, l]) => ({ key: k, title: l, list: visible.filter(t => t.kind === k) }));
  }
  groups = groups.filter(g => g.list.length);
  const pct = T.length ? Math.round((done / T.length) * 100) : 0;
  const main = `<div class="paper"><div class="row"><h1>To do: Turn ${S.D.game.turn}</h1><span class="spacer"></span><span id="savestate" class="savestate"></span></div>
    <p class="hint">Everything this turn’s sheets ask of you. The brass notes are worked out from the sheets to save you looking things up; the decisions are yours. Tick items off as you go, and add your notes to each nation’s report from Process turn.</p>
    <div class="row"><div class="progress" aria-label="${done} of ${T.length} done"><span style="width:${pct}%"></span></div><b>${done} of ${T.length} done</b></div>
    <div class="row" style="margin-top:10px"><div class="subtabs" style="margin:0">${[['nation', 'By nation'], ['target', 'By target'], ['kind', 'By kind']].map(([k, l]) => `<button data-a="subtab" data-k="todoBy" data-v="${k}" aria-current="${by === k}">${l}</button>`).join('')}</div>
      <span class="spacer"></span><label class="cb small"><input type="checkbox" data-a="tododone"${showDone ? ' checked' : ''}> Show finished items</label></div>
    ${by === 'target' ? '<p class="hint">Grouped by what they’re aimed at. Places or nations that more than one nation is acting on come first.</p>' : ''}
    ${groups.length ? groups.map(g => `<section class="tgroup"><h2>${g.flag ? flagImg(g.flag) + ' ' : ''}${e(g.title)}${g.nations > 1 ? ` <span class="collide">${g.nations} nations</span>` : ''}<span class="tail">${g.list.length}</span></h2>${g.list.map(card).join('')}</section>`).join('')
      : `<p class="muted">${T.length ? 'All done. Release the turn from the Dashboard when the reports are written.' : 'Nothing on the list.'}</p>`}
    <h3>Add your own task</h3><div class="row"><input id="newtask" placeholder="e.g. Darvi counterattacks at Vir" style="flex:1; min-width:240px">
      <select id="newtaskfac" aria-label="Nation">${opt('', 'General', '')}${S.D.factions.map(f => opt(f.id, f.name, '')).join('')}</select><button class="btn q" data-a="taskadd">Add</button></div></div>`;
  return `<div class="todo-layout"><div>${main}</div><aside class="todo-rail">${diceBox()}</aside></div>`;
}
function diceBox() {
  const D = S.dice, nations = S.D.factions.filter(f => (S.forces[f.id] || []).length);
  if (!D.fac || !S.forces[D.fac]) D.fac = nations[0]?.id || '';
  const hqs = S.forces[D.fac] || [];
  if (!hqs.some(h => h.id === D.hq)) D.hq = hqs[0]?.id || '';
  const hitOn = num(scen().rules.hitOn) || 4;
  return `<div class="paper dice"><h2>Dice</h2>
    <h4>Roll for an HQ</h4>${nations.length ? `<p class="hint">Each unit rolls its level’s die (I d6, II d8, III d10, IV d12, V d20) and hits on ${hitOn}+.</p>
      <div class="row"><select id="dicefac" aria-label="Nation">${nations.map(f => opt(f.id, f.name, D.fac)).join('')}</select>
      <select id="dicehq" aria-label="HQ">${hqs.map(h => opt(h.id, `${h.name} (${h.units.length})`, D.hq)).join('')}</select></div>
      <div class="row" style="margin-top:6px"><label class="cb small"><input type="checkbox" id="dicearmor"${D.armor ? ' checked' : ''}> Armored units reroll misses</label><span class="spacer"></span><button class="btn sm" data-a="rollhq">Roll</button></div>`
      : '<p class="muted small">No nation has units yet.</p>'}
    <h4>Quick roll</h4><div class="row"><input id="dicen" type="number" min="1" value="${num(D.n) || 3}" style="width:60px" aria-label="How many dice"><span>d</span>
      <select id="dices" aria-label="Die">${[4, 6, 8, 10, 12, 20, 100].map(n => opt(n, n, D.s || 6)).join('')}</select><span>hits on</span>
      <input id="dicet" type="number" value="${num(D.t) || hitOn}" style="width:56px" aria-label="Hits on"><button class="btn sm" data-a="rollquick">Roll</button></div>
    <div class="rolls">${S.rolls.map((r, i) => `<div class="roll"><div class="row"><b>${e(r.title)}</b><span class="spacer"></span><span class="hit">${r.hits} hit${r.hits === 1 ? '' : 's'}</span>${btn('Copy', 'copyroll', i)}</div>
      <ul>${r.lines.map(l => `<li>${e(l.name)} <span class="muted">${l.die}</span> ${l.rolls.join(' → ')}${l.hit ? ' <span class="hit">hit</span>' : ''}</li>`).join('')}</ul></div>`).join('')}</div></div>`;
}
const rand = n => 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % n);
const rollText = r => `${r.title}: ${r.hits} hit${r.hits === 1 ? '' : 's'}\n` + r.lines.map(l => `${l.name} ${l.die}: ${l.rolls.join(' → ')}${l.hit ? ' (hit)' : ''}`).join('\n');

// ---------- diplomacy ----------
function agrTerms(a) {
  const sc = scen(), turn = S.D.game.turn;
  return `<ul class="terms">${a.terms.map(t => `<li><b>${e(facName(t.from))}</b> gives <b>${e(facName(t.to))}</b> ${t.item ? `${t.qty} ${e(G.itemName(sc, t.item))}` : money(t.amount, sc.currency)}${t.later
    ? ` <span class="flagline">later${t.when ? `: ${e(t.when)}` : ''}${a.settled?.[t.id] ? (a.settled[t.id] === turn && S.D.game.phase === 'open' ? ` (being settled this turn)` : ` (settled in Turn ${a.settled[t.id]})`) : ' (outstanding)'}</span>` : ''}</li>`).join('')}</ul>`;
}
function agrSchedule(a) {
  const regular = a.terms.some(t => !t.later);
  if (!regular) return 'Deferred terms only';
  if (a.schedule === 'once') return a.startTurn ? `Once, in Turn ${a.startTurn}` : 'Once, in the turn it’s accepted';
  const until = num(a.turns) ? `, for ${a.turns} turn${num(a.turns) === 1 ? '' : 's'}${a.startTurn ? ` (through Turn ${a.startTurn + num(a.turns) - 1})` : ''}` : ' until cancelled';
  return `Every turn${a.startTurn ? ` from Turn ${a.startTurn}` : ''}${until}`;
}
function agrStatus(a) {
  const st = G.agreementState(a, S.D.game.turn);
  return { proposed: `Waiting on ${facName(a.pending)}`, active: 'In force', completed: 'Completed', cancelled: `Cancelled${a.startTurn <= a.endTurn ? `, last applied in Turn ${a.endTurn}` : ''}`,
    declined: 'Declined', withdrawn: 'Withdrawn', void: 'Voided by the GM' }[st] || st;
}
function agrCard(a, actions = '') {
  const f1 = fac(a.parties[0]), f2 = fac(a.parties[1]), st = G.agreementState(a, S.D.game.turn);
  return `<div class="blk agr agr-${st}"><div class="row">${flagImg(f1)}${flagImg(f2)}<b>${e(a.title)}</b><span class="spacer"></span><span class="state">${e(agrStatus(a))}</span></div>
    ${agrTerms(a)}<p class="small muted">${e(agrSchedule(a))}. ${a.vis === 'public' ? 'Public: everyone can see this treaty.' : 'Secret: only these two nations and the GM know of it.'}</p>
    ${a.text ? `<details><summary class="small">Treaty text</summary><div class="prose">${G.md(a.text)}</div></details>` : ''}
    ${a.history?.length ? `<details><summary class="small">History (${a.history.length})</summary><ul class="small">${a.history.map(h => `<li>${when(h.at)}: ${e(h.text)}</li>`).join('')}</ul></details>` : ''}
    ${actions ? `<div class="row" style="margin-top:6px">${actions}</div>` : ''}</div>`;
}
const btn = (label, a, id, extra = '', cls = 'btn q sm') => `<button class="${cls}" data-a="${a}" data-v="${e(id)}"${extra}>${e(label)}</button>`;

function diploPage() {
  const gm = isGM(), me = S.D.me.faction, A = S.D.agreements || [], open = S.D.game.phase === 'open', turn = S.D.game.turn;
  const live = a => ['active', 'cancelled'].includes(a.status) && G.agreementState(a, turn) !== 'completed';
  const iouBtns = a => a.terms.filter(t => t.later && (gm || t.from === me) && ['active', 'cancelled'].includes(a.status) && open && !S.as).map(t =>
    !a.settled?.[t.id] ? btn(`Settle: ${facName(t.from)} pays ${t.item ? `${t.qty} ${G.itemName(scen(), t.item)}` : money(t.amount, scen().currency)} this turn`, 'agrsettle', a.id, ` data-t="${t.id}"`)
      : a.settled[t.id] === turn ? btn('Undo this turn’s settlement', 'agrunsettle', a.id, ` data-t="${t.id}"`) : '').join('');
  const sections = [];
  if (gm) {
    sections.push(['Waiting on an NPC nation (you answer for them)', A.filter(a => a.status === 'proposed' && fac(a.pending)?.npc), a => btn(`Accept for ${facName(a.pending)}`, 'agraccept', a.id, '', 'btn sm') + btn('Decline', 'agrdecline', a.id)]);
    sections.push(['Proposed between players', A.filter(a => a.status === 'proposed' && !fac(a.pending)?.npc), a => btn('Void', 'agrvoid', a.id)]);
    sections.push(['In force', A.filter(live), a => iouBtns(a) + (a.status === 'active' ? btn('Cancel', 'agrcancel', a.id) : '') + btn('Void', 'agrvoid', a.id)]);
  } else {
    sections.push(['Needs your answer', A.filter(a => a.status === 'proposed' && a.pending === me), a => S.as ? '' : btn('Accept', 'agraccept', a.id, '', 'btn sm') + btn('Decline', 'agrdecline', a.id)]);
    sections.push(['Waiting on them', A.filter(a => a.status === 'proposed' && a.proposer === me), a => S.as ? '' : btn('Withdraw', 'agrwithdraw', a.id)]);
    sections.push(['In force', A.filter(a => live(a) && a.parties.includes(me)), a => S.as ? '' : iouBtns(a) + (a.status === 'active' ? btn('Cancel this agreement', 'agrcancel', a.id) : '')]);
  }
  const past = A.filter(a => !live(a) && a.status !== 'proposed' && (gm || a.parties.includes(me)));
  const body = sections.map(([title, list, acts]) => `<h2>${e(title)}</h2>${list.length ? list.map(a => agrCard(a, acts(a))).join('') : '<p class="muted small">None.</p>'}`).join('');
  return `<div class="narrow"><div class="paper"><h1>Diplomacy</h1>
    <p class="hint">${gm ? 'Every agreement in the game. Proposals to NPC nations wait for you to answer on their behalf.' : 'Agreements with other nations. Once both sides accept, the terms appear on both turn sheets automatically, every turn they apply.'}</p>${body}
    ${past.length ? `<details><summary>Earlier agreements (${past.length})</summary>${past.map(a => agrCard(a)).join('')}</details>` : ''}</div>
    ${S.as ? '' : `<div class="paper">${agrForm()}</div>`}</div>`;
}
function agrForm() {
  const gm = isGM(), na = S.na ||= newAgr(), me = gm ? na.from : S.D.me.faction, sc = scen();
  const others = S.D.factions.filter(f => f.id !== me);
  const whoOpts = cur => opt('us', gm ? (na.from ? `${facName(na.from)} gives` : 'First nation gives') : 'We give', cur) + opt('them', na.with ? `${facName(na.with)} gives` : gm ? 'Second nation gives' : 'They give', cur);
  const whatOpts = cur => opt('money', `Money (${sc.currency})`, cur) + itemOpts(cur === 'money' ? '' : cur, () => true, '—').replace(/^<option value=""[^>]*>[^<]*<\/option>/, '');
  return `<h2>${gm ? 'Create an agreement' : 'Propose an agreement'}</h2>
    <p class="hint">${gm ? 'Between any two nations. Put it in force straight away, or send it as a proposal for the other side to answer.' : 'The other nation answers in their Diplomacy tab. Agreements with NPC nations are answered by the GM.'}</p>
    <div class="fgrid wide">${lab('Title', fIn('na', 'title', na.title, { ph: 'e.g. Bordeaux Arms Accord' }))}
      ${gm ? lab('First nation', fSel('na', 'from', na.from, opt('', 'Pick a nation', na.from) + S.D.factions.map(f => opt(f.id, f.name + (f.npc ? ' (NPC)' : ''), na.from)).join(''), { r: 1 })) : ''}
      ${lab(gm ? 'Second nation' : 'With', fSel('na', 'with', na.with, opt('', 'Pick a nation', na.with) + others.map(f => opt(f.id, f.name + (f.npc ? ' (NPC)' : ''), na.with)).join(''), { r: 1 }))}</div>
    <h4>Terms</h4>${rows('na', 'terms', na.terms, [
      { h: 'Who', f: (r, p) => fSel('na', p + '.give', r.give, whoOpts(r.give), { r: 1 }) },
      { h: 'What', f: (r, p) => fSel('na', p + '.what', r.what, whatOpts(r.what), { r: 1 }) },
      { h: 'Amount', num: 1, f: (r, p) => fNum('na', p + '.n', r.n) },
      { h: 'When', f: (r, p) => fSel('na', p + '.later', r.later ? 'later' : 'now', opt('now', 'Each time it applies', r.later ? 'later' : 'now') + opt('later', 'Later (an IOU)', r.later ? 'later' : 'now'), { r: 1 }) },
      { h: 'Condition', f: (r, p) => r.later ? fIn('na', p + '.when', r.when, { ph: 'e.g. when the war ends' }) : '<span class="muted small">—</span>' },
    ], { add: 'Add a term', tpl: 'term' })}
    <div class="fgrid">${lab('How often', fSel('na', 'schedule', na.schedule, opt('once', 'Once', na.schedule) + opt('every', 'Every turn', na.schedule), { r: 1 }))}
      ${na.schedule === 'every' ? lab('For how many turns', fNum('na', 'turns', na.turns, { blank: 1, ph: 'until cancelled' })) : ''}
      ${lab('Who can see it', fSel('na', 'vis', na.vis, opt('secret', 'Secret: just us and the GM', na.vis) + opt('public', 'Public treaty', na.vis)))}
      ${gm ? `<div>${fCb('na', 'activate', na.activate, 'Put it in force now')}</div>` : ''}</div>
    ${mdbox('na', 'text', na.text, { rows: 5, label: 'Treaty text (optional): the fine print, the flowery preamble, the secret protocol' })}
    <div class="row" style="margin-top:10px"><button class="btn" data-a="agrpropose">${gm ? (na.activate ? 'Create agreement' : 'Send proposal') : 'Send proposal'}</button></div>`;
}
const newAgr = () => ({ title: '', from: '', with: '', schedule: 'once', turns: '', vis: 'secret', text: '', activate: true, terms: [TPL.term()] });

async function agrAct(op, args, msg) {
  if (!(await go(() => api(op, args), msg))) return;
  S.D = await api('load'); render();
}

// ---------- the GM viewing as a nation ----------
async function viewAs(fid) {
  await flushAll();
  if (!S.as) S.gmTab = S.tab;
  const nations = players().map(f => ({ id: f.id, name: f.name }));
  S.as = fid; S.cur = null;
  const D = await go(() => api('load'));
  if (!D) { S.as = ''; return render(); }
  S.D = D; S.D.allPlayers = nations;
  await go(() => enterTab(S.tab && TABS().some(t => t[0] === S.tab) ? S.tab : 'sheet', true));
  render(); window.scrollTo(0, 0);
}
async function exitView() {
  S.as = ''; S.cur = null;
  S.D = await api('load');
  await go(() => enterTab(S.gmTab || 'dash', true));
  render(); window.scrollTo(0, 0);
}

// ---------- rendering ----------
function render() {
  const a = document.activeElement, key = a?.dataset?.b, s0 = a?.selectionStart, s1 = a?.selectionEnd, y = window.scrollY;
  const open = $('#ledger')?.classList.contains('open');
  const keepImg = $('#mapinner img');
  $('#app').innerHTML = S.D ? header() + `<main${S.tab === 'map' ? ' class="wide"' : ''}>${view()}</main>` : '';
  if (S.tab === 'map') {
    const ni = $('#mapinner img');
    if (keepImg && ni && keepImg.getAttribute('src') === ni.getAttribute('src')) ni.replaceWith(keepImg);
  }
  if (key) { const el = document.querySelector(`[data-b="${CSS.escape(key)}"]`); if (el) { el.focus({ preventScroll: true }); try { el.setSelectionRange(s0, s1); } catch {} } }
  if (open) $('#ledger')?.classList.add('open');
  const top = $('header.top'); if (top) document.documentElement.style.setProperty('--hdr', top.offsetHeight + 'px');
  window.scrollTo(0, S.tab === 'map' ? 0 : y);
  if (S.tab === 'map') MAP.mount();
  recalc(); setSave(); advPreview();
}
let toastT;
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = err ? 'err' : ''; clearTimeout(toastT);
  toastT = setTimeout(() => t.className = 'hide', err ? 7000 : 3500);
}
async function go(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (err) { toast(err.message, true); }
}
async function reload(tab = S.tab) {
  S.D = await api('load');
  await enterTab(TABS().some(t => t[0] === tab) ? tab : TABS()[0][0], true);
  render();
}

// ---------- images ----------
async function shrink(file, max) {
  const img = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const png = file.type === 'image/png' && c.width * c.height <= 900 * 900;
  let data = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.86);
  if (data.length > 1_800_000) data = c.toDataURL('image/jpeg', 0.7);
  return data;
}
function pickImage(max) {
  return new Promise(res => {
    const inp = $('#filepick'); inp.value = '';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return res(null);
      try { toast('Uploading…'); const r = await api('img.put', { data: await shrink(f, max) }); res(r.url); }
      catch (err) { toast(err.message, true); res(null); }
    };
    inp.click();
  });
}

// ---------- events ----------
document.addEventListener('input', ev => {
  const el = ev.target;
  if (el.dataset?.adv != null) return advPreview();
  if (el.dataset?.mf) return MAP.onInput(el);
  if (!el.dataset?.b || el.type === 'checkbox' || el.tagName === 'SELECT') return;
  bind(el);
  if (el.dataset.names) renameEverywhere(el.dataset.names, el.value);
});
// Typing a new name for an HQ, item, index, branch, asset type or nation updates every list that shows it.
function renameEverywhere(key, value) {
  const i = key.indexOf(':'), kind = key.slice(0, i), id = key.slice(i + 1), text = value.trim() || 'Unnamed';
  for (const o of $$(`select[data-kind="${kind}"] option[value="${CSS.escape(id)}"]`)) o.textContent = text;
  for (const n of $$(`[data-name-of="${CSS.escape(key)}"]`)) n.textContent = text;
}
document.addEventListener('change', async ev => {
  const el = ev.target;
  if (el.id === 'asfac') return el.value ? viewAs(el.value) : null;
  if (el.id === 'dicefac') { S.dice.fac = el.value; S.dice.hq = ''; return render(); }
  if (el.id === 'dicehq') { S.dice.hq = el.value; return; }
  if (el.dataset?.mf) return MAP.onChange(el);
  if (el.dataset?.adv != null) return advPreview();
  if (el.dataset?.ov) {
    const id = el.dataset.ov, price = el.value === '' ? null : Number(el.value);
    await go(() => api('market.override', { item: id, price }));
    if (price == null) delete S.D.proc.overrides[id]; else S.D.proc.overrides[id] = price;
    return render();
  }
  if (el.dataset?.nav) {
    await flushAll();
    const k = el.dataset.nav; S.sel[k] = k === 'archFac' ? el.value : Number(el.value);
    if (k === 'newsTurn') await go(loadNews);
    if (k === 'archFac') await go(loadArchive);
    return render();
  }
  if (!el.dataset?.b) return;
  bind(el);
  if (el.hasAttribute('data-r')) render();
});
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-a]'); if (!el) return;
  const A = ACTIONS[el.dataset.a]; if (!A) return;
  if (el.tagName !== 'INPUT') ev.preventDefault();
  await A(el, ev);
});

const rootPath = el => { const b = el.dataset.b, i = b.indexOf(':'); return [b.slice(0, i), b.slice(i + 1)]; };
const ACTIONS = {
  async tab(el) { await flushAll(); S.justDone.clear(); await go(() => enterTab(el.dataset.v)); render(); window.scrollTo(0, 0); },
  add(el) {
    const [root, path] = rootPath(el), R = ROOTS[root], obj = R.obj();
    let list = path ? getPath(obj, path) : obj;
    if (!Array.isArray(list)) { list = []; setPath(obj, path, list); }
    list.push(TPL[el.dataset.tpl]());
    if (!R.local) schedule(R.key(path || '_'), R.saver(path || '_')); render();
  },
  del(el) {
    const [root, path] = rootPath(el), R = ROOTS[root], obj = R.obj(), list = path ? getPath(obj, path) : obj;
    list.splice(Number(el.dataset.i), 1);
    if (!R.local) schedule(R.key(path || '_'), R.saver(path || '_')); render();
  },
  pv(el) { S.pv[el.dataset.k] = !S.pv[el.dataset.k]; render(); },
  async img(el) {
    const k = el.dataset.k, url = await pickImage(1600); if (!url) return;
    const ta = document.querySelector(`textarea[data-b="${CSS.escape(k)}"]`); if (!ta) return;
    const at = ta.selectionStart ?? ta.value.length, md = `\n![image](${url})\n`;
    ta.value = ta.value.slice(0, at) + md + ta.value.slice(at); bind(ta); toast('Image added');
  },
  async flag() { const url = await pickImage(600); if (!url) return; S.pf.flag = url; schedule(ROOTS.pf.key(), ROOTS.pf.saver()); await flushAll(); render(); },
  async flagclear() { S.pf.flag = ''; schedule(ROOTS.pf.key(), ROOTS.pf.saver()); await flushAll(); render(); },
  goto(el) { const t = document.getElementById(el.dataset.v); if (t) t.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); $('#ledger')?.classList.remove('open'); },
  ledger() { if (matchMedia('(max-width: 1080px)').matches) $('#ledger')?.classList.toggle('open'); },
  async submit() {
    await flushAll();
    const W = S.cur.res?.warnings || [];
    if (W.length && !confirm(`Your ledger has ${W.length} thing${W.length === 1 ? '' : 's'} to check. Submit anyway? The GM will see them.`)) return;
    const r = await go(() => api('sheet.submit')); if (!r) return;
    S.cur.sheet.status = 'submitted'; S.cur.ro = true; S.justStamped = true; render();
  },
  async retract() { const r = await go(() => api('sheet.retract')); if (!r) return; S.cur.sheet.status = 'draft'; S.cur.ro = false; render(); },
  async subtab(el) { await flushAll(); S.justDone.clear(); S.sel[el.dataset.k] = el.dataset.v; render(); },
  async selfac(el) { await flushAll(); S.sel.fac = el.dataset.v; await go(loadFaction); render(); },
  async selproc(el) { await flushAll(); S.sel.proc = el.dataset.v; await go(loadProc); render(); },
  async seldesk(el) { S.sel.desk = el.dataset.v; await go(loadMsgs); render(); },
  async selarch(el) { S.sel.arch = Number(el.dataset.v); await go(loadArchive); render(); },
  async addfac(el, ev, npc = false) {
    const name = prompt(npc ? 'Name of the NPC nation (e.g. Darvi, ZHAO, the Peace General)' : 'Name of the player nation'); if (!name) return;
    const r = await go(() => api('faction.add', { name, npc })); if (!r) return;
    S.sel.fac = r.fid; S.sel.facTab = 'profile'; await reload('factions');
  },
  addnpc(el, ev) { return ACTIONS.addfac(el, ev, true); },
  async removefac() { if (!confirm(`Remove ${facName(S.sel.fac)} and unassign its players?`)) return; if (await go(() => api('faction.remove', { fid: S.sel.fac }))) { S.sel.fac = ''; await reload('factions'); } },
  async addmember(el) {
    const gm = el.dataset.role === 'gm', inp = $(gm ? '#newgm' : '#newplayer'), name = inp?.value.trim();
    if (!name) { toast('Type a name first.', true); inp?.focus(); return; }
    const r = await go(() => api('member.add', { name, role: gm ? 'gm' : 'player', faction: gm ? '' : S.sel.fac })); if (!r) return;
    await copy(inviteLink(r.member.key), `Added ${name}. Their invite link is copied; send it to them privately.`);
    await reload('factions');
  },
  async rekey(el) { if (!confirm('Replace this link? The old one stops working immediately.')) return; const r = await go(() => api('member.update', { id: el.dataset.v, rekey: true })); if (!r) return; await copy(inviteLink(r.member.key), 'New link copied.'); await reload(); },
  async rmmember(el) { if (!confirm('Remove this person from the game? Their link stops working.')) return; if (await go(() => api('member.remove', { id: el.dataset.v }))) await reload(); },
  async copy(el) { await copy(el.dataset.v, 'Link copied.'); },
  async start() { if (!confirm('Start Turn 1? Every player nation gets its first turn sheet.')) return; await flushAll(); if (await go(() => api('turn.start'), 'Turn 1 is open.')) await reload('dash'); },
  async process() {
    const left = S.D.status.filter(s => s.status !== 'submitted').map(s => s.name);
    if (!confirm(`Close Turn ${S.D.game.turn} and lock every sheet?${left.length ? `\n\nNot submitted yet: ${left.join(', ')}. Their last saved drafts will be processed.` : ''}`)) return;
    await flushAll(); if (await go(() => api('turn.process'), 'Sheets locked. Time to process.')) await reload('process');
  },
  async reopen() { if (!confirm('Reopen the turn so players can edit again? Reports you’ve written are kept; holdings are recalculated next time you process.')) return; if (await go(() => api('turn.reopen'), 'Turn reopened.')) await reload('dash'); },
  async release() {
    await flushAll(); advPreview();
    const when = S.D.game.date ? ` (${G.fmtDate(G.advanceDate(S.D.game.date, S.adv))})` : '';
    if (!confirm(`Release Turn ${S.D.game.turn + 1}${when} to everyone?\n\nEvery nation gets its new sheet and report, the map changes apply, market prices move and the newspaper is published. This can’t be undone.`)) return;
    if (await go(() => api('turn.release', { advance: S.adv }), 'Released. Everyone has their new turn.')) { S.adv = null; await reload('dash'); }
  },
  async pdfnow() {
    await flushAll();
    const c = S.cur, f = fac(c.fid), news = (await api('news.get', { turn: c.turn }).catch(() => ({}))).text;
    await printDocs([{ ...c, news, report: c.report }], `${f?.name || 'Nation'} - Turn ${c.turn} - ${c.label}`);
  },
  async pdfturn() { const c = S.cur, f = fac(c.fid); await printDocs([c], `${f?.name || 'Nation'} - Turn ${c.turn} - ${c.label}`); },
  async pdfall() {
    const fid = S.cur.fid, f = fac(fid), last = S.D.game.turn - 1, docs = [];
    toast(`Gathering ${last} turn${last === 1 ? '' : 's'}…`);
    for (let n = 1; n <= last; n++) {
      const r = await go(() => api('archive.get', { turn: n, fid })); if (!r) return;
      if (r.sheet) docs.push({ sheet: r.sheet, fid, turn: n, label: r.label, mode: 'archive', report: r.report, news: r.news, snap: r.snap });
    }
    await printDocs(docs, `${f?.name || 'Nation'} - ${S.D.game.name} - ${last === 1 ? 'Turn 1' : `Turns 1-${last}`}`);
  },
  async agrpropose() {
    const na = S.na, gm = isGM(), from = gm ? na.from : S.D.me.faction;
    if (!from || !na.with) return toast(gm ? 'Pick both nations.' : 'Pick the nation this agreement is with.', true);
    const terms = na.terms.map(t => ({ id: t.id, from: t.give === 'them' ? na.with : from, item: t.what === 'money' ? '' : t.what,
      qty: t.what === 'money' ? 0 : num(t.n), amount: t.what === 'money' ? num(t.n) : 0, later: !!t.later, when: t.when }));
    if (!terms.some(t => t.qty > 0 || t.amount > 0)) return toast('Give at least one term an amount.', true);
    const r = await go(() => api('agr.propose', { agreement: { title: na.title, from, with: na.with, schedule: na.schedule, turns: na.turns, vis: na.vis, text: na.text, activate: gm && na.activate, terms } }));
    if (!r) return;
    S.na = null; S.D = await api('load'); render();
    toast(r.status === 'active' ? 'Agreement created and in force.' : `Proposal sent to ${facName(na.with)}.`);
  },
  async agraccept(el) { await agrAct('agr.respond', { id: el.dataset.v, accept: true }, 'Accepted. It’s on both turn sheets from its first turn.'); },
  async agrdecline(el) { if (confirm('Decline this proposal?')) await agrAct('agr.respond', { id: el.dataset.v, accept: false }, 'Declined.'); },
  async agrwithdraw(el) { if (confirm('Withdraw this proposal?')) await agrAct('agr.withdraw', { id: el.dataset.v }, 'Withdrawn.'); },
  async agrcancel(el) { if (confirm('Cancel this agreement? If it applies this turn, this turn is its last; it won’t apply after that.')) await agrAct('agr.cancel', { id: el.dataset.v }, 'Cancelled.'); },
  async agrvoid(el) { if (confirm('Void this agreement? It stops applying to any open turn; processed turns keep what already happened.')) await agrAct('agr.void', { id: el.dataset.v }, 'Voided.'); },
  async agrsettle(el) { await agrAct('agr.settle', { id: el.dataset.v, term: el.dataset.t }, 'Settled: it’s on both turn sheets this turn.'); },
  async agrunsettle(el) { await agrAct('agr.settle', { id: el.dataset.v, term: el.dataset.t, undo: true }, 'Settlement taken back.'); },
  tododone(el) { S.sel.todoDone = el.checked; S.justDone.clear(); render(); },
  async taskadd() {
    const title = $('#newtask').value.trim(); if (!title) return toast('Describe the task first.', true);
    const r = await go(() => api('task.add', { title, fid: $('#newtaskfac').value })); if (!r) return;
    S.tasks.push(r.task); S.taskMap[r.task.id] = r.task; render();
  },
  async taskrm(el) {
    if (!(await go(() => api('task.remove', { id: el.dataset.v })))) return;
    S.tasks = S.tasks.filter(t => t.id !== el.dataset.v); delete S.taskMap[el.dataset.v]; render();
  },
  rollhq() {
    const D = S.dice, h = (S.forces[D.fac] || []).find(x => x.id === D.hq); if (!h) return;
    D.armor = $('#dicearmor').checked;
    const lines = G.rollUnits(h.units, { hitOn: num(scen().rules.hitOn) || 4, armorReroll: D.armor, rand }).filter(l => l.die);
    S.rolls.unshift({ title: `${facName(D.fac)}: ${h.name}`, lines, hits: lines.filter(l => l.hit).length }); S.rolls = S.rolls.slice(0, 12); render();
  },
  rollquick() {
    const D = S.dice; D.n = Math.min(100, Math.max(1, num($('#dicen').value))); D.s = num($('#dices').value); D.t = num($('#dicet').value);
    const lines = Array.from({ length: D.n }, (_, i) => { const v = rand(D.s); return { name: `Die ${i + 1}`, die: 'd' + D.s, rolls: [v], hit: v >= D.t }; });
    S.rolls.unshift({ title: `${D.n}d${D.s}, hits on ${D.t}+`, lines, hits: lines.filter(l => l.hit).length }); S.rolls = S.rolls.slice(0, 12); render();
  },
  async copyroll(el) { await copy(rollText(S.rolls[Number(el.dataset.v)]), 'Roll copied.'); },
  async notes2report() {
    const fid = S.sel.proc, list = S.tasks.filter(t => t.fid === fid && String(t.note || '').trim() && !t.inReport);
    if (!list.length) return toast('No new notes for this nation on the to-do list.');
    await flushAll();
    const block = list.map(t => `### ${t.kind === 'notes' ? 'Your notes to the GM' : t.title}\n${t.note.trim()}`).join('\n\n');
    S.tx.gmSide = (String(S.tx.gmSide || '').trimEnd() ? S.tx.gmSide.trimEnd() + '\n\n' : '') + block;
    schedule(ROOTS.tx.key('gmSide'), ROOTS.tx.saver('gmSide')); await flushAll();
    if (!(await go(() => api('tasks.mark', { ids: list.map(t => t.id), inReport: true })))) return;
    list.forEach(t => (t.inReport = true)); S.pv['tx:gmSide'] = false; render();
    toast(`Added ${list.length} note${list.length === 1 ? '' : 's'} to the report. Edit away.`);
  },
  async viewas(el) { await viewAs(el.dataset.v); },
  async exitview() { await exitView(); },
  async fixdate() {
    const date = { m: Number($('#fixmonth').value), y: Number($('#fixyear').value), w: Number($('#fixweek').value) };
    if (await go(() => api('calendar.set', { date }), `This turn is now ${G.fmtDate(date)}.`)) await reload('dash');
  },
  async unlock(el) { if (await go(() => api('sheet.unlock', { fid: el.dataset.v }), 'Unlocked: they can edit again.')) await reload('dash'); },
  async recompute() { if (!confirm('Replace these holdings with a fresh calculation from their sheet? Your edits here are lost (the report is kept).')) return; const r = await go(() => api('proc.save', { fid: S.sel.proc, recompute: true })); if (r) { S.st = r.proc.state; S.cur.proc = r.proc; render(); } },
  async send() {
    const box = $('#msgbox'), text = box.value.trim(); if (!text) return;
    const fid = isGM() ? S.sel.desk : S.D.me.faction;
    const r = await go(() => api('msg.send', { fid, text })); if (!r) return;
    S.msgs = r.msgs; render();
  },
  bulkterr() {
    const lines = $('#bulkterr').value.split('\n').map(l => l.trim()).filter(Boolean);
    for (const l of lines) { const [name, pop, kind] = l.split(',').map(s => s.trim()); S.terr.push({ ...TPL.terr(), name, pop: num(pop) || 1, kind: ['land', 'city', 'sea'].includes(kind) ? kind : 'land' }); }
    schedule('tr', ROOTS.tr.saver()); render(); toast(`Added ${lines.length} territor${lines.length === 1 ? 'y' : 'ies'}.`);
  },
  showall(el) { S.showAll = el.checked; render(); },
  async export() {
    const r = await go(() => api('game.export')); if (!r) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type: 'application/json' }));
    a.download = `nation-game-${S.code}-turn-${S.D.game.turn}.json`; a.click();
  },
  async create() {
    const name = $('#gname').value.trim(), gm = $('#gmname').value.trim();
    if (!name || !gm) { toast('Give the game a name and tell us yours.', true); return; }
    const r = await fetch('/api/new', { method: 'POST', body: JSON.stringify({ name, gm }) }).then(r => r.json()).catch(() => ({ error: 'Couldn’t reach the server.' }));
    if (r.error) { toast(r.error, true); return; }
    localStorage.setItem('ng:' + r.code, r.key);
    location.href = `/?g=${r.code}`;
  },
};
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt('Copy this link:', text); }
}

// ---------- the front page ----------
function homePage() {
  const mine = JSON.parse(localStorage.getItem('ng:games') || '[]');
  return `<div class="home"><div><h1>Nation Game</h1><p class="lede">Turn sheets, trade and the ledger for your play-by-web campaign.</p>
    ${mine.length ? `<h3>Your games on this device</h3>${mine.map(g => `<p><a href="/?g=${e(g.code)}">${e(g.name)}</a> <span class="muted">${e(g.role)}</span></p>`).join('')}` : '<p class="hint">Joining a game? Open the invite link your GM sent you.</p>'}</div>
    <div class="paper"><h2>Start a new game</h2><p class="hint">You’ll be its Game Master.</p>
    ${lab('Game name', '<input id="gname" placeholder="e.g. Nation Game III: The Long Winter">')}<br>${lab('Your name', '<input id="gmname" placeholder="As players will see it">')}
    <p style="margin-top:14px"><button class="btn" data-a="create">Create game</button></p></div></div>`;
}

// ---------- start ----------
async function boot() {
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
  const code = (q.get('g') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code && h.get('k')) { localStorage.setItem('ng:' + code, h.get('k')); history.replaceState(null, '', `/?g=${code}`); }
  if (!code) { $('#app').innerHTML = homePage(); return; }
  S.code = code; S.key = localStorage.getItem('ng:' + code) || '';
  if (!S.key) { $('#app').innerHTML = `<main>${paperMsg('Open your invite link', 'This device doesn’t have a key for that game yet. Open the private link your GM sent you (it ends in <code>#k=…</code>).')}</main>`; return; }
  try { S.D = await api('load'); }
  catch (err) { $('#app').innerHTML = `<main>${paperMsg('Can’t open this game', e(err.message), '<p><a href="/">Back to the front page</a></p>')}</main>`; return; }
  const mine = JSON.parse(localStorage.getItem('ng:games') || '[]').filter(g => g.code !== code);
  mine.unshift({ code, name: S.D.game.name, role: isGM() ? 'Game Master' : facName(S.D.me.faction) });
  localStorage.setItem('ng:games', JSON.stringify(mine.slice(0, 20)));
  const saved = sessionStorage.getItem('ng:tab:' + code);
  const def = isGM() ? 'dash' : S.D.game.phase === 'setup' ? 'nation' : 'sheet';
  await go(() => enterTab(TABS().some(t => t[0] === saved) ? saved : def));
  render();
  setInterval(poll, 40000);
}

// Keep up with co-leaders and the GM without a refresh.
async function poll() {
  if (document.hidden || !S.D || S.saving || Object.keys(S.dirty).length) return;
  const typing = document.activeElement?.matches?.('input, textarea, select');
  try {
    const D = await api('load'), g0 = S.D.game;
    D.allPlayers = S.D.allPlayers;
    if (D.game.turn !== g0.turn || D.game.phase !== g0.phase) {
      S.D = D;
      toast(D.game.phase === 'open' && D.game.turn !== g0.turn ? `Turn ${D.game.turn} is out. Your new sheet is ready.` : D.game.phase === 'processing' ? 'The GM is processing the turn: sheets are locked.' : 'The game has moved on.');
      if (!typing) { await enterTab(TABS().some(t => t[0] === S.tab) ? S.tab : TABS()[0][0], true); render(); }
      return;
    }
    S.D.status = D.status; S.D.unread = D.unread; S.D.factions = D.factions;
    if (S.tab === 'sheet' && S.cur?.mode === 'live' && !typing) {
      const r = await api('sheet.get');
      if (r.sheet && (JSON.stringify(r.sheet.v) !== JSON.stringify(S.cur.sheet.v) || r.sheet.status !== S.cur.sheet.status)) {
        S.cur.sheet = r.sheet; S.cur.ro = D.game.phase !== 'open' || r.sheet.status === 'submitted';
        toast('Your sheet was updated by a co-leader.'); render();
      }
    } else if (!typing && S.tab !== 'map') render();
  } catch {}
}

const MAP = createMap({ S, api, e, fac, flagImg, opt, toast, render, schedule, isGM, scen, saveSection });
Object.assign(ACTIONS, MAP.actions, {
  async taskmove(el) {
    const t = S.taskMap[el.dataset.v]; if (!t?.to) return;
    await go(() => api('map.hq', { fid: t.fid, hq: t.ref, loc: t.to }), `${t.title} is now at ${t.target}. It’s there for everyone when you release the turn.`);
  },
});

boot();
