// Canon EOS 카메라 USB 제어 (PTP over WebUSB)
// 참고: libgphoto2 의 Canon EOS 구현과 같은 명령 순서를 따릅니다.

const T = { CMD: 1, DATA: 2, RESP: 3, EVENT: 4 };

export const OP = {
  GetDeviceInfo: 0x1001,
  OpenSession: 0x1002,
  CloseSession: 0x1003,
  GetObject: 0x1009,
  EOS_RemoteRelease: 0x910f,
  EOS_SetDevicePropValueEx: 0x9110,
  EOS_SetRemoteMode: 0x9114,
  EOS_SetEventMode: 0x9115,
  EOS_GetEvent: 0x9116,
  EOS_TransferComplete: 0x9117,
  EOS_PCHDDCapacity: 0x911a,
  EOS_RemoteReleaseOn: 0x9128,
  EOS_RemoteReleaseOff: 0x9129,
  EOS_GetViewFinderData: 0x9153,
};

export const RC = {
  OK: 0x2001,
  OperationNotSupported: 0x2005,
  DeviceBusy: 0x2019,
  SessionAlreadyOpen: 0x201e,
  EOS_NotReady: 0xa102,
};

const PROP = {
  CaptureDestination: 0xd11c, // 4 = PC(RAM), 2 = 메모리카드
  EVFOutputDevice: 0xd1b0, // 0 = 끔, 1 = 카메라 LCD, 2 = PC
  EVFMode: 0xd1b3,
};

const EV = {
  ObjectAddedEx: 0xc181,
  ObjectAddedEx64: 0xc1a7,
};

const CHUNK = 512 * 1024; // packet size(512)의 배수여야 함

