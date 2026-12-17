import { LAYOUT, LAYOUTS, SHOTS, setLayout } from './layout.js';
import { WebcamSource, TestSource, listVideoInputs, NativeHdmiSource, isNativeHost, saveNativeBlob } from './sources.js';
const nativeHost = isNativeHost();
// v0.1.0 WebView lacked the permission callback; keep that installed APK's HDMI path intact.
const nativeSupportsWebcam = nativeHost && new URLSearchParams(location.search).get('android') === '2';
import {
  renderSheet, drawCover, ClipRecorder, decodeClip, releaseClip, clipFramesAt,
  renderPhoto, renderVideo, loadOverlay, warmUpEncoder,
} from './compose.js';
import { DEFAULT_API_BASE } from './config.js';

// ───────── 설정 ─────────
const DEFAULTS = {
  source: 'hdmi',
  hdmiDeviceId: '',
  webcamDeviceId: '',
  countdown: 5,
  clipSeconds: 3,
  gap: 1.5,
  autoReturn: 60,
  title: 'PHOTO BOOTH', // 기본형 하단 문구
  layout: 'basic', // basic | portrait | landscape
  previewMirror: true,
  resultMirror: false,
  apiBase: '', // 비우면 config.js의 DEFAULT_API_BASE 사용
  apiKey: '',
};
const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('booth.settings') || '{}') };
// 테스트용 URL 파라미터 (?source=test&countdown=1 ...)
const qs = new URLSearchParams(location.search);
// 운영 서버 주소, 업로드 키 및 장치 ID는 공유 URL에서 절대 읽지 않는다.
for (const k of ['source', 'countdown', 'clipSeconds', 'gap', 'autoReturn', 'title', 'layout', 'previewMirror', 'resultMirror']) {
  if (!qs.has(k)) continue;
  const v = qs.get(k);
  settings[k] = typeof DEFAULTS[k] === 'number' ? Number(v) : typeof DEFAULTS[k] === 'boolean' ? v === '1' || v === 'true' : v;
}
if (!['hdmi', 'webcam', 'test'].includes(settings.source)) settings.source = DEFAULTS.source;
if (nativeHost && !nativeSupportsWebcam && settings.source === 'webcam') settings.source = 'hdmi';
const saveSettings = () => localStorage.setItem('booth.settings', JSON.stringify(settings));

function applyTitle() {
  LAYOUTS.basic.footer.title = settings.title;
}

function applyLayout() {
  if (!LAYOUTS[settings.layout]) settings.layout = 'basic';
  setLayout(settings.layout);
  const landscape = settings.layout === 'landscape';
  document.body.classList.toggle('layout-landscape', landscape);
  $('#review-hint').textContent = landscape
    ? '위는 사진, 아래는 각 컷이 움직이는 영상이에요.'
    : '왼쪽은 사진, 오른쪽은 각 컷의 영상이에요.';
}

// ───────── 유틸 ─────────
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let toastTimer;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('err', isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), isErr ? 6000 : 3000);
  if (isErr) console.error(msg);
}
function show(id) {
  document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.id === id));
}

// ───────── 상태 ─────────
let source = null;
let busy = false;
let photos = [];
let rawClips = [];
let clips = [];
let stopSheet = () => {};
let previewRaf = 0;
let returnTimer = 0;
let objectUrls = [];
let selectedFilter = '없음';

// ───────── 카메라 소스 ─────────
async function closeSource() {
  if (!source) return;
  const s = source;
  source = null;
  await s.stop().catch(() => {});
}

const isVideoMode = () => settings.source === 'webcam' ? (!nativeHost || nativeSupportsWebcam) : !nativeHost && settings.source === 'hdmi';
const deviceSetting = (mode = settings.source) => mode === 'hdmi' ? 'hdmiDeviceId' : 'webcamDeviceId';

async function ensureSource() {
  const id = isVideoMode() ? settings[deviceSetting()] : '';
  if (!nativeHost && settings.source === 'hdmi' && !id) {
    throw new Error('설정(⚙ 길게)에서 Canon HDMI → 카메라 목록 확인 → 캡처보드를 선택하세요.');
  }
  if (source && source.kind === settings.source && (!isVideoMode() || source.deviceId === id)) return source;
  await closeSource();
  source = nativeHost && settings.source === 'hdmi'
    ? new NativeHdmiSource(msg => { $('#status').textContent = msg; })
    : isVideoMode() ? new WebcamSource(id, settings.source) : new TestSource();
  updateStatus();
  return source;
}

