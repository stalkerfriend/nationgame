// Nation Game rules, shared by the browser and the server:
// the scenario template, the turn-sheet ledger, the market, and small helpers.
// Rule of thumb for this file: it CALCULATES and WARNS, it never forbids. The GM is in charge.

export const SCHEMA = 1;

// ---------- small helpers ----------
export const num = v => { v = Number(v); return Number.isFinite(v) ? v : 0; };
export const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
export const rid = (p = '') => p + Math.random().toString(36).slice(2, 10);
export const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'x';
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const money = (v, cur = '$') => (num(v) < 0 ? '−' : '') + cur + Math.abs(Math.round(num(v))).toLocaleString('en-US');
export const signed = (v, cur = '') => (num(v) > 0 ? '+' : num(v) < 0 ? '−' : '±') + cur + Math.abs(Math.round(num(v))).toLocaleString('en-US');
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------- the in-game calendar ----------
// A date is { y, m, w }: year, month 1–12, week 1–4 (0 = weeks not tracked). Four weeks make a month.
export const UNITS = ['weeks', 'months', 'years'];
export function advanceDate(d, adv) {
  const n = Math.max(0, Math.round(num(adv?.n))), unit = adv?.unit || 'months';
  let { y, m, w } = d;
  if (unit === 'weeks') { w = (w || 1) + n; while (w > 4) { w -= 4; m++; } }
  else if (unit === 'years') y += n;
  else m += n;
  while (m > 12) { m -= 12; y++; }
  return { y, m, w };
}
export function fmtDate(d) {
  if (!d) return '';
  const mo = MONTHS[((num(d.m) - 1) % 12 + 12) % 12];
  return num(d.w) ? `Week ${d.w}, ${mo} ${d.y}` : `${mo} ${d.y}`;
}
export const defaultAdvance = scen => scen?.advance?.unit ? scen.advance : { n: Math.max(1, num(scen?.monthsPerTurn) || 1), unit: 'months' };
// Where the calendar starts, from the scenario ("1973-09" plus an optional starting week).
export function startDate(scen) {
  const m = /^(\d{1,5})-(\d{1,2})$/.exec(String(scen?.start || '').trim());
  return m ? { y: num(m[1]), m: num(m[2]), w: Math.min(4, Math.max(0, num(scen.startWeek))) } : null;
}
// The date of turn n: what the GM recorded, or else the start plus the default step per turn.
export function dateOf(scen, n, cal) {
  if (cal?.[n]) return cal[n];
  let d = cal?.[1] || startDate(scen); if (!d) return null;
  for (let i = 1; i < n; i++) d = cal?.[i + 1] || advanceDate(d, defaultAdvance(scen));
  return d;
}
export const turnLabel = (scen, n, cal) => fmtDate(dateOf(scen, n, cal)) || `Turn ${n}`;

// ---------- the scenario template (based on the October 1973 market sheet) ----------
const it = (group, kind) => (name, price, avail = '', recipe = '', extra = {}) => ({
  id: slug(name), name, group, kind, price, base: price,
  min: Math.max(1, Math.round(price * 0.4)), max: Math.round(price * 3),
  avail, depth: 10, recipe, locked: false, note: '', ...extra,
});
const RES = it('Resources', 'resource'), GOOD = it('Goods', 'good'), EQ = it('Equipment', 'equipment'),
  AIR = it('Aircraft', 'equipment'), SHIP = it('Ships', 'equipment');

