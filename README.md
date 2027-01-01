# 여정 — 국내 여행 플래너 (v2)

동·구·시 이름(예: `성수동`, `연남동`, `강릉`, `부산 해운대`, `제주 애월`)을 검색하면
한국관광공사 TourAPI의 실제 장소·사진으로 인기 장소, 테마별 추천 코스, 이동수단별 예상 시간,
대략 경비, 맞춤 준비물, 공유 링크까지 한 번에 만들어 주는 모바일 우선 웹 앱입니다.

키를 넣지 않은 항목은 꺼진 채로, 앱은 내장/기본 데이터로 동작합니다.

## v2 1단계 기능
- **홈**: “어디 가고 싶은가요?” 검색창 · 빠른 인기 지역 칩 · 최근/인기 검색(localStorage) · 여행 기간(당일치기~3박 4일)과 출발일(계절 계산)
- **탐색**: 전체/명소/맛집/카페/놀거리 카테고리별 인기 장소 카드(사진·주소), 일정에 바로 담기
- **추천 코스 5종**: 핵심 명소 정석 / 맛집·카페 감성 / 동선 압축 도보 / 여유·힐링 산책 / 놀거리·야경
  - 일차별 타임라인, 카카오맵 핀·경로선, 순서 이동·삭제·장소 추가
  - 구간별 **도보 / 대중교통 / 택시·차** 예상 거리·시간·요금 비교 + 카카오맵 길찾기 링크
  - 모든 시간·요금은 **직선거리 기준 추정 예상치**로 표기
- **경비**: 인원·기간·숙소 등급(없음/게하·모텔/호텔/리조트)·식사·카페·교통·입장료·왕복 교통비 → 1인당/전체 총예상 경비 즉시 계산
- **준비물**: 기간(당일/숙박)·계절(출발일 기준) 자동 추천 + 직접 추가/삭제 + 체크 상태 저장
- **공유**: 현재 코스·일정·경비·준비물을 `#share=` URL 해시(압축 JSON)로 원클릭 복사
- **로그인**: Supabase 카카오 로그인 시 기존 `trips` 테이블에 자동 저장/불러오기

## API: `/api/tour`
Vercel Node 서버리스 함수(`api/tour.js`), 외부 패키지 없음. 환경변수 `TOUR_API_KEY`(TourAPI 일반 인증키 Decoding)만 사용합니다.

### 신규 호출
```
GET /api/tour?q=성수동&cat=all        # cat: all | spot | food | cafe | play
```
응답:
```json
{
  "ok": true, "source": "tourapi",
  "region": "성수동", "center": { "lat": 37.543198, "lng": 127.056648 },
  "counts": { "spot": 14, "food": 14, "cafe": 9, "play": 10 }, "total": 47,
  "items": [{ "id": "…", "n": "성수연방", "addr": "서울특별시 성동구 …", "img": "https://…",
              "lat": 37.5416, "lng": 127.0568, "cat": "play",
              "mapUrl": "https://map.kakao.com/link/map/…" }],
  "message": "빈 결과/오류 안내(있을 때만)"
}
```
- 중심 좌표: 검색어를 `searchKeyword2`로 찾아 상위 결과의 중앙값, 반경은 접미사에 따라 동 2.5km / 읍·면 3.5km / 구 6km / 시 12km
- 장소: `locationBasedList2`를 카테고리별로 병렬 조회 (`contentTypeId` 12 명소, 39 맛집, 14/28/15 놀거리, 카페는 `lclsSystm3=FD050100`)
- 정렬: 검색 지역 주소 우선 → 대표이미지 보유 → 최근 수정(`arrange=Q`, 수정일순) → 중심과 가까운 순
  (TourAPI에 별도 ‘인기순’ 정렬·점수 필드가 없어 위 기준으로 인기순을 근사합니다)
- 실패/키 미설정 시: 내장 기본 추천 목록(`"source": "fallback"`) + 안내 `message`, HTTP 200
- 빈 결과: `ok: true, items: [], source: "tourapi"` + 친절한 `message`
- 캐시: 성공 시 CDN `s-maxage=86400`, 빈 결과 3600, fallback 300
- 구버전 호환: `GET /api/tour?city=서울&spot=성수동&type=12` 호출은 예전과 같은 배열 `[{n, img}]` 반환

### 실측 메모 (KorService2)
- `arrange=Q`는 **수정일순**, `arrange=O/A`는 제목순, `arrange=S`는 거리순 (인기순 정렬 없음)
- `cat1/cat2/cat3` 파라미터는 KorService2에서 동작하지 않음(결과 0) → `lclsSystm3=FD050100` 사용
- 응답에는 `contenttypeid`, `lclsSystm1~3`, `modifiedtime` 등이 포함

## 1. 관광 정보 (TourAPI)
- data.go.kr에서 "한국관광공사_국문 관광정보 서비스_GW" 활용신청
- **일반 인증키(Decoding)** 를 Vercel 환경변수 `TOUR_API_KEY`에 등록 (코드에 적지 마세요)

## 2. 지도 (카카오맵)
- developers.kakao.com에서 앱 생성, 카카오맵 사용 설정 ON
- Web 도메인에 배포 주소 등록, JavaScript 키를 `config.js`에 입력
- 지도는 좌표 기반이라 별도 장소 검색 라이브러리 없이 핀·경로선을 그립니다.

## 3. 로그인·저장 (Supabase)
- 프로젝트 생성 후 SQL Editor에서 `supabase.sql` 실행 (기존 `trips` 테이블)
- **v2 선택 확장 초안**은 `supabase-v2.sql` 참고 — 인기 검색 카운트(`place_stats`), 친구(`friends`, `profiles`),
  공유 일정(`shared_trips`) 테이블/정책/RPC 초안이며, **아직 실행하지 마세요.** (1단계 앱은 없어도 동작)
- Authentication > Providers > Kakao 켜기 (카카오 REST API 키와 Client Secret 입력)
- 카카오 로그인 활성화, Redirect URI에 Supabase가 알려주는 callback 주소 등록
- 이메일 동의항목을 쓰려면 카카오 비즈 앱 전환 필요
- Authentication > URL Configuration의 Site URL에 배포 주소 입력
- URL과 anon 키를 `config.js`에 입력

## 4. 배포
이 폴더에서 `npx vercel` 실행, 환경변수 등록 후 `npx vercel --prod`
(또는 GitHub `main` 브랜치에 푸시하면 Vercel 자동 배포)

## 출시 전 확인
개인정보처리방침, 위치 정보 이용 여부, 관광공사 사진의 저작권 유형(변경 금지 등), API 일일 호출 한도,
교통 요금·소요시간 추정치 고지 문구