function updateStatus() {
  const el = $('#status');
  el.className = 'status';
  if (settings.source === 'hdmi') {
    el.textContent = nativeHost ? 'Canon HDMI · USB 직접 연결' : settings.hdmiDeviceId ? 'Canon HDMI · 선택한 장치로 촬영' : 'Canon HDMI · 설정에서 캡처보드 선택';
    el.classList.add('warn');
  } else {
    el.textContent = settings.source === 'webcam' ? '웹캠 모드' : '테스트 패턴 모드';
    el.classList.add('warn');
  }
}

// ───────── 미리보기 ─────────
function fitCanvas(canvas) {
  const r = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function startPreview() {
  const canvas = $('#preview');
  const ctx = canvas.getContext('2d');
  const aspect = LAYOUT.cells[0].w / LAYOUT.cells[0].h;
  const loop = () => {
    fitCanvas(canvas);
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, W, H);
    // 실제 칸 비율(3:2)로 보여줘서 찍히는 범위를 그대로 확인
    let w = W;
    let h = W / aspect;
    if (h > H) {
      h = H;
      w = H * aspect;
    }
    const x = (W - w) / 2;
    const y = (H - h) / 2;
    if (source?.frame) drawCover(ctx, source.frame, x, y, w, h, settings.previewMirror);
    previewRaf = requestAnimationFrame(loop);
  };
  loop();
}

function stopPreview() {
  cancelAnimationFrame(previewRaf);
}

function renderThumbs(current = -1) {
  const box = $('#thumbs');
  box.innerHTML = '';
  for (let i = 0; i < SHOTS; i++) {
    const d = document.createElement('div');
    d.className = 't' + (i === current ? ' now' : '');
    if (photos[i]) {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      drawCover(c.getContext('2d'), photos[i], 0, 0, 300, 200, settings.previewMirror);
      const img = new Image();
      img.src = c.toDataURL('image/jpeg', 0.7);
      d.appendChild(img);
    }
    box.appendChild(d);
  }
}

async function countdown(sec) {
  const el = $('#countdown');
  for (let n = sec; n > 0; n--) {
    el.textContent = n;
    el.classList.remove('tick');
    void el.offsetWidth;
    el.classList.add('tick');
    await sleep(1000);
  }
  el.textContent = '';
}

function flash() {
  const f = $('#flash');
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
}

// ───────── 세션 정리 ─────────
function clearSession() {
  stopSheet();
  photos.forEach((p) => p?.close?.());
  clips.forEach(releaseClip);
  photos = [];
  rawClips = [];
  clips = [];
  objectUrls.forEach((u) => URL.revokeObjectURL(u));
  objectUrls = [];
}

async function goHome() {
  clearInterval(returnTimer);
  stopPreview();
  clearSession();
  if (source) await source.stop().catch(() => {});
  show('home');
  updateStatus();
}

// ───────── 촬영 ─────────
async function runSession() {
  if (busy || webcamChecking) return;
  busy = true;
  clearSession();
  try {
    const src = await ensureSource();
    await src.start();
    show('shoot');
    startPreview();
    renderThumbs(0);
    await sleep(800);

    for (let i = 0; i < SHOTS; i++) {
      $('#shot-count').textContent = `${i + 1} / ${SHOTS}`;
      renderThumbs(i);
      const rec = new ClipRecorder(src, { seconds: settings.clipSeconds });
      rec.start();
      $('#rec-dot').classList.add('on');
      await countdown(settings.countdown);
      const clip = rec.stop();
      $('#rec-dot').classList.remove('on');
      flash();
      const photo = await src.capturePhoto();
      photos.push(photo);
      rawClips.push(clip);
      renderThumbs(i + 1);
      if (i < SHOTS - 1) await sleep(settings.gap * 1000);
    }

    stopPreview();
    await src.stop();
    await enterReview();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), true);
    await goHome();
  } finally {
    busy = false;
    $('#rec-dot').classList.remove('on');
    $('#countdown').textContent = '';
  }
}

// ───────── 확인 ─────────
async function enterReview() {
  clips = await Promise.all(rawClips.map(decodeClip));
  warmUpEncoder();
  show('review');
  stopSheet();
  stopSheet = startSheetLoop($('#review-canvas'), 2);
}

