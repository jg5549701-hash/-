"""덱 출처 페이지를 내려받는다: python3 fetch.py <저장 폴더>

사이트마다 하루 한 번, 한 페이지만 읽는다. 네 곳 모두 robots.txt에서 허용하는 공개 페이지다.
OP.GG는 이용약관에서 자동 수집을 금지하므로 넣지 않는다.
"""
import pathlib, sys, time, urllib.request

PAGES = {
    'tftacademy.html': 'https://tftacademy.com/tierlist/comps',
    'wooritft.html': 'https://wooritft.com/decks/',
    'brosgg.html': 'https://brosgg.com/meta',
    'tftninja.html': 'https://tft.ninja/comps',
}


def get(url, tries=3):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (compatible; tft-deck-data/1.0)'})
    for i in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.read()
        except OSError as e:
            if i == tries - 1:
                sys.exit(f'{url}: {e}')
            time.sleep(5 * (i + 1))


if __name__ == '__main__':
    out = pathlib.Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    for name, url in PAGES.items():
        body = get(url)
        (out / name).write_bytes(body)
        print(name, len(body))
