"""내려받은 페이지로 tft/data.js를 만든다: python3 build.py <폴더> [YYYY-MM-DD]

자동으로 바뀌는 것은 덱, 배치, 통계, 증강뿐이다. 챔피언, 특성, 해금 조건은 base.json을 손으로 고친다.
읽은 내용이 이상하면(덱 급감, 모르는 챔피언, 세트 변경) 아무것도 쓰지 않고 실패한다.
"""
import datetime, html, json, pathlib, re, sys

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent / 'data.js'
HEAD = '''// 롤체 시즌 19 데이터. tools/build.py가 만든 파일이라 직접 고치면 다음 갱신 때 사라진다. 고정 값은 tools/base.json에 있다.
// decks[].units = [챔피언id, 칸(0~27, 0=앞줄 왼쪽, -1=자동 배치), 별, [아이템 또는 "E:특성" 상징]]
// decks[].steps = [스테이지, 레벨, 리롤 여부], decks[].boards = {레벨: [챔피언id]}
(function(r,d){if(typeof module==="object"&&module.exports)module.exports=d;else r.TFTData=d})(typeof self!=="undefined"?self:this,'''


class Bad(Exception):
    """데이터를 믿을 수 없어 갱신을 멈춘다."""


def text(s):
    return re.sub(r'[<>]', '', html.unescape(re.sub(r'<[^>]+>', '', s))).strip()


def sim(a, b):
    return len(set(a) & set(b)) / max(len(set(a)), len(set(b)), 1)


class Ctx:
    def __init__(self, base):
        self.base = base
        self.C = {c['id']: c for c in base['champions']}
        self.T = {t['id']: t for t in base['traits']}
        self.items = {i['id'] for i in base['items']}
        self.by_name = {i['name']: i['id'] for i in base['items']}
        self.by_name.update({t['name'] + ' 상징': 'E:' + t['id'] for t in base['traits']})
        self.aug_names = set(base['augments'].values())
        self.unknown, self.notes = set(), []

    def unit(self, api):
        k = self.base['api'].get(api)
        if not k:
            self.unknown.add(api)
        return k

    def item(self, api):
        k = api[3:]
        if k in self.items:
            return k
        m = re.match(r'DA_(\w+?)19_Emblem', api)
        t = m and self.base['traitApi'].get(m[1], m[1])
        if t in self.T:
            return 'E:' + t
        # 유물, 찬란한 아이템, 특성 전용 아이템은 도구에서 다루지 않는다.
        if not re.match(r'DA_(Artifact_|Radiant|\w+19_)', api):
            self.unknown.add(api)
        return None

    def aug(self, api):
        n = self.base['augments'].get(api)
        if not n:
            self.notes.append('이름을 모르는 증강 ' + api)
        return n

    def count(self, units):
        n = {}
        for u in units:
            for t in (self.C[u[0]]['traits'] if u[0] in self.C else []) + [i[2:] for i in u[3] if i.startswith('E:')]:
                n[t] = n.get(t, 0) + 1
        return n

    def ids(self, units):
        return [u[0] for u in units if u[0] in self.C]


