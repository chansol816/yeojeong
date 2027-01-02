/* 여정 v2 — TourAPI (KorService2) 프록시
 * - 외부 패키지 없이 Vercel Node 서버리스에서 동작 (global fetch 사용)
 * - 환경변수: TOUR_API_KEY (일반 인증키 Decoding)
 *
 * 실측 검증 (KorService2, 2027-01):
 *   - searchKeyword2: 키워드로 장소/지역 검색, arrange=O(제목순) / arrange=Q(수정일순) 확인
 *   - locationBasedList2: mapX/mapY/radius/contentTypeId 조회, arrange=Q=수정일순(최신 수정 우선)
 *   - 카페 분류: cat1/cat2/cat3 파라미터는 KorService2에서 동작하지 않음(결과 0)
 *     → lclsSystm2=FD05 (카페/찻집: FD050100 카페, FD050200 찻집, FD050300 기타음료점) 로 필터
 *     (실측 2027-01-02: 성수동 반경 2.5km 52건. lclsSystm코드표에서 FD05=카페/찻집 확인)
 *   - contentTypeId=39(음식점) 응답에는 카페(FD05xx)·제과(FD030100)도 섞여 들어오므로,
 *     응답 항목의 lclsSystm3 코드 + 상호명 키워드로 카페를 판별해 cafe 버킷으로 옮긴다 (맛집에 카페 노출 방지)
 *   - arrange 에는 '인기순' 정렬이 없음 → 대표이미지 보유 + 최근 수정(arrange=Q) 기준으로 정렬
 *   - TourAPI 에는 진짜 '인기 점수' 필드가 없어, 이미지 유무·최신 수정일·중심 거리로 인기 프록시 점수 계산
 *   - detailInfo2(반복정보): 유형 39(음식점/카페)는 실측 0건 → 호출하지 않음.
 *     유형 12/14/15는 infoname/infotext(입장료·주차요금·행사내용 등), 유형 32(숙박)는 객실별 요금·기준인원이 온다.
 *
 * 응답 (신규):
 *   { ok, items:[{id,n,addr,img,lat,lng,cat,mapUrl}], source:'tourapi'|'fallback', message?,
 *     region, center:{lat,lng}|null, counts:{spot,food,cafe,play}, total }
 * 호환:
 *   - ?q=&cat=all|spot|food|cafe|play (신규)
 *   - ?city=&spot=&type=12|39 (구버전 호출) → 예전처럼 배열 [{n,img}, ...] 반환
 * 상세:
 *   - ?mode=detail&contentId=&contentTypeId= → { ok, common:{...}, images:[...], details:[{key,label,value}], extraInfo:[{label,value}] }
 *     (detailCommon2 + detailIntro2 + detailImage2 + detailInfo2(39 제외), KorService2 실측 파라미터 기준)
 */
const BASE = 'https://apis.data.go.kr/B551011/KorService2/';
const CATS = ['spot', 'food', 'cafe', 'play'];
const TIMEOUT_MS = 11000;

/* 카테고리별 조회 스펙 (contentTypeId: 12 명소, 39 맛집, 14/28/15 문화·레포츠·축제) */
const SPEC = {
  spot: [{ cat: 'spot', p: { contentTypeId: '12', numOfRows: 24 } }],
  /* 39에는 카페가 섞여 오므로, 카페를 걷어내고도 맛집이 남도록 넉넉히 요청 */
  food: [{ cat: 'food', p: { contentTypeId: '39', numOfRows: 50 } }],
  cafe: [{ cat: 'cafe', p: { lclsSystm2: 'FD05', numOfRows: 24 } }],
  play: [
    { cat: 'play', p: { contentTypeId: '14', numOfRows: 14 } },
    { cat: 'play', p: { contentTypeId: '28', numOfRows: 8 } },
    { cat: 'play', p: { contentTypeId: '15', numOfRows: 8 } },
  ],
};
const ALL_SPEC = [
  { cat: 'spot', p: { contentTypeId: '12', numOfRows: 18 } },
  { cat: 'food', p: { contentTypeId: '39', numOfRows: 32 } },
  { cat: 'cafe', p: { lclsSystm2: 'FD05', numOfRows: 18 } },
  { cat: 'play', p: { contentTypeId: '14', numOfRows: 10 } },
  { cat: 'play', p: { contentTypeId: '28', numOfRows: 6 } },
  { cat: 'play', p: { contentTypeId: '15', numOfRows: 6 } },
];
const LIMIT = { all: { spot: 14, food: 14, cafe: 10, play: 10 }, one: 30 };