export function defaultScenario() {
  return {
    schema: SCHEMA,
    name: 'Modern (1973 template)',
    start: '1973-09', startWeek: 0, advance: { n: 1, unit: 'months' }, currency: '$',
    rules: {
      taxPerPop: 100, influencedShare: 0.5, cityTaxMult: 1, disruptionTax: 1,   // each disruption takes this much off a territory's tax base
      foodPerPop: 0, foodItem: 'produce',                  // 0 = no food upkeep; 1 = every point of population eats 1 food a turn
      poolBase: 0, poolPerTerritory: 0, poolUseIndex: true,  // Influence/Intrigue: base + per territory held + index level
      assetGrowth: 2,                                      // each asset level costs this times the last
      discount: { index: 'industry', perPoint: 10, above: 1, max: 60, onIndices: false },
      influenceBuy: 1000, influenceSell: 400, counterRatio: 0.5,
      stepsPerLevel: 5, levelRounding: 'down',
      hqBase: 5, hqPerLevel: 5,                            // HQ commands 5 units per level
      trainBase: 2, trainPerLevel: 1, trainPerIndex: 0,    // base slots: 2, +1 per base level above 1
      newUnitSteps: 0,                                     // 0 = steps equal to the branch index
      hitOn: 4,                                            // combat dice hit on this or higher
      fog: 'near',                                         // which other nations' HQs show on the map: 'none' (all of them), 'near' (in or next to your land), 'gm' (only those the GM reveals)
      moveRange: 0,                                        // territories an HQ may move in a turn; 0 = no limit
      maxAgents: 3,
      factory: { domesticPerIndex: 50, idlePerIndexLevel: 50, goodsItem: 'trade_goods' },
      market: { sensitivity: 0.3, maxStep: 0.35, reversion: 0.1, roundTo: 5, sellRatio: 1 },
    },
    indices: [
      { id: 'mining', name: 'Mining', cost: 600, note: 'Each level +1 resource per mine level.' },
      { id: 'industry', name: 'Industry', cost: 600, note: '−10% construction per level above 1. Factory output.' },
      { id: 'econ', name: 'Economy', cost: 600, note: '+$100 per bank level per level.' },
      { id: 'logi', name: 'Logistics', cost: 600, note: 'Move assets, heal units, disaster saves.' },
      { id: 'petro', name: 'Petroleum', cost: 600, note: '+1 oil per platform level per level.' },
      { id: 'agri', name: 'Agriculture', cost: 600, note: '+1 produce per complex level per level.' },
      { id: 'army', name: 'Army', cost: 1200, note: 'Steps added when an army unit trains.' },
      { id: 'navy', name: 'Navy', cost: 1200, note: 'Steps added when a ship trains.' },
      { id: 'air', name: 'Air Force', cost: 1200, note: 'Steps added when an air unit trains.' },
      { id: 'influence', name: 'Influence', cost: 1200, note: '1 Influence per level, every turn. Use it or sell it.' },
      { id: 'intrigue', name: 'Intrigue', cost: 1200, note: '1 Intrigue per level. Half (rounded up) is your Counter-Intrigue.' },
    ],
    branches: [
      { id: 'army', name: 'Army', index: 'army' },
      { id: 'navy', name: 'Navy', index: 'navy' },
      { id: 'air', name: 'Air Force', index: 'air' },
    ],
    items: [
      RES('Iron', 60), RES('Coal', 100), RES('Aluminum', 100), RES('Copper', 75), RES('Gold', 1000),
      RES('Oil', 250), RES('Produce', 60), RES('Rare Earth Oxides', 1500, 'restricted'), RES('Uranium', 3000, 'restricted'),
      GOOD('Trade Goods', 250, '', '', { note: 'Worth about 3× the resource that went into it.' }),
      GOOD('Refined Oil', 750),
      EQ('Infantry Weapons', 200, 'easy', '1 iron'), EQ('Motor Transport', 200, 'easy', '1 iron'),
      EQ('Engineering Equipment', 100, 'easy', '1 iron'), EQ('APC', 300, 'tricky', '1 iron, 1 aluminum'),
      EQ('Light Tanks', 350, 'tricky'), EQ('MBTs', 600, 'hard'), EQ('IFVs', 400, 'hard'),
      EQ('AT Weapons', 400, 'tricky', '1 iron'), EQ('Artillery', 400, 'tricky', '2 iron'), EQ('SPGs', 600, 'hard'),
      EQ('AAA', 300, 'tricky', '1 iron, 1 aluminum'), EQ('SPAAGs', 500, 'hard'), EQ('SAM', 600, 'hard', '1 aluminum, 1 copper'),
      AIR('Prop Fighters', 200, 'easy', '1 aluminum'), AIR('Light Fighters', 300, 'easy', '2 aluminum'),
      AIR('Tactical Fighters', 500, 'tricky'), AIR('Interceptors', 500, 'tricky'), AIR('Naval Fighters', 700, 'hard'),
      AIR('Advanced Fighters', 1500, 'hard'), AIR('Prop Bombers', 150, 'easy', '1 aluminum'),
      AIR('Tactical Bombers', 500, 'tricky'), AIR('Naval Bombers', 600, 'tricky'), AIR('Heavy Bombers', 1200, 'hard'),
      AIR('Transport Helos', 300, 'tricky', '1 aluminum'), AIR('Gunships', 500, 'tricky', '1 iron, 1 aluminum'),
      AIR('Heavy Transport Helos', 400, 'tricky'), AIR('Recon Aircraft', 500, 'tricky'),
      AIR('Transport Aircraft', 300, 'easy', '2 aluminum'), AIR('Utility Aircraft', 600, 'tricky', '3 aluminum'),
      AIR('SEAD Aircraft', 1000, 'hard'),
      SHIP('Gun Boat', 400, 'easy', '2 iron'), SHIP('Missile Boat', 500, 'tricky', '2 iron, 1 aluminum'),
      SHIP('Minelayer', 600, 'tricky', '3 iron'), SHIP('Minesweeper', 600, 'easy'), SHIP('Corvette', 900, 'tricky'),
      SHIP('Frigate', 1500, 'tricky'), SHIP('Destroyer', 2200, 'hard'), SHIP('Cruiser', 5500, 'hard'),
      SHIP('Amphibious Transport', 200, 'easy', '1 iron, 1 aluminum'), SHIP('Landing Craft', 200, 'easy', '2 iron'),
      SHIP('Landing Ship', 600, 'tricky'), SHIP('Troop Ship', 700, 'tricky'), SHIP('Invasion Ship', 4000, 'hard'),
      SHIP('Helo Carrier', 4500, 'hard'), SHIP('Submarine', 600, 'tricky'), SHIP('Missile Submarine', 1000, 'tricky'),
    ],
    assetTypes: [
      { id: 'capital', name: 'Capital / Palace', cost: 0, flat: { money: 500, influence: 2, intrigue: 2 }, note: 'Seat of power. Not buildable.' },
      { id: 'mine', name: 'Mine', cost: 400, produce: '*', by: 'mining', note: 'Pick the resource the site holds.' },
      { id: 'oil_platform', name: 'Oil Platform', cost: 800, produce: 'oil', by: 'petro' },
      { id: 'agri_complex', name: 'Agriculture Complex', cost: 400, produce: 'produce', by: 'agri' },
      { id: 'factory', name: 'Factory', cost: 700, factory: true, note: 'Works one item per level.' },
      { id: 'bank', name: 'Bank', cost: 1000, money: 100, moneyBy: 'econ' },
      { id: 'radio', name: 'Radio/TV Station', cost: 600, flat: { influence: 2 } },
      { id: 'newspaper', name: 'State Newspaper', cost: 400, flat: { influence: 1 } },
      { id: 'power_plant', name: 'Power Plant', cost: 800, boost: '*', needs: 'coal, oil', note: '+1 to one index per level. Needs coal or oil.' },
      { id: 'port', name: 'Port', cost: 800, note: 'Sea trade and connections.' },
      { id: 'railroad', name: 'Railroad', cost: 600, note: 'Land trade and movement.' },
      { id: 'base', name: 'Military Base', cost: 1100, military: true, train: '*', note: 'Trains and repairs units of its branch.' },
      { id: 'sam_site', name: 'SAM Site', cost: 500, military: true, note: '+2 Air Defense here. Can be moved.' },
      { id: 'aaa_site', name: 'AAA Site', cost: 200, military: true, note: '+1 Air Defense here. Can be moved.' },
      { id: 'coastal_battery', name: 'Coastal Artillery Battery', cost: 200, military: true, note: 'Can take 1 nearby naval unit under fire.' },
      { id: 'rocket_battery', name: 'Rocket Battery', cost: 600, military: true, note: 'One long-range salvo into a neighboring territory.' },
      { id: 'radar', name: 'Radar Site', cost: 300, military: true, note: 'Detects aircraft 1 territory away; 1 passive recon nearby.' },
      { id: 'outpost', name: 'Outpost', cost: 300, military: true, fixed: true, next: 'fort', note: '+1 initiative here. Upgrades to a Fort.' },
      { id: 'fort', name: 'Fort', cost: 600, military: true, fixed: true, next: 'citadel', note: '+2 initiative, extra defensive roll.' },
      { id: 'citadel', name: 'Citadel', cost: 1200, military: true, fixed: true, note: '+3 initiative, 2 extra defensive rolls.' },
    ],
    // Unit stats from the point-buy sheet: pts = creation points, atk / def = combat values, tags = special rules.
    unitTypes: [
      ...[['Infantry', 1, '1', '1', 'tactical', '', '1 infantry weapons'], ['Motorized Infantry', 2, '1', '1', 'tactical', '', '1 infantry weapons, 1 motor transport'],
        ['Mechanized Infantry', 3, '2', '2', 'tactical', '', '1 infantry weapons, 1 apc'], ['Light Armor', 3, '2', '1', 'tactical', 'Armored', '1 light tanks'],
        ['MBT', 5, '3', '3', 'tactical', 'Armored', '1 mbts'], ['Heavy Mechanized Infantry', 4, '3', '2', 'tactical', 'Armored', '1 infantry weapons, 1 ifvs'],
        ['Anti Tank', 2, '2', '1', 'support', '', '1 at weapons, 1 motor transport'], ['Artillery', 2, '1', '1', 'support', 'Artillery 1', '1 artillery, 1 motor transport'],
        ['SPG', 4, '2', '1', 'support', 'Artillery 2', '1 spgs'], ['AAA', 2, '1', '1', 'support', 'AA 1', '1 aaa, 1 motor transport'],
        ['SPAAG', 3, '1', '1', 'support', 'AA 2', '1 spaags'], ['SAM', 4, '1', '1', 'support', 'AA 3', '1 sam'],
        ['Recon', 2, '1', '1', 'support', 'Recon 1', '1 infantry weapons, 1 motor transport'], ['Engineers', 2, '1', '1', 'support', 'Sapper', '1 engineering equipment'],
        ['Logistics', 1, '0', '0', 'support', 'Logistics 1', '1 motor transport']]
        .map(([name, pts, atk, def, role, tags, equip]) => ({ id: slug(name), name, branch: 'army', role, pts, atk, def, tags, equip })),
      ...[['Prop Fighters', 1, '1/1', '1/1', 'tactical', ''], ['Light Fighters', 2, '2/1', '2/1', 'tactical', ''], ['Tactical Fighters', 3, '2/2', '2/2', 'tactical', ''],
        ['Interceptors', 4, '1/3', '1/3', 'tactical', ''], ['Naval Fighters', 4, '2/2', '2/2', 'tactical', 'Naval'], ['Advanced Fighters', 5, '3/3', '3/3', 'tactical', ''],
        ['Prop Bombers', 1, '2/0', '1/1', 'tactical', ''], ['Tactical Bombers', 3, '3/1', '3/1', 'tactical', ''], ['Naval Bombers', 4, '3/1', '3/1', 'tactical', 'Naval'],
        ['Heavy Bombers', 5, '4/1', '4/2', 'tactical', ''], ['Transport Helos', 1, '0/0', '1/1', 'support', 'Transport 1 or Logistics 1'], ['Gunships', 2, '2/0', '2/1', 'support', ''],
        ['Heavy Transport Helos', 2, '0/0', '1/1', 'support', 'Heavy Transport 1 or Logistics 1'], ['Recon Aircraft', 2, '0/0', '2/2', 'support', 'Recon 3'],
        ['Transport Aircraft', 3, '0/0', '1/1', 'support', 'Heavy Transport 2 or Logistics 2'], ['Utility Aircraft', 2, '0/0', '1/1', 'support', 'Transport 2 / Recon 2 / ASW 2 / Logistics 1 / Naval'],
        ['SEAD Aircraft', 3, '1/1', '3/2', 'support', 'SEAD']]
        .map(([name, pts, atk, def, role, tags]) => ({ id: slug(name), name, branch: 'air', role, pts, atk, def, tags, equip: '1 ' + name.toLowerCase() })),
      ...[['Gun Boat', 1, '1S 1G', '1', 'Boat'], ['Missile Boat', 2, '3S', '1', 'Boat'], ['Minelayer', 3, '1S', '1', 'Mines'], ['Minesweeper', 4, '1S 1A 1G', '2', 'Recon 2, ASW 1'],
        ['Corvette', 5, '3S 1A 1G', '2', 'Recon 2'], ['Frigate', 8, '4S 2A 1G', '3', 'Recon 3, ASW 1, Hangar 1'], ['Destroyer', 10, '5S 3A 1G', '4', 'Recon 3, ASW 2, Hangar 1'],
        ['Cruiser', 15, '5S 4A 2G', '5', 'Recon 3, ASW 2, Hangar 2'], ['Amphibious Transport', 1, '', '1', 'Transport 1, Amphibious, Boat'], ['Landing Craft', 2, '1G', '2', 'Transport 1, Amphibious'],
        ['Landing Ship', 5, '1A 1G', '3', 'Heavy Transport 2, Amphibious'], ['Troop Ship', 4, '1A', '2', 'Heavy Transport 4'], ['Invasion Ship', 8, '2A 2G', '3', 'Heavy Transport 3, Hangar 3, Recon 2'],
        ['Helo Carrier', 10, '3A', '4', 'Hangar 5, Recon 3, ASW 2'], ['Submarine', 5, '3S', '1', 'Submersible 1, Mines'], ['Missile Submarine', 10, '5S', '1', 'Submersible 3, Mines']]
        .map(([name, pts, atk, def, tags]) => ({ id: slug(name), name, branch: 'navy', role: 'ship', pts, atk, def, tags, equip: '1 ' + name.toLowerCase() })),
    ],
    hqTypes: [{ id: 'hq', name: 'HQ', pts: 5, note: 'Commands 5 units per level.' }, { id: 'reserve_hq', name: 'Reserve HQ', pts: 3, note: 'Commands twice as many, but can never attack.' }],
    houseRules: '',
  };
}