const hex = (n) => '0x' + n.toString(16).padStart(4, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class PtpUsb {
  constructor(device) {
    this.dev = device;
    this.tid = 1;
    this.lock = Promise.resolve();
  }

  async open() {
    const dev = this.dev;
    if (!dev.opened) await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);
    let found = null;
    for (const iface of dev.configuration.interfaces) {
      for (const alt of iface.alternates) {
        if (alt.interfaceClass === 6) found = { iface, alt };
      }
    }
    if (!found) throw new Error('PTP 인터페이스를 찾지 못했어요 (카메라가 맞나요?)');
    try {
      await dev.claimInterface(found.iface.interfaceNumber);
    } catch (e) {
      throw new Error('카메라 USB를 점유하지 못했어요. 다른 앱(갤러리 가져오기, EOS Utility 등)이 쓰고 있는지 확인하세요. ' + e.message);
    }
    this.ifaceNumber = found.iface.interfaceNumber;
    for (const ep of found.alt.endpoints) {
      if (ep.type === 'bulk' && ep.direction === 'in') this.epIn = ep.endpointNumber;
      if (ep.type === 'bulk' && ep.direction === 'out') this.epOut = ep.endpointNumber;
    }
    if (!this.epIn || !this.epOut) throw new Error('USB 엔드포인트를 찾지 못했어요');
  }

  async close() {
    try {
      await this.dev.releaseInterface(this.ifaceNumber);
    } catch {}
    try {
      await this.dev.close();
    } catch {}
  }

  static container(type, code, tid, params = [], payload = null) {
    const plen = payload ? payload.byteLength : 0;
    const len = 12 + params.length * 4 + plen;
    const buf = new Uint8Array(len);
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, len, true);
    dv.setUint16(4, type, true);
    dv.setUint16(6, code, true);
    dv.setUint32(8, tid, true);
    params.forEach((p, i) => dv.setUint32(12 + i * 4, p >>> 0, true));
    if (payload) buf.set(new Uint8Array(payload.buffer || payload, payload.byteOffset || 0, plen), 12 + params.length * 4);
    return buf;
  }

  async _out(buf) {
    const r = await this.dev.transferOut(this.epOut, buf);
    if (r.status === 'stall') {
      await this.dev.clearHalt('out', this.epOut);
      throw new Error('USB 전송 중단(stall)');
    }
  }

  async _in(len) {
    const r = await this.dev.transferIn(this.epIn, len);
    if (r.status === 'stall') {
      await this.dev.clearHalt('in', this.epIn);
      throw new Error('USB 수신 중단(stall)');
    }
    return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
  }

  async _readContainer() {
    let first;
    // 데이터 길이가 packet 배수면 0바이트 패킷(ZLP)이 따라오므로 건너뜀
    do {
      first = await this._in(CHUNK);
    } while (first.byteLength === 0);
    const dv = new DataView(first.buffer, first.byteOffset, first.byteLength);
    const len = dv.getUint32(0, true);
    const type = dv.getUint16(4, true);
    const code = dv.getUint16(6, true);
    const tid = dv.getUint32(8, true);
    let full;
    if (first.byteLength >= len) {
      full = first.subarray(0, len);
    } else {
      full = new Uint8Array(len);
      full.set(first, 0);
      let got = first.byteLength;
      while (got < len) {
        const want = Math.min(CHUNK, Math.ceil((len - got) / 512) * 512);
        const part = await this._in(want);
        if (part.byteLength === 0) continue;
        full.set(part.subarray(0, Math.min(part.byteLength, len - got)), got);
        got += part.byteLength;
      }
    }
    return { type, code, tid, payload: full.subarray(12) };
  }

  // 한 번에 하나의 트랜잭션만 (라이브뷰/촬영/이벤트가 동시에 호출되므로 직렬화)
  transaction(code, params = [], dataOut = null) {
    const run = this.lock.then(() => this._tx(code, params, dataOut));
    this.lock = run.catch(() => {});
    return run;
  }

  async _tx(code, params, dataOut) {
    const tid = this.tid++;
    await this._out(PtpUsb.container(T.CMD, code, tid, params));
    if (dataOut) await this._out(PtpUsb.container(T.DATA, code, tid, [], dataOut));
    let c = await this._readContainer();
    let data = null;
    if (c.type === T.DATA) {
      data = c.payload;
      c = await this._readContainer();
    }
    if (c.type !== T.RESP) throw new Error(`PTP 응답 형식 오류 (type ${c.type})`);
    const pdv = new DataView(c.payload.buffer, c.payload.byteOffset, c.payload.byteLength);
    const rparams = [];
    for (let i = 0; i + 4 <= c.payload.byteLength; i += 4) rparams.push(pdv.getUint32(i, true));
    return { code: c.code, params: rparams, data };
  }
}

export class CanonCamera {
  constructor(device) {
    this.usb = new PtpUsb(device);
    this.device = device;
    this.newObjects = [];
    this.liveView = false;
  }

  get name() {
    return this.device.productName || 'Canon';
  }

  async tx(code, params, dataOut) {
    return this.usb.transaction(code, params, dataOut);
  }

  async txOk(code, params, dataOut, what) {
    const r = await this.tx(code, params, dataOut);
    if (r.code !== RC.OK) throw new Error(`${what || hex(code)} 실패 (${hex(r.code)})`);
    return r;
  }

  async connect() {
    await this.usb.open();
    const r = await this.tx(OP.OpenSession, [1]);
    if (r.code !== RC.OK && r.code !== RC.SessionAlreadyOpen) throw new Error(`세션 열기 실패 (${hex(r.code)})`);
    await this.txOk(OP.EOS_SetRemoteMode, [1], null, '원격 모드');
    await this.txOk(OP.EOS_SetEventMode, [1], null, '이벤트 모드');
    await this.pollEvents();
    // 촬영 이미지를 카드 대신 PC(RAM)로 받기
    await this.setProp(PROP.CaptureDestination, 4);
    await this.tx(OP.EOS_PCHDDCapacity, [0x0fffffff, 0x1000, 1]);
    await this.pollEvents();
  }

