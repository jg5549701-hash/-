"""수집 스크립트의 안전장치 점검: python3 tft/tests/test_build.py"""
import json, pathlib, sys, unittest

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / 'tools'))
import build as b

BASE = json.loads((b.HERE / 'base.json').read_text(encoding='utf8'))


def deck(name, ids, **k):
    return dict(name=name, tier='A', diff='', lv=8, reroll=False, units=[[c, i, 2, []] for i, c in enumerate(ids)], carry=ids[:1], stats=[], src=['우리TFT'], **k)


IDS = ['Jhin', 'Mel', 'Vladimir', 'Thresh', 'Galio', 'KSante', 'Lucian', 'Nasus']


class Guards(unittest.TestCase):
    def setUp(self):
        self.c = b.Ctx(BASE)
        self.c.patch = '19.2b'
        self.ok = {'우리TFT': ([1] * 30, 20)}

    def test_passes_good_data(self):
        b.check(self.c, [deck(f'덱{i}', IDS) for i in range(10)], self.ok, {'decks': [0] * 10})

    def test_stops_on_deck_drop(self):
        with self.assertRaisesRegex(b.Bad, '급감'):
            b.check(self.c, [deck('덱', IDS)], self.ok, {'decks': [0] * 10})

    def test_stops_on_broken_source(self):
        with self.assertRaisesRegex(b.Bad, '최소'):
            b.check(self.c, [], {'brosgg': ([], 25)}, {})

    def test_stops_on_unknown_unit_and_item(self):
        self.c.unit('DA_Newbie20')
        self.c.item('DA_BrandNewItem')
        self.assertIsNone(self.c.item('DA_Artifact_Anything'))   # 유물은 원래 다루지 않으므로 무시
        with self.assertRaisesRegex(b.Bad, 'DA_BrandNewItem, DA_Newbie20'):
            b.check(self.c, [], {}, {})

    def test_stops_on_new_set(self):
        g = dict(isPublic=True, set=20)
        page = '<script type="application/json" x>' + json.dumps({'body': json.dumps({'guides': [g]})}) + '</script>'
        with self.assertRaisesRegex(b.Bad, '세트가 20'):
            b.read_academy(self.c, page)

    def test_stops_on_changed_markup(self):
        for f in (b.read_academy, b.read_ninja):
            with self.assertRaises(b.Bad):
                f(self.c, '<html></html>')

    def test_prev_average_is_kept_for_a_week(self):
        def run(avg, old, today):
            n = dict(title='x', tier='A', units=[[c, -1, 2, []] for c in IDS], reroll=False, stats=dict(src='TFT Ninja', avg=avg, pick=5))
            return dict(patch='19.2b', updated=today, decks=b.merge(self.c, [deck('덱', IDS)], [], [], [n], old, today))
        st = lambda D: D['decks'][0]['stats'][0]
        d1 = run(4.4, {}, '2026-12-01')
        d2 = run(4.3, d1, '2026-12-02')
        d3 = run(4.2, d2, '2026-12-08')
        d4 = run(4.1, d3, '2026-12-09')
        self.assertNotIn('prev', st(d1))
        self.assertEqual(st(d3)['prev'], {'avg': 4.4, 'date': '2026-12-01'})
        self.assertEqual(st(d4)['prev'], {'avg': 4.2, 'date': '2026-12-08'})

    def test_text_drops_markup(self):
        self.assertEqual(b.text('a&lt;/script&gt;<b>c</b>'), 'a/scriptc')


if __name__ == '__main__':
    unittest.main()