// ---------- state shapes ----------
export function emptyState(scen) {
  const indices = {};
  for (const x of scen?.indices || []) indices[x.id] = 1;
  return { money: 0, items: {}, indices, characters: [], assets: [], disasters: [], hqs: [], units: [], agents: [], income: [], notes: '' };
}
export function emptyDraft() {
  return {
    income: [], mods: [], trade: [], make: [], build: [],
    mil: { hq: {}, u: {}, hqt: {}, raise: [] },
    recon: '', ops: [], inf: [], infBuy: 0, infSell: 0, intr: [], agents: {},
    projects: '', narrative: '', press: [], summary: '',
  };
}
export const DRAFT_SECTIONS = Object.keys(emptyDraft());

// ---------- lookups ----------
const byId = (list, id) => (list || []).find(x => x.id === id);
export const itemOf = (scen, id) => byId(scen.items, id) || { id, name: String(id || '?').replace(/_/g, ' '), price: 0, custom: true };
export const itemName = (scen, id) => itemOf(scen, id).name;
export const typeOf = (scen, id) => byId(scen.assetTypes, id) || { id, name: humanize(id) || 'Asset', cost: 0 };
const humanize = id => String(id || '').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
export const unitTypeOf = (scen, id) => byId(scen.unitTypes, id) || { id, name: humanize(id) || 'Unit', branch: 'army', role: 'tactical' };
export const branchOf = (scen, id) => byId(scen.branches, id) || { id, name: id || '?', index: id };
export const indexName = (scen, id) => (byId(scen.indices, id) || { name: id }).name;

// "2 iron, 1 aluminum" → { iron: 2, aluminum: 1 }. Names or ids, any case. Unknown names keep their slug.
export function parseMats(text, scen) {
  const out = {};
  for (const part of String(text || '').split(/[,;+]|\band\b/)) {
    const m = /^\s*(\d+(?:\.\d+)?)?\s*x?\s*(.+?)\s*$/i.exec(part);
    if (!m || !m[2]) continue;
    const want = slug(m[2]);
    const hit = (scen?.items || []).find(i => i.id === want || slug(i.name) === want || slug(i.name).replace(/s$/, '') === want.replace(/s$/, ''));
    const id = hit ? hit.id : want;
    out[id] = (out[id] || 0) + (m[1] ? num(m[1]) : 1);
  }
  return out;
}
export const matsText = (scen, m) => Object.entries(m || {}).filter(([, q]) => q).map(([k, q]) => `${q} ${itemName(scen, k)}`).join(', ');

// Unit level from steps (the GM can override per unit).
export function levelOf(scen, u) {
  if (num(u?.lv) > 0) return num(u.lv);
  const s = num(u?.steps), per = Math.max(1, num(scen?.rules?.stepsPerLevel) || 5);
  if (s <= 0) return 0;
  return Math.max(1, scen?.rules?.levelRounding === 'up' ? Math.ceil(s / per) : Math.floor(s / per));
}
export const DICE = ['d4', 'd6', 'd8', 'd10', 'd12', 'd20'];
export const hqCap = (scen, lv) => num(scen.rules.hqBase) + num(scen.rules.hqPerLevel) * Math.max(0, lv - 1);
export const ROMAN = n => ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][n] || String(n);

// ---------- effective indices ----------
// Base index + power-plant style boosts + temporary modifiers. Returns notes so the sheet can show "4 (5)".
export function effIndices(scen, state, mods = []) {
  const base = { ...(state.indices || {}) }, eff = { ...base }, why = {}, warn = [];
  const add = (k, v, note) => { eff[k] = num(eff[k]) + v; (why[k] ||= []).push(`${v > 0 ? '+' : ''}${v} ${note}`); };
  for (const a of state.assets || []) {
    const t = typeOf(scen, a.type);
    if (!t.boost || a.status === 'disabled' || a.status === 'destroyed') continue;
    if (t.needs) {
      const need = parseMats(t.needs, scen), have = Object.keys(need).some(k => num(state.items?.[k]) > 0);
      if (!have) { warn.push(`${a.name || t.name} (${a.territory || '?'}) needs ${t.needs}; you have none, so its boost is off.`); continue; }
    }
    const targets = String(t.boost === '*' ? a.target || '' : t.boost).split(',').map(s => s.trim()).filter(Boolean).slice(0, Math.max(1, num(a.level) || 1));
    if (!targets.length) warn.push(`${a.name || t.name} (${a.territory || '?'}) has no index chosen to boost.`);
    for (const k of targets) add(k, 1, a.name || t.name);
  }
  for (const m of mods || []) if (m && m.index && num(m.amount)) add(m.index, num(m.amount), m.note || 'temporary');
  return { base, eff, why, warn };
}

// ---------- taxes from the map ----------
export function taxLines(scen, territories, fid) {
  const r = scen.rules, by = {};
  for (const t of territories || []) {
    if (t.kind === 'sea') continue;
    let share = 0;
    if (t.owner === fid && (t.status === 'controlled' || t.status === 'occupied' || !t.status)) share = 1;
    else if (t.influence === fid && t.owner !== fid && t.status !== 'contested') share = num(r.influencedShare);
    if (!share) continue;
    const label = t.kind === 'city' ? 'City tax' : 'Territory tax';
    const dis = (t.disr || []).filter(Boolean).length, base = Math.max(0, num(t.pop) - dis * num(r.disruptionTax ?? 1));
    const mult = t.kind === 'city' ? num(r.cityTaxMult) || 1 : 1;
    const g = (by[label] ||= { label, amount: 0, pop: 0, names: [] });
    g.pop += base * mult * share; g.amount += Math.floor(base * mult * num(r.taxPerPop) * share);
    g.names.push(t.name + (dis ? ` (${dis} disruption${dis > 1 ? 's' : ''})` : '') + (share < 1 ? ' (influenced)' : ''));
  }
  return Object.values(by).map(g => ({ label: g.label, amount: g.amount, note: `tax base ${g.pop} × ${num(r.taxPerPop)}: ${g.names.join(', ')}` }));
}

// Territories a faction holds (for bandwidth formulas and food).
export function heldTerritories(territories, fid) {
  return (territories || []).filter(t => t.kind !== 'sea' && t.owner === fid && t.status !== 'contested');
}