# ---------- 사이트별 읽기 ----------
def read_woori(c, s):
    out = []
    for sec in s.split('<section class="tierblock" data-t="')[1:]:
        tier = sec[0]
        for p in sec.split('<details class="deck2">')[1:]:
            head = p[:p.index('class="reps"')]
            name = text(re.search(r'<b>(.*?)</b>', p)[1])
            if '${' in head or tier not in 'SABC':     # 페이지 안의 화면 틀 코드
                continue
            tags = [text(x) for x in re.findall(r'<span>(.*?)</span>', head)]
            m = ' '.join(tags)
            cost, at = re.search(r'(\d)코 리롤', m), re.search(r'레벨 (\d) 리롤', m)
            lv = int(at[1]) if at else {'1': 5, '2': 6, '3': 7}[cost[1]] if cost else 8 if '빠른 8' in m else 9
            units, inst = [], 0
            board = p[p.index('class="hexboard'):p.index('class="dbot"')]
            for k, x in enumerate(re.split(r'<div class="hex(?= |")', board)[1:29]):
                u = re.search(r'data-tip-c="(\w+)"', x)
                if not u:
                    continue
                if u[1] == 'InfernalIdol':
                    units.append(['Idol', k, 1, []])
                elif u[1] == 'Bongos':
                    units.append([['Ukulele', 'Maracas'][min(inst, 1)], k, 1, []])
                    inst += 1
                elif u[1] not in c.C:
                    c.unknown.add(u[1])
                else:
                    names = [html.unescape(a) for a in re.findall(r'<img src="img/i/[^"]*" alt="([^"]*)"', x)]
                    units.append([u[1], k, len(re.search(r'>(★*)<', x)[1]) or 2, [c.by_name[a] for a in names if a in c.by_name]])
            core = re.findall(r'<div class="core-u">.*?data-tip-c="(\w+)".*?<span class="crole">(.*?)</span>', p, re.S)
            # 배치판에는 없지만 시너지 수에 포함된 상징을 찾는다.
            n = c.count(units)
            chips = re.findall(r'data-tip-t="(\w+)"[^>]*>.*?<b>(\d+)</b>', p[p.index('class="syn"'):p.index('class="board"')])
            spare = [t for t, k in chips if t in c.T and not c.T[t].get('byStar') for _ in range(int(k) - n.get(t, 0))]
            avg = re.search(r'\((\d+\.\w+) 평균 ([\d.]+)\)', p)
            out.append(dict(name=name, tier=tier, diff=next((t for t in tags if t in ('쉬움', '보통', '어려움')), ''), lv=lv,
                            reroll=bool(cost or at), units=units, spare=spare, carry=[k for k, r in core if '딜' in r and k in c.ids(units)][:2],
                            stats=[dict(src='topmeta (우리TFT 인용)', avg=float(avg[2]), patch=avg[1])] if avg else [], src=['우리TFT']))
    return out


def read_academy(c, s):
    guides = None
    for m in re.finditer(r'<script type="application/json"[^>]*>(.*?)</script>', s, re.S):
        try:
            b = json.loads(json.loads(m[1])['body'])
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(b, dict) and 'guides' in b:
            guides = b['guides']
    if not guides:
        raise Bad('TFT Academy: 덱 목록을 찾지 못함')
    level = {'1-Cost Reroll': 5, '2-Cost Reroll': 6, '3-Cost Reroll': 7, '4-Cost Fast 8': 8, 'Fast 9': 9}
    diff = {'EASY': '쉬움', 'MEDIUM': '보통', 'HARD': '어려움'}
    out = []
    for g in guides:
        if not g['isPublic']:
            continue
        if g['set'] != c.base['set']:
            raise Bad(f"TFT Academy: 세트가 {g['set']}로 바뀜")
        units = []
        for u in g['finalComp']:
            k = c.unit(u['apiName'])
            if not k or u['boardIndex'] is None:
                continue
            if k == 'Rakan' and any(q[0] == 'Rakan' for q in units):
                k = 'RakanClone'
            units.append([k, u['boardIndex'], max(2, u['stars']) if k in c.C else 1, [x for x in map(c.item, u['items']) if x]])
        core = sorted([u for u in units if u[0] in c.C and len(u[3]) >= 2 and c.C[u[0]]['role'] != 'tank'], key=lambda u: -len(u[3]))
        main = c.unit(g['mainChampion']['apiName']) if g.get('mainChampion') else None
        carry = [main] * (main in c.ids(units)) + [u[0] for u in core if u[0] != main]
        need = c.aug(g['mainAugment']['apiName']) if g.get('mainAugment') else None
        x = g['tier'] == 'X'
        out.append(dict(title=g['title'], tier=g['tier'], diff=diff.get(g['difficulty'], ''), lv=level.get(g['style'], 8), reroll='Reroll' in g['style'],
                        units=units, carry=carry[:2], early=[k for k in (c.unit(u['apiName']) for u in g['earlyComp']) if k in c.C],
                        augs=list(dict.fromkeys(a for a in [need, *(c.aug(a['apiName']) for a in g['augments'])] if a)),
                        **({'aug': True} if x else {}), **({'needAug': need} if x and need else {})))
    return out


