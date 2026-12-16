// 4×6 합성 (사진 / 영상 공용)

import { LAYOUT, LAYOUTS, CELL_ASPECT } from './layout.js';
import { applyFilter, getFilterBlur } from './filters.js';

const overlays = new Map();

export async function loadOverlay() {
  await Promise.all(
    Object.values(LAYOUTS).map(async (L) => {
      if (!L.overlay || overlays.has(L.overlay)) return;
      const img = new Image();
      img.src = L.overlay;
      try {
        await img.decode();
        overlays.set(L.overlay, img);
      } catch {
        console.warn('프레임 이미지를 불러오지 못했어요:', L.overlay);
      }
    })
  );
}

function sizeOf(img) {
  return {
    w: img.videoWidth || img.naturalWidth || img.width,
    h: img.videoHeight || img.naturalHeight || img.height,
  };
}

// 칸을 꽉 채우도록 가운데 기준으로 잘라 그리기
export function drawCover(ctx, img, x, y, w, h, mirror = false) {
  const { w: iw, h: ih } = sizeOf(img);
  if (!iw || !ih) return;
  const s = Math.max(w / iw, h / ih);
  const sw = w / s;
  const sh = h / s;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.save();
  if (mirror) {
    ctx.translate(x + w, y);
    ctx.scale(-1, 1);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  } else {
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  }
  ctx.restore();
}

/**
 * @param ctx      2d context (캔버스 크기 = LAYOUT × scale)
 * @param scale    1 = 1200×1800
 * @param photos   [ImageBitmap] 컷별 사진
 * @param videoFrames [drawable|null] 영상 스트립에 그릴 컷별 프레임 (null이면 사진)
 * @param mirror   결과 좌우반전
 */