// ---------- the turn sheet ledger ----------
// Walks the sheet top to bottom in the rulebook's order. Every phase can only use what exists at that point.
export function computeSheet(scen, start, draft, ctx = {}) {
  const R = scen.rules, D = { ...emptyDraft(), ...(draft || {}) };
  D.mil = { hq: {}, u: {}, hqt: {}, raise: [], ...(D.mil || {}) };
  const S = clone(start || emptyState(scen));
  S.items ||= {}; S.indices ||= {}; S.assets ||= []; S.hqs ||= []; S.units ||= []; S.characters ||= []; S.agents ||= []; S.disasters ||= []; S.income ||= [];
  const W = [], warn = (phase, msg, ref) => W.push({ phase, msg, ref });
  const inv = { ...S.items }; let cash = num(S.money);
  const have = k => num(inv[k]);
  const take = (k, q, phase, what, ref) => {
    if (have(k) < q) warn(phase, `${what}: needs ${q} ${itemName(scen, k)} but only ${have(k)} on hand at this point in the turn.`, ref);
    inv[k] = have(k) - q;
  };
  const spend = (amt, phase, what, ref) => {
    if (amt > 0 && cash < amt) warn(phase, `${what}: costs ${money(amt)} but only ${money(cash)} is available at this point in the turn.`, ref);
    cash -= amt;
  };
  const snaps = [], snap = (phase, label) => snaps.push({ phase, label, money: cash, items: { ...inv } });
  snap('start', 'Start of turn');

  const ix = effIndices(scen, S, D.mods);
  for (const m of ix.warn) warn('finance', m);
  for (const m of D.mods || []) if (m && m.index && num(m.amount)) warn('finance', `Temporary ${indexName(scen, m.index)} ${signed(m.amount)} (${m.note || 'no reason given'}) — the GM will check it.`, m.id);
  const E = ix.eff, idx = k => num(E[k]);
  const ok = a => !['damaged', 'disabled', 'destroyed', 'building'].includes(a.status || 'ok');

  // 1. Finance
  const fin = [];
  for (const l of taxLines(scen, ctx.territories, ctx.fid)) fin.push(l);
  for (const a of S.assets) {
    const t = typeOf(scen, a.type), lv = Math.max(1, num(a.level) || 1);
    let amt = 0, note = [];
    if (num(t.money) && t.moneyBy) { amt += num(t.money) * lv * idx(t.moneyBy); note.push(`${lv} lvl × ${indexName(scen, t.moneyBy)} ${idx(t.moneyBy)} × ${num(t.money)}`); }
    if (num(t.flat?.money)) { amt += num(t.flat.money); note.push('flat'); }
    if (!amt) continue;
    if (!ok(a)) { fin.push({ label: `${a.name || t.name}`, amount: 0, note: `no income: ${a.status}` }); continue; }
    fin.push({ label: a.name || t.name, amount: amt, note: note.join(' + ') });
  }
  for (const c of S.characters) if (num(c.money)) fin.push({ label: c.name, amount: num(c.money), note: 'character' });
  for (const l of S.income) if (num(l.amount)) fin.push({ label: l.label || 'Other income', amount: num(l.amount), note: l.note || 'recurring' });
  for (const l of D.income) if (num(l.amount)) fin.push({ label: l.label || 'One-off income', amount: num(l.amount), note: 'this turn', id: l.id });
  const finStart = cash;
  for (const l of fin) cash += num(l.amount);
  const finance = { start: finStart, lines: fin, total: cash };
  snap('finance', 'After Finance');

  // 2. Trade
  // Agreements with other nations happen first, automatically, on both sides.
  const agreed = [];
  for (const t of ctx.transfers || []) {
    const row = { ...t, short: 0 }, what = `Agreement “${t.title}”`;
    if (t.item) {
      if (t.dir === 'out') {
        const h = have(t.item);
        if (h < t.qty) { row.short = t.qty - Math.min(t.qty, Math.max(0, h)); warn('trade', `${what}: owes ${t.party} ${t.qty} ${itemName(scen, t.item)} but only ${h} on hand at this point in the turn.`, t.key); }
        inv[t.item] = h - t.qty;
      } else inv[t.item] = have(t.item) + t.qty;
    } else if (t.dir === 'out') {
      if (cash < t.amount) { row.short = t.amount - Math.min(t.amount, Math.max(0, cash)); warn('trade', `${what}: owes ${t.party} ${money(t.amount)} but only ${money(cash)} is available at this point in the turn.`, t.key); }
      cash -= t.amount;
    } else cash += t.amount;
    agreed.push(row);
  }
  const sold = {}, bought = {}, trade = [];
  const mk = R.market || {};
  for (const t of D.trade || []) {
    const q = Math.max(0, num(t.qty)), item = itemOf(scen, t.item), dir = t.dir || 'sell';
    const row = { id: t.id, dir, item: t.item, qty: q, cash: 0, flags: [] };
    if (!['pay', 'collect'].includes(dir) && (!t.item || !q)) { row.flags.push(t.item ? 'set a quantity' : 'pick an item'); trade.push(row); continue; }
    let total = t.price === '' || t.price == null ? null : num(t.price);
    if (t.with === 'market' && total == null && ['sell', 'buy'].includes(dir)) {
      const unit = dir === 'sell' ? Math.round(num(item.price) * (item.sellRatio ?? num(mk.sellRatio ?? 1))) : num(item.price);
      total = unit * q; row.unit = unit;
    }
    if (t.with === 'market' && dir === 'buy') {
      if (item.avail === 'restricted') warn('trade', `${item.name} is RESTRICTED: it can't be bought on the open market.`, t.id);
      else if (item.avail === 'tricky' || item.avail === 'hard') row.flags.push(`${item.avail}: GM confirms a supplier`);
    }
    if (total == null && ['sell', 'buy', 'pay', 'collect'].includes(dir)) {
      row.flags.push(t.with === 'npc' ? 'price set by GM' : 'no price yet');
      if (t.with !== 'npc') warn('trade', `Trade with ${t.who || 'another faction'} (${item.name}) has no price.`, t.id);
      total = 0;
    }
    const what = `Trade: ${dir} ${q} ${item.name}${t.who ? ` (${t.who})` : ''}`;
    if (dir === 'sell') { take(t.item, q, 'trade', what, t.id); cash += total; row.cash = total; }
    else if (dir === 'buy') { spend(total, 'trade', what, t.id); inv[t.item] = have(t.item) + q; row.cash = -total; }
    else if (dir === 'send') take(t.item, q, 'trade', what, t.id);
    else if (dir === 'receive') inv[t.item] = have(t.item) + q;
    else if (dir === 'pay') { spend(total, 'trade', `Trade: pay ${t.who || ''}`, t.id); row.cash = -total; }
    else if (dir === 'collect') { cash += total; row.cash = total; }
    if (t.with === 'market' && dir === 'sell') sold[t.item] = (sold[t.item] || 0) + q;
    if (t.with === 'market' && dir === 'buy') bought[t.item] = (bought[t.item] || 0) + q;
    row.total = total; trade.push(row);
  }
  snap('trade', 'After Trade');

  // 3. Asset generation (extraction, then factories)
  const gen = [], held = heldTerritories(ctx.territories, ctx.fid);
  for (const a of S.assets) {
    const t = typeOf(scen, a.type);
    if (!t.produce) continue;
    const item = t.produce === '*' ? a.item : t.produce, lv = Math.max(1, num(a.level) || 1);
    if (!item) { warn('generation', `${a.name || t.name} (${a.territory || '?'}) has no resource chosen.`); continue; }
    if (!ok(a)) { gen.push({ label: a.name || t.name, item, qty: 0, note: `no output: ${a.status}` }); continue; }
    const qty = lv * idx(t.by);
    inv[item] = have(item) + qty;
    gen.push({ label: `${a.name || t.name}${a.territory ? ` (${a.territory})` : ''}`, item, qty, note: `${lv} lvl × ${indexName(scen, t.by)} ${idx(t.by)}` });
  }
  const fac = {}, make = [], F = R.factory || {};
  for (const a of S.assets) if (typeOf(scen, a.type).factory) fac[a.id] = { a, slots: ok(a) ? Math.max(1, num(a.level) || 1) : 0, used: 0 };
  for (const m of D.make || []) {
    const f = fac[m.asset], q = Math.max(0, num(m.qty)), row = { id: m.id, mode: m.mode || 'item', qty: q, out: {}, cash: 0 };
    if (!f) { warn('generation', 'A factory order has no factory picked.', m.id); make.push(row); continue; }
    f.used += q;
    const lv = Math.max(1, num(f.a.level) || 1), label = f.a.name || 'Factory';
    if (row.mode === 'goods') {
      if (!m.input) warn('generation', `${label}: pick the resource to work into trade goods.`, m.id);
      else take(m.input, q, 'generation', `${label} working ${m.input}`, m.id);
      const gi = F.goodsItem || 'trade_goods';
      inv[gi] = have(gi) + q * lv; row.out[gi] = q * lv;
    } else if (row.mode === 'domestic') {
      row.cash = q * num(F.domesticPerIndex) * idx('industry'); cash += row.cash;
    } else {
      const item = itemOf(scen, m.item), rec = parseMats(item.recipe, scen);
      if (!m.item) warn('generation', `${label}: pick what to manufacture.`, m.id);
      else {
        if (!item.recipe) warn('generation', `${item.name} has no recipe in the scenario; the GM will confirm what it takes.`, m.id);
        for (const [k, per] of Object.entries(rec)) take(k, per * q, 'generation', `${label} making ${q} ${item.name}`, m.id);
        inv[m.item] = have(m.item) + q; row.out[m.item] = q;
      }
    }
    make.push(row);
  }
  for (const f of Object.values(fac)) {
    if (f.used > f.slots) warn('generation', `${f.a.name || 'Factory'} works ${f.slots} item${f.slots === 1 ? '' : 's'} a turn but has ${f.used} ordered.`);
    if (!f.used && f.slots && num(F.idlePerIndexLevel)) {
      const amt = num(F.idlePerIndexLevel) * idx('industry') * f.slots; cash += amt;
      gen.push({ label: `${f.a.name || 'Factory'} (idle)`, cash: amt, note: `${f.slots} lvl × Industry ${idx('industry')} × ${num(F.idlePerIndexLevel)}` });
    }
  }
  let food = null;
  if (num(R.foodPerPop) > 0) {
    const fi = R.foodItem || 'produce', need = Math.ceil(held.reduce((s, t) => s + num(t.pop), 0) * num(R.foodPerPop));
    food = { item: fi, need, had: have(fi) };
    if (have(fi) < need) warn('generation', `Your people need ${need} ${itemName(scen, fi)} this turn but only ${have(fi)} is on hand. Expect unrest or a disruption.`);
    inv[fi] = Math.max(0, have(fi) - need);
  }
  snap('generation', 'Stockpile');

  // 4. Industry (construction, upgrades, repairs)
  const build = [], newAssets = [], upgrades = {}, idxUp = {}, repaired = new Set(), cleared = new Set();
  const disc = R.discount || {}, indPct = Math.min(num(disc.max) || 100, Math.max(0, (idx(disc.index || 'industry') - num(disc.above)) * num(disc.perPoint)));
  for (const b of D.build || []) {
    const row = { id: b.id, kind: b.kind || 'new', base: 0, pct: 0, cost: 0, mats: {}, label: '' };
    const extra = num(b.disc);
    if (row.kind === 'new') {
      const t = typeOf(scen, b.type); row.base = num(t.cost); row.pct = indPct + extra;
      row.label = `Build ${t.name}${b.territory ? ` in ${b.territory}` : ''}`;
      if (!b.type) warn('industry', 'A construction row has no asset type picked.', b.id);
      const turns = Math.max(1, num(b.turns) || 1);
      if (turns > 1) row.label += ` (${turns} turns)`;
      newAssets.push({ id: b.newId || 'a' + String(b.id || rid()).replace(/^\w/, ''), type: b.type, name: b.label || t.name, territory: b.territory || '', level: 1, status: turns > 1 ? 'building' : 'ok', turnsLeft: turns - 1, item: b.target && t.produce === '*' ? b.target : '', target: t.boost === '*' || t.train === '*' ? b.target || '' : '' });
    } else if (row.kind === 'upgrade') {
      const a = S.assets.find(x => x.id === b.asset);
      if (!a) { warn('industry', 'An upgrade row has no asset picked.', b.id); }
      else {
        const t = typeOf(scen, a.type);
        if (t.next) { const n = typeOf(scen, t.next); row.base = num(n.cost); row.label = `${a.name || t.name} → ${n.name}`; upgrades[a.id] = { type: n.id }; }
        else {
          const to = (upgrades[a.id]?.level || Math.max(1, num(a.level) || 1)) + 1;
          row.base = Math.round(num(t.cost) * Math.pow(num(R.assetGrowth) || 2, to - 1));
          row.label = `${a.name || t.name}${a.territory ? ` (${a.territory})` : ''} → level ${to}`;
          upgrades[a.id] = { level: to };
        }
        row.pct = indPct + extra;
      }
    } else if (row.kind === 'index') {
      const d = byId(scen.indices, b.index);
      if (!d) warn('industry', 'An index row has no index picked.', b.id);
      else {
        const to = (idxUp[b.index] ?? num(S.indices[b.index])) + 1; idxUp[b.index] = to;
        row.base = num(d.cost) * to; row.pct = (disc.onIndices ? indPct : 0) + extra;
        row.label = `${d.name} index → ${to}`;
      }
    } else if (row.kind === 'repair') {
      const a = S.assets.find(x => x.id === b.asset);
      row.label = `Repair ${a ? (a.name || typeOf(scen, a.type).name) : '?'}`; if (a) repaired.add(a.id); row.pct = extra;
    } else if (row.kind === 'clear') {
      const d = S.disasters.find(x => x.id === b.disaster);
      row.label = `Clear disaster: ${d ? d.name : '?'}`; row.pct = extra;
      if (d) { cleared.add(d.id); if (b.cost === '' || b.cost == null) row.base = num(d.cost); if (!b.mats && d.mats) row.mats = parseMats(d.mats, scen); }
    } else { row.label = b.label || 'Special project'; row.pct = extra; }
    if (b.cost !== '' && b.cost != null) { row.base = num(b.cost); row.manual = true; }
    row.cost = Math.ceil(row.base * Math.max(0, 1 - Math.min(100, row.pct) / 100));
    if (b.mats) row.mats = parseMats(b.mats, scen);
    spend(row.cost, 'industry', row.label, b.id);
    for (const [k, q] of Object.entries(row.mats)) take(k, q, 'industry', row.label, b.id);
    build.push(row);
  }
  snap('industry', 'After Industry');

  // 5. Military
  const bases = {}, branchIx = br => idx(branchOf(scen, br).index);
  for (const a of S.assets) {
    const t = typeOf(scen, a.type);
    if (!t.train) continue;
    const br = t.train === '*' ? a.target || 'army' : t.train, lv = Math.max(1, num(a.level) || 1);
    bases[a.id] = { a, branch: br, used: [], slots: ok(a) ? num(R.trainBase) + num(R.trainPerLevel) * (lv - 1) + num(R.trainPerIndex) * branchIx(br) + num(a.extraSlots) : 0 };
  }
  const hqs = clone(S.hqs), units = clone(S.units), trained = [];
  const useBase = (baseId, who, br, ref) => {
    const b = bases[baseId];
    if (!b) { warn('military', `${who}: pick a base to train at.`, ref); return false; }
    b.used.push(who);
    if (b.branch !== br) warn('military', `${who} is ${branchOf(scen, br).name} but ${b.a.name || 'that base'} serves the ${branchOf(scen, b.branch).name}.`, ref);
    return true;
  };
  for (const h of hqs) {
    const o = D.mil.hqt[h.id];
    if (o && o.train) {
      useBase(o.train, h.name, h.branch || 'army', h.id);
      const add = branchIx(h.branch || 'army') + num(o.bonus);
      h.steps = num(h.steps) + add; h.max = Math.max(num(h.max), h.steps); trained.push({ name: h.name, add });
    }
  }
  for (const u of units) {
    const o = D.mil.u[u.id] || {}, br = unitTypeOf(scen, u.type).branch;
    if (o.to) u.hq = o.to;
    if (o.train) {
      useBase(o.train, u.name, br, u.id);
      const add = branchIx(br) + num(o.bonus);
      u.steps = num(u.steps) + add; u.max = Math.max(num(u.max), u.steps); trained.push({ name: u.name, add });
    }
  }
  for (const r of D.mil.raise || []) {
    const ut = unitTypeOf(scen, r.type), name = r.name || `New ${ut.name}`;
    if (!r.type) { warn('military', 'A new unit has no type picked.', r.id); continue; }
    useBase(r.base, name, ut.branch, r.id);
    for (const [k, q] of Object.entries(parseMats(ut.equip, scen))) take(k, q, 'military', `Raising ${name}`, r.id);
    const steps = num(R.newUnitSteps) || branchIx(ut.branch);
    const turns = Math.max(1, num(r.turns) || 1);
    units.push({ id: r.newId || 'u' + String(r.id || rid()).replace(/^\w/, ''), name, type: r.type, hq: r.to || 'reserve', steps, max: steps, lv: 0, equip: matsText(scen, parseMats(ut.equip, scen)), loc: '', notes: turns > 1 ? `In training: ${turns - 1} turn${turns > 2 ? 's' : ''} left` : 'Raised this turn', training: turns - 1 });
  }
  for (const b of Object.values(bases)) if (b.used.length > b.slots) warn('military', `${b.a.name || 'Base'} (${b.a.territory || '?'}) has ${b.slots} slot${b.slots === 1 ? '' : 's'} but ${b.used.length} units assigned: ${b.used.join(', ')}.`);
  const hqView = hqs.map(h => {
    const lv = levelOf(scen, h), cap = hqCap(scen, lv), count = units.filter(u => u.hq === h.id).length;
    if (count > cap) warn('military', `${h.name} (level ${lv}) can command ${cap} units but has ${count}.`, h.id);
    return { id: h.id, lv, cap, count };
  });
  const military = { bases: Object.values(bases).map(b => ({ id: b.a.id, name: b.a.name, territory: b.a.territory, branch: b.branch, slots: b.slots, used: b.used })), hqs: hqView, trained };
  snap('military', 'After Military');

  // 6. Influence and intrigue
  const pool = key => {
    const src = [];
    if (num(R.poolBase)) src.push({ label: 'Base', amount: num(R.poolBase) });
    if (num(R.poolPerTerritory) && held.length) src.push({ label: `${held.length} territor${held.length === 1 ? 'y' : 'ies'} held`, amount: num(R.poolPerTerritory) * held.length });
    if (R.poolUseIndex !== false) src.push({ label: `${indexName(scen, key)} index`, amount: idx(key) });
    for (const a of S.assets) { const t = typeOf(scen, a.type); if (num(t.flat?.[key]) && ok(a)) src.push({ label: a.name || t.name, amount: num(t.flat[key]) }); }
    for (const c of S.characters) if (num(c[key])) src.push({ label: c.name, amount: num(c[key]) });
    return src;
  };
  const infSrc = pool('influence'), buyQ = Math.max(0, num(D.infBuy)), sellQ = Math.max(0, num(D.infSell));
  if (buyQ) infSrc.push({ label: 'Bought', amount: buyQ });
  const infAvail = infSrc.reduce((s, x) => s + num(x.amount), 0);
  const infOps = (D.inf || []).reduce((s, o) => s + Math.max(0, num(o.points)), 0) + (D.ops || []).reduce((s, o) => s + Math.max(0, num(o.inf)), 0);
  const infUsed = infOps + sellQ;
  if (buyQ) spend(buyQ * num(R.influenceBuy), 'influence', `Buying ${buyQ} Influence`);
  if (sellQ) cash += sellQ * num(R.influenceSell);
  if (infUsed > infAvail) warn('influence', `Spending ${infUsed} Influence but only ${infAvail} is available.`);
  else if (infUsed < infAvail) warn('influence', `${infAvail - infUsed} Influence is unspent. It can't be banked: spend it or sell it (${money(R.influenceSell)} each).`);
  const influence = { sources: infSrc, available: infAvail, ops: infOps, sold: sellQ, bought: buyQ, left: infAvail - infUsed };

  const intSrc = pool('intrigue'), intAvail = intSrc.reduce((s, x) => s + num(x.amount), 0);
  const intOps = (D.intr || []).reduce((s, o) => s + Math.max(0, num(o.points)), 0) + (D.ops || []).reduce((s, o) => s + Math.max(0, num(o.intr)), 0);
  const counterOps = (D.intr || []).filter(o => o.counter).reduce((s, o) => s + Math.max(0, num(o.points)), 0);
  if (intOps > intAvail) warn('intrigue', `Spending ${intOps} Intrigue but only ${intAvail} is available.`);
  else if (intOps < intAvail) warn('intrigue', `${intAvail - intOps} Intrigue is unspent and will be lost.`);
  const intrigue = { sources: intSrc, available: intAvail, spent: intOps, counter: Math.ceil(intAvail * num(R.counterRatio ?? 0.5)), counterOps };
  snap('end', 'End of turn');

  // 7. Agents
  const active = S.agents.filter(a => a.active !== false);
  if (active.length > num(R.maxAgents || 3)) warn('agents', `${active.length} agents are active; the limit is ${R.maxAgents}.`);

  // The proposed next-turn state. The GM adjusts it during processing.
  const end = clone(S);
  end.money = cash;
  end.items = Object.fromEntries(Object.entries(inv).filter(([, q]) => num(q) !== 0));
  end.indices = { ...S.indices, ...idxUp };
  end.assets = S.assets.map(a => {
    const u = upgrades[a.id], o = { ...a };
    if (o.status === 'building' && num(o.turnsLeft) > 0) { o.turnsLeft = num(o.turnsLeft) - 1; if (!o.turnsLeft) o.status = 'ok'; }
    if (u?.level) o.level = u.level;
    if (u?.type) o.type = u.type;
    if (repaired.has(a.id)) o.status = 'ok';
    return o;
  }).concat(newAssets);
  end.disasters = S.disasters.filter(d => !cleared.has(d.id));
  for (const u of S.units) { const o = units.find(x => x.id === u.id); if (o && num(o.training) > 0) { o.training = num(o.training) - 1; o.notes = o.training ? `In training: ${o.training} turn${o.training > 1 ? 's' : ''} left` : 'Trained'; } }
  end.hqs = hqs; end.units = units;
  for (const n of [...Object.keys(sold), ...Object.keys(bought)]) if (!num(sold[n]) && !num(bought[n])) { delete sold[n]; delete bought[n]; }

  return { eff: E, base: ix.base, why: ix.why, finance, agreed, trade, gen, make, build, food, military, influence, intrigue, agents: { active: active.length, max: num(R.maxAgents || 3) }, snaps, warnings: W, end, market: { sold, bought } };
}

