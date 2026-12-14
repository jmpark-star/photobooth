// 영상 소스: Canon(USB) / 웹캠 / 테스트 패턴
// 공통 인터페이스:
//   frame      : 최신 미리보기 프레임 (drawImage 가능한 객체)
//   frameId    : 프레임이 바뀔 때마다 증가
//   start(), stop()
//   capturePhoto() → ImageBitmap (사진 1장)

import { CanonCamera } from './canon.js';

const PHOTO_MAX_W = 1620; // 결과 사진에서 한 칸 최대 폭(540) × 3

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function blobToBitmap(blob, maxW) {
  const probe = await createImageBitmap(blob);
  if (probe.width <= maxW) return probe;
  probe.close();
  return createImageBitmap(blob, { resizeWidth: maxW, resizeQuality: 'high' });
}

export class CanonSource {
  constructor(device) {
    this.kind = 'canon';
    this.cam = new CanonCamera(device);
    this.frame = null;
    this.frameId = 0;
    this.running = false;
    this.onError = null;
  }

  get label() {
    return this.cam.name;
  }

  async connect() {
    await this.cam.connect();
  }

  async start() {
    if (this.running) return;
    await this.cam.startLiveView();
    this.running = true;
    this._loop();
    this._eventLoop();
  }

  async _loop() {
    let fails = 0;
    while (this.running) {
      try {
        const blob = await this.cam.getLiveViewFrame();
        if (blob) {
          const bmp = await createImageBitmap(blob);
          const old = this.frame;
          this.frame = bmp;
          this.frameId++;
          if (old && old.close) old.close();
          fails = 0;
        } else {
          await sleep(40);
        }
      } catch (e) {
        fails++;
        if (fails > 20) {
          this.running = false;
          this.onError?.(e);
          return;
        }
        await sleep(100);
      }
    }
  }

  // 카메라 이벤트 큐를 주기적으로 비워줌 (안 비우면 일부 기종이 멈춤)
  async _eventLoop() {
    while (this.running) {
      try {
        await this.cam.pollEvents();
      } catch {}
      await sleep(1000);
    }
  }

  async stop() {
    this.running = false;
    await this.cam.stopLiveView();
  }

  async capturePhoto() {
    const blob = await this.cam.capture();
    return blobToBitmap(blob, PHOTO_MAX_W);
  }

  async disconnect() {
    this.running = false;
    await this.cam.disconnect();
  }
}

export class WebcamSource {
  constructor() {
    this.kind = 'webcam';
    this.label = '웹캠';
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.frame = null;
    this.frameId = 0;
    this.stream = null;
  }

  async start() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1280 }, facingMode: 'user' },
      audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    this.frame = this.video;
    const tick = () => {
      if (!this.stream) return;
      this.frameId++;
      if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(tick);
      else setTimeout(tick, 33);
    };
    tick();
  }

  async stop() {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.frame = null;
  }

  async capturePhoto() {
    const v = this.video;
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
    const x = w / 2 + Math.cos(t / 500) * w * 0.3;
    const y = h / 2 + Math.sin(t / 700) * h * 0.25;
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.beginPath();
    ctx.arc(x, y, h * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#333';
    ctx.font = `bold ${h * 0.09}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TEST ' + new Date().toLocaleTimeString(), w / 2, h * 0.88);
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