def read_brosgg(c, s):
    out = []
    for b in s.split('data-meta-detail-content="true">')[1:]:
        name = re.search(r'_name [^>]*>([^<]*)<', b)
        tier = re.search(r'_tier [^>]*>([SABCD])<', b)
        if not name or not tier:
            continue
        boards = {}
        for lv, sec in re.findall(r'<h3>LV\.(\d+)</h3>(.*?)</section>', b, re.S):
            boards[int(lv)] = []
            for api, row, col, star, body in re.findall(r'<li data-unit="([^"]+)" data-row="(\d)" data-col="(\d)" data-star="(\d)">(.*?)</ul></li>', sec, re.S):
                k = c.unit(api)
                if k:
                    boards[int(lv)].append([k, int(row) * 7 + int(col), int(star), [c.by_name[i] for i in map(text, re.findall(r'<li>(.*?)</li>', body)) if i in c.by_name]])
        block = lambda h: [text(x) for x in re.findall(r'<li>(.*?)</li>', (re.search(h + r'</h3>(.*?)</ul>', b, re.S) or ['', ''])[1])]
        steps = [[m[1], int(m[3]), 1 if m[2] else 0] for m in (re.match(r'(\d-\d)\s*(\[리롤\])?.*?LV\.(\d+)', x) for x in block('레벨업 추천')) if m]
        meta = text(re.sub(r'<', ' <', b[b.index('_metaRow'):][:2500]))
        fast, at = re.search(r'FAST (\d)', meta), re.search(r'Lv (\d)', meta)
        lv = int((fast or at)[1]) if fast or at else next((l for _, l, r in steps if r), 8)
        full = name[1].strip()
        clean = re.sub(r'\s*덱$', '', re.sub(r'^\[[^\]]*\]\s*', '', text(full))).strip()
        augs = [a for a in block('추천 증강체') if a in c.aug_names]
        if boards:
            out.append(dict(name=clean, tier=tier[1].replace('D', 'C'), hero=full.startswith('[영웅 증강]'), lv=lv, reroll=not fast,
                            diff='쉬움' if 'EASY' in meta else '어려움' if 'HARD' in meta else '보통', boards=boards, steps=steps, augs=augs))
    return out


def read_ninja(c, s):
    scope = re.search(r'id="comps-scope"[^>]*>(.*?)<', s)
    patch = re.search(r'data-ssr-version="([^"]+)"', s)
    if not scope or not patch:
        raise Bad('TFT Ninja: 패치 정보를 찾지 못함')
    out = []
    for b in s.split('<div class="comp-row" id="')[1:]:
        st = {}
        for v, tip, label in re.findall(r'comp-stat-value[^"]*">([^<]*)</span><span class="comp-stat-label" data-tip="([^"]*)">([^<]*)<', b):
            st[label] = float(v.rstrip('%'))
            n = re.search(r'\(([\d.]+)([kM]?) boards\)', tip)
            if label == 'Play Rate' and n:
                st['n'] = int(float(n[1]) * {'': 1, 'k': 1e3, 'M': 1e6}[n[2]])
        units = []
        for w in re.split(r'<div class="comp-unit-wrapper', b)[1:]:
            k = c.unit(re.search(r'data-unit-tip="([^"]+)"', w)[1])
            if k:
                units.append([k, -1, 3 if 'star-3' in w else 2, [x for x in map(c.item, re.findall(r'data-item-tip="([^"]+)"', w)) if x]])
        tags = re.findall(r'class="comp-tag[^>]*>([^<]*)<', b)
        out.append(dict(title=text(re.search(r'comp-name">(.*?)</h2>', b)[1]), tier=re.search(r'comp-tier--(\w)', b)[1], units=units, reroll='Reroll' in tags,
                        stats=dict(src='TFT Ninja', scope=text(scope[1]).replace('boards', '판').replace('Diamond+', '다이아 이상'), avg=st['AVP'],
                                   top4=st['Top 4%'], win=st['Win%'], eighth=st['8th%'], pick=st['Play Rate'], n=st.get('n', 0))))
    return out, patch[1]


# ---------- 합치기 ----------
def auto_name(c, d, taken):
    """한글 이름을 모르는 새 덱: 가장 큰 특성 + 주력 챔피언."""
    n = c.count(d['units'])
    top = max((t for t in n if not c.T[t].get('unique') and n[t] >= c.T[t]['bps'][0]), key=lambda t: (sum(n[t] >= b for b in c.T[t]['bps']), n[t]), default=None)
    who = ' '.join(c.C[k]['name'].split(' (')[0] for k in d['carry'][:1])
    name = ' '.join(x for x in [c.T[top]['name'] if top else '', who, '리롤' if d['reroll'] else ''] if x)
    return next(x for x in [name] + [f'{name} {i}' for i in range(2, 99)] if x not in taken)