// ---------- agreements between nations ----------
// An agreement: { id, title, parties: [a, b], proposer, pending, status, schedule: 'once' | 'every', turns, startTurn, endTurn,
//   terms: [{ id, from, to, item ('' = money), qty, amount, later, when }], settled: { termId: turn }, vis, text, history }.
// Regular terms fall due in every turn the agreement covers. Deferred terms ("later") are IOUs, due only in the turn the payer settles them.
export function agreementLastTurn(a) {
  const start = num(a.startTurn);
  let last = a.schedule === 'once' ? start : num(a.turns) > 0 ? start + num(a.turns) - 1 : Infinity;
  if (a.status === 'cancelled') last = Math.min(last, num(a.endTurn));
  return last;
}
export function dueTransfers(agrs, fid, turn, names = {}) {
  const out = [];
  for (const a of agrs || []) {
    if (!(a.parties || []).includes(fid) || !['active', 'cancelled'].includes(a.status) || !num(a.startTurn)) continue;
    const last = agreementLastTurn(a);
    for (const t of a.terms || []) {
      if (t.from !== fid && t.to !== fid) continue;
      const due = t.later ? num(a.settled?.[t.id]) === turn : turn >= num(a.startTurn) && turn <= last;
      if (!due) continue;
      const other = t.from === fid ? t.to : t.from;
      out.push({ key: `${a.id}:${t.id}`, agr: a.id, title: a.title || 'Agreement', dir: t.from === fid ? 'out' : 'in', other, party: names[other] || other,
        item: t.item || '', qty: num(t.qty), amount: num(t.amount), later: !!t.later });
    }
  }
  return out;
}
// Where an agreement stands, in words.
export function agreementState(a, turn) {
  if (a.status === 'active' && agreementLastTurn(a) < turn && !(a.terms || []).some(t => t.later && !a.settled?.[t.id])) return 'completed';
  return a.status;
}

