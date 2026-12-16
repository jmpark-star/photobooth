# DIY 4컷 포토부스 (Canon 80D + Galaxy Tab S9 FE)

4×6(1200×1800px) 시트: **왼쪽 스트립 = 사진 4컷, 오른쪽 스트립 = 각 컷의 영상(셔터 직전 N초)**
결과물(사진 JPG + 영상 MP4)을 서버에 올리고 **QR**로 손님 휴대폰에 전달합니다.

## 0. 기본 구성: GitHub Pages + Cloudflare (PC 불필요, 무료)

```
[80D] ─USB─ [탭: https://아이디.github.io/photobooth]  ──인터넷──▶  [Cloudflare Worker + KV]
                                                                         ▲
                                              손님 휴대폰 (LTE/Wi-Fi 무관) ─┘ QR
```

| 위치 | 하는 일 | 비용 |
|---|---|---|
| GitHub Pages (`public/`) | 웹앱 화면. HTTPS라 크롬 플래그 없이 USB 사용 가능 | 무료 (공개 저장소) |
| Cloudflare Worker + KV (`cloudflare/`) | 사진·영상 저장, QR 다운로드 페이지, 7일 뒤 자동 삭제 | 무료 플랜 (카드 불필요) |

KV 무료 한도: 저장 1GB, 쓰기 1,000회/일 (한 세션 = 2회 → 하루 약 500세션), 파일당 25MB.

### Worker 배포 (최초 1회)
```bash
cd cloudflare
npm install
npx wrangler login                       # 브라우저에서 Cloudflare 로그인/허용
npx wrangler kv namespace create BOOTH   # 나온 id를 wrangler.toml 에 붙여넣기
npx wrangler secret put BOOTH_KEY        # 업로드 키 입력 (태블릿 설정에도 같은 값 입력)
npx wrangler deploy                      # → https://photobooth-api.<서브도메인>.workers.dev
```
배포 주소를 `public/js/config.js` 의 `DEFAULT_API_BASE` 에 적고 push 합니다.

### GitHub Pages
- `main` 브랜치에 push하면 `.github/workflows/pages.yml` 이 `public/` 을 자동 배포합니다.
- 최초 1회: 저장소 **Settings → Pages → Source: GitHub Actions** 선택.

### 태블릿
1. `https://아이디.github.io/photobooth` 접속 → 크롬 메뉴 **홈 화면에 추가**
2. ⚙ 길게 → **업로드 키** 입력 → **업로드 연결 테스트** ✅ 확인
3. **Canon 카메라 연결**

---

아래 1~2번은 인터넷이 없는 곳에서 쓰는 **예비 방식(PC 서버)** 입니다.

```
[80D] ─USB-C↔Mini-B─ [탭 S9 FE: 크롬에서 웹앱]  ──Wi-Fi──  [PC: node server.js]
                                                               ↑
                                     손님 휴대폰이 QR로 접속 ───┘ (같은 Wi-Fi 필요)
```

## 1. 실행 (PC)

```bash
cd photobooth
node server.js
```
- 콘솔에 나오는 `태블릿에서: http://192.168.x.x:8080` 주소를 확인합니다.
- 처음 실행할 때 Windows 방화벽 창이 뜨면 **개인 네트워크 허용**을 눌러주세요.
- 결과물은 `sessions/<id>/` 폴더에 쌓입니다.

## 2. 태블릿 설정 (최초 1회) — WebUSB 허용

WebUSB(카메라 제어)는 보안 연결(HTTPS)에서만 동작합니다. 집/행사장 내부망에서는 크롬 플래그로 허용합니다.

1. 탭 크롬 주소창에 `chrome://flags/#unsafely-treat-insecure-origin-as-secure`
2. 입력칸에 `http://192.168.x.x:8080` (PC 주소) 입력 → **Enabled** → 재실행
3. `http://192.168.x.x:8080` 접속
4. 오른쪽 아래 ⚙ 를 **길게 누르기** → 설정 하단에 `WebUSB: 사용 가능`이 나오면 OK

## 3. 카메라 연결

1. 80D: **M 모드**, 렌즈 **MF**, 자동 전원 끄기 **해제**, **Wi-Fi 끄기**
2. USB 케이블로 탭에 연결 → 카메라 전원 ON
   - 삼성 "사진 가져오기" 같은 팝업이 뜨면 **닫거나 취소** (다른 앱이 USB를 잡으면 연결 실패)
3. 설정(⚙ 길게) → **Canon 카메라 연결** → 목록에서 Canon 선택 → 허용
4. 한 번 허용하면 다음부터는 자동으로 잡힙니다.

## 4. 사용 흐름

시작 화면 터치 → 컷마다 카운트다운(이 동안 영상 녹화) → 찰칵 × 4 → 확인 화면(사진/영상 미리보기)
→ **완료하고 QR 받기** → 영상 생성·업로드 → QR 표시 → 60초 후 자동으로 처음 화면

## 5. 설정 항목 (⚙ 길게 누르기)

| 항목 | 기본값 | 설명 |
|---|---|---|
| 카메라 소스 | Canon USB | 웹캠 / 테스트 패턴으로 카메라 없이 시험 가능 |
| 카운트다운 | 5초 | 컷당 대기 시간 |
| 컷 영상 길이 | 3초 | 셔터 직전 몇 초를 영상으로 남길지 (카운트다운보다 길면 카운트다운 길이만큼만 남음) |
| 컷 사이 쉬는 시간 | 1.5초 | |
| QR 화면 자동 복귀 | 60초 | |
| 결과물 모양 | 세로 | 세로(2×6 스트립 2장: 사진+영상) / 가로(6×4, 2×2 격자) |
| 미리보기 좌우반전 | 켬 | 거울처럼 보이게 (결과물엔 영향 없음) |
| 결과물 좌우반전 | 끔 | |

## 6. 레이아웃 바꾸기

프레임은 투명 구멍이 뚫린 PNG 입니다.
- `public/assets/frame-portrait.png` — 세로형, 스트립 1장(600×1800). 왼쪽(사진)·오른쪽(영상)에 똑같이 덮음
- `public/assets/frame-landscape.png` — 가로형 1800×1200, 2×2 격자
- 프레임을 바꾸면 `public/js/layout.js`의 `cells`(구멍 좌표)도 같이 맞춰야 합니다. 투명 영역을 측정해 좌표를 구할 수 있어요.

## 7. 카메라 없이 PC에서 시험

- 브라우저로 `http://localhost:8080/?source=test&countdown=2`
- 자동 스모크 테스트: `node tools/smoke.mjs` (서버 실행 중일 때, 화면 캡처는 `tools/shots/`)

## 알려진 제약 / 다음 단계

- PC 서버 방식에서는 QR을 같은 Wi-Fi의 휴대폰만 열 수 있습니다. (Cloudflare 방식은 제한 없음)
- Windows PC에서 Canon USB를 직접 쓰려면 별도 드라이버(WinUSB)가 필요해서, 카메라는 태블릿에 연결하는 걸 기준으로 했습니다.
- Canon USB 제어는 80D 실기기에서 아직 검증 전입니다. 연결/셔터 오류가 나면 화면의 에러 메시지(`0x....` 코드)를 알려주세요.
