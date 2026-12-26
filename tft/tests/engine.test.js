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
// ---- 실제 시즌 19 데이터 ----
const D = require('../data.js'), X = E.index(D), G = id => X.champs.get(id);
test('데이터: 챔피언 94명, 특성 47개(고유 19), 참조가 모두 유효', () => {
  assert.equal(D.champions.length, 94);
  assert.equal(D.traits.length, 47);
  assert.equal(D.traits.filter(t => t.unique).length, 19);
  for (const c of D.champions) for (const t of c.traits) assert.ok(X.traits.has(t), t);
  const items = new Set(D.items.map(i => i.id)), comps = new Set(D.components.map(i => i.id));
  for (const i of D.items) assert.ok(i.from.every(f => comps.has(f)));
  assert.ok(D.decks.length >= 60);
  assert.equal(new Set(D.decks.map(d => d.name)).size, D.decks.length);
  for (const d of D.decks) {
    const at = d.units.map(u => u[1]).filter(i => i >= 0);
    assert.equal(new Set(at).size, at.length, d.name + ' 칸 중복');
    assert.ok(at.every(i => i < 28) && d.carry.every(id => d.units.some(u => u[0] === id)), d.name);
    for (const [id, , star, its] of d.units) { assert.ok(G(id) || E.propOf(D, id), d.name + id); assert.ok(star >= 1 && star <= 3 && its.length <= 3, d.name + id); assert.ok(its.every(i => i.startsWith('E:') ? X.traits.has(i.slice(2)) : items.has(i)), d.name + its); }
  }
  for (const u of D.unlocks) assert.ok(G(u.id));
  for (const e of D.emblems) { assert.ok(X.traits.has(e.trait)); assert.ok(!e.from || e.from.every(f => comps.has(f))); }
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
test('덱 찾기: 재료, 핵심 기물이 맞는 덱이 앞에 온다', () => {
  const d = E.deckView(D, D.decks.find(x => x.name.includes('키아나 리롤'))), its = d.core.find(c => c.id === 'Qiyana').items;
  const parts = its.flatMap(i => D.items.find(x => x.id === i).from), at = o => E.rankDecks(D, o).findIndex(x => x.deck.name === d.name);
  assert.equal(at({ items: its, picks: ['Qiyana'] }), 0);
  assert.equal(at({ components: parts, picks: ['Qiyana'] }), 0);
  const x = E.rankDecks(D, { components: parts }).find(y => y.deck.name === d.name);
  assert.equal(x.used, x.given);
  assert.ok(x.craft.length === 3);
});
test('덱 찾기: 재료 하나만 있어도 쓰는 덱이 앞서고, 가진 수보다 많이 세지 않는다', () => {
  for (const c of D.components) for (const x of E.rankDecks(D, { components: [c.id, c.id, c.id] })) assert.ok(x.used <= 3, c.id + x.deck.name);
  const r = E.rankDecks(D, { components: ['BFSword'] });
  assert.equal(r[0].used, 1);
});
test('덱 찾기: 아무것도 안 고르면 덱 성적만 남는다', () => {
  for (const x of E.rankDecks(D, {})) assert.ok(x.used === 0 && (x.deck.aug ? x.score < 0 : x.score >= 0 && x.score <= 14), x.deck.name);
});

// ---- 배치판 ----
const cell = (id, star = 2, items = []) => ({ id, star, items });
const boardOf = o => { const b = Array(28).fill(null); for (const [i, u] of Object.entries(o)) b[i] = u; return b; };
test('이웃 칸은 서로 대칭이고 가운데는 6칸', () => {
  for (let i = 0; i < 28; i++) for (const n of E.neighbors(i)) assert.ok(E.neighbors(n).includes(i), i + '-' + n);
  assert.equal(E.neighbors(10).length, 6);
});
test('상징은 착용자에게만, 같은 챔피언은 한 번만 센다', () => {
  const t = E.cellTraits(D, boardOf({ 0: cell('Lucian', 2, ['E:Slayer']), 1: cell('Lucian'), 2: cell('Kayn') })).traits;
  assert.equal(t.find(x => x.id === 'Slayer').count, 2);
  assert.equal(t.find(x => x.id === 'Jazz').count, 1);
});
test('자동 배치: 전원 배치, 탱커는 앞, 원거리는 뒤, 아무무는 혼자', () => {
  const ids = ['Leona', 'KSante', 'Ahri', 'Yuumi', 'Amumu', 'Jax', 'Mel'], b = E.autoPlace(D, ids.map(id => ({ id })), ['Ahri']);
  assert.equal(b.filter(Boolean).length, ids.length);
  const at = id => b.findIndex(u => u && u.id === id);
  assert.ok(at('Leona') < 7 && at('Ahri') >= 21 && at('Mel') >= 21);
  assert.ok(E.neighbors(at('Amumu')).every(n => !b[n]));
});
test('증강: 맞는 덱만 점수가 오르고 최대 12점', () => {
  const run = augs => new Map(E.rankDecks(D, { picks: ['Lucian'], augs }).map(x => [x.deck.name, x]));
  const base = run([]), d = D.decks.find(x => !x.aug && x.augs && x.augs.length >= 3), after = run(d.augs.slice(0, 3));
  assert.ok(Math.abs(after.get(d.name).score - base.get(d.name).score - 12) < 1e-9);
  for (const o of D.decks) if (!(o.augs || []).some(a => d.augs.slice(0, 3).includes(a)) && !o.needAug) assert.equal(after.get(o.name).score, base.get(o.name).score, o.name);
});
test('증강 전용 덱: 필요한 증강을 고르면 순위가 오른다', () => {
  const list = D.decks.filter(x => x.needAug);
  assert.ok(list.length >= 5);
  for (const d of list) {
    const at = augs => E.rankDecks(D, { picks: d.carry, augs }).findIndex(x => x.deck.name === d.name);
    assert.ok(at([d.needAug]) < at([]) || at([]) === 0, d.name);
  }
});
test('운영 순서, 레벨별 보드, 통계, 증강 형식', () => {
  const augs = new Set(D.augments);
  for (const d of D.decks) {
    for (const [at, lv, roll] of d.steps || []) assert.ok(/^\d-\d$/.test(at) && lv >= 4 && lv <= 10 && (roll === 0 || roll === 1), d.name);
    for (const [lv, ids] of Object.entries(d.boards || {})) assert.ok(+lv >= 4 && +lv <= 10 && ids.length && ids.every(G), d.name);
    for (const s of d.stats || []) assert.ok(s.src && s.avg >= 1 && s.avg <= 8 && (s.scope || s.patch), d.name);
    assert.ok([...(d.augs || []), ...(d.needAug ? [d.needAug] : [])].every(a => augs.has(a)), d.name);
    assert.ok(d.src.length && /^[SABCX]$/.test(d.tier) && (d.tier === 'X') === !!d.aug, d.name);
  }
});
test('좌우 반전을 두 번 하면 원래대로', () => {
  const b = boardOf({ 0: cell('Jax'), 21: cell('Ahri') });
  assert.equal(E.mirror(b)[6].id, 'Jax');
  assert.deepEqual(E.mirror(E.mirror(b)), b);
});
test('배치 점검: 규칙 위반과 블라디미르 해금 배치를 알려준다', () => {
  const m = o => E.checkBoard(D, boardOf(o)).map(x => x.kind + x.text).join('\n');
  assert.match(m({ 3: cell('Leona'), 21: cell('Lucian', 2, ['E:Jazz']) }), /bad.*재즈/);
  assert.match(m({ 0: cell('Ahri') }), /warn원거리인 아리가/);
  assert.doesNotMatch(m({ 0: cell('Smeech') }), /원거리/);
  assert.match(m({ 3: cell('Leona'), 21: cell('Ahri'), 22: cell('Mel'), 23: cell('Jinx'), 24: cell('Lux'), 25: cell('Senna'), 26: cell('Zeri'), 27: cell('Alune') }), /블라디미르 해금 조건에 맞는/);
  assert.match(m({ 3: cell('Leona'), 10: cell('Idol') }), /bad지옥의 우상/);
});
test('실제 덱 배치는 모두 규칙 위반이 없다', () => {
  for (const r of D.decks) { const d = E.deckView(D, r); assert.deepEqual(E.checkBoard(D, d.cells).filter(x => x.kind === 'bad'), [], d.name); }
});
test('팀 코드: 왕복 변환, 코드 없는 챔피언은 알림', () => {
  const ids = ['Jhin', 'Mel', 'Vladimir', 'Thresh', 'Smeech', 'Galio', 'KSante', 'Lucian', 'Nasus'];
  const c = E.teamCode(D, ids);
  assert.equal(c.code, '0240841943a43242a40041141544a000TFTSet19'); // 우리TFT가 같은 덱에 표시한 코드
  assert.deepEqual(E.parseCode(D, c.code), ids);
  assert.deepEqual(E.teamCode(D, ['Rakan', 'Jhin']).skipped, ['Rakan']);
  assert.equal(E.parseCode(D, 'abc'), null);
});
