# DIY 4컷 포토부스 (Canon 80D + Galaxy Tab S9 FE)

4×6(1200×1800px) 시트: **왼쪽 스트립 = 사진 4컷, 오른쪽 스트립 = 각 컷의 영상(셔터 직전 N초)**
결과물(사진 JPG + 영상 MP4)을 서버에 올리고 **QR**로 손님 휴대폰에 전달합니다.

## 0. 기본 구성: GitHub Pages + Cloudflare (PC 불필요, 무료)

```
[80D] ─HDMI─ [캡처보드] ─USB─ [탭: https://아이디.github.io/photobooth]  ──인터넷──▶  [Cloudflare Worker + KV]
                                                                         ▲
                                              손님 휴대폰 (LTE/Wi-Fi 무관) ─┘ QR
```

| 위치 | 하는 일 | 비용 |
|---|---|---|
| GitHub Pages (`public/`) | 웹앱 화면. HTTPS에서 카메라 API 사용 가능 (외장 카메라를 브라우저에 공개하는지는 기기에 따라 다름) | 무료 (공개 저장소) |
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

### 공개 페이지와 사진 접근 권한

GitHub Pages는 공개 프론트엔드입니다. 주소를 아는 사람은 화면을 열 수 있으나, 카메라 접근은 그 기기에서 권한을 허용해야 가능합니다. Cloudflare 업로드는 별도의 BOOTH_KEY가 필요합니다. 키를 소스코드, README, URL에 넣지 마세요. 태블릿 설정에만 입력하고 공동 사용 기기는 화면 잠금을 사용하세요. QR은 링크를 아는 누구나 볼 수 있는 공유 방식이므로 민감한 사진에 사용하지 않거나 동의를 받아야 합니다. 새 QR ID는 Worker를 재배포하면 128비트 랜덤값을 쓰며, 파일 및 페이지의 공개 캐싱을 방지합니다. KV TTL은 저장소 만료이며 이미 내려받은 복사본까지 삭제하지는 않습니다.

### 태블릿
1. `https://아이디.github.io/photobooth` 접속 → 크롬 메뉴 **홈 화면에 추가**
2. ⚙ 길게 → **업로드 키** 입력 → **업로드 연결 테스트** ✅ 확인
3. **Canon HDMI**를 선택한 뒤 카메라 목록 확인 및 영상 테스트 (3번 참고)

---

아래 1~2번은 인터넷이 없는 곳에서 쓰는 **예비 방식(PC 서버)** 입니다.

```
[80D] ─HDMI─ [캡처보드] ─USB─ [탭 S9 FE: 크롬에서 웹앱]  ──Wi-Fi──  [PC: node server.js]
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

## 2. 태블릿 설정 — 카메라 권한

브라우저 카메라 API는 보안 컨텍스트(HTTPS 등)에서만 동작합니다. 기본 방식인 GitHub Pages는 HTTPS를 제공하므로 별도 설정이 필요 없습니다. PC 서버를 태블릿에서 직접 열 경우에도 카메라 접근에 HTTPS가 필요합니다. 보안되지 않은 HTTP에는 업로드 키를 입력하지 마세요.

## 3. 카메라 연결

### HDMI 캡처보드 (Canon HDMI 모드)

1. Canon 80D를 동영상 모드로 켜고 Mini HDMI → HDMI 캡처보드 → 태블릿 USB에 연결합니다.
2. Noir처럼 카메라를 사용하는 앱을 완전히 종료합니다.
3. 설정(⚙ 길게) → Canon HDMI → 카메라 목록 확인 → 브라우저 카메라 권한 허용.
4. 장치 이름(예: USB Video 또는 HDMI Capture)을 선택하고 선택한 영상 테스트를 눌러 실제 캐논 화면인지 확인합니다.
5. 닫기를 누르고 촬영합니다. HDMI 입력은 영상 프레임을 저장하며 DSLR 물리 셔터를 동작시키지 않습니다.

**Noir에서 영상이 나오지만 목록에 캡처보드가 없다면:** Android가 해당 USB 영상 장치를 브라우저의 카메라 API로 공개하지 않는 상태일 수 있습니다. 웹사이트 JS만으로 UVC 인터페이스를 직접 읽을 수 없으며, WebUSB 보안 제한도 있습니다. 이 경우 사이트를 유지하려면 별도의 UVC 영상 제공 앱/장치가 브라우저 호환 스트림을 제공하는 방식 등을 검토해야 합니다. [Android 외장 USB 카메라 문서](https://source.android.com/docs/core/camera/external-usb-cameras), [WebUSB 규격](https://wicg.github.io/webusb/).

### 웹캠 / 테스트 패턴

다른 카메라를 사용하려면 웹캠을, 카메라 없이 촬영 흐름을 시험하려면 테스트 패턴을 선택하세요. Canon HDMI는 반드시 캡처보드 장치를 직접 선택해야 하며, 자동으로 내장 카메라로 대체하지 않습니다.

## 4. 사용 흐름

시작 화면 터치 → 컷마다 카운트다운(이 동안 영상 녹화) → 찰칵 × 4 → 확인 화면(사진/영상 미리보기)
→ **완료하고 QR 받기** → 영상 생성·업로드 → QR 표시 → 60초 후 자동으로 처음 화면

## 5. 설정 항목 (⚙ 길게 누르기)

| 항목 | 기본값 | 설명 |
|---|---|---|
| 카메라 소스 | Canon HDMI | 캡처보드 직접 선택 / 웹캠 / 테스트 패턴 |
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
- HDMI 캡처보드는 Android 기기가 브라우저에 영상 장치를 노출하는 경우에만 동작합니다. 갤럭시 탭 S9 FE 실기기 검증이 필요합니다.