// 결과물(사진 스트립 + 움직이는 컷 영상)을 캔버스에 계속 그려 보여줌
function startSheetLoop(canvas, maxDpr) {
  const ctx = canvas.getContext('2d');
  const t0 = performance.now();
  let raf = 0;
  const loop = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    const w = Math.round(r.width * dpr);
    const h = Math.round((w * LAYOUT.height) / LAYOUT.width);
    if (w > 0 && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
    }
    if (canvas.width > 0) {
      renderSheet(ctx, canvas.width / LAYOUT.width, {
        photos,
        videoFrames: clipFramesAt(clips, performance.now() - t0),
        mirror: settings.resultMirror,
        filter: selectedFilter,
      });
    }
    raf = requestAnimationFrame(loop);
  };
  loop();
  return () => cancelAnimationFrame(raf);
}

// ───────── 결과물 생성 + 업로드 ─────────
function setProgress(text, p) {
  $('#process-text').textContent = text;
  $('#process-bar').style.width = `${Math.round(p * 100)}%`;
}

// 업로드 서버: 설정값 → config.js 기본값 → 이 앱을 연 서버
const apiBase = () => (settings.apiBase || DEFAULT_API_BASE || '').replace(/\/$/, '');
const authHeaders = () => (settings.apiKey ? { 'X-Booth-Key': settings.apiKey } : {});

async function createSession() {
  let res;
  try {
    res = await fetch(`${apiBase()}/api/sessions`, { method: 'POST', headers: authHeaders(), redirect: 'error' });
  } catch {
    throw new Error('업로드 서버에 연결할 수 없어요 (인터넷/주소 확인)');
  }
  if (res.status === 401) {
    if (!settings.apiKey) throw new Error('업로드 키가 비어 있어요 (⚙ 길게 → 업로드 키 입력 → 닫기)');
    throw new Error(`업로드 키가 서버와 달라요 (입력한 키 ${settings.apiKey.length}자)`);
  }
  if (!res.ok) throw new Error(`세션 생성 실패 (${res.status})`);
  return res.json();
}

