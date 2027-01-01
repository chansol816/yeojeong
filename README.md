# 여정 — 연동 설정

키를 넣지 않은 항목은 꺼진 채로, 앱은 내장 데이터로 동작합니다.

## 1. 관광 정보 (TourAPI)
- data.go.kr에서 "한국관광공사_국문 관광정보 서비스_GW" 활용신청
- **일반 인증키(Decoding)** 를 Vercel 환경변수 `TOUR_API_KEY`에 등록 (코드에 적지 마세요)

## 2. 지도 (카카오맵)
- developers.kakao.com에서 앱 생성, 카카오맵 사용 설정 ON
- Web 도메인에 배포 주소 등록, JavaScript 키를 `config.js`에 입력

## 3. 로그인·저장 (Supabase)
- 프로젝트 생성 후 SQL Editor에서 `supabase.sql` 실행
- Authentication > Providers > Kakao 켜기 (카카오 REST API 키와 Client Secret 입력)
- 카카오 로그인 활성화, Redirect URI에 Supabase가 알려주는 callback 주소 등록
- 이메일 동의항목을 쓰려면 카카오 비즈 앱 전환 필요
- Authentication > URL Configuration의 Site URL에 배포 주소 입력
- URL과 anon 키를 `config.js`에 입력

## 4. 배포
이 폴더에서 `npx vercel` 실행, 환경변수 등록 후 `npx vercel --prod`

## 출시 전 확인
개인정보처리방침, 위치 정보 이용 여부, 관광공사 사진의 저작권 유형(변경 금지 등), API 일일 호출 한도