/* 관광정보 서버가 응답하지 않을 때 보여줄 최소 내장 목록 (좌표는 대략값) */
const FALLBACK = {
  성수동: [
    ['서울숲', '서울특별시 성동구 뚝섬로 273', 37.5444, 127.0374, 'spot'],
    ['성수연방', '서울특별시 성동구 성수이로14길 14', 37.5416, 127.0568, 'spot'],
    ['대림창고 갤러리', '서울특별시 성동구 성수이로 78', 37.5416, 127.0566, 'spot'],
    ['뚝섬한강공원', '서울특별시 광진구 강변북로 227', 37.5304, 127.0667, 'spot'],
    ['성수동 카페거리', '서울특별시 성동구 성수동2가', 37.5432, 127.0566, 'cafe'],
    ['어니언 성수', '서울특별시 성동구 아차산로9길 8', 37.5445, 127.056, 'cafe'],
    ['성수동 수제화거리', '서울특별시 성동구 성수동2가', 37.5444, 127.0572, 'spot'],
    ['성수 낙낙', '서울특별시 성동구 아차산로17길 48', 37.5464, 127.0659, 'play'],
  ],
  연남동: [
    ['연남동 공방거리', '서울특별시 마포구 성미산로28길 18', 37.5622, 126.9236, 'spot'],
    ['경의선숲길', '서울특별시 마포구 연남동', 37.5607, 126.925, 'spot'],
    ['연남동끝자락길', '서울특별시 마포구 성미산로17길', 37.566, 126.917, 'spot'],
    ['홍대입구', '서울특별시 마포구 양화로 160', 37.5573, 126.9245, 'play'],
    ['연남동 카페거리', '서울특별시 마포구 동교로', 37.5615, 126.9235, 'cafe'],
  ],
  한남동: [
    ['한남동 카페거리', '서울특별시 용산구 이태원로', 37.533, 127.006, 'cafe'],
    ['리움미술관', '서울특별시 용산구 이태원로55길 60-16', 37.5385, 127.004, 'play'],
    ['한강진 한남공원', '서울특별시 용산구 한남동', 37.5345, 127.0075, 'spot'],
    ['블루스퀘어', '서울특별시 용산구 한남동 294', 37.5395, 127.0015, 'play'],
  ],
  강릉: [
    ['경포해변', '강원특별자치도 강릉시 창해로 514', 37.8058, 128.909, 'spot'],
    ['안목커피거리', '강원특별자치도 강릉시 주문진읍 해안로 1609', 37.7715, 128.947, 'cafe'],
    ['오죽헌', '강원특별자치도 강릉시 율곡로3139번길 24', 37.7795, 128.8794, 'spot'],
    ['강릉중앙시장', '강원특별자치도 강릉시 금성로 21', 37.7522, 128.8999, 'food'],
    ['초당순두부마을', '강원특별자치도 강릉시 초당동', 37.7896, 128.913, 'food'],
    ['정동진', '강원특별자치도 강릉시 강동면 정동진리', 37.6912, 129.0315, 'spot'],
    ['하슬라아트월드', '강원특별자치도 강릉시 난설헌로 144', 37.7916, 128.9087, 'play'],
    ['주문진', '강원특별자치도 강릉시 주문진읍', 37.89, 128.828, 'spot'],
  ],
  해운대: [
    ['해운대해수욕장', '부산광역시 해운대구 우동', 35.1587, 129.1604, 'spot'],
    ['동백섬', '부산광역시 해운대구 우동 710', 35.153, 129.1534, 'spot'],
    ['달맞이길', '부산광역시 해운대구 달맞이길', 35.1583, 129.171, 'spot'],
    ['해리단길', '부산광역시 해운대구 우동', 35.1635, 129.1696, 'food'],
    ['광안리해변', '부산광역시 수영구 광안해변로 219', 35.1531, 129.1187, 'spot'],
    ['해운대시장', '부산광역시 해운대구 구남로 9', 35.1626, 129.163, 'food'],
    ['청사포', '부산광역시 해운대구 중동', 35.1598, 129.1877, 'spot'],
  ],
  애월: [
    ['한담해변', '제주특별자치도 제주시 애월읍 한담로', 33.463, 126.317, 'spot'],
    ['애월해안도로', '제주특별자치도 제주시 애월읍 애월해안로', 33.463, 126.325, 'spot'],
    ['곽지해수욕장', '제주특별자치도 제주시 애월읍 곽지리', 33.451, 126.306, 'spot'],
    ['애월 카페거리', '제주특별자치도 제주시 애월읍 애월해안로', 33.4635, 126.33, 'cafe'],
    ['더럭분교', '제주특별자치도 제주시 애월읍', 33.471, 126.348, 'play'],
  ],
  제주: [
    ['성산일출봉', '제주특별자치도 서귀포시 성산읍 일출로 284-12', 33.4589, 126.9422, 'spot'],
    ['협재해변', '제주특별자치도 제주시 한림읍 한림로 329-10', 33.3944, 126.2397, 'spot'],
    ['비자림', '제주특별자치도 제주시 구좌읍 비자숲길 55', 33.483, 126.813, 'spot'],
    ['동문시장', '제주특별자치도 제주시 관덕로14길 20', 33.5122, 126.5297, 'food'],
    ['한라산', '제주특별자치도 제주시 1100로 2070-61', 33.3617, 126.5292, 'spot'],
    ['우도', '제주특별자치도 제주시 우도면', 33.503, 126.95, 'spot'],
    ['카멜리아힐', '제주특별자치도 서귀포시 안덕면 병악로 166', 33.2888, 126.368, 'play'],
  ],
  경주: [
    ['불국사', '경상북도 경주시 불국로 385', 35.79, 129.332, 'spot'],
    ['첨성대', '경상북도 경주시 인왕동 839-1', 35.8347, 129.2188, 'spot'],
    ['동궁과월지', '경상북도 경주시 원화로 102', 35.834, 129.226, 'spot'],
    ['황리단길', '경상북도 경주시 포석로', 35.837, 129.212, 'food'],
    ['대릉원', '경상북도 경주시 계림로 65', 35.836, 129.2135, 'spot'],
    ['국립경주박물관', '경상북도 경주시 일정로 186', 35.829, 129.227, 'play'],
  ],
  여수: [
    ['오동도', '전라남도 여수시 수정동', 34.742, 127.752, 'spot'],
    ['여수해상케이블카', '전라남도 여수시 돌산로 3600-1', 34.739, 127.745, 'play'],
    ['낭만포차거리', '전라남도 여수시 종화동', 34.739, 127.748, 'food'],
    ['향일암', '전라남도 여수시 돌산읍 향일암로 60', 34.699, 127.789, 'spot'],
    ['이순신광장', '전라남도 여수시 중앙로 74', 34.738, 127.745, 'spot'],
    ['아르떼뮤지엄 여수', '전라남도 여수시 웅천로 82', 34.758, 127.746, 'play'],
  ],
  전주: [
    ['전주한옥마을', '전북특별자치도 전주시 기린대로 99', 35.814, 127.152, 'spot'],
    ['경기전', '전북특별자치도 전주시 태조로 44', 35.814, 127.149, 'spot'],
    ['남부시장', '전북특별자치도 전주시 풍패지관2길 13', 35.815, 127.147, 'food'],
    ['오목대', '전북특별자치도 전주시 기린대로 55', 35.817, 127.155, 'spot'],
    ['전동성당', '전북특별자치도 전주시 은행로 30', 35.814, 127.15, 'spot'],
    ['자만벽화마을', '전북특별자치도 전주시 자만동', 35.81, 127.158, 'spot'],
  ],
  속초: [
    ['영금정', '강원특별자치도 속초시 영금정로', 38.204, 128.6, 'spot'],
    ['아바이마을', '강원특별자치도 속초시 청호로 122', 38.206, 128.596, 'food'],
    ['속초관광수산시장', '강원특별자치도 속초시 중앙로 147', 38.204, 128.592, 'food'],
    ['속초해변', '강원특별자치도 속초시 해오름로 190', 38.19, 128.6, 'spot'],
    ['설악산 케이블카', '강원특별자치도 속초시 설악산로 1085', 38.173, 128.464, 'play'],
    ['청초호', '강원특별자치도 속초시 청초호반로', 38.2, 128.59, 'spot'],
  ],
};

