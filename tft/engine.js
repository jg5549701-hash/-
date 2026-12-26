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
    const level = o.level || 5, tierPt = { S: 14, A: 10, B: 6, C: 2 };
    return data.decks.map(d => {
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
      const ev = evaluate(ix, d.board.map(id => ix.champs.get(id)), d.emblems);
      const deckTraits = new Set(ev.traits.filter(t => t.active && !t.unique).map(t => t.id));
      const emb = (o.emblems || []).filter(t => deckTraits.has(t));
      let fit = 12;                                       // 레벨·체력 적합도
      const gap = d.lv - level;
      if (d.reroll) fit -= gap < 0 ? Math.min(10, -gap * 4) : 0;
      if (gap > 0) fit -= gap * (hp <= 30 ? 5 : hp <= 50 ? 3 : 1);
      if (hp <= 30 && d.lv >= 9 && level < 8) fit -= 6;
      const locked = d.board.filter(id => { const c = ix.champs.get(id); return c.locked && !owned.has(id); });
      fit -= Math.min(5, locked.length * (hp <= 40 ? 1.5 : 0.7));
      const score = unitPt * 44 + itemPt * 22 + Math.min(8, emb.length * 5) + (tierPt[d.tier] || 0) + fit;
      return { deck: d, score: Math.max(0, Math.min(100, Math.round(score))), have, missing: d.board.filter(id => !owned.has(id)), itemHits, craft, emblems: emb, locked, gap, traits: ev.traits };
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

  return { rankDecks, hitChance, unlockProgress, slotsOf, index, evaluate, assignEmblems, solveUnlock, recommend, urgency };
});
