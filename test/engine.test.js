// Replays Remelso Turn 05 (Nation Game II) through the ledger, and checks the market.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../public/shared.js';

function greatGameScenario() {
  const s = G.defaultScenario();
  for (const i of s.indices) i.cost = 500;                         // index → level L costs 500 × L
  const cost = { mine: 100, factory: 250, sam_site: 150, radar: 100, oil_platform: 150, outpost: 100, base: 500 };
  for (const t of s.assetTypes) if (cost[t.id] != null) t.cost = cost[t.id];
  s.rules.discount.perPoint = 0;                                    // the turn sheet didn't take the industry discount
  s.rules.factory.idlePerIndexLevel = 0;                            // no idle-factory income in that game
  return s;
}

function remelso(scen) {
  const A = (id, type, name, territory, level = 1, extra = {}) => ({ id, type, name, territory, level, status: 'ok', ...extra });
  const start = {
    ...G.emptyState(scen),
    money: 276,
    items: { iron: 2, coal: 2, aluminum: 2, oil: 8, infantry_weapons: 5 },
    indices: { mining: 2, industry: 4, econ: 3, logi: 3, petro: 4, agri: 0, army: 6, navy: 5, air: 5, influence: 8, intrigue: 8 },
    assets: [
      A('sh', 'capital', 'State House', 'Remelso'),
      A('pp1', 'power_plant', 'Power Plant', 'Remelso', 1, { target: 'mining' }),
      A('pp2', 'power_plant', 'Power Plant', 'Trezit', 1, { target: 'industry' }),
      A('pp3', 'power_plant', 'Power Plant', 'Crestet', 1, { target: 'econ' }),
      A('pp4', 'power_plant', 'Power Plant', 'Divdona', 1, { target: 'petro' }),
      A('radio', 'radio', 'Radio Station', 'Remelso'),
      A('bank', 'bank', 'Remelso Central Bank', 'Remelso'),
      A('f1', 'factory', 'Factory II', 'Remelso', 2), A('f2', 'factory', 'Factory', 'Trezit'),
      A('oil', 'oil_platform', 'Oil Platform II', 'Avansur Bank', 2),
      A('m1', 'mine', 'Mine', 'Terenta', 1, { item: 'aluminum' }),
      A('m2', 'mine', 'Mine', 'Planinsk', 1, { item: 'iron' }),
      A('m3', 'mine', 'Mine', 'Armura', 1, { item: 'coal' }),
    ],
    income: [{ id: 'i1', label: 'PRPC', amount: 200 }],
  };
  const T = (name, pop = 1, kind = 'land') => ({ id: G.slug(name), name, kind, pop, owner: 'csr', status: 'controlled' });
  const territories = ['Remelso', 'Crestet', 'Trezit', 'Divdona', 'Peregrine Island', 'Armura', 'Terenta', 'Planinsk'].map(n => T(n)).concat([T('Remelso City', 2, 'city')]);
  const d = G.emptyDraft();
  d.trade = [
    { id: 't1', with: 'npc', who: 'PRPC', dir: 'sell', item: 'oil', qty: 4, price: '' },
    { id: 't2', with: 'market', dir: 'sell', item: 'refined_oil', qty: 6, price: 4500 },
    { id: 't3', with: 'market', dir: 'sell', item: 'iron', qty: 3, price: 150 },
    { id: 't4', with: 'market', dir: 'sell', item: 'coal', qty: 3, price: 300 },
    { id: 't5', with: 'market', dir: 'sell', item: 'aluminum', qty: 3, price: 300 },
    { id: 't6', with: 'npc', who: 'Bordeaux', dir: 'buy', item: 'mbts', qty: 3, price: 1200 },
  ];
  const nb = (id, type, territory) => ({ id, kind: 'new', type, territory });
  d.build = [
    { id: 'b1', kind: 'upgrade', asset: 'm3' }, nb('b2', 'factory', 'Armura'), nb('b3', 'sam_site', 'Armura'), nb('b4', 'radar', 'Armura'),
    { id: 'b5', kind: 'upgrade', asset: 'm1' }, nb('b6', 'factory', 'Terenta'), nb('b7', 'sam_site', 'Terenta'), nb('b8', 'radar', 'Terenta'),
    { id: 'b9', kind: 'upgrade', asset: 'm2' }, nb('b10', 'factory', 'Planinsk'), nb('b11', 'sam_site', 'Planinsk'), nb('b12', 'radar', 'Planinsk'),
    { id: 'b13', kind: 'upgrade', asset: 'oil' }, nb('b14', 'outpost', 'Divdona'), nb('b15', 'base', 'Divdona'),
    { id: 'b16', kind: 'upgrade', asset: 'f2' },
    { id: 'b17', kind: 'index', index: 'logi', disc: 30 }, { id: 'b18', kind: 'index', index: 'mining', disc: 30 },
  ];
  d.inf = [{ id: 'n1', name: 'Bordelais Equipment Licensing', points: 3 }, { id: 'n2', name: 'Founding the DSN', points: 2 }, { id: 'n3', name: 'Defense of the Nation', points: 5 }];
  d.intr = [{ id: 'x1', name: 'Broken Arrow', points: 6 }, { id: 'x2', name: 'Founding the DSN', points: 2 }];
  return { start, territories, draft: d };
}