function mapUrl(name, lat, lng) {
  return 'https://map.kakao.com/link/map/' + encodeURIComponent(String(name).replace(/[,/]/g, ' ')) + ',' + lat + ',' + lng;
}

function callTour(op, params) {
  const key = process.env.TOUR_API_KEY;
  if (!key) return Promise.reject(new Error('TOUR_API_KEY missing'));
  const p = new URLSearchParams({ serviceKey: key, MobileOS: 'ETC', MobileApp: 'yeojeong', _type: 'json', ...params });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  return fetch(BASE + op + '?' + p.toString(), { signal: ctrl.signal, headers: { 'User-Agent': 'yeojeong-tour-proxy' } })
    .then(r => {
      if (!r.ok) throw new Error('TourAPI HTTP ' + r.status);
      return r.json();
    })
    .then(j => {
      const h = j && j.response && j.response.header;
      if (h && h.resultCode && h.resultCode !== '0000') throw new Error('TourAPI ' + h.resultCode + ' ' + (h.resultMsg || ''));
      const body = (j && j.response && j.response.body) || {};
      let it = body.items;
      let items = [];
      if (Array.isArray(it)) items = it;
      else if (it && typeof it === 'object' && it.item) items = Array.isArray(it.item) ? it.item : [it.item];
      return { items, total: Number(body.totalCount || 0) };
    })
    .finally(() => clearTimeout(timer));
}

