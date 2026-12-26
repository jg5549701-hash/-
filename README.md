# 휴식 통장

공부한 만큼 휴식이 쌓이는 타이머 (PWA).

- 앱: https://jg5549701-hash.github.io/-/
- 휴대폰에서 열고 **홈 화면에 추가**(iOS Safari: 공유 → 홈 화면에 추가 / Android Chrome: 메뉴 → 앱 설치)하면 앱처럼 실행되고 오프라인에서도 동작합니다.
- `index.html`을 수정하면 `sw.js`의 `VERSION`을 올려주세요.

---

# 🏀 벤치에서 MVP까지

2라운드 막차로 지명된 무명 신인이 벤치 끝자리에서 시작해 리그 MVP를 노리는 농구 커리어 시뮬레이션.

- 게임: https://jg5549701-hash.github.io/-/basketball/
- 매주 훈련(7개 능력치, 고강도 선택)·휴식·영상 분석·미디어 중 하나를 고르면 경기가 진행됩니다.
- 실력(OVR)과 감독 신뢰에 따라 벤치 → 로테이션 → 식스맨 → 주전 → 에이스로 출전 시간이 늘어납니다.
- 접전 상황의 마지막 공격(3점/점퍼/돌파/패스)을 직접 고르는 클러치 타임, 랜덤 이벤트, 올스타, 플레이오프, 시상식(MVP·신인왕·식스맨 등), FA·트레이드, 노쇠와 은퇴까지.
- 진행 상황은 브라우저에 자동 저장됩니다.

---

# 롤체 작전실 (시즌 19)

롤토체스 시즌 19용 덱 찾기, 배치판, 스미치 해금 계산기.

- 도구: https://jg5549701-hash.github.io/-/tft/
- **덱 찾기**: 아이템 재료, 완성 아이템, 증강, 상징, 핵심 기물(3명까지)을 고르면 맞는 메타 덱부터 이유와 함께 보여줍니다. 아무것도 고르지 않으면 티어표입니다. 즐겨찾기를 지원합니다.
- **덱 상세**: 운영 순서, 완성 배치, 추천 아이템, 레벨별 보드, 해금 조건, 추천 증강, 출처별 통계를 한 화면에 모았습니다.
- **배치판**: 육각 판에 챔피언을 끌어다 놓고 별, 아이템, 상징을 답니다. 자동 배치, 좌우 반전, 되돌리기, 저장, 배치 점검, 인게임 팀 코드 복사와 불러오기를 지원합니다.
- **스미치·해금**: 고유 특성을 뺀 활성 특성 9개를 맞추는 조합을 찾고, 해금 챔피언 조건과 배치판 기준 진행도를 보여줍니다.

### 데이터 갱신

`.github/workflows/tft-data.yml`이 매일 05:23(한국 시간)에 덱, 배치, 통계, 증강을 새로 받아 `tft/data.js`를 다시 만듭니다. 예약 실행은 `main`에 있을 때만 동작하고, 바뀐 데이터는 `main`에 바로 커밋됩니다. 덱이 30% 넘게 줄거나, 모르는 챔피언·아이템이 나오거나, 세트가 바뀌거나, 테스트가 실패하면 저장하지 않고 기존 데이터를 유지합니다.

챔피언, 특성, 해금 조건처럼 자동으로 바뀌지 않는 값은 `tft/tools/base.json`을 고칩니다. 직접 갱신하려면:

```
python3 tft/tools/fetch.py /tmp/tft && python3 tft/tools/build.py /tmp/tft
python3 tft/tests/test_build.py && node --test tft/tests/engine.test.js
```

출처: 이름과 이미지는 Riot Data Dragon, 특성은 [우리TFT](https://wooritft.com/)와 [Hex & Roll](https://www.hexandroll.com/en/guides/tft-set-19-traits/) 대조, 해금 조건과 사거리는 [TFT Ninja](https://tft.ninja/sets/19/units), 덱과 배치는 [TFT Academy](https://tftacademy.com/tierlist/comps)와 우리TFT, 레벨업 시점과 레벨별 보드는 [BROS.TFT](https://brosgg.com/meta), 통계는 [TFT Ninja](https://tft.ninja/comps). OP.GG는 이용약관에서 자동 수집을 금지해 데이터를 가져오지 않습니다.