test('Remelso Turn 05: finance, trade, generation and construction match the turn sheet', () => {
  const scen = greatGameScenario(), R = remelso(scen);
  const r = G.computeSheet(scen, R.start, R.draft, { territories: R.territories, fid: 'csr' });
  assert.deepEqual([r.eff.mining, r.eff.industry, r.eff.econ, r.eff.petro], [3, 5, 4, 5]);      // the sheet's "2 (3) 4 (5) 3 (4) 4 (5)"
  assert.equal(r.finance.total, 2376);                                                            // Total Avail: $2376
  assert.equal(r.snaps.find(s => s.phase === 'trade').money, 6426);                               // the sheet wrote $7626 (missed the MBTs)
  const gen = Object.fromEntries(r.gen.map(g => [g.item, g.qty]));
  assert.deepEqual(gen, { oil: 10, aluminum: 3, iron: 3, coal: 3 });                              // "+8 Oil (10)", "+2 (3)"
  const costs = Object.fromEntries(r.build.map(b => [b.id, b.cost]));
  assert.equal(costs.b13, 600);                                                                   // Oil Platform → level 3
  assert.equal(costs.b17, 1400);                                                                  // Logi 3 → 4 with Savary's 30%
  assert.equal(costs.b18, 1050);                                                                  // Extraction 2 → 3 with Savary's 30%
  assert.equal(r.end.money, 176);                                                                 // Remaining: $176
  assert.equal(r.end.indices.logi, 4); assert.equal(r.end.indices.mining, 3);
  assert.equal(r.end.assets.find(a => a.id === 'oil').level, 3);
  assert.equal(r.end.items.mbts, 3);
  // the strict "only what you have at that point" rule flags the early exports
  const tw = r.warnings.filter(w => w.phase === 'trade').map(w => w.msg).join('\n');
  for (const k of ['Refined Oil', 'Iron', 'Coal', 'Aluminum']) assert.match(tw, new RegExp(`needs \\d+ ${k} but only`));
  assert.doesNotMatch(tw, /needs 4 Oil/);                                                       // 4 of the 8 oil to PRPC is fine
  // influence and intrigue pools
  assert.equal(r.influence.available, 12); assert.equal(r.influence.left, 2);
  assert.equal(r.intrigue.available, 10); assert.equal(r.intrigue.counter, 5);
});