def pair(left, right, score, low):
    """비슷한 것부터 하나씩 짝짓는다. low 미만은 짝짓지 않는다."""
    q = sorted(((score(a, b), i, j) for i, a in enumerate(left) for j, b in enumerate(right)), key=lambda x: (-x[0], x[1], x[2]))
    li, ri = {}, set()
    for s, i, j in q:
        if s >= low and i not in li and j not in ri:
            li[i] = j
            ri.add(j)
    return li


def merge(c, woori, academy, brosgg, ninja, old, today):
    decks = woori
    names = c.base['names']
    taken = {d['name'] for d in decks}
    same = lambda a, d: sim(c.ids(a['units']), c.ids(d['units'])) if not a.get('aug') or not a.get('needAug') else 0
    got, extra = pair(academy, decks, same, .85), []
    for i, a in enumerate(academy):
        title = a.pop('title')
        if i in got:
            d = decks[got[i]]
            if a['tier'] == 'X':
                a.pop('tier')
                a.pop('aug', None)
            d.update(a, spare=[])
            d['src'].append('TFT Academy')
        else:
            a['name'] = names[title] if names.get(title) not in taken | {None} else auto_name(c, a, taken)
            taken.add(a['name'])
            extra.append(dict(stats=[], src=['TFT Academy'], **a))
    decks += extra

    bonus = lambda a, d: .1 * bool(a['carry'] and a['carry'][0] in d['carry']) + .05 * (a['reroll'] == d['reroll'])
    for n in ninja:
        n['carry'] = [u[0] for u in n['units'] if len(u[3]) >= 2 and (c.C[u[0]]['role'] != 'tank' or u[2] == 3)][:2]   # 아이템 우선순위 순서
    got, extra = pair(ninja, decks, lambda a, d: (lambda s: s + bonus(a, d) + .3 * (names.get(a['title']) == d['name']) if s >= .75 else 0)(same(a, d)), .85), []
    for i, a in enumerate(ninja):
        title, st = a.pop('title'), a.pop('stats')
        if i in got:
            d = decks[got[i]]
        else:
            d = dict(name=names[title] if names.get(title) not in taken | {None} else auto_name(c, a, taken), diff='', lv=7 if a['reroll'] else 9, stats=[], src=[], **a)
            taken.add(d['name'])
            extra.append(d)
        d['stats'].insert(0, st)
        d['src'].append('TFT Ninja')
    decks += extra

    final = lambda b: b['boards'].get(b['lv'] if b['lv'] > 7 else 8) or b['boards'][max(b['boards'])]
    for b in brosgg:
        items = sorted((u for u in final(b) if c.C[u[0]]['role'] != 'tank'), key=lambda u: (-len(u[3]), -u[2]))
        b['carry'] = [u[0] for u in items if len(u[3]) >= 2][:2] or [u[0] for u in items[:1]]
    def fit(b, d):
        if b['hero'] != bool(d.get('needAug')):
            return 0
        s = max(sim([u[0] for u in x], c.ids(d['units'])) for x in b['boards'].values())
        return s + bonus(b, d) if s >= .7 else 0
    got, extra = pair(brosgg, decks, fit, .75), []
    for i, b in enumerate(brosgg):
        if i in got:
            d = decks[got[i]]
        else:
            nm = b['name'] if b['name'] not in taken else b['name'] + ' (brosgg)'
            taken.add(nm)
            d = dict(name=nm, tier='X' if b['hero'] else b['tier'], diff=b['diff'], lv=b['lv'], reroll=b['reroll'],
                     units=[[k, at, max(2, s), i] for k, at, s, i in final(b)], carry=b['carry'], stats=[], src=[], **({'aug': True} if b['hero'] else {}))
            extra.append(d)
        d['src'].append('brosgg')
        d['steps'] = b['steps']
        d['boards'] = {str(l): [u[0] for u in x] for l, x in sorted(b['boards'].items())}
        d['augs'] = list(dict.fromkeys(d.get('augs', []) + b['augs']))
    decks += extra

    before = {d['name']: d for d in old.get('decks', [])}
    for d in decks:
        d['emblems'] = [i[2:] for u in d['units'] for i in u[3] if i.startswith('E:')] + d.get('spare', [])
        if not d['stats']:
            d.pop('stats')
        else:
            # 최근 일주일 변화를 보려고 이전 값을 남긴다. 기준은 7일마다 새로 잡는다.
            s, o = d['stats'][0], before.get(d['name'], {}).get('stats')
            o = o[0] if isinstance(o, list) and o else None
            if o and o['src'] == s['src'] and old['patch'] == c.patch:
                p = o.get('prev')
                days = (datetime.date.fromisoformat(today) - datetime.date.fromisoformat(p['date'])).days if p else 99
                if days <= 7:
                    s['prev'] = p
                elif old['updated'] != today:
                    s['prev'] = dict(avg=o['avg'], date=old['updated'])
        for k in ('emblems', 'reroll', 'diff', 'augs', 'early', 'steps'):
            if not d.get(k):
                d.pop(k, None)
    order = ('name', 'tier', 'diff', 'lv', 'reroll', 'units', 'carry', 'emblems', 'early', 'boards', 'steps', 'aug', 'needAug', 'augs', 'stats', 'src')
    return [{k: d[k] for k in order if k in d} for d in decks]


