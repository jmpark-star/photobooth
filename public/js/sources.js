// 영상 소스: Canon HDMI 캡처보드 / 웹캠 / 테스트 패턴
// 공통 인터페이스:
//   frame      : 최신 미리보기 프레임 (drawImage 가능한 객체)
//   frameId    : 프레임이 바뀔 때마다 증가
//   start(), stop()
//   capturePhoto() → ImageBitmap (사진 1장)

const PHOTO_MAX_W = 1620; // 결과 사진에서 한 칸 최대 폭(540) × 3

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// HDMI 캡처보드는 브라우저에 공개된 videoinput으로만 접근 가능.
export async function listVideoInputs(requestPermission = false) {
  const media = navigator.mediaDevices;
  if (!media?.enumerateDevices || !media?.getUserMedia) {
    throw new Error('카메라 API 사용 불가: HTTPS 연결과 브라우저 권한을 확인하세요.');
  }
  let devices = (await media.enumerateDevices()).filter(d => d.kind === 'videoinput');
  if (requestPermission && (!devices.length || devices.some(d => !d.label || !d.deviceId))) {
    let probe;
    try {
      probe = await media.getUserMedia({ video: true, audio: false });
      devices = (await media.enumerateDevices()).filter(d => d.kind === 'videoinput');
    } finally {
      probe?.getTracks().forEach(t => t.stop());
    }
  }
  return devices;
}

export class WebcamSource {
  constructor(deviceId = '', kind = 'webcam') {
    this.kind = kind;
    this.deviceId = deviceId;
    this.label = kind === 'hdmi' ? 'Canon HDMI' : '웹캠';
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.frame = null;
    this.frameId = 0;
    this.stream = null;
  }

  async start() {
    if (this.stream) return;
    if (this.kind === 'hdmi' && !this.deviceId) {
      throw new Error('설정(⚙ 길게)에서 Canon HDMI → 카메라 목록 확인 → 캡처보드를 선택하세요.');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('카메라 API 사용 불가: HTTPS 연결을 확인하세요.');
    }
    const video = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    // 선택한 장치를 정확하게 요청한다. 다른 카메라로 자동 대체하지 않는다.
    if (this.deviceId) video.deviceId = { exact: this.deviceId };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      this.label = track.label || (this.kind === 'hdmi' ? 'Canon HDMI' : '웹캠');
      this.video.srcObject = stream;
      await this.video.play();
      const deadline = performance.now() + 5000;
      while ((!this.video.videoWidth || !this.video.videoHeight || this.video.readyState < 2) && performance.now() < deadline) {
        await sleep(100);
      }
      if (!this.video.videoWidth || !this.video.videoHeight || this.video.readyState < 2) {
        throw new Error('카메라가 연결됐지만 영상이 들어오지 않아요. HDMI 신호와 다른 앱 실행 여부를 확인하세요.');
      }
      this.frame = this.video;
      track.addEventListener('ended', () => {
        if (this.stream === stream) this.stop();
      });
      const tick = () => {
        if (this.stream !== stream) return;
        this.frameId++;
        if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(tick);
        else setTimeout(tick, 33);
      };
      tick();
    } catch (e) {
      await this.stop();
      if (this.deviceId && ['NotFoundError', 'OverconstrainedError'].includes(e.name)) {
        throw new Error('선택한 카메라가 연결되지 않았어요. 설정에서 장치 목록을 다시 확인하세요.');
      }
      if (e.name === 'NotReadableError') {
        throw new Error('카메라를 열 수 없어요. Noir 등 카메라를 사용하는 앱을 완전히 종료하고 다시 시도하세요.');
      }
      throw e;
    }
  }

  async stop() {
    const stream = this.stream;
    this.stream = null;
    this.frame = null;
    stream?.getTracks().forEach(t => t.stop());
    this.video.pause();
    this.video.srcObject = null;
  }

  async capturePhoto() {
    const v = this.video;
    if (!this.stream || this.stream.getVideoTracks()[0]?.readyState !== 'live' || !this.frame || v.readyState < 2 || !v.videoWidth || !v.videoHeight) {
      throw new Error('카메라 영상이 중단됐어요. 연결을 확인한 뒤 다시 촬영하세요.');
    }
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    const bmp = await createImageBitmap(c);
    if (bmp.width <= PHOTO_MAX_W) return bmp;
    const r = await createImageBitmap(c, { resizeWidth: PHOTO_MAX_W, resizeQuality: 'high' });
    bmp.close();
    return r;
  }
}

// 카메라 없이 UI/흐름을 시험하는 가짜 소스
export class TestSource {
  constructor() {
    this.kind = 'test';
    this.label = '테스트 패턴';
    this.canvas = document.createElement('canvas');
    this.canvas.width = 960;
    this.canvas.height = 640;
    this.frame = this.canvas;
    this.frameId = 0;
    this.timer = null;
  }

  _draw(ctx, w, h, t) {
    const hue = (t / 40) % 360;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, `hsl(${hue},70%,80%)`);
    g.addColorStop(1, `hsl(${(hue + 60) % 360},70%,65%)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.font = `bold ${h * 0.09}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TEST', w / 2, h / 2);
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.lineWidth = h * 0.006;
    ctx.strokeRect(w * 0.02, h * 0.02, w * 0.96, h * 0.96);
  }

  async start() {
    if (this.timer) return;
    const ctx = this.canvas.getContext('2d');
    this.timer = setInterval(() => {
      this._draw(ctx, this.canvas.width, this.canvas.height, performance.now());
      this.frameId++;
    }, 1000 / 30);
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async capturePhoto() {
    await sleep(300); // 실제 카메라처럼 약간 지연
    const c = document.createElement('canvas');
    c.width = PHOTO_MAX_W;
    c.height = PHOTO_MAX_W / 1.5;
    this._draw(c.getContext('2d'), c.width, c.height, performance.now());
    return createImageBitmap(c);
  }
}