test('military: training adds the branch index, bases have slots, HQs have capacity', () => {
  const scen = G.defaultScenario();
  const start = { ...G.emptyState(scen), indices: { army: 5, navy: 3 }, items: { infantry_weapons: 1 },
    assets: [{ id: 'b', type: 'base', name: 'Castle Grach', territory: 'Remelso', level: 1, status: 'ok', target: 'army' }],
    hqs: [{ id: 'h', name: '1st HQ', branch: 'army', steps: 5, max: 5 }],
    units: [1, 2, 3, 4, 5].map(i => ({ id: 'u' + i, name: `${i} Inf`, type: 'infantry', hq: 'h', steps: 3, max: 8 })) };
  const d = G.emptyDraft();
  d.mil.u = { u1: { train: 'b' }, u2: { train: 'b' }, u3: { train: 'b', bonus: 2 } };
  d.mil.raise = [{ id: 'r1', type: 'infantry', name: 'New Inf', base: 'b', to: 'h' }];
  const r = G.computeSheet(scen, start, d);
  assert.equal(r.end.units.find(u => u.id === 'u1').steps, 8);
  assert.equal(r.end.units.find(u => u.id === 'u3').steps, 10);
  assert.equal(r.end.units.length, 6);
  assert.equal(r.end.items.infantry_weapons, undefined);                 // equipment used up
  const mw = r.warnings.filter(w => w.phase === 'military').map(w => w.msg).join('\n');
  assert.match(mw, /has 2 slots but 4 units/);
  assert.match(mw, /can command 5 units but has 6/);
});

test('factories: manufacturing uses recipes, trade goods scale with level, idle factories earn', () => {
  const scen = G.defaultScenario();
  const start = { ...G.emptyState(scen), indices: { industry: 2 }, items: { iron: 3, oil: 1 },
    assets: [{ id: 'f', type: 'factory', name: 'Factory II', level: 2, status: 'ok' }, { id: 'g', type: 'factory', name: 'Idle Works', level: 1, status: 'ok' }] };
  const d = G.emptyDraft();
  d.make = [{ id: 'm1', asset: 'f', mode: 'item', item: 'artillery', qty: 1 }, { id: 'm2', asset: 'f', mode: 'goods', input: 'oil', qty: 1 }];
  const r = G.computeSheet(scen, start, d);
  assert.equal(r.end.items.iron, 1);                  // artillery takes 2 iron
  assert.equal(r.end.items.artillery, 1);
  assert.equal(r.end.items.trade_goods, 2);           // level 2 factory: 1 oil → 2 trade goods
  assert.equal(r.end.money, 100);                     // idle level 1 factory × industry 2 × $50
});

test('market: imbalance moves prices, balanced trade does not, floor and ceiling hold', () => {
  const scen = G.defaultScenario();
  const food = scen.items.find(i => i.id === 'produce');
  food.price = 60; food.base = 60; food.min = 30; food.max = 120; food.depth = 10;
  const p = (sold, bought) => G.marketPreview(scen, { sold: { produce: sold }, bought: { produce: bought } }).find(r => r.id === 'produce').next;
  assert.equal(p(30, 0), 45);       // everyone dumping food
  assert.equal(p(20, 10), 55);      // some buyers soften the fall
  assert.equal(p(15, 15), 60);      // balanced
  assert.equal(p(0, 40), 75);       // a buying rush
  assert.equal(p(500, 0), 40);      // capped per turn (−35%), rounded to $5
  food.price = 32; assert.equal(p(100, 0), 30);   // never below the floor
  food.locked = true; food.price = 60; assert.equal(p(100, 0), 60);
});

test('market totals add up only open-market trades', () => {
  const scen = G.defaultScenario(), start = { ...G.emptyState(scen), items: { iron: 10 } };
  const d = G.emptyDraft();
  d.trade = [{ id: 'a', with: 'market', dir: 'sell', item: 'iron', qty: 4, price: '' }, { id: 'b', with: 'player', who: 'Mei', dir: 'sell', item: 'iron', qty: 2, price: 100 }];
  const r = G.computeSheet(scen, start, d);
  assert.deepEqual(r.market.sold, { iron: 4 });
  assert.equal(r.end.money, 4 * 60 + 100);
});

