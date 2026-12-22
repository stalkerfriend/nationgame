import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillRegion, traceOuter, simplifyRing, labelPoint, neighbours, inShape, bbox, shapeArea, pathD } from '../public/geo.js';

// A little map: white land, black borders 4px thick, a blue river through the top-left territory,
// a word of black "text" in it, and a walled town inside the right-hand territory.
function makeMap(w = 200, h = 120) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const paint = (x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = (y * w + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; } };
  paint(98, 0, 101, h - 1, [0, 0, 0]);          // north-south border
  paint(0, 58, 101, 61, [0, 0, 0]);             // the left side split in two
  for (let x = 0; x < 98; x++) { const y = Math.round(30 + x * 0.2); paint(x, y, x, y + 2, [10, 30, 210]); }   // river
  paint(30, 12, 35, 17, [0, 0, 0]);             // "text"
  paint(130, 40, 170, 42, [0, 0, 0]); paint(130, 78, 170, 80, [0, 0, 0]); paint(130, 40, 132, 80, [0, 0, 0]); paint(168, 40, 170, 80, [0, 0, 0]);   // a walled town
  return { data, width: w, height: h };
}

test('traces a block of pixels as a rectangle', () => {
  assert.deepEqual(traceOuter(Uint8Array.from([1, 1, 1, 1, 1, 1]), 3, 2), [0, 0, 3, 0, 3, 2, 0, 2]);
  assert.deepEqual(traceOuter(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3), [1, 1, 2, 1, 2, 2, 1, 2]);
  const stair = simplifyRing([0, 0, 10, 0, 10, 1, 11, 1, 11, 2, 12, 2, 12, 10, 0, 10], 1.5);
  assert.ok(stair.length < 16, 'small steps are smoothed away');
});

test('fills a territory out to its drawn borders, across rivers and text', () => {
  const img = makeMap();
  const A = fillRegion(img, 10, 10);
  assert.ok(!A.error, A.error);
  assert.equal(A.rings.length, 1, 'text inside is filled over, not left as a hole');
  assert.ok(A.cover >= 2 && A.cover <= 4, 'reaches about half way into a 4px border: ' + A.cover);
  const [x0, y0, x1, y1] = bbox(A.rings);
  assert.deepEqual([x0, y0], [0, 0]);
  assert.ok(x1 >= 99 && x1 <= 102 && y1 >= 59 && y1 <= 62, 'stops in the border line: ' + [x1, y1]);
  assert.ok(inShape(50, 52, A.rings), 'the far side of the river is still this territory');
  assert.ok(inShape(32, 14, A.rings), 'the text is inside');
  assert.ok(!inShape(50, 80, A.rings) && !inShape(150, 10, A.rings));
  assert.ok(Math.abs(shapeArea(A.rings) - A.area) < A.area * 0.03);
  assert.match(pathD(A.rings), /^M0 0L.*Z$/);
});

test('a territory inside another stays a hole, and can be filled on its own', () => {
  const img = makeMap();
  const C = fillRegion(img, 110, 10), town = fillRegion(img, 150, 60);
  assert.equal(C.rings.length, 2, 'outer edge plus the hole');
  assert.ok(!inShape(150, 60, C.rings) && inShape(110, 100, C.rings) && inShape(185, 60, C.rings));
  assert.ok(inShape(150, 60, town.rings) && !inShape(110, 100, town.rings));
  const B = fillRegion(img, 10, 100), A = fillRegion(img, 10, 10);
  const n = neighbours({ A: A.rings, B: B.rings, C: C.rings, town: town.rings });
  assert.deepEqual(n.A, ['B', 'C']);
  assert.deepEqual(n.B, ['A', 'C']);
  assert.deepEqual(n.C, ['A', 'B', 'town']);
  assert.deepEqual(n.town, ['C']);
});

test('a river drawn over a border does not let the fill through', () => {
  const img = makeMap(), w = img.width;
  for (let y = 100; y <= 105; y++) for (let x = 60; x < 140; x++) { const i = (y * w + x) * 4; img.data.set([10, 30, 210, 255], i); }   // cuts the north-south border
  const B = fillRegion(img, 10, 100);
  assert.ok(!B.error, B.error);
  assert.ok(!inShape(120, 90, B.rings), 'stays out of the territory across the river');
  const [, , x1] = bbox(B.rings);
  assert.ok(x1 <= 106, 'stops at about the middle of the gap: ' + x1);
  assert.ok(inShape(80, 103, B.rings), 'the river inside B is still B');
});

