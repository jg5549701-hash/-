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

  // 빔 서치. scorer(units, ev) 값이 큰 보드를 남긴다. 칸을 다 채운 보드만 돌려준다.
  function beam(ix, pool, start, size, o, scorer, width) {
    const num = new Map([...ix.champs.keys()].map((id, i) => [id, i]));
    const key = us => us.map(u => num.get(u.id)).sort((a, b) => a - b).join();
    const ev0 = us => evaluate(ix, us, o.emblems, o.capacity, o.stars);
    const first = { units: start, ev: ev0(start) };
    first.score = scorer(start, first.ev);
    const done = [];
    let layer = [first];
    while (layer.length) {
      const next = new Map();
      for (const s of layer) {
        const used = slotsOf(s.units);
        if (used >= size) { done.push(s); continue; }
        let grew = false;
        for (const c of pool) {
          if (used + (c.slots || 1) > size || clash(s.units, c)) continue;
          grew = true;
          const units = s.units.concat(c), k = key(units);
          if (next.has(k)) continue;
          const ev = ev0(units);
          next.set(k, { units, ev, score: scorer(units, ev) });
        }
        if (!grew) done.push(s);
      }
      layer = [...next.values()].sort((a, b) => b.score - a.score).slice(0, width);
    }
    return done.sort((a, b) => b.score - a.score);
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
    const buy = us => us.reduce((s, u) => s + (owned.has(u.id) ? 0 : 1 + u.cost * 0.35 + (u.locked ? 1.5 : 0)), 0);
    const scorer = (us, ev) => {
      let progress = 0;
      for (const t of ev.traits) if (!t.active && !t.unique && t.next) progress += 0.55 * Math.pow(t.count / t.next, 2);
      return Math.min(ev.active, need) * 3 + progress * (slotsOf(us) < size ? 2.2 : 0) - buy(us) * 0.45;
    };
    const boards = beam(ix, pool, must, size, o, scorer, o.width || 300);
    const out = boards.map(b => ({
      units: b.units.map(u => u.id), active: b.ev.active, traits: b.ev.traits, emblems: b.ev.assigned,
      missing: b.units.filter(u => !owned.has(u.id)).map(u => u.id),
      gold: b.units.reduce((s, u) => s + (owned.has(u.id) ? 0 : u.cost), 0), ok: b.ev.active >= need
    }));
    out.sort((a, b) => b.ok - a.ok || (a.ok ? 0 : b.active - a.active) || a.missing.length - b.missing.length || a.gold - b.gold);
    return out.slice(0, o.limit || 8);
  }

  // 상황 판단: 체력이 낮을수록 지금 가진 기물을, 높을수록 최종 완성도를 중시한다.
  function urgency(hp) { return hp <= 25 ? 1 : hp <= 45 ? 0.7 : hp <= 65 ? 0.4 : 0.2; }

  // odds[level][cost-1] = 상점 확률(%). 주어지면 뽑기 어려운 기물을 감점한다.
  function recommend(data, o) {
    const ix = index(data), u = urgency(o.hp === undefined ? 100 : o.hp), size = o.slots || o.level;
    const stars = o.stars || {}, owned = new Set(o.owned || []), odds = o.odds && o.odds[o.level];
    const value = c => {
      let v = 1 + c.cost * 0.55;
      if (owned.has(c.id)) v += 1.2 + 2.2 * u + ((stars[c.id] || 1) - 1) * (1.6 + c.cost * 0.4);
      else {
        v -= u * (0.6 + c.cost * 0.25);
        if (odds) { const p = odds[c.cost - 1] || 0; v -= p <= 0 ? 4 : p < 5 ? 1.5 : p < 15 ? 0.6 : 0; }
      }
      return v;
    };
    const scorer = (us, ev) => {
      let s = us.reduce((a, c) => a + value(c), 0);
      for (const t of ev.traits) {
        if (t.active) s += t.unique ? 0.6 : 1.1 + t.count * 0.55 + (t.tier - 1) * 0.9;
        else if (slotsOf(us) < size && t.next) s += 0.5 * t.count / t.next;
      }
      const front = us.filter(c => c.role === 'tank').length, back = us.filter(c => c.role === 'carry').length;
      if (us.some(c => c.role)) s -= 1.5 * Math.max(0, Math.floor(us.length / 3) - front) + 1.5 * Math.max(0, Math.floor(us.length / 4) - back);
      return s;
    };
    const must = pickMust(ix, o.must, size);
    const boards = beam(ix, poolFor(data, o), must, size, o, scorer, o.width || 150);
    // 거의 같은 보드만 나열되지 않도록 2명 이상 다른 것만 고른다.
    const picked = [];
    for (const b of boards) {
      if (picked.every(p => b.units.filter(x => !p.units.includes(x)).length >= Math.min(2, size - must.length))) picked.push(b);
      if (picked.length >= (o.limit || 5)) break;
    }
    return picked.map(b => ({
      units: b.units.map(x => x.id), score: b.score,
      traits: b.ev.traits, emblems: b.ev.assigned, missing: b.units.filter(x => !owned.has(x.id)).map(x => x.id)
    }));
  }

  // 메타 덱 매칭. 겹치는 기물·아이템·상징, 도달 레벨, 체력을 합산해 0~100점으로 만든다.
  function rankDecks(data, o) {
    const ix = index(data), stars = o.stars || {}, owned = new Set(o.owned || []), hp = o.hp === undefined ? 100 : o.hp;
    const level = o.level || 5, tierPt = { S: 14, A: 10, B: 6, C: 2, X: 0 };
    const picked = new Set(o.augs || []);
    // 평균 등수가 있으면 티어 대신 쓴다(3.7등 14점, 4.5등 2점). 드문 덱(픽률 1% 미만)이나 픽률을 모르는 통계는 절반만 반영.
    const metaPt = d => {
      const t = tierPt[d.tier] || 0;
      const st = d.stats && d.stats[0];
      if (!st) return t;
      const a = Math.max(0, Math.min(14, 14 - (st.avg - 3.7) * 15));
      return st.pick >= 1 ? a : (a + t) / 2;
    };
    return data.decks.map(raw => {
      const d = deckView(data, raw);
      const have = d.board.filter(id => owned.has(id)), core = new Set(d.core.map(c => c.id));
      const w = id => (core.has(id) ? 2 : 1) * (1 + 0.25 * ((stars[id] || 1) - 1));
      const total = d.board.reduce((s, id) => s + (core.has(id) ? 2 : 1), 0);
      const unitPt = owned.size ? Math.min(1, have.reduce((s, id) => s + w(id), 0) / Math.min(total, owned.size * 1.4 + 1)) : 0;
      // 아이템은 코어가 요구하는 개수만큼만 인정. 재료로 만들 수 있으면 0.6점.
      const need = d.core.flatMap(c => c.items.map(i => ({ item: i, unit: c.id })));
      const bag = (o.items || []).slice(), parts = (o.components || []).slice(), itemHits = [], craft = [];
      for (const n of need) { const k = bag.indexOf(n.item); if (k >= 0) { bag.splice(k, 1); itemHits.push(n); n.hit = true; } }
      for (const n of need) {
        const r = !n.hit && data.items.find(i => i.id === n.item);
        if (!r) continue;
        const p = parts.slice(), a = p.indexOf(r.from[0]); if (a < 0) continue; p.splice(a, 1);
        const b = p.indexOf(r.from[1]); if (b < 0) continue; p.splice(b, 1);
        parts.length = 0; parts.push(...p); craft.push(n);
      }
      const itemMax = (o.items || []).length + Math.floor((o.components || []).length / 2);
      const itemPt = itemMax ? Math.min(1, (itemHits.length + craft.length * 0.6) / Math.min(itemMax, need.length || 1)) : 0;
      const ev = cellTraits(data, d.cells);
      const deckTraits = new Set(ev.traits.filter(t => t.active && !t.unique).map(t => t.id));
      const emb = (o.emblems || []).filter(t => deckTraits.has(t));
      let fit = 12;                                       // 레벨·체력 적합도
      const gap = d.lv - level;
      if (d.reroll) fit -= gap < 0 ? Math.min(10, -gap * 4) : 0;
      if (gap > 0) fit -= gap * (hp <= 30 ? 5 : hp <= 50 ? 3 : 1);
      if (hp <= 30 && d.lv >= 9 && level < 8) fit -= 6;
      const locked = d.board.filter(id => { const c = ix.champs.get(id); return c.locked && !owned.has(id); });
      fit -= Math.min(5, locked.length * (hp <= 40 ? 1.5 : 0.7));
      // 증강: 추천 증강과 겹치면 개당 4점(최대 8점). 증강 전용 덱은 필요한 증강이 없으면 감점한다.
      const augHits = (d.augs || []).filter(a => picked.has(a)), augOk = !!d.needAug && picked.has(d.needAug);
      const augPt = d.aug ? (augOk ? 10 : -8) : Math.min(8, augHits.length * 4);
      const score = unitPt * 44 + itemPt * 22 + Math.min(8, emb.length * 5) + metaPt(d) + fit + augPt;
      return { deck: d, score: Math.max(0, Math.min(100, Math.round(score))), have, missing: d.board.filter(id => !owned.has(id)), itemHits, craft, augHits, augOk, emblems: emb, locked, gap, traits: ev.traits };
    }).sort((a, b) => b.score - a.score);
  }

  // 새로고침 1회(5칸)에 특정 기물이 한 번 이상 나올 확률. 남들이 가져간 수는 반영하지 않는다.
  function hitChance(data, id, level, unlocked) {
    const c = data.champions.find(x => x.id === id), odds = data.odds[level], ok = new Set(unlocked || []);
    if (!c || !odds || !odds[c.cost - 1]) return 0;
    const n = data.champions.filter(x => x.cost === c.cost && (!x.locked || x.id === id || ok.has(x.id))).length;
    return 1 - Math.pow(1 - odds[c.cost - 1] / 100 / n, 5);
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
  function checkBoard(data, cells, level) {
    const ix = index(data), out = [], at = [];
    const add = (kind, text) => out.push({ kind, text });
    cells.forEach((u, i) => { const c = u && ix.champs.get(u.id); if (c) at.push({ u, c, i }); });
    if (!at.length) return out;
    const used = at.reduce((s, x) => s + (x.c.slots || 1), 0), has = id => at.find(x => x.c.id === id);
    const act = new Map(cellTraits(data, cells).traits.filter(t => t.active).map(t => [t.id, t]));
    const front = at.filter(x => ROW(x.i) < 2);
    if (used > level) add('info', `지금 ${level}레벨보다 ${used - level}칸 많아요. 완성 보드로 참고하거나 ${used - level}칸을 줄이세요.`);
    if (used < level) add('info', `${level - used}칸이 비어 있어요.`);
    if (has('Akali') && has('AkaliAP')) add('bad', '두 아칼리는 한 게임에서 함께 해금할 수 없어요.');
    const seen = new Set();
    for (const { c } of at) { if (seen.has(c.id)) add('warn', `${josa(c.name, '이', '가')} 둘이에요. 특성은 한 명으로만 세요.`); seen.add(c.id); }
    for (const { u, c } of at) for (const x of u.items || []) if (x.startsWith('E:') && c.traits.includes(x.slice(2))) add('bad', `${josa(c.name, '은', '는')} 이미 ${ix.traits.get(x.slice(2)).name}이라 그 상징을 낄 수 없어요.`);
    if (!at.some(x => x.c.role === 'tank' && ROW(x.i) === 0)) add('warn', '맨 앞줄에 탱커가 없어요.');
    for (const x of at) if (!x.c.melee && ROW(x.i) < 2) add('warn', `원거리인 ${josa(x.c.name, '이', '가')} 앞 두 줄에 있어요. 뒤로 옮기면 더 오래 삽니다.`);
    const am = has('Amumu');
    if (am) { const n = neighbors(am.i).filter(k => cells[k]); add(n.length ? 'warn' : 'info', n.length ? '아무무 옆에 아군이 있어 이모코어(방어력, 마법 저항력)가 꺼져요.' : '아무무가 떨어져 있어 이모코어가 켜져요.'); }
    if (act.has('Choreographer')) add('info', `안무가: 앞 두 줄 ${front.length}명은 보호막, 나머지 ${at.length - front.length}명은 피해 증폭을 받아요.`);
    if (!has('Vladimir') && level >= 8) add('info', front.length === 1 ? '앞 두 줄에 1명뿐이라 블라디미르 해금 조건에 맞는 배치예요.' : `블라디미르를 해금하려면 앞 두 줄에 1명만 두세요(지금 ${front.length}명).`);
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

  return { neighbors, propOf, cellTraits, autoPlace, deckView, mirror, checkBoard, teamCode, parseCode, rankDecks, hitChance, unlockProgress, slotsOf, index, evaluate, assignEmblems, solveUnlock, recommend, urgency };
});