// ---------- the GM's task list ----------
// When a turn closes, every sheet is broken into the things the GM has to resolve. Helpers are worked out from the sheets;
// the GM still decides everything.
export const TASK_KINDS = {
  op: 'Military operation', intr: 'Intrigue', inf: 'Influence', recon: 'Recon', move: 'HQ orders', agent: 'Agent orders',
  project: 'Special project', price: 'Price an NPC trade', supplier: 'Confirm a supplier', press: 'Press release',
  notes: 'Notes to the GM', flags: 'Ledger flags', mine: 'Your task',
};
// names compared without case, accents or punctuation: "Jiaocha" finds "Jiāochā"
export const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const norm = normName;
// finds the territory an HQ's location text means (by name or id); '' if none
export function terrFinder(territories = []) {
  const by = new Map();
  for (const t of territories) { by.set(t.id, t.id); const n = normName(t.name); if (n && !by.has(n)) by.set(n, t.id); }
  return loc => by.get(loc) || by.get(normName(loc)) || '';
}
export function emptyMap() { return { v: 0, img: '', w: 0, h: 0, shapes: {}, adj: {}, extra: {}, features: [], style: { tint: 0.35, names: true, flags: true }, pick: { borders: [[0, 0, 0]], tol: 100, gap: null, mode: 'lines' } }; }
// A plotted route, checked against the map: steps that don't border the last one, and whether it's further than the rules allow.
export function checkRoute(route = [], from = '', adj = {}, range = 0) {
  const broken = [];
  let prev = from;
  route.forEach((t, i) => { if (prev && adj && Object.keys(adj).length && !(adj[prev] || []).includes(t)) broken.push(i); prev = t; });
  return { steps: route.length, broken, tooFar: num(range) > 0 && route.length > num(range) };
}
// What a free-text target refers to: a territory, a nation, or both ("Remelso").
export function matchTarget(target, factions = [], territories = []) {
  const t = norm(target);
  if (t.length < 2) return {};
  const terr = territories.find(x => norm(x.name) === t) || territories.find(x => norm(x.name).length > 2 && new RegExp(`\\b${norm(x.name)}\\b`).test(t));
  const word = (hay, needle) => needle.length > 2 && new RegExp(`\\b${needle}\\b`).test(hay);
  const fac = factions.find(f => norm(f.name) === t) || factions.find(f => word(norm(f.name), t) || word(t, norm(f.name)));
  return { terr, fac };
}
export function buildTasks({ scen, factions, territories, sheets, npcStates = {}, adj = {} }) {
  const T = [], R = scen.rules, nameOf = id => factions.find(f => f.id === id)?.name || (id === '?' ? 'unknown hands' : 'nobody');
  const ciOf = fid => {
    const r = sheets[fid]?.r;
    if (r) return r.intrigue.counter + r.intrigue.counterOps;
    const st = npcStates[fid];
    return st ? Math.ceil(num(st.indices?.intrigue) * num(R.counterRatio ?? 0.5)) : null;
  };
  const hqsAt = place => {
    const out = [];
    for (const f of factions) for (const h of (sheets[f.id]?.r?.end || npcStates[f.id])?.hqs || []) if (h.loc && norm(h.loc) === norm(place)) out.push(`${f.name}: ${h.name}`);
    return out;
  };
  const terrLine = tr => `${tr.name}: ${tr.kind === 'sea' ? 'sea zone' : `population ${num(tr.pop)}`}, held by ${nameOf(tr.owner)}${tr.status && tr.status !== 'controlled' ? ` (${tr.status})` : ''}${tr.influence ? `, influenced by ${nameOf(tr.influence)}` : ''}${(tr.disr || []).length ? `. Disruptions: ${tr.disr.join('; ')}` : ''}.`;
  const add = (fid, kind, ref, o = {}) => T.push({ id: `${fid}:${kind}:${ref}`, fid, kind, ref, title: o.title || TASK_KINDS[kind], target: o.target || '', text: String(o.text || '').slice(0, 20000), helper: o.helper || [], done: false, note: '', inReport: false, ...(o.to ? { to: o.to } : {}) });
  const tById = Object.fromEntries(territories.map(t => [t.id, t])), findTerr = terrFinder(territories);
  for (const f of factions) {
    const sh = sheets[f.id]; if (!sh) continue;
    const d = { ...emptyDraft(), ...(sh.draft || {}) }, r = sh.r, st = sh.start || {};
    const flags = r.warnings.map(w => w.msg);
    if (sh.status !== 'submitted') flags.unshift('Not submitted: processed from their last saved draft.');
    if (flags.length) add(f.id, 'flags', 'ledger', { title: `${flags.length} thing${flags.length === 1 ? '' : 's'} the ledger flagged`, text: flags.map(x => `- ${x}`).join('\n') });
    for (const o of d.ops || []) {
      if (!o.name && !o.text && !o.target) continue;
      const m = matchTarget(o.target, factions, territories), helper = [];
      if (m.terr) { helper.push(terrLine(m.terr)); const at = hqsAt(m.terr.name); if (at.length) helper.push(`HQs there: ${at.join('; ')}.`); }
      if (num(o.inf) || num(o.intr)) helper.push(`Backed by ${[num(o.inf) && `${num(o.inf)} Influence`, num(o.intr) && `${num(o.intr)} Intrigue`].filter(Boolean).join(' and ')}.`);
      add(f.id, 'op', o.id, { title: o.name || 'Unnamed operation', target: o.target, text: [o.forces && `**Forces:** ${o.forces}`, o.text].filter(Boolean).join('\n\n'), helper });
    }
    for (const o of d.intr || []) {
      if (!o.name && !o.text && !o.target) continue;
      const m = matchTarget(o.target, factions, territories), helper = [], p = num(o.points);
      const tf = m.fac || (m.terr && factions.find(x => x.id === m.terr.owner));
      if (o.counter) helper.push(`Counter-intelligence: adds ${p} to ${f.name}’s defenses this turn.`);
      else if (tf && tf.id !== f.id) {
        const ci = ciOf(tf.id);
        if (ci != null) helper.push(`${tf.name}’s Counter-Intrigue is ${ci}. With ${p} Intrigue this ${p > ci ? 'succeeds' : ci >= 2 * p ? 'is blocked and the perpetrator exposed' : 'is blocked'}, before agents and other modifiers.`);
      }
      if (o.agent) { const a = (st.agents || []).find(x => x.id === o.agent); if (a) helper.push(`Agent: ${a.name}.`); }
      add(f.id, 'intr', o.id, { title: o.name || 'Unnamed operation', target: o.target, text: o.text, helper });
    }
    for (const o of d.inf || []) {
      if (!o.name && !o.text && !o.target) continue;
      const m = matchTarget(o.target, factions, territories), helper = [], p = num(o.points);
      if (m.terr && m.terr.kind !== 'sea') helper.push(`${terrLine(m.terr)} Influencing it takes ${num(m.terr.pop)} Influence; this puts in ${p}.`);
      if (o.agent) { const a = (st.agents || []).find(x => x.id === o.agent); if (a) helper.push(`Agent: ${a.name}.`); }
      add(f.id, 'inf', o.id, { title: o.name || 'Unnamed effort', target: o.target, text: o.text, helper });
    }
    if (String(d.recon || '').trim()) add(f.id, 'recon', 'recon', { text: d.recon });
    for (const h of st.hqs || []) {
      const o = d.mil?.hq?.[h.id], route = Array.isArray(o?.route) ? o.route.filter(t => tById[t]) : [];
      if (!String(o?.orders || '').trim() && !route.length) continue;
      const helper = [];
      if (route.length) {
        const from = findTerr(h.loc), c = checkRoute(route, from, adj, R.moveRange), dest = tById[route[route.length - 1]];
        const startName = tById[from]?.name || h.loc || 'unplaced';
        helper.push(`Route on the map: ${[startName, ...route.map(t => tById[t].name)].join(' → ')}.${c.broken.length ? ` ${c.broken.map(i => `${i ? tById[route[i - 1]].name : startName} and ${tById[route[i]].name}`).join('; ')} don’t share a border.` : ''}${c.tooFar ? ` That’s ${c.steps} moves; the rules allow ${R.moveRange}.` : ''}`);
        helper.push(terrLine(dest));
        const there = hqsAt(dest.name).filter(x => !x.startsWith(f.name + ':'));
        if (there.length) helper.push(`Already there: ${there.join('; ')}.`);
      }
      add(f.id, 'move', h.id, { title: h.name, target: route.length ? tById[route[route.length - 1]].name : h.loc || '', text: o?.orders || '', helper, to: route[route.length - 1] || '' });
    }
    for (const a of st.agents || []) { const o = d.agents?.[a.id]; if (String(o || '').trim()) add(f.id, 'agent', a.id, { title: a.name, text: o, helper: a.text ? [String(a.text).slice(0, 300)] : [] }); }
    if (String(d.projects || '').trim()) add(f.id, 'project', 'projects', { title: 'Special projects', text: d.projects });
    for (const b of d.build || []) if (b.kind === 'custom') {
      const row = r.build.find(x => x.id === b.id);
      add(f.id, 'project', b.id, { title: b.label || 'Special project', helper: [`On the sheet for ${money(row?.cost || 0, scen.currency)}${row && Object.keys(row.mats).length ? ` and ${matsText(scen, row.mats)}` : ''}.`] });
    }
    for (const t of d.trade || []) {
      const it = itemOf(scen, t.item);
      if (t.with === 'npc' && (t.price === '' || t.price == null) && ['sell', 'buy'].includes(t.dir) && t.item)
        add(f.id, 'price', t.id, { title: `${t.dir === 'sell' ? 'Sell' : 'Buy'} ${num(t.qty)} ${it.name}`, target: t.who, text: t.note || '', helper: [`At market price that’s ${money(num(it.price) * num(t.qty), scen.currency)}. Set the price in their holdings.`] });
      if (t.with === 'market' && t.dir === 'buy' && ['tricky', 'hard'].includes(it.avail))
        add(f.id, 'supplier', t.id, { title: `${num(t.qty)} ${it.name}`, helper: [`${it.avail === 'hard' ? 'Hard' : 'Tricky'} to get. If no supplier is found, refund ${money(num(it.price) * num(t.qty), scen.currency)} and remove the items in their holdings.`] });
    }
    for (const p of d.press || []) if (p.title || p.text) add(f.id, 'press', p.id, { title: p.title || 'Press release', text: p.text });
    if (String(d.summary || '').trim()) add(f.id, 'notes', 'summary', { text: d.summary });
  }
  for (const t of T) {
    const m = matchTarget(t.target, factions, territories);
    t.group = m.terr ? 'terr:' + m.terr.id : m.fac ? 'fac:' + m.fac.id : t.target ? 'txt:' + norm(t.target) : '';
    t.groupName = m.terr?.name || m.fac?.name || t.target || '';
  }
  return T;
}
// Keep the GM's notes and ticks when a turn is processed again.
export function mergeTasks(fresh, old = []) {
  const byId = Object.fromEntries(old.map(t => [t.id, t]));
  return fresh.map(t => byId[t.id] ? { ...t, done: byId[t.id].done, note: byId[t.id].note, inReport: byId[t.id].inReport } : t)
    .concat(old.filter(t => t.kind === 'mine'));
}
// A combat roll: each unit rolls its level's die; hits on hitOn or higher; armored units may reroll misses.
export function rollUnits(units, { hitOn = 4, armorReroll = false, rand = n => 1 + Math.floor(Math.random() * n) } = {}) {
  const sides = lv => [0, 6, 8, 10, 12, 20, 20][Math.min(6, Math.max(0, lv))];
  return units.map(u => {
    const n = sides(u.lv); if (!n) return { ...u, die: '', rolls: [], hit: false };
    const rolls = [rand(n)];
    if (rolls[0] < hitOn && armorReroll && /armou?red/i.test(u.tags || '')) rolls.push(rand(n));
    return { ...u, die: 'd' + n, rolls, hit: rolls[rolls.length - 1] >= hitOn };
  });
}

