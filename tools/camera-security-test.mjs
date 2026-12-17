// node tools/camera-security-test.mjs
import assert from 'node:assert/strict';
import { WebcamSource, listVideoInputs } from '../public/js/sources.js';
import worker from '../cloudflare/worker.js';

const devices = [
  { kind: 'videoinput', deviceId: 'internal', label: 'Tablet front camera' },
  { kind: 'videoinput', deviceId: 'capture', label: 'USB Video' },
];
let constraints, stopped = 0, ended;
const track = {
  label: 'USB Video', readyState: 'live',
  stop() { stopped++; this.readyState = 'ended'; },
  addEventListener(_, fn) { ended = fn; },
};
const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
let enumerated = 0;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  mediaDevices: {
    async enumerateDevices() { return ++enumerated === 1 ? devices.map(d => ({...d, label: ''})) : devices; },
    async getUserMedia(opts) { constraints = opts; track.readyState = 'live'; return stream; },
  },
}});
globalThis.document = { createElement() { return {
  videoWidth: 1280, videoHeight: 720, readyState: 2,
  async play() {}, pause() {}, requestVideoFrameCallback() {},
}; }};
assert.deepEqual(await listVideoInputs(true), devices);
assert.equal(stopped, 1, 'temporary permission stream released');
await assert.rejects(new WebcamSource('', 'hdmi').start(), /캡처보드를 선택/);
const camera = new WebcamSource('capture', 'hdmi');
assert.equal(camera.kind, 'hdmi');
await camera.start();
assert.deepEqual(constraints.video.deviceId, { exact: 'capture' });
assert.equal(constraints.video.facingMode, undefined);
assert.equal(camera.label, 'USB Video');
assert.ok(camera.frame);
ended();
assert.equal(camera.stream, null);
assert.equal(camera.frame, null);
await assert.rejects(camera.capturePhoto(), /카메라 영상이 중단/);
assert.equal(stopped, 2);
const auto = new WebcamSource();
await auto.start();
assert.equal(constraints.video.deviceId, undefined);
assert.equal(constraints.video.facingMode, undefined);
await auto.stop();
navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('missing', 'NotFoundError'); };
await assert.rejects(new WebcamSource('capture').start(), /선택한 카메라/);

const kv = new Map();
const env = { BOOTH_KEY: 'test-only-secret', TTL_DAYS: '7', BOOTH: {
  async put(k, data) { kv.set(k, data); },
  async get(k) { return kv.has(k) ? new ReadableStream({start(c) {c.close();}}) : null; },
  async getWithMetadata(k) { return { value: kv.get(k), metadata: null }; },
}};
const req = (path, opts) => new Request('https://example.test' + path, opts);
let r = await worker.fetch(req('/api/sessions', {method:'POST'}), env);
assert.equal(r.status, 401);
r = await worker.fetch(req('/api/sessions', {method:'POST', headers:{'X-Booth-Key':env.BOOTH_KEY}}), env);
const {id} = await r.json();
assert.match(id, /^[a-f0-9]{32}$/);
const path = '/api/sessions/' + id + '/files/photo.jpg';
r = await worker.fetch(req(path, {method:'PUT', body:'test'}), env);
assert.equal(r.status, 401);
r = await worker.fetch(req(path, {method:'PUT', body:'test', headers:{'X-Booth-Key':env.BOOTH_KEY}}), env);
assert.equal(r.status, 200);
r = await worker.fetch(req('/s/' + id), env);
assert.match(r.headers.get('Cache-Control'), /no-store/);
assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
r = await worker.fetch(req('/s/' + id + '/photo.jpg'), env);
assert.match(r.headers.get('Cache-Control'), /no-store/);
assert.match(r.headers.get('X-Robots-Tag'), /noindex/);
r = await worker.fetch(req('/s/' + id + '/photo.jpg', {headers:{Range:'bytes=0-1'}}), env);
assert.equal(r.status, 206);
assert.equal(await r.text(), 'te');
console.log('Camera selection / permission cleanup / Worker authorization / QR privacy: PASS');