  async disconnect() {
    try {
      if (this.liveView) await this.stopLiveView();
      await this.tx(OP.EOS_SetRemoteMode, [0]);
      await this.tx(OP.CloseSession, []);
    } catch {}
    await this.usb.close();
  }

  async setProp(prop, value) {
    const payload = new Uint8Array(12);
    const dv = new DataView(payload.buffer);
    dv.setUint32(0, 12, true);
    dv.setUint32(4, prop, true);
    dv.setUint32(8, value, true);
    return this.txOk(OP.EOS_SetDevicePropValueEx, [], payload, `속성 ${hex(prop)} 설정`);
  }

  async pollEvents() {
    const r = await this.tx(OP.EOS_GetEvent, []);
    if (r.code !== RC.OK || !r.data) return [];
    const d = r.data;
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const events = [];
    let off = 0;
    while (off + 8 <= d.byteLength) {
      const size = dv.getUint32(off, true);
      const type = dv.getUint32(off + 4, true);
      if (size < 8 || type === 0) break;
      if ((type === EV.ObjectAddedEx || type === EV.ObjectAddedEx64) && off + 12 <= d.byteLength) {
        const handle = dv.getUint32(off + 8, true);
        this.newObjects.push(handle);
      }
      events.push(type);
      off += size;
    }
    return events;
  }

  async startLiveView() {
    try {
      await this.setProp(PROP.EVFMode, 1);
    } catch {}
    await this.setProp(PROP.EVFOutputDevice, 2);
    this.liveView = true;
    await sleep(300);
  }

  async stopLiveView() {
    this.liveView = false;
    try {
      await this.setProp(PROP.EVFOutputDevice, 0);
    } catch {}
  }

  // 라이브뷰 JPEG 한 장 (아직 준비 안 됐으면 null)
  async getLiveViewFrame() {
    const r = await this.tx(OP.EOS_GetViewFinderData, [0x00200000, 0, 0]);
    if (r.code !== RC.OK || !r.data) return null;
    const d = r.data;
    let start = -1;
    for (let i = 0; i < d.length - 1; i++) {
      if (d[i] === 0xff && d[i + 1] === 0xd8) {
        start = i;
        break;
      }
    }
    if (start < 0) return null;
    let end = d.length;
    for (let i = d.length - 2; i > start; i--) {
      if (d[i] === 0xff && d[i + 1] === 0xd9) {
        end = i + 2;
        break;
      }
    }
    return new Blob([d.slice(start, end)], { type: 'image/jpeg' });
  }

  // 셔터 → 새 이미지 이벤트 대기 → JPEG 받아오기
  async capture(timeoutMs = 15000) {
    await this.pollEvents();
    this.newObjects = [];

    let r = await this.tx(OP.EOS_RemoteReleaseOn, [3, 0]);
    if (r.code === RC.OperationNotSupported) {
      await this.txOk(OP.EOS_RemoteRelease, [], null, '셔터');
    } else {
      if (r.code !== RC.OK) throw new Error(`셔터 실패 (${hex(r.code)}) - 초점(MF)을 확인하세요`);
      await this.tx(OP.EOS_RemoteReleaseOff, [3]);
    }

    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      await this.pollEvents();
      if (this.newObjects.length) {
        const handle = this.newObjects.shift();
        const obj = await this.txOk(OP.GetObject, [handle], null, '이미지 받기');
        await this.tx(OP.EOS_TransferComplete, [handle]);
        return new Blob([obj.data], { type: 'image/jpeg' });
      }
      await sleep(100);
    }
    throw new Error('촬영 이미지를 받지 못했어요 (시간 초과)');
  }
}

export function webUsbAvailable() {
  return 'usb' in navigator;
}

export async function requestCanon() {
  return navigator.usb.requestDevice({ filters: [{ vendorId: 0x04a9 }] });
}

export async function findPairedCanon() {
  const list = await navigator.usb.getDevices();
  return list.find((d) => d.vendorId === 0x04a9) || null;
}