// ---------- the market ----------
// Prices move on IMBALANCE, not volume: pressure = (bought − sold) / (bought + sold + depth).
// Everyone selling food → big drop. Equal buyers and sellers → no change. Small trades in a deep market → small change.
export function marketPreview(scen, totals) {
  const M = scen.rules.market || {}, rows = [];
  const step = Math.max(1, num(M.roundTo) || 1);
  for (const it of scen.items || []) {
    const sold = num(totals?.sold?.[it.id]), bought = num(totals?.bought?.[it.id]), old = num(it.price);
    const depth = Math.max(0, num(it.depth ?? 10)), vol = sold + bought;
    let pressure = 0, pct = 0, why;
    if (it.locked) why = 'frozen by GM';
    else if (vol > 0) {
      pressure = (bought - sold) / (vol + depth);
      pct = Math.max(-num(M.maxStep || 1), Math.min(num(M.maxStep || 1), pressure * num(M.sensitivity)));
      why = `${bought} bought, ${sold} sold`;
    } else if (num(M.reversion) && num(it.base) && old !== num(it.base)) {
      pct = ((num(it.base) - old) * num(M.reversion)) / (old || 1);
      why = 'no trade: drifting toward base';
    } else why = 'no trade';
    let next = it.locked ? old : old * (1 + pct);
    if (!it.locked) {
      next = Math.round(next / step) * step;
      if (vol > 0 && next === old && Math.abs(pct) >= 0.02) next = old + Math.sign(pct) * step;   // a real push always moves the price a notch
      if (num(it.min)) next = Math.max(num(it.min), next);
      if (num(it.max)) next = Math.min(num(it.max), next);
      next = Math.max(0, next);
    }
    rows.push({ id: it.id, name: it.name, group: it.group, old, sold, bought, pressure, pct, next, why });
  }
  return rows;
}