function upload(path, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', apiBase() + path);
    for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`업로드 실패 (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('업로드 실패 (서버 연결 안 됨)'));
    xhr.send(blob);
  });
}

function drawQr(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 2;
  const cell = Math.max(4, Math.floor(600 / (n + quiet * 2)));
  canvas.width = canvas.height = cell * (n + quiet * 2);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
    }
  }
}

async function finish() {
  stopSheet();
  show('process');
  stopSheet = startSheetLoop($('#process-canvas'), 1);
  const mirror = settings.resultMirror;
  try {
    setProgress('사진 만드는 중…', 0.05);
    const photoBlob = await renderPhoto(photos, { mirror, filter: selectedFilter });

    setProgress('영상 만드는 중…', 0.1);
    let video = null;
    try {
      video = await renderVideo(photos, clips, {
        mirror,
        filter: selectedFilter,
        onProgress: (p) => setProgress('영상 만드는 중…', 0.1 + p * 0.6),
      });
    } catch (e) {
      toast('영상 생성 실패: ' + e.message, true);
    }

    const photoUrl = URL.createObjectURL(photoBlob);
    objectUrls.push(photoUrl);
    $('#done-photo').src = photoUrl;
    $('#done-local').innerHTML = '';
    $('#qr').style.display = '';
    $('#done-url').textContent = '';

    // 항상 다운로드 버튼 표시 (업로드 성공·실패 모두)
    {
      const dlItems = [`<a class="btn" href="${photoUrl}" download="photobooth.jpg">사진 저장</a>`];
      if (video) {
        const vu = URL.createObjectURL(video.blob);
        objectUrls.push(vu);
        dlItems.push(`<a class="btn" href="${vu}" download="photobooth.${video.ext}">영상 저장</a>`);
      }
      $('#done-downloads').innerHTML = dlItems.join('');
      if (nativeHost) {
        const links = $('#done-downloads').querySelectorAll('a');
        const blobs = [photoBlob, video?.blob];
        links.forEach((link, i) => link.addEventListener('click', async event => {
          event.preventDefault();
          if (link.dataset.saving) return;
          const label = link.textContent;
          link.dataset.saving = '1'; link.textContent = '저장 중…';
          try { await saveNativeBlob(blobs[i], link.download); toast('다운로드 폴더에 저장했어요.'); }
          catch (e) { toast('저장 실패: ' + e.message, true); }
          finally { delete link.dataset.saving; link.textContent = label; }
        }));
      }
    }

    try {
      setProgress('업로드 중…', 0.7);
      const { id, shareUrl } = await createSession();
      const total = photoBlob.size + (video?.blob.size || 0);
      await upload(`/api/sessions/${id}/files/photo.jpg`, photoBlob, (p) =>
        setProgress('업로드 중…', 0.7 + ((p * photoBlob.size) / total) * 0.3)
      );
      if (video) {
        await upload(`/api/sessions/${id}/files/video.${video.ext}`, video.blob, (p) =>
          setProgress('업로드 중…', 0.7 + ((photoBlob.size + p * video.blob.size) / total) * 0.3)
        );
      }
      setProgress('완료!', 1);
      drawQr($('#qr'), shareUrl);
      $('#done-title').textContent = '휴대폰으로 QR을 찍어주세요';

    } catch (e) {
      // 업로드 실패: QR 숨기고 오류 메시지만 (다운로드 버튼은 위에서 이미 표시됨)
      console.error(e);
      $('#qr').style.display = 'none';
      $('#done-title').textContent = '서버에 올리지 못했어요';
      $('#done-local').innerHTML = e.message;
    }

    stopSheet();
    show('done');
    startReturnTimer();
  } catch (e) {
    console.error(e);
    toast(e.message || String(e), true);
    await goHome();
  }
}

function startReturnTimer() {
  let left = settings.autoReturn;
  const el = $('#return-timer');
  el.textContent = `(${left})`;
  clearInterval(returnTimer);
  returnTimer = setInterval(() => {
    left--;
    el.textContent = `(${left})`;
    if (left <= 0) goHome();
  }, 1000);
}

// ───────── 화면 이벤트 ─────────
let wakeLock = null;
async function keepAwake() {
  try {
    if (!wakeLock && navigator.wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch {}
}

function buildLayoutChoices() {
  const box = $('#layout-choices');
  box.innerHTML = '';
  for (const [id, L] of Object.entries(LAYOUTS)) {
    const btn = document.createElement('button');
    btn.className = `choice ${id} ${L.height >= L.width ? 'tall' : 'wide'}`;
    const thumb = document.createElement('canvas');
    thumb.dataset.layout = id;
    thumb.width = Math.round(L.width / 4);
    thumb.height = Math.round(L.height / 4);
    const label = document.createElement('div');
    label.className = 'label';
    label.textContent = L.label;
    const desc = document.createElement('div');
    desc.className = 'desc';
    desc.textContent = L.desc;
    btn.append(thumb, label, desc);
    btn.addEventListener('click', () => startFromHome(id));
    box.appendChild(btn);
  }
  drawChoiceThumbs();
}

// 프레임 카드 미리보기 (사진 자리는 회색). 문구를 바꾸면 다시 그림
function drawChoiceThumbs() {
  document.querySelectorAll('#layout-choices canvas').forEach((c) => {
    const L = LAYOUTS[c.dataset.layout];
    renderSheet(c.getContext('2d'), c.width / L.width, { layout: L });
  });
}

$('#home-title').addEventListener('input', (e) => {
  settings.title = e.target.value;
  saveSettings();
  applyTitle();
  drawChoiceThumbs();
});

function startFromHome(layoutId) {
  if (busy || webcamChecking) return;
  settings.layout = layoutId;
  applyLayout();
  keepAwake();
  if (!document.fullscreenElement && document.documentElement.requestFullscreen && !qs.has('nofs')) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
  runSession();
}

$('#btn-retake').addEventListener('click', () => runSession());
$('#btn-finish').addEventListener('click', () => finish());
$('#btn-cancel').addEventListener('click', () => goHome());
$('#btn-home').addEventListener('click', () => goHome());

// 설정 버튼: 손님이 실수로 못 누르게 길게 누르기
(() => {
  const g = $('#gear');
  let t;
  const open = () => openSettings();
  g.addEventListener('pointerdown', () => (t = setTimeout(open, 700)));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => g.addEventListener(ev, () => clearTimeout(t)));
  g.addEventListener('contextmenu', (e) => e.preventDefault());
})();

// 장치 확인은 설정에서 사용자가 명시적으로 눌렀을 때만 권한을 요청한다.
let webcamChecking = false;
const nativeBox = document.createElement('div');
nativeBox.hidden = true;
const nativeTest = document.createElement('button');
nativeTest.type = 'button'; nativeTest.className = 'btn small'; nativeTest.textContent = 'Canon HDMI 영상 확인';
const nativeState = document.createElement('div'); nativeState.className = 'hint'; nativeState.setAttribute('role', 'status');
const nativePreview = document.createElement('canvas'); nativePreview.hidden = true; nativePreview.style.width = '100%'; nativePreview.style.maxWidth = '480px';
nativeBox.append(nativeTest, nativeState, nativePreview);
$('#webcam-box').after(nativeBox);
if (nativeHost && !nativeSupportsWebcam) $('#source-seg button[data-v="webcam"]').style.display = 'none';
nativeTest.addEventListener('click', async () => {
  if (webcamChecking) return;
  setWebcamChecking(true); nativeTest.disabled = true; nativePreview.hidden = true;
  const test = new NativeHdmiSource(msg => { nativeState.textContent = msg; });
  try {
    await closeSource(); await test.start();
    nativePreview.width = test.canvas.width; nativePreview.height = test.canvas.height;
    nativePreview.getContext('2d').drawImage(test.canvas, 0, 0);
    nativePreview.hidden = !$('#settings').classList.contains('open');
    nativeState.textContent = 'Canon HDMI 연결 성공 (' + test.canvas.width + ' × ' + test.canvas.height + ')';
  } catch (e) { nativeState.textContent = '영상 확인 실패: ' + e.message; }
  finally { await test.stop(); setWebcamChecking(false); nativeTest.disabled = false; }
});
const scanButton = document.createElement('button');
scanButton.type = 'button';
scanButton.className = 'btn small';
scanButton.textContent = '모든 카메라 영상 확인';
$('#btn-webcam-test').after(scanButton);
const scanResults = document.createElement('div');
scanResults.className = 'grid';
scanResults.hidden = true;
scanResults.style.marginTop = '12px';
$('#webcam-check-preview').after(scanResults);
let scanGeneration = 0;
function clearCameraScan() {
  scanGeneration++;
  scanResults.replaceChildren();
  scanResults.hidden = true;
}
function syncWebcamSettings() {
  $('#webcam-box').hidden = !isVideoMode();
  nativeBox.hidden = !(nativeHost && settings.source === 'hdmi');
}
function clearWebcamPreview() {
  const c = $('#webcam-check-preview');
  c.hidden = true;
  c.width = c.height = 1;
}
function setWebcamChecking(value) {
  webcamChecking = value;
  scanButton.disabled = value;
  for (const id of ['btn-webcam-detect', 'btn-webcam-test', 's-webcam-device']) $(`#${id}`).disabled = value;
}
async function refreshWebcamList(requestPermission = false) {
  const select = $('#s-webcam-device');
  const state = $('#webcam-state');
  const mode = settings.source;
  const oldId = settings[deviceSetting(mode)];
  const devices = await listVideoInputs(requestPermission);
  if (settings.source !== mode) return;
  select.replaceChildren(new Option(mode === 'hdmi' ? 'HDMI 캡처보드 선택' : '자동 선택 (카메라 기본값)', ''));
  devices.forEach((d, i) => {
    if (d.deviceId) select.add(new Option(d.label || `카메라 ${i + 1} (권한 필요)`, d.deviceId));
  });
  if (oldId && !devices.some(d => d.deviceId === oldId)) {
    select.add(new Option('기존 선택 장치 (현재 미인식)', oldId));
  }
  select.value = oldId;
  state.textContent = devices.length
    ? (mode === 'hdmi'
      ? `브라우저에서 영상 장치 ${devices.length}개를 확인했어요. 장치 이름만으로 외장 카메라를 구분하기 어려울 수 있어요. ‘모든 카메라 영상 확인’에서 Canon 화면을 찾아 선택하세요.`
      : `브라우저에서 영상 장치 ${devices.length}개를 확인했어요. 사용할 웹캠 또는 태블릿 카메라를 선택하세요.`)
    : '브라우저에 등록된 카메라가 없어요. 카메라 권한과 USB 연결을 확인하세요.';
}