const median = a => {
  const s = a.slice().sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/* 구·시·동 이름 → 중심 좌표 + 반경 결정 */
const RADIUS_RULES = [['동', 2500], ['가', 2500], ['읍', 3500], ['면', 3500], ['구', 6000], ['시', 12000]];

async function resolveCenter(q) {
  const tokens = q.split(/\s+/).filter(Boolean);
  const tries = [q, ...tokens.slice().reverse().filter(t => t !== q)];
  const seen = new Set();
  for (const kw of tries) {
    if (seen.has(kw)) continue;
    seen.add(kw);
    let items = [];
    try {
      items = (await callTour('searchKeyword2', { keyword: kw, numOfRows: 10 })).items;
    } catch (e) {
      if (/TOUR_API_KEY missing/.test(e.message)) throw e;
      continue;
    }
    let hits = items.filter(x => x && x.title && x.mapx && x.mapy && +x.mapx && +x.mapy);
    if (!hits.length) continue;
    const strict = hits.filter(x => tokens.every(t => (x.addr1 || '').includes(t) || (x.title || '').includes(t)));
    if (strict.length) hits = strict;
    const top = hits.slice(0, 5);
    const lat = median(top.map(x => +x.mapy));
    const lng = median(top.map(x => +x.mapx));
    const addr = top[0].addr1 || '';
    let anchor = kw.split(/\s+/).pop();
    const inAddr = tokens.filter(t => addr.includes(t));
    if (inAddr.length) anchor = inAddr[inAddr.length - 1];
    let radius = 6000;
    for (const [suf, r] of RADIUS_RULES) {
      if (anchor.endsWith(suf) || addr.includes(anchor + suf)) { radius = r; break; }
    }
    return { lat: +lat.toFixed(6), lng: +lng.toFixed(6), radius, anchor, matched: kw, sample: addr, texts: top.map(x => String(x.addr1 || '') + ' ' + String(x.title || '').replace(/<[^>]*>/g, '')), areaKey: anchor.replace(/(동|가|읍|면|구|시)$/, '') || anchor };
  }
  return null;
}

function norm(x, cat) {
  if (!x || !x.title) return null;
  const lat = +x.mapy, lng = +x.mapx;
  if (!isFinite(lat) || !isFinite(lng) || !lat || !lng) return null;
  const title = String(x.title).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  let img = String(x.firstimage || '').replace(/^http:\/\//, 'https://');
  if (!/^https:\/\//.test(img)) img = '';
  const addr = [x.addr1, x.addr2].map(s => String(s || '').trim()).filter(Boolean).join(' ');
  return {
    id: String(x.contentid || title),
    n: title,
    addr,
    img,
    lat,
    lng,
    cat,
    ctid: String(x.contenttypeid || ''),
    mapUrl: mapUrl(title, lat, lng),
    _mod: String(x.modifiedtime || ''),
    _dist: +x.dist || 0,
    _hit: false,
    _lcls: String(x.lclsSystm3 || ''),
    _cat3: String(x.cat3 || ''),
  };
}

/* 카페 판별 (2027-01-02 실측)
 *  - lclsSystm2 FD05 = 카페/찻집 계열 (FD050100 카페, FD050200 찻집, FD050300 기타음료점)
 *  - cat3 A05020900 = 카페/전통찻집 (구 분류)
 *  - lclsSystm3 FD030100 = 제과(베이커리) → 카페·간식으로 분류
 *  - 상호명 키워드: '커피콩 갈비'처럼 음식점 이름에 우연히 들어간 경우를 빼기 위해 음식 키워드 가드 */
const CAFE_LCLS2 = /^FD05/;
const BAKERY_LCLS3 = 'FD030100';
const CAFE_NAME_RE = /(카페|caf[eé](?![a-z])|커피|coffee|로스터리|로스터스|로스터|roastery|roasters?|에스프레소|espresso|바리스타|barista|티하우스|티룸|찻집|찻방|말차|젤라또|gelato|마카롱|macaron|도넛|donut|크로플|croffle|와플|waffle|빙수|베이커리|bakery|베이킹|빵집|제과|블랑제리|boulangerie|파티세리|patisserie|케이크|cake|디저트|dessert|브런치|brunch)/i;
const CAFE_STRONG_RE = /(카페|caf[eé](?![a-z])|베이커리|bakery|로스터|디저트|dessert|케이크|에스프레소|espresso)/i;
const FOOD_NAME_RE = /(갈비|숯불|구이|삼겹|족발|보쌈|횟집|국밥|냉면|닭갈비|감자탕|곱창|대창|막창|매운탕|초밥|스시|라멘|우동|파스타|스테이크|쌈밥|한정식|분식|떡볶이|김밥|치킨|호프|포차|주점|꼼장어|장어|복국|추어탕|옹심이|칼국수|물회|식당|뷔페)/;
function isCafeItem(p) {
  const l = p._lcls || '';
  if (CAFE_LCLS2.test(l) || p._cat3 === 'A05020900' || l === BAKERY_LCLS3) return true;
  const t = p.n || '';
  if (!CAFE_NAME_RE.test(t)) return false;
  if (FOOD_NAME_RE.test(t) && !CAFE_STRONG_RE.test(t)) return false;
  return true;
}

/* 인기 프록시 점수: 검색 지역 주소 우선 → 대표이미지 보유 → 최근 수정(arrange=Q) → 중심에서 가까운 순 */
function rank(a, b) {
  if (a._hit !== b._hit) return a._hit ? -1 : 1;
  if (!!b.img !== !!a.img) return b.img ? 1 : -1;
  if (a._mod !== b._mod) return a._mod < b._mod ? 1 : -1;
  return a._dist - b._dist;
}

function finish(list) {
  return list.map(({ _mod, _dist, _hit, _name, _lcls, _cat3, ...p }) => p);
}
function distM(lat1, lng1, lat2, lng2) {
  const R = 6371000, t = x => x * Math.PI / 180;
  const dLa = t(lat2 - lat1), dLo = t(lng2 - lng1);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(t(lat1)) * Math.cos(t(lat2)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

async function searchByQuery(q, cat) {
  const center = await resolveCenter(q);
  if (!center) return { center: null, items: [], counts: { spot: 0, food: 0, cafe: 0, play: 0 }, total: 0 };
  const spec = cat === 'all' ? ALL_SPEC : SPEC[cat];
  const results = await Promise.all(spec.map(s =>
    callTour('locationBasedList2', {
      mapX: center.lng, mapY: center.lat, radius: center.radius, arrange: 'Q', ...s.p,
    }).then(r => ({ cat: s.cat, items: r.items })).catch(() => ({ cat: s.cat, items: null }))
  ));
  if (results.every(r => r.items === null)) throw new Error('TourAPI locationBasedList2 failed');
  const seenId = new Set(), seenName = new Set();
  const byCat = { spot: [], food: [], cafe: [], play: [] };
  const areaKey = center.areaKey || '';
  /* 같은 장소가 여러 조회에 걸리면 카페(cafe) → 명소 → 맛집 → 놀거리 순으로 먼저 잡는다.
   * (맛집 조회(contentTypeId=39)에 섞여 온 카페는 절대 맛집으로 남지 않게) */
  const PRIO = { cafe: 0, spot: 1, food: 2, play: 3 };
  const ordered = results.slice().sort((a, b) => (PRIO[a.cat] !== undefined ? PRIO[a.cat] : 9) - (PRIO[b.cat] !== undefined ? PRIO[b.cat] : 9));
  for (const r of ordered) {
    if (!r.items) continue;
    for (const raw of r.items) {
      const p = norm(raw, r.cat);
      if (!p) continue;
      const key = p.n.replace(/\s+/g, '');
      if (seenId.has(p.id) || seenName.has(key)) continue;
      seenId.add(p.id); seenName.add(key);
      /* 맛집(contentTypeId=39) 결과에 섞여 들어온 카페·베이커리는 카페로 옮긴다 */
      let bucket = r.cat;
      if (bucket === 'food' && isCafeItem(p)) bucket = 'cafe';
      p.cat = bucket;
      p._hit = !!areaKey && ((p.addr + ' ' + p.n).replace(/\s+/g, '').includes(areaKey));
      byCat[bucket].push(p);
    }
  }
  const counts = { spot: 0, food: 0, cafe: 0, play: 0 };
  for (const k of CATS) {
    byCat[k].sort(rank);
    const lim = cat === 'all' ? LIMIT.all[k] : LIMIT.one;
    byCat[k] = byCat[k].slice(0, lim);
    if (cat === 'all' || cat === k) counts[k] = byCat[k].length;
  }
  let items;
  if (cat !== 'all') items = byCat[cat];
  else {
    items = [];
    const max = Math.max(...CATS.map(k => byCat[k].length));
    for (let i = 0; i < max; i++) for (const k of CATS) if (byCat[k][i]) items.push(byCat[k][i]);
  }
  return { center: { lat: center.lat, lng: center.lng }, anchor: center.anchor, radius: center.radius, items: finish(items), counts, total: items.length };

}

function fallbackFor(q, cat) {
  const normQ = q.replace(/\s+/g, ' ').trim();
  let key = Object.keys(FALLBACK).find(k => normQ === k || normQ.split(' ').includes(k) || normQ.includes(k));
  const rows = key ? FALLBACK[key] : [];
  const items = rows.map(([n, addr, lat, lng, c], i) => ({
    id: 'fb-' + (key || 'x') + '-' + i, n, addr, img: '', lat, lng, cat: c, mapUrl: mapUrl(n, lat, lng),
  })).filter(p => cat === 'all' || p.cat === cat);
  const counts = { spot: 0, food: 0, cafe: 0, play: 0 };
  items.forEach(p => { counts[p.cat]++; });
  return { ok: true, items, source: 'fallback', message: '관광정보 서버와 연결이 원활하지 않아 기본 추천 목록을 보여드려요.', region: normQ, center: items[0] ? { lat: items[0].lat, lng: items[0].lng } : null, counts, total: items.length };
}

function send(res, status, payload, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cache) res.setHeader('Cache-Control', cache);
  else res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

/* 구버전 ?city=&spot=&type= 호환 (배열 반환) */
async function legacy(req, res) {
  const { city = '', spot = '', type = '12' } = req.query || {};
  if (!process.env.TOUR_API_KEY) return send(res, 503, [], 'no-store');
  if (!city || !spot || city.length > 20 || spot.length > 30 || !['12', '39'].includes(type)) return send(res, 400, [], 'no-store');
  try {
    const hit = (await callTour('searchKeyword2', { keyword: spot, numOfRows: 20 })).items.find(i => (i.addr1 || '').includes(city));
    const list = hit
      ? (await callTour('locationBasedList2', { mapX: hit.mapx, mapY: hit.mapy, radius: 20000, contentTypeId: type, arrange: 'Q', numOfRows: 30 })).items
      : (await callTour('searchKeyword2', { keyword: city, contentTypeId: type, arrange: 'Q', numOfRows: 30 })).items;
    return send(res, 200, list.map(i => ({ n: i.title, img: (i.firstimage || '').replace('http:', 'https:') })), 'public, s-maxage=86400, stale-while-revalidate=604800');
  } catch (e) {
    console.error('[tour] legacy error', e.message);
    return send(res, 502, [], 'no-store');
  }
}

/* 자동완성 보조: 입력어와 일치하는 실제 주변 장소 (TourAPI keyword search)
 * GET /api/tour?q=성수동&mode=suggest -> { ok, q, items:[{n,addr}], source } */
async function suggest(q, res) {
  if (!q) return send(res, 200, { ok: true, q: '', items: [], source: 'none' }, 'no-store');
  if (!process.env.TOUR_API_KEY) return send(res, 200, { ok: true, q, items: [], source: 'none' }, 'public, s-maxage=300');
  try {
    const r = await callTour('searchKeyword2', { keyword: q, numOfRows: 15, arrange: 'Q' });
    const toks = q.split(/\s+/).filter(Boolean);
    const seen = new Set();
    const items = [];
    for (const x of r.items) {
      if (!x || !x.title) continue;
      const n = String(x.title).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
      if (!n || seen.has(n)) continue;
      const addr = [x.addr1, x.addr2].map(s => String(s || '').trim()).filter(Boolean).join(' ');
      if (!toks.some(t => addr.includes(t) || n.includes(t))) continue;
      seen.add(n);
      items.push({ n: n.slice(0, 30), addr: addr.slice(0, 60) });
      if (items.length >= 6) break;
    }
    return send(res, 200, { ok: true, q, items, source: 'tourapi' }, 'public, s-maxage=3600, stale-while-revalidate=86400');
  } catch (e) {
    return send(res, 200, { ok: true, q, items: [], source: 'error' }, 'no-store');
  }
}

/* 숙소 검색: GET /api/tour?mode=stay&q=성수 호텔
 * 1) searchKeyword2 결과 중 contentTypeId 32(숙박) 우선, 없으면 숙박 키워드 이름으로 보조 필터
 * 2) 지역명이면 그 중심 주변의 숙박(locationBasedList2 contentTypeId=32)도 합쳐 “주변 숙소” 목록 제공
 * -> { ok, q, items:[{id,n,addr,img,lat,lng,cat:'stay',mapUrl}], source, total, message? } */
async function stay(q, res, pxLat, pxLng) {
  if (!q) return send(res, 400, { ok: false, q, items: [], source: 'error', message: '숙소 이름이나 지역을 입력해 주세요.' }, 'no-store');
  if (!process.env.TOUR_API_KEY) return send(res, 200, { ok: true, q, items: [], source: 'none', total: 0, message: '숙소 검색을 지금은 사용할 수 없어요.' }, 'no-store');
  const LODGE_NAME = /호텔|리조트|펜션|모텔|게스트하우스|게스트|호스텔|숙소|스테이|민박|콘도|글램핑|캠핑|풀빌라|빌라/;
  const out = [], seenMap = new Map(), seenId = new Set();
  try {
    const hasCenter = isFinite(pxLat) && isFinite(pxLng) && pxLat > 33 && pxLat < 39 && pxLng > 124 && pxLng < 132;
    const areaQ = q.replace(new RegExp(LODGE_NAME.source, 'g'), ' ').replace(/\s+/g, ' ').trim();
    let c = areaQ ? await resolveCenter(areaQ).catch(() => null) : null;
    /* TourAPI 키워드 검색은 상호명에도 느슨한 결과를 주므로, 중심 좌표가 실제 areaQ를 포함한 주소·이름에서 나온 경우만 지역 중심으로 인정 */
    if (c) {
      const toks = areaQ.split(/\s+/).filter(Boolean);
      const texts = (c.texts && c.texts.length ? c.texts.join(' ') : String(c.sample || ''));
      if (!toks.some(t => texts.includes(t))) c = null;
    }
    const areaKey = c && c.areaKey ? c.areaKey : '';
    const ref = hasCenter ? { lat: pxLat, lng: pxLng } : (c ? { lat: c.lat, lng: c.lng } : null);
    const needle = q.replace(/\s+/g, '');
    let prox = false;
    const add = x => {
      const p = norm(x, 'stay');
      if (!p) return;
      const nk = p.n.replace(/\s+/g, '');
      if (!nk) return;
      const hit = prox || (!!areaKey && (p.addr + ' ' + p.n).replace(/\s+/g, '').includes(areaKey));
      if (seenMap.has(nk)) { const prev = seenMap.get(nk); if (hit) prev._hit = true; return; }
      if (seenId.has(p.id)) return;
      p._hit = hit;
      p._name = needle.length >= 2 && nk.includes(needle);
      if (ref) p._dist = distM(ref.lat, ref.lng, p.lat, p.lng);
      seenMap.set(nk, p); seenId.add(p.id); out.push(p);
    };
    const kw = await callTour('searchKeyword2', { keyword: q, numOfRows: 30, arrange: 'Q' }).catch(() => ({ items: [] }));
    let kwItems = kw.items;
    /* 지역 중심을 못 찾은 경우(상호명 검색 등): 입력어가 이름·주소에 실제로 들어간 것만 남김 */
    if (!c && areaQ && !hasCenter) {
      const needle = areaQ.replace(/\s+/g, '');
      const toks = areaQ.split(/\s+/).filter(t => t.length >= 2);
      kwItems = kwItems.filter(x => {
        const s = ((x.title || '') + ' ' + (x.addr1 || '') + ' ' + (x.addr2 || '')).replace(/<[^>]*>/g, '').replace(/\s+/g, '');
        return s.includes(needle) || toks.some(t => s.includes(t));
      });
    }
    let hits = kwItems.filter(x => String(x.contenttypeid) === '32');
    if (!hits.length) hits = kwItems.filter(x => LODGE_NAME.test(String(x.title || '').replace(/<[^>]*>/g, '')));
    hits.forEach(add);
    if (c) {
      const near = await callTour('locationBasedList2', { mapX: c.lng, mapY: c.lat, radius: Math.min(c.radius || 3000, 5000), contentTypeId: '32', arrange: 'Q', numOfRows: 24 }).catch(() => ({ items: [] }));
      near.items.forEach(add);
    }
    /* 여행 지역 중심 좌표가 오면 그 주변 숙박을 우선(_hit)으로 합침 */
    if (hasCenter) {
      prox = true;
      const nearHome = await callTour('locationBasedList2', { mapX: pxLng, mapY: pxLat, radius: 3000, contentTypeId: '32', arrange: 'Q', numOfRows: 24 }).catch(() => ({ items: [] }));
      nearHome.items.forEach(add);
    }
    out.sort((a, b) => (b._name ? 1 : 0) - (a._name ? 1 : 0) || (b._hit ? 1 : 0) - (a._hit ? 1 : 0) || (a._dist || 0) - (b._dist || 0) || (!!b.img - !!a.img) || (a._mod < b._mod ? 1 : -1));
    const items = finish(out).slice(0, 12);
    const payload = { ok: true, q, items, source: 'tourapi', total: items.length };
    if (!items.length) payload.message = `'${q}'로는 숙소를 찾지 못했어요. 다른 이름이나 지역으로 검색하거나 ‘아직 없어요’를 골라 주세요.`;
    return send(res, 200, payload, items.length ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'public, s-maxage=300');
  } catch (e) {
    console.error('[tour] stay error', e && e.message);
    const items = finish(out).slice(0, 12);
    return send(res, 200, { ok: true, q, items, source: items.length ? 'tourapi' : 'error', total: items.length, message: items.length ? undefined : '숙소 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' }, 'no-store');
  }
}

/* ───── 장소 상세정보: GET /api/tour?mode=detail&contentId=..&contentTypeId=.. ─────
 * KorService2 실측 (2027-01-02):
 *   - detailCommon2 는 contentId, numOfRows, pageNo 만 받는다 (defaultYN 등 예전 플래그는 INVALID_REQUEST_PARAMETER_ERROR)
 *   - detailIntro2 는 contentId + contentTypeId 로 유형별 소개정보 1건을 준다
 *   - detailImage2 는 contentId, imageYN, numOfRows (subImageYN 은 deprecated)
 * 세 요청을 병렬로 보내고, contentTypeId 가 없으면 detailCommon2 의 contenttypeid 로 detailIntro2 를 이어 부른다.
 * -> { ok, source, common:{id,contentTypeId,title,addr,tel,homepage,overview,image,mapx,mapy}, images:[url], details:[{key,label,value}] } */
const DETAIL_SPEC = {
  '39': [
    ['firstmenu', '대표메뉴'], ['treatmenu', '취급메뉴'], ['opentimefood', '영업시간'], ['restdatefood', '휴무일'],
    ['packing', '포장'], ['parkingfood', '주차'], ['infocenterfood', '문의전화'], ['reservationfood', '예약'],
  ],
  '28': [
    ['usefeeleports', '이용요금'], ['usetimeleports', '이용시간'], ['restdateleports', '휴무일'], ['openperiod', '운영기간'],
    ['reservation', '예약'], ['parking', '주차', 'parkingleports', 'parkingfeeleports'], ['infocenterleports', '문의전화'],
  ],
  '12': [
    ['usetime', '이용시간'], ['restdate', '휴무일'], ['expguide', '체험안내'], ['expagerange', '이용연령'],
    ['parking', '주차'], ['infocenter', '문의전화'],
  ],
  '14': [
    ['usefee', '이용요금'], ['usetimeculture', '이용시간'], ['restdateculture', '휴관일'], ['spendtime', '관람소요시간'],
    ['parking', '주차', 'parkingculture', 'parkingfee'], ['infocenterculture', '문의전화'],
  ],
  '15': [
    ['usetimefestival', '이용요금'], ['playtime', '관람시간'], ['eventperiod', '행사기간'], ['eventplace', '행사장소'],
    ['agelimit', '관람연령'], ['sponsor1tel', '문의전화'], ['program', '프로그램'],
  ],
  '38': [
    ['saleitem', '판매품목'], ['opentime', '영업시간'], ['restdateshopping', '휴무일'],
    ['parkingshopping', '주차'], ['infocentershopping', '문의전화'],
  ],
  '32': [
    ['checkintime', '체크인'], ['checkouttime', '체크아웃'], ['roomcount', '객실수'], ['roomtype', '객실유형'],
    ['parkinglodging', '주차'], ['subfacility', '부대시설'], ['reservationurl', '예약'], ['infocenterlodging', '문의전화'],
  ],
};

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'nbsp') return ' ';
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    if (k.startsWith('#x')) return String.fromCharCode(parseInt(k.slice(2), 16) || 32);
    if (k.startsWith('#')) return String.fromCharCode(parseInt(k.slice(1), 10) || 32);
    return m;
  });
}

function cleanText(s) {
  if (s == null) return '';
  let t = String(s);
  if (!t) return '';
  t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]*>/g, ' ');
  t = decodeEntities(t);
  return t.split('\n').map(line => line.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n').trim();
}