def check(c, decks, sources, old):
    """믿을 수 없는 결과면 멈춘다."""
    for name, (rows, low) in sources.items():
        if len(rows) < low:
            raise Bad(f'{name}: 덱이 {len(rows)}개뿐(최소 {low}개). 페이지 구조가 바뀌었을 수 있음')
    if c.unknown:
        raise Bad('모르는 챔피언·아이템: ' + ', '.join(sorted(c.unknown)[:10]))
    was = len(old.get('decks', []))
    if len(decks) < was * .7:
        raise Bad(f'덱이 {was}개에서 {len(decks)}개로 급감')
    for d in decks:
        at = [u[1] for u in d['units'] if u[1] >= 0]
        if len(at) != len(set(at)) or any(i > 27 for i in at) or not d['carry'] or len(c.ids(d['units'])) < 5:
            raise Bad('덱 형식 오류: ' + d['name'])


def load_old():
    if not OUT.exists():
        return {}
    s = OUT.read_text(encoding='utf8')
    return json.loads(s[s.index(':this,') + 6:s.rindex(');')])


def dump(D):
    def val(v):
        return '[\n ' + ',\n '.join(json.dumps(e, ensure_ascii=False, separators=(',', ':')) for e in v) + '\n]' if isinstance(v, list) else json.dumps(v, ensure_ascii=False)
    return HEAD + '{\n' + ',\n'.join(json.dumps(k) + ':' + val(v) for k, v in D.items()) + '\n});\n'


def main(folder, today):
    base = json.loads((HERE / 'base.json').read_text(encoding='utf8'))
    page = lambda n: (pathlib.Path(folder) / n).read_text(encoding='utf8')
    c, old = Ctx(base), load_old()
    woori, academy, brosgg = read_woori(c, page('wooritft.html')), read_academy(c, page('tftacademy.html')), read_brosgg(c, page('brosgg.html'))
    ninja, c.patch = read_ninja(c, page('tftninja.html'))
    if not re.match(rf"{base['set']}\.\d", c.patch):
        raise Bad('패치 번호가 이상함: ' + c.patch)
    sources = {'우리TFT': (woori[:], 20), 'TFT Academy': (academy[:], 25), 'brosgg': (brosgg[:], 25), 'TFT Ninja': (ninja[:], 10)}
    decks = merge(c, woori, academy, brosgg, ninja, old, today)
    check(c, decks, sources, old)
    D = dict(patch=c.patch, updated=today, **{k: base[k] for k in ('champions', 'traits', 'items', 'components', 'emblems', 'unlocks')},
             decks=decks, augments=sorted({a for d in decks for a in d.get('augs', []) + [d.get('needAug')] if a}), odds=base['odds'], props=base['props'])
    OUT.write_text(dump(D), encoding='utf8')
    print(c.patch, {k: len(v[0]) for k, v in sources.items()}, '->', len(decks), '덱, 증강', len(D['augments']))
    for n in sorted(set(c.notes)):
        print(' ', n)


if __name__ == '__main__':
    try:
        main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).date().isoformat())
    except (Bad, KeyError, ValueError, TypeError, IndexError, AttributeError) as e:
        sys.exit(f'갱신 중단: {type(e).__name__}: {e}')