$('#btn-webcam-detect').addEventListener('click', async () => {
  if (webcamChecking) return;
  setWebcamChecking(true);
  clearWebcamPreview();
  clearCameraScan();
  try {
    await closeSource();
    await refreshWebcamList(true);
  } catch (e) {
    $('#webcam-state').textContent = '장치 확인 실패: ' + (e.message || e);
  } finally {
    setWebcamChecking(false);
  }
});
scanButton.addEventListener('click', async () => {
  if (webcamChecking || !isVideoMode()) return;
  setWebcamChecking(true);
  clearWebcamPreview();
  clearCameraScan();
  const generation = scanGeneration;
  const mode = settings.source;
  const active = () => generation === scanGeneration && settings.source === mode
    && $('#settings').classList.contains('open');
  const state = $('#webcam-state');
  try {
    await closeSource();
    // Grant normal camera permission in this browser, then enumerate while permission is active.
    const devices = (await listVideoInputs(true)).filter(d => d.deviceId);
    if (!active()) return;
    await refreshWebcamList();
    if (!active()) return;
    if (!devices.length) {
      state.textContent = '영상 장치가 없어요. Chrome에서 사이트 카메라 권한을 허용하세요.';
      return;
    }
    scanResults.hidden = false;
    let success = 0;
    for (let i = 0; i < devices.length; i++) {
      if (!active()) return;
      const d = devices[i];
      state.textContent = `카메라 영상 확인 중… (${i + 1}/${devices.length})`;
      const item = document.createElement('div');
      item.style.minWidth = '0';
      const label = document.createElement('div');
      label.className = 'hint';
      label.textContent = d.label || `카메라 ${i + 1}`;
      item.append(label);
      scanResults.append(item);
      const test = new WebcamSource(d.deviceId, mode);
      try {
        await test.start();
        if (!active()) return;
        const bmp = await test.capturePhoto();
        try {
          if (!active()) return;
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(320, bmp.width);
          canvas.height = Math.max(1, Math.round(canvas.width * bmp.height / bmp.width));
          canvas.style.width = '100%';
          canvas.style.height = 'auto';
          canvas.style.display = 'block';
          canvas.style.borderRadius = '8px';
          canvas.setAttribute('aria-label', label.textContent + ' 미리보기');
          canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
          item.append(canvas);
          const use = document.createElement('button');
          use.type = 'button';
          use.className = 'btn small';
          use.textContent = '이 영상 사용';
          use.addEventListener('click', async () => {
            if (webcamChecking || !active()) return;
            const select = $('#s-webcam-device');
            if (![...select.options].some(o => o.value === d.deviceId))
              select.add(new Option(label.textContent, d.deviceId));
            select.value = d.deviceId;
            select.dispatchEvent(new Event('change'));
            state.textContent = label.textContent + ' 선택 완료. 설정을 닫고 촬영하세요.';
          });
          item.append(use);
          success++;
        } finally {
          bmp.close();
        }
      } catch (e) {
        if (!active()) return;
        const error = document.createElement('div');
        error.className = 'hint';
        error.textContent = '영상 확인 실패: ' + (e.message || e);
        item.append(error);
      } finally {
        await test.stop().catch(() => {});
      }
    }
    if (active()) state.textContent = success
      ? `영상 확인 완료 (${success}/${devices.length}). Canon 영상이 보이는 미리보기에서 ‘이 영상 사용’을 누르세요. 내장 카메라 화면만 보인다면 Chrome의 카메라 API에 USB 캡처보드 영상이 등록되지 않은 상태예요. 미리보기 이미지는 저장하거나 전송하지 않아요.`
      : '브라우저에 등록된 카메라의 영상을 열지 못했어요. 각 오류를 확인하세요.';
  } catch (e) {
    if (active()) state.textContent = '카메라 확인 실패: ' + (e.message || e);
  } finally {
    setWebcamChecking(false);
  }
});
$('#s-webcam-device').addEventListener('change', async (e) => {
  settings[deviceSetting()] = e.target.value;
  updateStatus();
  saveSettings();
  clearWebcamPreview();
  await closeSource();
});
$('#btn-webcam-test').addEventListener('click', async () => {
  if (webcamChecking) return;
  setWebcamChecking(true);
  clearWebcamPreview();
  const test = new WebcamSource(settings[deviceSetting()], settings.source);
  try {
    await closeSource();
    $('#webcam-state').textContent = '선택한 카메라 연결 중…';
    await test.start();
    const bmp = await test.capturePhoto();
    try {
      const c = $('#webcam-check-preview');
      const width = test.video.videoWidth;
      const height = test.video.videoHeight;
      c.width = Math.min(480, bmp.width);
      c.height = Math.round(c.width * bmp.height / bmp.width);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      c.hidden = !$('#settings').classList.contains('open');
      $('#webcam-state').textContent = `${test.label} 연결 성공 (${width} × ${height}). 원하는 카메라 영상인지 아래 화면에서 확인하세요. 테스트 이미지는 저장·전송하지 않아요.`;
    } finally {
      bmp.close();
    }
  } catch (e) {
    $('#webcam-state').textContent = '영상 확인 실패: ' + (e.message || e);
  } finally {
    await test.stop();
    setWebcamChecking(false);
  }
});
navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  if (!webcamChecking && $('#settings').classList.contains('open') && isVideoMode()) {
    refreshWebcamList().catch(() => {});
  }
});

