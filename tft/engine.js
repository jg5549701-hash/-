// 롤체 도우미 계산 엔진. 게임 데이터에 의존하지 않으며 브라우저와 Node에서 모두 동작한다.
// data = { champions:[{id,name,cost,traits:[traitId],locked,role}], traits:[{id,name,bps:[n],unique}] }
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.TFTEngine = make();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_ITEMS = 3;

  function index(data) {
    return {
      champs: new Map(data.champions.map(c => [c.id, c])),
      traits: new Map(data.traits.map(t => [t.id, t]))
    };
  }

  // 상징을 실제로 장착할 수 있는지: 이미 가진 특성 불가, 같은 상징 중복 불가, 한 명당 3개까지.
  function assignEmblems(units, emblems, capacity) {
    const cap = units.map(u => (capacity && capacity[u.id] !== undefined ? capacity[u.id] : MAX_ITEMS));
    const slots = units.map(() => []);          // 유닛별 emblems 인덱스
    const placed = new Array(emblems.length).fill(-1);
    function put(e, seen) {
      for (let i = 0; i < units.length; i++) {
        if (seen.has(i) || units[i].traits.includes(emblems[e]) || slots[i].some(x => emblems[x] === emblems[e])) continue;
        seen.add(i);
        if (slots[i].length < cap[i]) { slots[i].push(e); placed[e] = i; return true; }
        for (const other of slots[i].slice()) {
          slots[i].splice(slots[i].indexOf(other), 1);
          if (!slots[i].some(x => emblems[x] === emblems[e]) && put(other, seen)) { slots[i].push(e); placed[e] = i; return true; }
          slots[i].push(other); placed[other] = i;
        }
      }
      return false;
    }
    emblems.forEach((_, e) => put(e, new Set()));
    return emblems.map((trait, e) => ({ trait, unit: placed[e] < 0 ? null : units[placed[e]].id }));
  }

  // stars = {챔피언id: 별}. K/DA처럼 byStar인 특성만 인원 대신 별 합계로 센다(별을 모르면 1성).
  function evaluate(ix, units, emblems, capacity, stars) {
    const assigned = emblems && emblems.length ? assignEmblems(units, emblems, capacity) : [];
    const counts = new Map();
    const add = (t, id) => {
      const d = ix.traits.get(t);
      counts.set(t, (counts.get(t) || 0) + (d && d.byStar ? (stars && stars[id]) || 1 : 1));
    };
    for (const u of units) for (const t of u.traits) add(t, u.id);
    for (const a of assigned) if (a.unit) add(a.trait, a.unit);
    const traits = [];
    for (const [id, count] of counts) {
      const t = ix.traits.get(id);
      if (!t) continue;
      const tier = t.bps.filter(b => count >= b).length;
      traits.push({ id, name: t.name, count, tier, active: tier > 0, unique: !!t.unique, byStar: !!t.byStar, next: t.bps.find(b => b > count) || null });
    }
    traits.sort((a, b) => b.active - a.active || a.unique - b.unique || b.tier - a.tier || b.count - a.count);
    return { traits, active: traits.filter(t => t.active && !t.unique).length, assigned };
  }

  const slotsOf = us => us.reduce((s, u) => s + (u.slots || 1), 0);
  // 같이 쓸 수 없는 챔피언(두 아칼리)은 group이 같다.
  const clash = (us, c) => us.some(u => u.id === c.id || (c.group && u.group === c.group));

  // 빔 서치. 특성 수를 더하고 빼며 점수만 구하고, 남길 보드만 실제로 만든다. 칸을 다 채운 보드를 돌려준다.
  function beam(ix, pool, start, size, o, need, owned, width) {
    const tn = new Map([...ix.traits.keys()].map((id, i) => [id, i])), defs = [...ix.traits.values()], N = 64;
    // 특성 t가 n일 때 활성 여부와, 활성 직전까지의 진행 점수를 미리 계산한다.
    const act = defs.map(t => Array.from({ length: N }, (_, n) => (!t.unique && n >= t.bps[0] ? 1 : 0)));
    const prog = defs.map(t => Array.from({ length: N }, (_, n) => (t.unique || n >= t.bps[0] ? 0 : 0.55 * (n / t.bps[0]) ** 2)));
    const step = (t, id) => (defs[t].byStar ? (o.stars && o.stars[id]) || 1 : 1);
    // 순서와 상관없이 같은 구성이면 같은 값이 되는 열쇠(챔피언별 고정 난수의 합).
    let seed = 1;
    const rand = () => (seed = (seed * 48271) % 2147483647);
    const info = new Map([...ix.champs.values()].map(c => [c.id, {
      c, hash: rand() * 131072 + rand() % 131072, slots: c.slots || 1,
      buy: owned.has(c.id) ? 0 : 1 + c.cost * 0.35 + (c.locked ? 1.5 : 0),
      adds: c.traits.filter(t => tn.has(t)).map(t => [tn.get(t), step(tn.get(t), c.id)])
    }]));
    const emblems = (o.emblems || []).filter(t => tn.has(t));
    let active, progress, counts;
    const add = (t, n) => {
      const a = counts[t], b = a + n;
      active += act[t][b] - act[t][a]; progress += prog[t][b] - prog[t][a]; counts[t] = b;
    };
    const scoreOf = (s, x) => {
      const undo = x.adds.slice();
      for (const [t, n] of x.adds) add(t, n);
      if (emblems.length) for (const a of assignEmblems(s.units.concat(x.c), emblems, o.capacity)) if (a.unit) { const t = tn.get(a.trait), n = step(t, a.unit); undo.push([t, n]); add(t, n); }
      const score = Math.min(active, need) * 3 + progress * (s.slots + x.slots < size ? 2.2 : 0) - (s.buy + x.buy) * 0.45;
      for (const [t, n] of undo) counts[t] -= n;
      return score;
    };
    // counts, active, progress에는 상징을 뺀 값만 담아 두고 상징은 매번 다시 배정한다.
    const grow = (s, x) => {
      counts = s.counts.slice(); active = s.active; progress = s.progress;
      for (const [t, n] of x.adds) add(t, n);
      return { units: s.units.concat(x.c), slots: s.slots + x.slots, buy: s.buy + x.buy, hash: s.hash + x.hash, counts, active, progress };
    };
    const xs = pool.map(c => info.get(c.id)), done = [];
    let layer = [start.reduce((s, c) => grow(s, info.get(c.id)), { units: [], slots: 0, buy: 0, hash: 0, counts: new Uint8Array(defs.length), active: 0, progress: 0 })];
    while (layer.length) {
      const seen = new Set(), next = [];
      for (const s of layer) {
        let grew = false;
        if (s.slots < size) for (const x of xs) {
          if (s.slots + x.slots > size || clash(s.units, x.c)) continue;
          grew = true;
          const k = s.hash + x.hash;
          if (seen.has(k)) continue;
          seen.add(k);
          counts = s.counts; active = s.active; progress = s.progress;
          next.push({ s, x, score: scoreOf(s, x) });
        }
        if (!grew) done.push(s);
      }
      layer = next.sort((a, b) => b.score - a.score).slice(0, width).map(n => grow(n.s, n.x));
    }
    return done.map(s => s.units);
  }

  function pickMust(ix, ids, size) {
    const out = [];
    for (const id of ids || []) {
      const c = ix.champs.get(id);
      if (c && !clash(out, c) && slotsOf(out) + (c.slots || 1) <= size) out.push(c);
    }
    return out;
  }

  function poolFor(data, o, ban) {
    const owned = new Set(o.owned || []), banned = new Set([...(o.banned || []), ...(ban || [])]);
    const ok = new Set(o.unlocked || []);
    return data.champions.filter(c => !banned.has(c.id) && (!c.locked || o.allowLocked || owned.has(c.id) || ok.has(c.id)));
  }

  // 스미치 해금: 고유 특성을 뺀 활성 특성이 need개 이상인 보드를 찾는다.
  function solveUnlock(data, o) {
    const ix = index(data), need = o.need || 9, size = o.slots || o.level || 9;
    const owned = new Set(o.owned || []);
    const must = pickMust(ix, o.must, size);
    const pool = poolFor(data, o, o.exclude);
    const boards = beam(ix, pool, must, size, o, need, owned, o.width || 300).map(units => ({ units, ev: evaluate(ix, units, o.emblems, o.capacity, o.stars) }));
    const out = boards.map(b => ({
      units: b.units.map(u => u.id), active: b.ev.active, traits: b.ev.traits, emblems: b.ev.assigned,
      missing: b.units.filter(u => !owned.has(u.id)).map(u => u.id),
      gold: b.units.reduce((s, u) => s + (owned.has(u.id) ? 0 : u.cost), 0), ok: b.ev.active >= need
    }));
    out.sort((a, b) => b.ok - a.ok || (a.ok ? 0 : b.active - a.active) || a.missing.length - b.missing.length || a.gold - b.gold);
    return out.slice(0, o.limit || 8);
  }

  // 메타 덱 매칭. 고른 재료, 완성 아이템, 핵심 기물, 증강, 상징이 덱과 얼마나 맞는지로 순서를 매긴다.
  // 아무것도 고르지 않으면 덱 자체의 성적(평균 등수나 티어)만 남는다. score는 정렬용이라 화면에 보이지 않는다.
  function rankDecks(data, o) {
    const items = o.items || [], components = o.components || [], picks = o.picks || [], emblems = o.emblems || [], augs = new Set(o.augs || []);
    const recipe = new Map(data.items.map(i => [i.id, i.from])), tierPt = { S: 14, A: 10, B: 6, C: 2, X: 0 };
    // 평균 등수 점수(3.7등 14점, 4.5등 2점)와 티어를 6:4로 섞는다. 드문 덱(픽률 1% 미만)이나 픽률을 모르는 통계는 반반.
    const metaPt = d => {
      const t = tierPt[d.tier] || 0, st = d.stats && d.stats[0];
      if (!st) return t;
      const a = Math.max(0, Math.min(14, 14 - (st.avg - 3.7) * 15));
      return st.pick >= 1 ? a * 0.6 + t * 0.4 : (a + t) / 2;
    };
    const basic = new Set([...recipe.values()].flat());
    const take = (list, x) => { const k = list.indexOf(x); if (k < 0) return false; list.splice(k, 1); return true; };
    return data.decks.map(raw => {
      const d = deckView(data, raw), carry = new Set(d.carry), core = new Set(d.core.map(c => c.id));
      // 주력 딜러의 아이템부터 맞춘다. 딜러 아이템은 1, 나머지는 0.4로 친다.
      const need = d.core.flatMap(c => c.items.map(i => ({ item: i, unit: c.id, w: carry.has(c.id) ? 1 : 0.4 }))).sort((a, b) => b.w - a.w);
      const bag = items.slice(), parts = components.slice(), itemHits = [], craft = [], partHits = [];
      for (const n of need) if (take(bag, n.item)) { itemHits.push(n); n.done = true; }
      for (const n of need) {
        const f = !n.done && recipe.get(n.item);
        if (!f) continue;
        const left = parts.slice();
        if (take(left, f[0]) && take(left, f[1])) { parts.length = 0; parts.push(...left); craft.push(n); n.done = true; }
      }
      // 짝이 없는 재료도 남은 추천 아이템의 재료라면 일부 인정한다.
      for (const n of need) {
        const f = !n.done && recipe.get(n.item), p = f && f.find(x => parts.includes(x));
        if (p) { take(parts, p); partHits.push({ ...n, part: p }); n.done = true; }
      }
      const sum = (l, k) => l.reduce((s, n) => s + n.w * k, 0), size = items.length + components.length / 2;
      // 이 덱이 고른 재료를 평균보다 얼마나 많이 쓰는지(로그 비율). 조합 여부만 보면 재료 하나로는 덱이 갈리지 않는다.
      const usage = new Map();
      let total = 0;
      for (const n of need) for (const p of recipe.get(n.item) || []) { usage.set(p, (usage.get(p) || 0) + n.w); total += n.w; }
      const known = components.filter(c => basic.has(c));
      const lean = known.reduce((s, c) => s + Math.log((((usage.get(c) || 0) + 1) / (total + basic.size)) * basic.size), 0) / (known.length || 1);
      const itemPt = size ? (sum(itemHits, 45) + sum(craft, 27) + sum(partHits, 6)) / size + lean * 8 * (known.length / 2 / size) : 0;
      const early = new Set([...(d.early || []), ...Object.values(d.boards || {}).flat()]);
      const unitHits = picks.filter(id => d.board.includes(id)), earlyHits = picks.filter(id => !d.board.includes(id) && early.has(id));
      const unitPt = picks.length ? (unitHits.reduce((s, id) => s + (carry.has(id) ? 1 : core.has(id) ? 0.8 : 0.5), 0) + earlyHits.length * 0.2) / picks.length : 0;
      const ev = cellTraits(data, d.cells), active = new Set(ev.traits.filter(t => t.active && !t.unique).map(t => t.id));
      const embHits = emblems.filter(t => active.has(t));
      // 증강 전용 덱은 필요한 증강이 있을 때만 올린다.
      const augHits = [...augs].filter(a => a === d.needAug || (d.augs || []).includes(a)), augOk = !!d.needAug && augs.has(d.needAug);
      const augPt = d.aug ? (augOk ? 20 : -20) : Math.min(24, augHits.length * 12);
      return {
        deck: d, score: itemPt + unitPt * 30 + augPt + Math.min(10, embHits.length * 6) + metaPt(d), traits: ev.traits,
        itemHits, craft, partHits, unitHits, earlyHits, embHits, augHits, augOk,
        used: itemHits.length + craft.length * 2 + partHits.length, given: items.length + components.length
      };
    }).sort((a, b) => b.score - a.score);
  }

  // 해금 조건 진행도 {now, need}. 보유 기물로 셀 수 없는 조건은 null.
  function unlockProgress(data, u, o) {
    const a = u.auto, ix = index(data), stars = o.stars || {};
    if (!a) return null;
    const own = (o.owned || []).map(id => ix.champs.get(id)).filter(Boolean);
    const inT = own.filter(c => c.traits.some(t => (a.traits || []).includes(t)));
    const now = a.type === 'units' ? inT.length
      : a.type === 'stars' ? inT.reduce((s, c) => s + (stars[c.id] || 1), 0)
      : a.type === 'star' ? Math.max(0, ...a.units.map(id => (o.owned || []).includes(id) ? stars[id] || 1 : 0))
      : evaluate(ix, own, o.emblems, null, stars).active;
    return { now, need: a.n };
  }

  // ---------- 배치판: 28칸 배열. 칸 = null | {id, star, items:['아이템' | 'E:특성']} ----------
  const ROW = i => Math.floor(i / 7), COL = i => i % 7;
  // 홀수 줄은 반 칸 오른쪽으로 밀린 육각 배치.
  function neighbors(i) {
    const r = ROW(i), c = COL(i), k = r % 2 ? 1 : -1;
    return [[r, c - 1], [r, c + 1], [r - 1, c], [r - 1, c + k], [r + 1, c], [r + 1, c + k]]
      .filter(([a, b]) => a >= 0 && a < 4 && b >= 0 && b < 7).map(([a, b]) => a * 7 + b);
  }
  const propOf = (data, id) => (data.props || []).find(p => p.id === id);

  // 실제 착용자 기준 특성. 같은 챔피언은 한 번만 세고, 별은 높은 쪽을 쓴다.
  function cellTraits(data, cells) {
    const ix = index(data), who = new Map(), counts = new Map();
    for (const u of cells) {
      const c = u && ix.champs.get(u.id);
      if (!c) continue;
      const w = who.get(c.id) || { star: 0, traits: new Set(c.traits) };
      w.star = Math.max(w.star, u.star || 1);
      (u.items || []).forEach(x => x.startsWith('E:') && w.traits.add(x.slice(2)));
      who.set(c.id, w);
    }
    for (const w of who.values()) for (const t of w.traits) counts.set(t, (counts.get(t) || 0) + (ix.traits.get(t).byStar ? w.star : 1));
    const traits = [...counts].map(([id, count]) => {
      const t = ix.traits.get(id), tier = t.bps.filter(b => count >= b).length;
      return { id, name: t.name, count, tier, active: tier > 0, unique: !!t.unique, byStar: !!t.byStar, next: t.bps.find(b => b > count) || null };
    }).sort((a, b) => b.active - a.active || a.unique - b.unique || b.tier - a.tier || b.count - a.count);
    return { traits, active: traits.filter(t => t.active && !t.unique).length };
  }

  // 역할에 따라 자동 배치. 탱커는 앞줄 가운데, 근접은 빈 앞줄과 둘째 줄, 원거리는 뒷줄 구석부터.
  function autoPlace(data, units, carries) {
    const ix = index(data), cells = Array(28).fill(null), main = new Set(carries || []);
    const front = [3, 2, 4, 1, 5, 0, 6], second = [10, 9, 11, 8, 12, 7, 13], third = [15, 19, 16, 18, 17, 14, 20], back = [21, 27, 22, 26, 23, 25, 24];
    const put = (u, order) => { const i = order.flat().find(x => !cells[x]); if (i !== undefined) cells[i] = { id: u.id, star: u.star || 1, items: (u.items || []).slice() }; };
    const kind = u => { const c = ix.champs.get(u.id); return !c ? 3 : c.role === 'tank' ? 0 : c.melee ? 1 : main.has(u.id) ? 2 : 3; };
    const order = units.map((u, i) => [u, kind(u), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]);
    for (const [u, k] of order) put(u, k === 0 ? [front, second, third, back] : k === 1 ? [[0, 6], second, front, third, back] : [back, third, second, front]);
    // 아무무는 옆에 아군이 없어야 이모코어가 켜지므로 가능한 외딴 칸으로 옮긴다.
    const a = cells.findIndex(u => u && u.id === 'Amumu');
    if (a >= 0 && neighbors(a).some(n => cells[n])) {
      const spot = [...front, ...second].find(i => !cells[i] && neighbors(i).every(n => !cells[n] || n === a));
      if (spot !== undefined) { cells[spot] = cells[a]; cells[a] = null; }
    }
    return cells;
  }

  // 저장 형식(units)을 화면과 계산에 쓰는 형태로 편다.
  function deckView(data, d) {
    const ix = index(data), list = d.units.map(([id, at, star, items]) => ({ id, at, star, items }));
    let cells;
    if (list.every(u => u.at >= 0)) { cells = Array(28).fill(null); list.forEach(u => { cells[u.at] = { id: u.id, star: u.star, items: u.items.slice() }; }); }
    else cells = autoPlace(data, list, d.carry);
    const champs = list.filter(u => ix.champs.has(u.id));
    return { ...d, cells, board: champs.map(u => u.id), emblems: d.emblems || [], core: champs.filter(u => u.items.length).map(u => ({ id: u.id, items: u.items.filter(x => !x.startsWith('E:')) })).filter(c => c.items.length) };
  }

  const mirror = cells => cells.map((_, i) => cells[ROW(i) * 7 + 6 - COL(i)]);

  // 받침에 맞는 조사. 한글로 끝나지 않으면(예: 괄호) 받침이 없는 것으로 본다.
  const josa = (w, a, b) => { const k = w.charCodeAt(w.length - 1) - 0xac00; return w + (k >= 0 && k < 11172 && k % 28 ? a : b); };

  // 배치 점검. kind: bad(규칙 위반) | warn(고치면 좋은 점) | info(참고)
  function checkBoard(data, cells) {
    const ix = index(data), out = [], at = [];
    const add = (kind, text) => out.push({ kind, text });
    cells.forEach((u, i) => { const c = u && ix.champs.get(u.id); if (c) at.push({ u, c, i }); });
    if (!at.length) return out;
    const used = at.reduce((s, x) => s + (x.c.slots || 1), 0), has = id => at.find(x => x.c.id === id);
    const act = new Map(cellTraits(data, cells).traits.filter(t => t.active).map(t => [t.id, t]));
    const front = at.filter(x => ROW(x.i) < 2);
    if (used > 10) add('info', `${used}칸을 쓰는 보드예요. 10레벨에서도 전략가 아이템이나 증강이 있어야 해요.`);
    if (has('Akali') && has('AkaliAP')) add('bad', '두 아칼리는 한 게임에서 함께 해금할 수 없어요.');
    const seen = new Set();
    for (const { c } of at) { if (seen.has(c.id)) add('warn', `${josa(c.name, '이', '가')} 둘이에요. 특성은 한 명으로만 세요.`); seen.add(c.id); }
    for (const { u, c } of at) for (const x of u.items || []) if (x.startsWith('E:') && c.traits.includes(x.slice(2))) add('bad', `${josa(c.name, '은', '는')} 이미 ${ix.traits.get(x.slice(2)).name}이라 그 상징을 낄 수 없어요.`);
    if (!at.some(x => x.c.role === 'tank' && ROW(x.i) === 0)) add('warn', '맨 앞줄에 탱커가 없어요.');
    for (const x of at) if (!x.c.melee && ROW(x.i) < 2) add('warn', `원거리인 ${josa(x.c.name, '이', '가')} 앞 두 줄에 있어요. 뒤로 옮기면 더 오래 삽니다.`);
    const am = has('Amumu');
    if (am) { const n = neighbors(am.i).filter(k => cells[k]); add(n.length ? 'warn' : 'info', n.length ? '아무무 옆에 아군이 있어 이모코어(방어력, 마법 저항력)가 꺼져요.' : '아무무가 떨어져 있어 이모코어가 켜져요.'); }
    if (act.has('Choreographer')) add('info', `안무가: 앞 두 줄 ${front.length}명은 보호막, 나머지 ${at.length - front.length}명은 피해 증폭을 받아요.`);
    if (!has('Vladimir') && used >= 8) add('info', front.length === 1 ? '앞 두 줄에 1명뿐이라 블라디미르 해금 조건에 맞는 배치예요.' : `블라디미르를 해금하려면 앞 두 줄에 1명만 두세요(지금 ${front.length}명).`);
    const tf = has('TwistedFate');
    if (tf) { const n = neighbors(tf.i).map(k => cells[k]).filter(u => u && ix.champs.has(u.id)); add('info', n.length ? `탱고 파트너 후보: ${n.map(u => ix.champs.get(u.id).name).join(', ')} (가장 가까운 아군)` : '트위스티드 페이트 옆에 탱고 파트너로 쓸 딜러를 붙이세요.'); }
    for (const p of data.props || []) {
      const on = cells.some(u => u && u.id === p.id), t = p.trait && act.get(p.trait), ok = p.trait ? t && t.count >= p.at : !!has(p.champ);
      if (on && !ok) add('bad', `${josa(p.name, '을', '를')} 놓으려면 ${p.trait ? `${ix.traits.get(p.trait).name} ${p.at}단계가` : josa(ix.champs.get(p.champ).name, '이', '가')} 필요해요.`);
      if (!on && ok && p.id === 'Idol') add('info', '지옥의 우상도 배치할 수 있어요.');
    }
    // 비치 팝 악기는 3단계에 1개, 5단계에 2개.
    const inst = cells.filter(u => u && (propOf(data, u.id) || {}).trait === 'BeachPop').length, bp = act.get('BeachPop'), max = !bp ? 0 : bp.count >= 5 ? 2 : 1;
    if (max && inst > max) add('bad', `비치 팝 ${bp.count}명으로는 악기를 ${max}개만 놓을 수 있어요.`);
    if (inst < max) add('info', `비치 팝 악기를 ${max - inst}개 더 놓을 수 있어요.`);
    return out.sort((a, b) => 'bad warn info'.split(' ').indexOf(a.kind) - 'bad warn info'.split(' ').indexOf(b.kind));
  }

  // 인게임 팀 구성 코드. 코드가 없는 챔피언은 skipped로 돌려준다.
  function teamCode(data, ids) {
    const ix = index(data), list = [...new Set(ids)].map(id => ix.champs.get(id)).filter(Boolean);
    const ok = list.filter(c => c.code).slice(0, 10), codes = ok.map(c => c.code);
    while (codes.length < 10) codes.push('000');
    return { code: ok.length ? '02' + codes.join('') + 'TFTSet19' : '', skipped: list.filter(c => !ok.includes(c)).map(c => c.id) };
  }
  function parseCode(data, text) {
    const m = /^02([0-9a-f]{30})TFTSet19$/i.exec(String(text).trim());
    if (!m) return null;
    return m[1].toLowerCase().match(/.{3}/g).filter(x => x !== '000').map(x => (data.champions.find(c => c.code === x) || {}).id).filter(Boolean);
  }

  return { neighbors, propOf, cellTraits, autoPlace, deckView, mirror, checkBoard, teamCode, parseCode, rankDecks, unlockProgress, slotsOf, index, evaluate, assignEmblems, solveUnlock };
});