// Add up every submitted sheet's market trades.
export function marketTotals(results) {
  const sold = {}, bought = {};
  for (const r of results) {
    for (const [k, q] of Object.entries(r?.market?.sold || {})) sold[k] = (sold[k] || 0) + num(q);
    for (const [k, q] of Object.entries(r?.market?.bought || {})) bought[k] = (bought[k] || 0) + num(q);
  }
  return { sold, bought };
}

// ---------- a tiny, safe markdown renderer for narratives ----------
export function md(src) {
  const inline = s => esc(s)
    .replace(/!\[([^\]]*)\]\((\/api\/[^\s)]+)\)/g, (_, a, u) => `<img src="${u}" alt="${a}" loading="lazy">`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, '$1<em>$2</em>');
  const out = [], lines = String(src || '').replace(/\r/g, '').split('\n');
  let para = [], list = null, quote = [];
  const flush = () => {
    if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; }
    if (list) { out.push(`<${list.t}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.t}>`); list = null; }
    if (quote.length) { out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`); quote = []; }
  };
  for (const l of lines) {
    let m;
    if (!l.trim()) { flush(); continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { flush(); out.push(`<h${m[1].length + 2}>${inline(m[2])}</h${m[1].length + 2}>`); continue; }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(l)) { flush(); out.push('<hr>'); continue; }
    if ((m = /^\s*>\s?(.*)$/.exec(l))) { if (para.length || list) flush(); quote.push(m[1]); continue; }
    if ((m = /^\s*[-*•]\s+(.*)$/.exec(l))) { if (para.length || quote.length || (list && list.t !== 'ul')) flush(); (list ||= { t: 'ul', items: [] }).items.push(m[1]); continue; }
    if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { if (para.length || quote.length || (list && list.t !== 'ol')) flush(); (list ||= { t: 'ol', items: [] }).items.push(m[1]); continue; }
    if (list || quote.length) flush();
    para.push(l);
  }
  flush();
  return out.join('\n');
}
