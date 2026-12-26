const test = require('node:test'), assert = require('node:assert');
const E = require('../engine.js');
// 가상의 데이터(실제 시즌 데이터 아님): 특성 12개, 인접한 둘을 잇는 기물 + 고유 특성 기물
const T = [...Array(12)].map((_, i) => ({ id: 't' + i, name: 'T' + i, bps: [2, 4] }));
T.push({ id: 'solo', name: 'Solo', bps: [1], unique: true });
const C = [];
for (let i = 0; i < 12; i++) for (const d of [1, 4]) C.push({ id: `c${i}_${d}`, cost: 1 + i % 5, traits: ['t' + i, 't' + (i + d) % 12] });
C.push({ id: 'solo1', cost: 5, traits: ['solo', 't0'] }, { id: 'lock', cost: 4, traits: ['t1', 't2', 't3'], locked: true });
const data = { traits: T, champions: C }, ix = E.index(data), get = id => ix.champs.get(id);

test('고유 특성은 활성 수에 포함하지 않는다', () => {
  const ev = E.evaluate(ix, [get('solo1')], []);
  assert.equal(ev.active, 0);
  assert.ok(ev.traits.find(t => t.id === 'solo').active);
});
test('이미 가진 특성의 상징은 장착할 수 없다', () => {
  assert.equal(E.evaluate(ix, [get('c0_1')], ['t0']).assigned[0].unit, null);
  assert.equal(E.evaluate(ix, [get('c0_1'), get('c5_1')], ['t0']).active, 1);
});
test('한 명당 상징은 3개까지, 같은 상징은 중복 불가', () => {
  const n = E.assignEmblems([get('c0_1')], ['t3', 't4', 't5', 't6']).filter(a => a.unit).length;
  assert.equal(n, 3);
  assert.equal(E.assignEmblems([get('c0_1')], ['t3', 't3']).filter(a => a.unit).length, 1);
});
test('9기물 9특성 보드를 찾고, 결과를 다시 세어도 9개다', () => {
  const r = E.solveUnlock(data, { level: 9 });
  assert.ok(r[0].ok);
  for (const b of r.filter(b => b.ok)) assert.ok(E.evaluate(ix, b.units.map(get), []).active >= 9);
  assert.ok(r.every(b => !b.units.includes('lock')));
});
test('보유·필수·제외 조건을 지킨다', () => {
  const first = E.solveUnlock(data, { level: 9 })[0].units;
  assert.equal(E.solveUnlock(data, { level: 9, owned: first })[0].missing.length, 0);
  const r = E.solveUnlock(data, { level: 9, must: ['c3_4'], banned: ['c1_1'] });
  assert.ok(r.every(b => b.units.includes('c3_4') && !b.units.includes('c1_1')));
});
test('추천: 인원수가 맞고 체력이 낮으면 보유 기물을 더 쓴다', () => {
  const owned = ['c0_1', 'c4_4', 'c7_1', 'c9_4', 'c2_1'];
  const f = hp => E.recommend(data, { level: 6, hp, owned })[0];
  assert.equal(f(100).units.length, 6);
  assert.ok(f(10).missing.length <= f(100).missing.length);
});

// ---- 실제 시즌 19 데이터 ----
const D = require('../data.js'), X = E.index(D), G = id => X.champs.get(id);
test('데이터: 챔피언 94명, 특성 47개(고유 19), 참조가 모두 유효', () => {
  assert.equal(D.champions.length, 94);
  assert.equal(D.traits.length, 47);
  assert.equal(D.traits.filter(t => t.unique).length, 19);
  for (const c of D.champions) for (const t of c.traits) assert.ok(X.traits.has(t), t);
  const items = new Set(D.items.map(i => i.id)), comps = new Set(D.components.map(i => i.id));
  for (const i of D.items) assert.ok(i.from.every(f => comps.has(f)));
  for (const d of D.decks) { assert.ok(d.board.every(G), d.name); for (const c of d.core) { assert.ok(G(c.id)); assert.ok(c.items.every(i => items.has(i)), d.name); } }
  for (const u of D.unlocks) assert.ok(G(u.id));
  for (const e of D.emblems) { assert.ok(X.traits.has(e.trait)); assert.ok(!e.from || e.from.every(f => comps.has(f))); }
  for (const o of Object.values(D.odds)) assert.equal(o.reduce((a, b) => a + b), 100);
});
test('R&B와 HEARTSTEEL은 1명으로도 활성, 고유 특성은 제외', () => {
  const ev = E.evaluate(X, ['Mel', 'KSante', 'Zeri'].map(G));
  assert.deepEqual(ev.traits.filter(t => t.active && !t.unique).map(t => t.id).sort(), ['Heartsteel', 'RnB']);
});
test('K/DA는 별 합계로 센다', () => {
  assert.equal(E.evaluate(X, ['Lillia', 'Neeko'].map(G)).active, 0);
  assert.equal(E.evaluate(X, ['Lillia', 'Neeko'].map(G), [], null, { Lillia: 2 }).active, 1);
});
test('스미치: 9레벨 해금 챔피언 없이 9특성, 아칼리 중복 없음, 내셔 남작 2칸', () => {
  const r = E.solveUnlock(D, { level: 9 });
  assert.ok(r[0].ok, 'max ' + r[0].active);
  assert.ok(r.every(b => b.units.every(id => !G(id).locked)));
  const a = E.solveUnlock(D, { level: 9, must: ['Akali', 'AkaliAP', 'BaronNashor'] });
  assert.ok(a.every(b => !b.units.includes('AkaliAP') && E.slotsOf(b.units.map(G)) === 9 && b.units.length === 8));
});
test('덱 추천: 가진 기물과 아이템이 맞는 덱이 1위', () => {
  const d = D.decks.find(x => x.name.includes('키아나'));
  const o = { level: 6, hp: 70, owned: d.board.slice(0, 6), stars: { Qiyana: 2 }, items: d.core[0].items };
  assert.equal(E.rankDecks(D, o)[0].deck.name, d.name);
});
test('등장 확률은 0~1이고 코스트가 안 나오는 레벨이면 0', () => {
  assert.equal(E.hitChance(D, 'Zeri', 5), 0);
  const p = E.hitChance(D, 'Ahri', 8); assert.ok(p > 0.05 && p < 0.3, p);
});