test('dates, mats, markdown', () => {
  const scen = G.defaultScenario();
  assert.equal(G.turnLabel(scen, 2), 'October 1973');
  assert.equal(G.turnLabel(scen, 5), 'January 1974');
  assert.deepEqual(G.parseMats('2 iron, 1 Aluminum and 3 MBT', scen), { iron: 2, aluminum: 1, mbts: 3 });
  assert.equal(G.md('**Bold** <script>'), '<p><strong>Bold</strong> &lt;script&gt;</p>');
  assert.match(G.md('![map](/api/game/ABCDE/img/x1)'), /<img src="\/api\/game\/ABCDE\/img\/x1"/);
  assert.doesNotMatch(G.md('![x](https://evil.example/a.png)'), /<img/);
});

test('warlord rules: disruptions, city ×2, bandwidth per territory, food, upkeep, multi-turn projects', () => {
  const scen = G.defaultScenario();
  Object.assign(scen.rules, { cityTaxMult: 2, foodPerPop: 1, poolBase: 3, poolPerTerritory: 1, poolUseIndex: false });
  const terr = [
    { id: 'huiyi', name: 'Huiyi', kind: 'land', pop: 3, owner: 'zw', status: 'controlled', disr: ['Bandits control the plantations'] },
    { id: 'lujing', name: 'Lujing', kind: 'land', pop: 1, owner: 'zw', status: 'controlled' },
    { id: 'pioliang', name: 'Pioliang', kind: 'city', pop: 4, owner: 'zw', status: 'controlled' },
  ];
  const start = { ...G.emptyState(scen), money: 1000, items: { produce: 5 }, indices: { influence: 9 },
    income: [{ id: 'u1', label: 'Mercenary upkeep (Estampido)', amount: -100 }],
    units: [{ id: 'g', name: 'Garrison', type: 'infantry', hq: 'reserve', steps: 3, training: 2, notes: 'In training: 2 turns left' }] };
  const d = G.emptyDraft();
  d.build = [{ id: 'b1', kind: 'new', type: 'outpost', territory: 'Huiyi', turns: 3 }];
  const r = G.computeSheet(scen, start, d, { territories: terr, fid: 'zw' });
  const tax = Object.fromEntries(r.finance.lines.map(l => [l.label, l.amount]));
  assert.equal(tax['Territory tax'], (2 + 1) * 100);           // Huiyi 3 − 1 disruption, Lujing 1
  assert.equal(tax['City tax'], 4 * 2 * 100);                   // cities count double
  assert.equal(tax['Mercenary upkeep (Estampido)'], -100);
  assert.equal(r.influence.available, 3 + 3);                    // 3 base + 1 per territory, index ignored
  assert.equal(r.food.need, 8);
  assert.match(r.warnings.map(w => w.msg).join('\n'), /need 8 Produce this turn but only 5/);
  const fort = r.end.assets.find(a => a.type === 'outpost');
  assert.equal(fort.status, 'building'); assert.equal(fort.turnsLeft, 2);
  assert.equal(r.end.units[0].training, 1);
  // a turn later the countdown continues
  const r2 = G.computeSheet(scen, r.end, G.emptyDraft(), { territories: terr, fid: 'zw' });
  assert.equal(r2.end.assets.find(a => a.type === 'outpost').turnsLeft, 1);
  assert.equal(r2.end.units[0].training, 0); assert.equal(r2.end.units[0].notes, 'Trained');
});