export function renderSheet(ctx, scale, { photos = [], videoFrames = null, mirror = false, filter = null, layout = LAYOUT } = {}) {
  const L = layout;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = L.background;
  ctx.fillRect(0, 0, L.width, L.height);

  const blurPx = getFilterBlur(filter);
  for (const strip of L.strips) {
    L.cells.forEach((c, i) => {
      const x = strip.x + c.x;
      const img = strip.kind !== 'photo' && videoFrames?.[i] ? videoFrames[i] : photos[i];
      if (img) {
        if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`;
        drawCover(ctx, img, x, c.y, c.w, c.h, mirror);
        if (blurPx > 0) ctx.filter = 'none';
        if (filter) applyFilter(ctx, x, c.y, c.w, c.h, scale, filter);
      } else {
        ctx.fillStyle = L.cellPlaceholder;
        ctx.fillRect(x, c.y, c.w, c.h);
      }
    });

    const f = L.footer;
    if (f?.title) {
      ctx.fillStyle = f.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 56px ${f.font}`;
      ctx.fillText(f.title, strip.x + L.stripWidth / 2, f.y + f.h / 2);
    }

    const frame = overlays.get(L.overlay);
    if (frame && L.overlayScope === 'strip') ctx.drawImage(frame, strip.x, 0, L.stripWidth, L.height);
  }

  if (L.cutLine && L.strips.length > 1) {
    ctx.strokeStyle = 'rgba(0,0,0,.15)';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 12]);
    for (const s of L.strips.slice(1)) {
      ctx.beginPath();
      ctx.moveTo(s.x, 0);
      ctx.lineTo(s.x, L.height);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  const sheetFrame = overlays.get(L.overlay);
  if (sheetFrame && L.overlayScope === 'sheet') ctx.drawImage(sheetFrame, 0, 0, L.width, L.height);
  ctx.restore();
}

// ───────── 컷 영상 녹화 ─────────
// 카운트다운 동안 미리보기 프레임을 작은 JPEG로 모아두고, 셔터 직전 N초만 남김

export class ClipRecorder {
  constructor(source, { fps = 12, seconds = 3, width = 540 } = {}) {
    this.source = source;
    this.fps = fps;
    this.seconds = seconds;
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = Math.round(width / CELL_ASPECT);
    this.ctx = this.canvas.getContext('2d');
  }

  start() {
    this.frames = [];
    this.lastId = -1;
    this.busy = false;
    this.active = true;
    this.timer = setInterval(() => this._tick(), 1000 / this.fps);
  }

  _tick() {
    const s = this.source;
    if (!this.active || this.busy || !s.frame || s.frameId === this.lastId) return;
    this.lastId = s.frameId;
    const t = performance.now();
    drawCover(this.ctx, s.frame, 0, 0, this.canvas.width, this.canvas.height);
    this.busy = true;
    this.canvas.toBlob(
      (blob) => {
        this.busy = false;
        if (!this.active || !blob) return;
        this.frames.push({ t, blob });
        const keepFrom = performance.now() - this.seconds * 1000 - 500;
        while (this.frames.length && this.frames[0].t < keepFrom) this.frames.shift();
      },
      'image/jpeg',
      0.85
    );
  }

  stop() {
    this.active = false;
    clearInterval(this.timer);
    const end = performance.now();
    const frames = this.frames.filter((f) => f.t >= end - this.seconds * 1000);
    const t0 = frames.length ? frames[0].t : end;
    return {
      frames: frames.map((f) => ({ t: f.t - t0, blob: f.blob })),
      duration: Math.max(1000 / this.fps, end - t0),
    };
  }
}

// 녹화한 JPEG들을 재생 가능한 비트맵으로
export async function decodeClip(clip) {
  const frames = [];
  for (const f of clip.frames) frames.push({ t: f.t, bmp: await createImageBitmap(f.blob) });
  return { frames, duration: clip.duration };
}

export function releaseClip(clip) {
  clip?.frames?.forEach((f) => f.bmp?.close?.());
}

// 시각 t(ms)에서 각 컷의 프레임 (반복 재생)
export function clipFramesAt(clips, t) {
  return clips.map((c) => {
    if (!c || !c.frames.length) return null;
    const lt = t % c.duration;
    let pick = c.frames[0];
    for (const f of c.frames) {
      if (f.t <= lt) pick = f;
      else break;
    }
    return pick.bmp;
  });
}

// ───────── 결과물 만들기 ─────────

export async function renderPhoto(photos, { mirror, scale = 2, filter = null } = {}) {
  const c = document.createElement('canvas');
  c.width = LAYOUT.width * scale;
  c.height = LAYOUT.height * scale;
  renderSheet(c.getContext('2d'), scale, { photos, mirror, filter });
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
}

// 아이폰 호환을 위해 mp4 우선.
// 주의: avc1.42E01F(Level 3.1)는 800×1200을 못 담아 빈 파일이 나옴 → Level 4.0(…28) 사용
export function videoMimes() {
  const list = [
    'video/mp4;codecs=avc1.42E028',
    'video/mp4;codecs=avc1.4D0028',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return list.filter((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m));
}

// 영상 만들기
//  1순위: WebCodecs(VideoEncoder) + mp4-muxer → 프레임 단위로 정확, 실시간보다 빠름
//  2순위: MediaRecorder (WebCodecs 없는 브라우저용, 실시간 녹화)
// 800×1200: 태블릿 H.264 하드웨어 인코더 한계 안쪽 크기
export async function renderVideo(photos, clips, opts = {}) {
  const width = opts.width || LAYOUT.videoWidth;
  const loops = opts.loops || 2;
  const longest = Math.max(...clips.map((k) => k?.duration || 0), 1000);
  const total = longest * loops;
  const draw = (ctx, scale, t) =>
    renderSheet(ctx, scale, { photos, videoFrames: clipFramesAt(clips, t), mirror: opts.mirror, filter: opts.filter });

  if (webCodecsAvailable()) {
    try {
      const out = await encodeWebCodecs(width, total, draw, opts.onProgress);
      if (out) return out;
    } catch (e) {
      console.warn('WebCodecs 인코딩 실패 → MediaRecorder로 재시도', e);
    }
  }

  const mimes = videoMimes();
  if (!mimes.length) throw new Error('이 브라우저는 영상 녹화를 지원하지 않아요');
  await warmUpEncoder(width); // 예열이 아직 안 끝났으면 기다림
  for (const mime of mimes) {
    // 인코더가 처음 켜질 때 결과가 비는 경우가 있어 같은 형식으로 한 번 더 시도
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await recordOnce(mime, width, loops, clips, draw, opts.onProgress);
      if (out.blob.size > 0) return out;
      console.warn('빈 영상 – 재시도:', mime);
    }
  }
  throw new Error('영상 녹화 결과가 비어 있어요');
}

function webCodecsAvailable() {
  return typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';
}

async function pickEncoderConfig(width, height, fps) {
  // Level 4.0 이상이어야 800×1200이 들어감
  for (const codec of ['avc1.42E028', 'avc1.4D0028', 'avc1.640028']) {
    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference']) {
      const cfg = { codec, width, height, bitrate: 6_000_000, framerate: fps, hardwareAcceleration, avc: { format: 'avc' } };
      try {
        if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg;
      } catch {}
    }
  }
  return null;
}

async function encodeWebCodecs(width, total, draw, onProgress) {
  const fps = 30;
  const scale = width / LAYOUT.width;
  const height = Math.round(LAYOUT.height * scale / 2) * 2; // 짝수
  const config = await pickEncoderConfig(width, height, fps);
  if (!config) return null;

  const { Muxer, ArrayBufferTarget } = await import('../vendor/mp4-muxer.mjs');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    fastStart: 'in-memory', // moov를 앞에 → 휴대폰에서 바로 재생
  });

  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (failure = e),
  });
  encoder.configure(config);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const frameCount = Math.max(1, Math.round((total / 1000) * fps));
  const frameUs = Math.round(1e6 / fps);

  for (let i = 0; i < frameCount; i++) {
    if (failure) throw failure;
    draw(ctx, scale, (i * 1000) / fps);
    const frame = new VideoFrame(canvas, { timestamp: i * frameUs, duration: frameUs });
    encoder.encode(frame, { keyFrame: i % fps === 0 });
    frame.close();
    while (encoder.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (i % 5 === 0) {
      onProgress?.(i / frameCount);
      await new Promise((r) => setTimeout(r, 0)); // 화면 갱신 기회
    }
  }
  await encoder.flush();
  encoder.close();
  if (failure) throw failure;
  muxer.finalize();
  onProgress?.(1);
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), ext: 'mp4' };
}