function detailHomepage(s) {
  const raw = String(s || '');
  if (!raw.trim()) return '';
  const m = raw.match(/href\s*=\s*["']([^"']+)["']/i);
  const url = cleanText(m ? m[1] : raw).split(/\s+/)[0] || '';
  return /^https?:\/\//i.test(url) ? url.slice(0, 300) : cleanText(raw).slice(0, 300);
}

function ymdDot(s) {
  const t = String(s || '').replace(/\D/g, '');
  return t.length === 8 ? `${t.slice(0, 4)}.${t.slice(4, 6)}.${t.slice(6, 8)}` : '';
}

function detailPeriod(a, b) {
  const s = ymdDot(a), e = ymdDot(b);
  if (s && e && s !== e) return `${s} ~ ${e}`;
  return s || e;
}

function detailCommon(c0, ctFallback) {
  const title = cleanText(c0.title);
  const addr = [c0.addr1, c0.addr2].map(cleanText).filter(Boolean).join(' ');
  let img = String(c0.firstimage || c0.firstimage2 || '').trim().replace(/^http:\/\//, 'https://');
  if (!/^https:\/\//i.test(img)) img = '';
  const mapx = parseFloat(c0.mapx), mapy = parseFloat(c0.mapy);
  return {
    id: String(c0.contentid || ''),
    contentTypeId: String(ctFallback || c0.contenttypeid || ''),
    title,
    addr,
    tel: cleanText(c0.tel).slice(0, 60),
    homepage: detailHomepage(c0.homepage),
    overview: cleanText(c0.overview).slice(0, 4000),
    image: img,
    mapx: isFinite(mapx) ? +mapx.toFixed(6) : null,
    mapy: isFinite(mapy) ? +mapy.toFixed(6) : null,
  };
}

function detailGallery(commonImg, imageItems) {
  const out = [], seen = new Set();
  const add = u => {
    const s = String(u || '').trim().replace(/^http:\/\//, 'https://');
    if (!/^https:\/\//i.test(s)) return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k); out.push(s);
  };
  add(commonImg);
  (imageItems || []).forEach(x => add(x && x.originimgurl));
  return out.slice(0, 8);
}

function detailFields(ctid, raw) {
  const spec = DETAIL_SPEC[String(ctid || '')];
  if (!spec || !raw) return [];
  const out = [];
  for (const [key, label, ...alts] of spec) {
    const vals = [];
    for (const k of [key, ...alts]) {
      const v = cleanText(raw[k]);
      if (v && !vals.includes(v)) vals.push(v);
    }
    if (vals.length) out.push({ key, label, value: vals.join(' · ').slice(0, 800) });
  }
  return out;
}

/* detailInfo2(반복정보) → 화면용 보조 정보 rows [{label,value}] (값이 없는 항목은 만들지 않는다)
 *  - 유형 32(숙박): 객실별 기준/최대 인원·면적·비수기/성수기 최저요금(0이면 미표기)
 *  - 그 외(12/14/15/28/38…): infoname/infotext 쌍 (입장료·주차요금·행사내용·안내서비스 등) */
function fmtWon(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원';
}
function feeNum(v) {
  const n = parseInt(String(v == null ? '' : v).replace(/[^\d]/g, ''), 10);
  return isFinite(n) && n > 0 ? n : 0;
}
function feeRange(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[0] === s[s.length - 1] ? fmtWon(s[0]) : `${fmtWon(s[0])}~${fmtWon(s[s.length - 1])}`;
}
function detailExtraInfo(ctid, items) {
  const list = Array.isArray(items) ? items : [];
  const out = [];
  if (!list.length) return out;
  if (String(ctid || '') === '32') {
    const cap = 8;
    let roomCount = 0;
    for (const r of list) {
      const title = cleanText(r && r.roomtitle);
      if (!title) continue;
      roomCount++;
      if (out.length >= cap) continue;
      const base = parseInt(r.roombasecount, 10) || 0;
      const max = parseInt(r.roommaxcount, 10) || 0;
      const s1 = parseFloat(r.roomsize1) || 0, s2 = parseFloat(r.roomsize2) || 0;
      const size = s2 || s1;
      const off = [feeNum(r.roomoffseasonminfee1), feeNum(r.roomoffseasonminfee2)].filter(Boolean);
      const peak = [feeNum(r.roompeakseasonminfee1), feeNum(r.roompeakseasonminfee2)].filter(Boolean);
      const parts = [title];
      if (base) parts.push(`기준 ${base}인${max && max !== base ? `·최대 ${max}인` : ''}`);
      if (size) parts.push(`${size}㎡`);
      if (off.length) parts.push(`비수기 ${feeRange(off)}`);
      if (peak.length) parts.push(`성수기 ${feeRange(peak)}`);
      out.push({ label: '객실', value: parts.join(' · ').slice(0, 240) });
    }
    if (roomCount > cap) out.push({ label: '객실', value: `외 ${roomCount - cap}개 객실 더 있음` });
    return out;
  }
  const map = new Map();
  for (const x of list) {
    const name = cleanText(x && x.infoname);
    const text = cleanText(x && x.infotext);
    if (!name || !text) continue;
    if (!map.has(name)) {
      if (map.size >= 8) continue;
      map.set(name, []);
    }
    const arr = map.get(name);
    if (!arr.includes(text)) arr.push(text);
  }
  for (const [name, arr] of map) out.push({ label: name.slice(0, 20), value: arr.join(' · ').slice(0, 600) });
  return out;
}

async function detail(query, res) {
  const contentId = String(query.contentId || '').trim();
  const ctQuery = String(query.contentTypeId || query.ctid || '').trim();
  if (!/^\d{1,12}$/.test(contentId)) return send(res, 400, { ok: false, error: 'invalid_content_id', message: '장소 ID가 올바르지 않아요.' }, 'no-store');
  if (ctQuery && !/^\d{1,3}$/.test(ctQuery)) return send(res, 400, { ok: false, error: 'invalid_content_type', message: '장소 유형이 올바르지 않아요.' }, 'no-store');
  if (!process.env.TOUR_API_KEY) return send(res, 503, { ok: false, error: 'unavailable', message: '상세 정보를 지금은 불러올 수 없어요.' }, 'no-store');
  try {
    const commonP = callTour('detailCommon2', { contentId, numOfRows: 10, pageNo: 1 });
    const imageP = callTour('detailImage2', { contentId, imageYN: 'Y', numOfRows: 12, pageNo: 1 }).catch(() => ({ items: [] }));
    const introP = ctQuery ? callTour('detailIntro2', { contentId, contentTypeId: ctQuery, numOfRows: 10, pageNo: 1 }).catch(() => ({ items: [] })) : null;
    /* detailInfo2(반복정보): 39(음식점·카페)는 실측상 항상 0건이라 호출하지 않는다 */
    const infoP = (ctQuery && ctQuery !== '39') ? callTour('detailInfo2', { contentId, contentTypeId: ctQuery, numOfRows: 20, pageNo: 1 }).catch(() => ({ items: [] })) : null;
    const commonRes = await commonP;
    const c0 = commonRes.items[0];
    if (!c0 || !c0.contentid) return send(res, 200, { ok: false, error: 'not_found', message: '관광공사에 등록된 상세 정보가 없어요.' }, 'public, s-maxage=300');
    const contentTypeId = String(ctQuery || c0.contenttypeid || '');
    const introRes = introP ? await introP : (contentTypeId ? await callTour('detailIntro2', { contentId, contentTypeId, numOfRows: 10, pageNo: 1 }).catch(() => ({ items: [] })) : { items: [] });
    const infoRes = infoP ? await infoP : (contentTypeId && contentTypeId !== '39' ? await callTour('detailInfo2', { contentId, contentTypeId, numOfRows: 20, pageNo: 1 }).catch(() => ({ items: [] })) : { items: [] });
    const imageRes = await imageP;
    const common = detailCommon(c0, contentTypeId);
    const rawIntro = (introRes.items && introRes.items[0]) || null;
    let details = [];
    if (rawIntro) {
      const raw = { ...rawIntro, eventperiod: detailPeriod(rawIntro.eventstartdate, rawIntro.eventenddate) };
      details = detailFields(contentTypeId, raw);
    }
    const extraInfo = detailExtraInfo(contentTypeId, infoRes.items);
    const images = detailGallery(common.image, imageRes.items);
    return send(res, 200, { ok: true, source: 'tourapi', common, images, details, extraInfo }, 'public, s-maxage=3600, stale-while-revalidate=86400');
  } catch (e) {
    console.error('[tour] detail error', e && e.message);
    return send(res, 502, { ok: false, error: 'upstream', message: '상세 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' }, 'no-store');
  }
}

module.exports = async (req, res) => {
  const query = req.query || {};
  if (query.city != null && query.spot != null && query.q == null) return legacy(req, res);

  const q = String(query.q || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (query.mode === 'suggest') return suggest(q, res);
  if (query.mode === 'stay') return stay(q, res, parseFloat(query.lat), parseFloat(query.lng));
  if (query.mode === 'detail') return detail(query, res);
  const cat = String(query.cat || 'all').toLowerCase();
  if (!q) return send(res, 400, { ok: false, items: [], source: 'error', region: '', message: '어디로 떠나고 싶으신가요? 동·구·시 이름을 입력해 주세요.', center: null, counts: { spot: 0, food: 0, cafe: 0, play: 0 }, total: 0 });
  if (!CATS.includes(cat) && cat !== 'all') return send(res, 400, { ok: false, items: [], source: 'error', region: q, message: '지원하지 않는 카테고리예요.', center: null, counts: { spot: 0, food: 0, cafe: 0, play: 0 }, total: 0 });

  if (!process.env.TOUR_API_KEY) return send(res, 200, fallbackFor(q, cat), 'public, s-maxage=300');

  try {
    const r = await searchByQuery(q, cat);
    if (!r.center) {
      const fb = fallbackFor(q, cat);
      if (fb.items.length) return send(res, 200, fb, 'public, s-maxage=300');
      return send(res, 200, {
        ok: true, items: [], source: 'tourapi', region: q, center: null,
        counts: { spot: 0, food: 0, cafe: 0, play: 0 }, total: 0,
        message: `'${q}'에서 떠올릴 만한 지역을 찾지 못했어요. 동·구·시 이름으로 다시 검색해 보세요. (예: 성수동, 강릉, 제주 애월)`,
      }, 'public, s-maxage=3600, stale-while-revalidate=86400');
    }
    const payload = {
      ok: true, items: r.items, source: 'tourapi', region: q, center: r.center,
      counts: r.counts, total: r.total,
      message: r.items.length ? undefined : `'${q}' 주변에서 장소를 찾지 못했어요. 조금 더 큰 지역 이름으로 검색해 보세요.`,
    };
    return send(res, 200, payload, r.items.length ? 'public, s-maxage=86400, stale-while-revalidate=604800' : 'public, s-maxage=3600');
  } catch (e) {
    console.error('[tour] error', e && e.message);
    return send(res, 200, fallbackFor(q, cat), 'public, s-maxage=300');
  }
};