test('calendar: the GM advances by weeks, months or years', () => {
  const scen = G.defaultScenario();
  scen.start = '1971-01'; scen.startWeek = 1;
  assert.equal(G.turnLabel(scen, 1), 'Week 1, January 1971');
  const d1 = G.startDate(scen);
  assert.deepEqual(G.advanceDate(d1, { n: 1, unit: 'weeks' }), { y: 1971, m: 1, w: 2 });
  assert.deepEqual(G.advanceDate({ y: 1971, m: 12, w: 3 }, { n: 3, unit: 'weeks' }), { y: 1972, m: 1, w: 2 });   // four weeks to a month
  assert.deepEqual(G.advanceDate({ y: 1971, m: 11, w: 2 }, { n: 3, unit: 'months' }), { y: 1972, m: 2, w: 2 });
  assert.deepEqual(G.advanceDate({ y: 1971, m: 5, w: 0 }, { n: 2, unit: 'years' }), { y: 1973, m: 5, w: 0 });
  assert.equal(G.fmtDate({ y: 1973, m: 10, w: 0 }), 'October 1973');
  // recorded dates win; turns without one follow on from the last recorded date
  const cal = { 1: d1, 2: { y: 1971, m: 1, w: 3 } };
  assert.equal(G.turnLabel(scen, 2, cal), 'Week 3, January 1971');
  assert.equal(G.turnLabel(scen, 3, cal), 'Week 3, February 1971');   // default step is one month
  scen.start = ''; assert.equal(G.turnLabel(scen, 4), 'Turn 4');
});

test('agreements: due turns, both sides of the ledger, IOUs, shortfalls', () => {
  const scen = G.defaultScenario();
  const agr = (o) => ({ id: 'a1', title: 'Oil for cash', parties: ['mei', 'lashan'], status: 'active', schedule: 'every', turns: 3, startTurn: 2, settled: {}, ...o });
  const terms = [{ id: 't1', from: 'mei', to: 'lashan', item: 'oil', qty: 4 }, { id: 't2', from: 'lashan', to: 'mei', item: '', amount: 1000, later: true, when: 'when the war ends' }];
  const names = { mei: 'Mei', lashan: 'Lashan' };
  const a = agr({ terms });
  assert.equal(G.dueTransfers([a], 'mei', 1, names).length, 0);          // not started
  assert.equal(G.dueTransfers([a], 'mei', 2, names).length, 1);          // oil goes out; the IOU isn't due
  assert.equal(G.dueTransfers([a], 'mei', 4, names).length, 1);
  assert.equal(G.dueTransfers([a], 'mei', 5, names).length, 0);          // 3 turns: 2, 3, 4
  a.settled.t2 = 6;                                                        // Lashan pays up in turn 6
  const t6 = G.dueTransfers([a], 'lashan', 6, names);
  assert.deepEqual(t6.map(t => [t.dir, t.amount, t.party]), [['out', 1000, 'Mei']]);
  assert.equal(G.agreementState(a, 7), 'completed');
  const cancelled = { ...agr({ terms }), status: 'cancelled', endTurn: 3 };
  assert.equal(G.dueTransfers([cancelled], 'lashan', 3, names).length, 1);
  assert.equal(G.dueTransfers([cancelled], 'lashan', 4, names).length, 0);
  // both ledgers move; a shortfall is flagged on the giver
  const giver = G.computeSheet(scen, { ...G.emptyState(scen), items: { oil: 1 } }, G.emptyDraft(), { transfers: G.dueTransfers([a], 'mei', 2, names) });
  assert.equal(giver.agreed[0].short, 3);
  assert.match(giver.warnings.map(w => w.msg).join(), /owes Lashan 4 Oil but only 1/);
  const taker = G.computeSheet(scen, G.emptyState(scen), G.emptyDraft(), { transfers: G.dueTransfers([a], 'lashan', 2, names) });
  assert.equal(taker.end.items.oil, 4);
});