// MediaRecorder용 하드웨어 인코더 예열 (확인 화면을 보는 동안 미리 실행)
let warmPromise = null;
export function warmUpEncoder(width = 800) {
  if (webCodecsAvailable()) return Promise.resolve(); // WebCodecs 경로는 예열 불필요
  if (warmPromise) return warmPromise;
  const mime = videoMimes()[0];
  if (!mime) return Promise.resolve();
  warmPromise = recordOnce(mime, width, 1, [{ duration: 1500 }], (ctx, scale, t) => {
    ctx.fillStyle = `hsl(${(t / 10) % 360},50%,50%)`;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  }).catch((e) => console.warn('encoder warm-up failed', e));
  return warmPromise;
}

// draw(ctx, scale, t) 를 30fps로 호출하며 녹화. 프레임은 requestFrame()으로 직접 밀어 넣음
async function recordOnce(mime, width, loops, clips, draw, onProgress) {
  const scale = width / LAYOUT.width;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = Math.round(LAYOUT.height * scale);
  const ctx = c.getContext('2d');

  const longest = Math.max(...clips.map((k) => k?.duration || 0), 1000);
  const total = longest * loops;

  draw(ctx, scale, 0);
  const stream = c.captureStream(0);
  const track = stream.getVideoTracks()[0];
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (rec.onstop = res));
  rec.start(250);

  const t0 = performance.now();
  await new Promise((resolve) => {
    const step = () => {
      const t = performance.now() - t0;
      draw(ctx, scale, Math.min(t, total));
      track.requestFrame?.();
      onProgress?.(Math.min(1, t / total));
      if (t >= total) return resolve();
      setTimeout(step, 1000 / 30);
    };
    step();
  });
  rec.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  const type = mime.split(';')[0];
  return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm' };
}
