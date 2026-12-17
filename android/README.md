# Photo Booth Android (Galaxy Tab S9 FE)

전용 안드로이드 앱. 광고/계정/별도의 스트리밍 서버 없이 기존 GitHub Pages 사이트를 로드합니다.
HDMI 캡처보드의 UVC 영상을 네이티브에서 받아 기존 사이트의 프레임, 카운트다운, 필터, 사진·동영상 합성, QR 기능에 연결합니다.

## 설치
GitHub Actions → Build Android APK → 성공한 실행 → Artifacts → PhotoBooth-Android 다운로드.
ZIP을 압축 해제하여 PhotoBooth-Android.apk를 설치합니다. 앱이 요청하는 카메라 권한 및 USB 장치 접근 권한을 허용하세요. Android 10 이상, ARM64 전용 테스트 APK입니다.
Canon 80D 동영상 모드 → HDMI 캡처보드 → USB로 갤럭시 탭에 연결합니다. 앱에서 프레임을 선택하면 USB 카메라를 엽니다. 설정(⚙ 길게)에서 'Canon HDMI 영상 확인'으로 실제 입력 해상도를 확인할 수 있습니다.

## 기술
- UVCAndroid 1.0.13 (Apache-2.0, 내장 서드파티 라이선스는 upstream 참조): https://github.com/shiyinghan/UVCAndroid
- 1920×1080 MJPEG 30fps 우선 협상, 실패하면 1280×720 재협상. 실제 지원 해상도는 장치에서 결정하며, WebView 전달은 약 15fps로 제한해 백로그를 방지합니다. 사진은 HDMI 프레임 기준이며 DSLR 물리 셔터/RAW는 지원하지 않습니다.
- 지정된 HTTPS 페이지의 최상위 프레임에만 브리지를 제공하고, 앱 내부의 토큰 보호된 HTTPS 가상 경로를 통해 JPEG를 전달. 외부로 프레임을 송신하지 않습니다.
- 인터넷 연결이 필요합니다. 기존 Cloudflare 업로드 설정은 앱의 WebView에서 별도로 입력합니다. 사진/영상 저장은 사용자 클릭 시 Download/Photo Booth에 저장합니다.
- 첫 APK는 개발용 debug 서명입니다. 실제 기기에서 UVC, 영상 합성, QR 업로드, 저장 확인 후 운영용 서명 키를 안전하게 설정하세요. 다른 runner에서 생성한 debug 키로 빌드한 APK는 기존 버전에 덮어 설치되지 않을 수 있습니다.
- 소스는 메인 사이트를 동적으로 읽으므로 UI 변경은 GitHub Pages 배포 후 반영됩니다. USB 연결 로직을 변경하면 APK를 다시 빌드해야 합니다.