test('task list: sheets become GM tasks with helpers and collision groups', () => {
  const scen = G.defaultScenario();
  const factions = [{ id: 'rem', name: 'Confederated States of Remelso' }, { id: 'mei', name: 'Celestial Court of Mei' }, { id: 'dar', name: 'Darvi', npc: true }];
  const territories = [{ id: 'vir', name: 'Vir', kind: 'land', pop: 3, owner: 'dar', status: 'controlled', disr: ['Riots'] }, { id: 'shui', name: 'Shui', kind: 'land', pop: 2, owner: 'mei' }];
  const remStart = { ...G.emptyState(scen), indices: { intrigue: 8 }, hqs: [{ id: 'h1', name: '1st HQ', loc: 'Remelso' }], agents: [{ id: 'g1', name: 'Mr. Blue', text: 'Friends in High Places' }] };
  const meiStart = { ...G.emptyState(scen), indices: { intrigue: 6 } };
  const rd = G.emptyDraft();
  rd.ops = [{ id: 'o1', name: 'Operation Storm', target: 'Vir', forces: '1st HQ', text: 'Seize the passes.' }];
  rd.intr = [{ id: 'x1', name: 'Broken Arrow', target: 'Mei', points: 6, agent: 'g1', text: 'Steal the plans.' }];
  rd.inf = [{ id: 'n1', name: 'Win over Vir', target: 'Vir', points: 2 }];
  rd.mil.hq = { h1: { orders: 'Move to Vir' } };
  rd.agents = { g1: 'Watch the docks.' };
  rd.trade = [{ id: 't1', with: 'npc', who: 'PRPC', dir: 'sell', item: 'oil', qty: 4, price: '' }, { id: 't2', with: 'market', dir: 'buy', item: 'mbts', qty: 2, price: '' }];
  rd.summary = 'Proposing a new agent.';
  const md = G.emptyDraft();
  md.ops = [{ id: 'o9', name: 'Northern Shield', target: 'vir', text: 'Hold the line.' }];
  const sheets = {
    rem: { draft: rd, start: remStart, status: 'submitted', r: G.computeSheet(scen, remStart, rd, { territories, fid: 'rem' }) },
    mei: { draft: md, start: meiStart, status: 'draft', r: G.computeSheet(scen, meiStart, md, { territories, fid: 'mei' }) },
  };
  const npcStates = { dar: { ...G.emptyState(scen), hqs: [{ id: 'd1', name: 'Darvi 2nd Army', loc: 'Vir' }], indices: { intrigue: 4 } } };
  const T = G.buildTasks({ scen, factions, territories, sheets, npcStates });
  const kinds = T.map(t => t.kind).sort();
  for (const k of ['op', 'intr', 'inf', 'move', 'agent', 'price', 'supplier', 'notes', 'flags']) assert.ok(kinds.includes(k), k);
  const storm = T.find(t => t.title === 'Operation Storm');
  assert.match(storm.helper.join(' '), /Vir: population 3, held by Darvi\. Disruptions: Riots/);
  assert.match(storm.helper.join(' '), /HQs there: Darvi: Darvi 2nd Army/);
  const arrow = T.find(t => t.title === 'Broken Arrow');
  assert.match(arrow.helper.join(' '), /Counter-Intrigue is 3\. With 6 Intrigue this succeeds/);   // Mei's 6 Intrigue → CI 3
  assert.match(T.find(t => t.kind === 'inf').helper.join(' '), /takes 3 Influence; this puts in 2/);
  assert.ok(T.find(t => t.fid === 'mei' && t.kind === 'flags').text.includes('Not submitted'));
  // two nations' operations on Vir share a group
  assert.equal(T.filter(t => t.group === 'terr:vir' && t.kind === 'op').length, 2);
  // a re-process keeps the GM's notes
  const old = T.map(t => t.id === storm.id ? { ...t, note: 'Repulsed at the pass.', done: true } : t).concat([{ id: 'm1', kind: 'mine', title: 'Darvi counterattacks' }]);
  const again = G.mergeTasks(G.buildTasks({ scen, factions, territories, sheets, npcStates }), old);
  assert.equal(again.find(t => t.id === storm.id).note, 'Repulsed at the pass.');
  assert.ok(again.some(t => t.id === 'm1'));
  // dice: level dice, hits on 4+, armored rerolls
  const seq = [2, 5, 3, 4]; let i = 0; const rand = () => seq[i++];
  const rolls = G.rollUnits([{ name: 'Inf', lv: 1 }, { name: 'MBT', lv: 3, tags: 'Armored' }, { name: 'Arty', lv: 2 }], { hitOn: 4, armorReroll: true, rand });
  assert.deepEqual(rolls.map(r => [r.die, r.rolls.join('/'), r.hit]), [['d6', '2', false], ['d10', '5', true], ['d8', '3', false]]);
});