function openSettings() {
  const m = $('#settings');
  m.classList.add('open');
  syncWebcamSettings();
  if (isVideoMode() && !webcamChecking) refreshWebcamList().catch(e => { $('#webcam-state').textContent = e.message; });
  document.querySelectorAll('#source-seg button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings.source));
  for (const k of ['countdown', 'clipSeconds', 'gap', 'autoReturn', 'apiBase', 'apiKey']) $(`#s-${k}`).value = settings[k];
  $('#s-apiBase').placeholder = DEFAULT_API_BASE || '(비우면 이 서버로 업로드)';
  $('#upload-state').textContent = '';
  for (const k of ['previewMirror', 'resultMirror']) $(`#s-${k}`).checked = settings[k];
  $('#env-info').textContent = [
    nativeHost ? (nativeSupportsWebcam ? 'Android UVC 직접 연결 / 웹캠 모드' : 'Android UVC 직접 연결 모드') : `브라우저 카메라 API: ${navigator.mediaDevices?.getUserMedia ? '사용 가능' : '사용 불가 (HTTPS 또는 카메라 권한 확인)'}`,
    `보안 컨텍스트: ${window.isSecureContext ? '예' : '아니오'}`,
    `주소: ${location.origin}`,
  ].join('\n');
  updateStatus();
}

document.querySelectorAll('#source-seg button').forEach((b) =>
  b.addEventListener('click', async () => {
    if (webcamChecking) return;
    settings.source = b.dataset.v;
    clearCameraScan();
    syncWebcamSettings();
    clearWebcamPreview();
    if (isVideoMode()) refreshWebcamList().catch(e => { $('#webcam-state').textContent = e.message; });
    saveSettings();
    document.querySelectorAll('#source-seg button').forEach((x) => x.classList.toggle('on', x === b));
    await closeSource();
    updateStatus();
  })
);

$('#btn-settings-close').addEventListener('click', () => {
  for (const k of ['countdown', 'clipSeconds', 'gap', 'autoReturn']) {
    const v = Number($(`#s-${k}`).value);
    if (!Number.isNaN(v)) settings[k] = v;
  }
  for (const k of ['previewMirror', 'resultMirror']) settings[k] = $(`#s-${k}`).checked;
  readUploadFields();
  saveSettings();
  clearWebcamPreview();
  clearCameraScan();
  nativePreview.hidden = true;
  $('#settings').classList.remove('open');
});

function readUploadFields() {
  settings.apiBase = $('#s-apiBase').value.trim();
  // 붙여넣기할 때 섞여 들어오는 공백/줄바꿈 제거
  settings.apiKey = $('#s-apiKey').value.replace(/\s+/g, '');
  $('#s-apiKey').value = settings.apiKey;
}

$('#btn-test-upload').addEventListener('click', async () => {
  readUploadFields();
  saveSettings();
  const out = $('#upload-state');
  out.textContent = '확인 중…';
  try {
    await createSession();
    out.textContent = `✅ 연결됨 (${apiBase() || location.origin})`;
  } catch (e) {
    out.textContent = `❌ ${e.message}`;
  }
});

// ───────── 시작 ─────────
applyTitle();
applyLayout();
$('#home-title').value = settings.title;
buildLayoutChoices();
loadOverlay().then(drawChoiceThumbs);
updateStatus();
if (qs.has('settings')) openSettings();
window.__booth = { settings, get source() { return source; } }; // 디버그용

// ───────── 필터 선택 ─────────
document.querySelectorAll('.fpick').forEach((b) =>
  b.addEventListener('click', () => {
    selectedFilter = b.dataset.f;
    document.querySelectorAll('.fpick').forEach((x) => x.classList.toggle('on', x === b));
  })
);