test('warns about border lines, leaks and tiny clicks', () => {
  const img = makeMap();
  assert.match(fillRegion(img, 99, 30).error, /border line/);
  const open = { data: new Uint8ClampedArray(100 * 100 * 4).fill(255), width: 100, height: 100 };
  const r = fillRegion(open, 50, 50);
  assert.ok(r.leak, 'filling the whole map means a gap in the borders');
  assert.match(fillRegion(img, 500, 5).error, /off the map/);
});

test('flat colour maps fill by colour', () => {
  const w = 120, h = 60, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, c = x < 60 ? [200, 60, 60] : [60, 120, 200]; data.set([...c, 255], i); }
  const L = fillRegion({ data, width: w, height: h }, 10, 10, { mode: 'color', maxFrac: 0.9 });
  const [, , x1] = bbox(L.rings);
  assert.ok(x1 >= 60 && x1 <= 62, 'stops where the colour changes: ' + x1);
});

test('labels go deep inside, not on an edge or in a hole', () => {
  const img = makeMap();
  const A = fillRegion(img, 10, 10), C = fillRegion(img, 110, 10);
  const [ax, ay] = labelPoint(A.rings);
  assert.ok(inShape(ax, ay, A.rings) && ax > 15 && ax < 85 && ay > 15 && ay < 45, 'middle of A: ' + [ax, ay]);
  const [cx, cy] = labelPoint(C.rings);
  assert.ok(inShape(cx, cy, C.rings), 'inside C, not in the town: ' + [cx, cy]);
  // an L shape: the label lands in the thick part, not the corner of the bounding box
  const L = [[0, 0, 100, 0, 100, 20, 20, 20, 20, 100, 0, 100]];
  const [lx, ly] = labelPoint(L);
  assert.ok(inShape(lx, ly, L));
});

import { terrFinder, checkRoute, buildTasks, defaultScenario, normName } from '../public/shared.js';
test('finds territories by name without accents, and checks routes', () => {
  const T = [{ id: 't1', name: 'Jiāochā' }, { id: 't2', name: 'Shān' }, { id: 't3', name: 'Dìbù' }];
  const find = terrFinder(T);
  assert.equal(find('jiaocha'), 't1'); assert.equal(find('Shān'), 't2'); assert.equal(find('t3'), 't3'); assert.equal(find('Atlantis'), '');
  assert.equal(normName('Xiǎoshān Qiū'), 'xiaoshan qiu');
  const adj = { t1: ['t2'], t2: ['t1', 't3'], t3: ['t2'] };
  assert.deepEqual(checkRoute(['t2', 't3'], 't1', adj, 0), { steps: 2, broken: [], tooFar: false });
  assert.deepEqual(checkRoute(['t3'], 't1', adj, 1), { steps: 1, broken: [0], tooFar: false });
  assert.equal(checkRoute(['t2', 't3'], 't1', adj, 1).tooFar, true);
});
test('a route plotted on the map becomes a move task with its helper', () => {
  const scen = defaultScenario(), T = [{ id: 't1', name: 'Jiāochā', owner: 'a', pop: 2 }, { id: 't2', name: 'Shān', owner: 'b', pop: 3 }, { id: 't3', name: 'Dìbù', owner: 'b', pop: 1 }];
  const factions = [{ id: 'a', name: 'Remelso' }, { id: 'b', name: 'Darvi', npc: true }];
  const start = { hqs: [{ id: 'h1', name: '1st HQ', loc: 'Jiaocha', steps: 10 }], units: [], agents: [], indices: {} };
  const draft = { mil: { hq: { h1: { orders: '', route: ['t3'] } } } };
  const r = { end: start, intrigue: { counter: 0, counterOps: 0 }, build: [], warnings: [] };
  const npc = { b: { hqs: [{ id: 'd1', name: 'Darvi 2nd Army', loc: 'Dìbù' }] } };
  const tasks = buildTasks({ scen, factions, territories: T, sheets: { a: { draft, start, status: 'submitted', r } }, npcStates: npc, adj: { t1: ['t2'], t2: ['t1', 't3'], t3: ['t2'] } });
  const mv = tasks.find(t => t.kind === 'move');
  assert.equal(mv.to, 't3'); assert.equal(mv.target, 'Dìbù');
  assert.match(mv.helper[0], /Jiāochā → Dìbù\. Jiāochā and Dìbù don’t share a border\./);
  assert.match(mv.helper.join(' '), /Already there: Darvi: Darvi 2nd Army/);
});
