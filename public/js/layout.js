// ───────── 레이아웃 정의 ─────────
// 한 장의 결과물은 "조각(piece)" 여러 개로 이루어집니다. 사진 조각은 정지 사진, 영상 조각은 각 컷이 움직여요.
// 프레임 PNG(투명 구멍)는 조각마다 맨 위에 덮고, 사진은 구멍 뒤에 깔립니다.
// 구멍 좌표는 PNG의 투명 영역을 측정한 값이고, 테두리 밑으로 4px 더 깔아 틈이 안 보이게 했습니다.

const BLEED = 4;
const cell = (x, y, w, h) => ({ x: x - BLEED, y: y - BLEED, w: w + BLEED * 2, h: h + BLEED * 2 });

export const LAYOUTS = {
  // 기본형: 프레임 없이 흰 배경 + 하단 문구(시작 화면에서 입력). 스트립 2장 (왼쪽 사진 / 오른쪽 각 컷 영상)
  basic: {
    label: '기본형',
    desc: '문구 직접 입력 · 스트립 2장',
    width: 1200,
    height: 1800,
    background: '#ffffff',
    pieces: [
      { x: 0, y: 0, kind: 'photo' },
      { x: 600, y: 0, kind: 'video' },
    ],
    pieceWidth: 600,
    pieceHeight: 1800,
    cells: [
      { x: 30, y: 30, w: 540, h: 360 },
      { x: 30, y: 410, w: 540, h: 360 },
      { x: 30, y: 790, w: 540, h: 360 },
      { x: 30, y: 1170, w: 540, h: 360 },
    ],
    footer: {
      y: 1530,
      h: 270,
      title: 'PHOTO BOOTH',
      color: '#222222',
      font: "'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
    },
    cellPlaceholder: '#eeeeee',
    cutLine: true,
    overlay: null,
    photoScale: 2,
    videoWidth: 800,
  },

  // 세로형: 스트립 2장 (왼쪽 사진 / 오른쪽 각 컷 영상). frame-portrait.png = 스트립 1장(600×1800)
  portrait: {
    label: 'SAP STAR 세로',
    desc: '스트립 2장 · 사진 + 영상',
    width: 1200,
    height: 1800,
    background: '#ffffff',
    pieces: [
      { x: 0, y: 0, kind: 'photo' },
      { x: 600, y: 0, kind: 'video' },
    ],
    pieceWidth: 600,
    pieceHeight: 1800,
    cells: [cell(46, 192, 507, 315), cell(46, 548, 507, 317), cell(46, 912, 507, 316), cell(46, 1268, 507, 317)],
    cellPlaceholder: '#eeeeee',
    overlay: 'assets/frame-portrait.png',
    photoScale: 2,
    videoWidth: 800,
  },

  // 가로형: 2×2 프레임(1800×1200)을 위아래로 겹친 한 장 (위 = 사진, 아래 = 각 컷 영상)
  landscape: {
    label: 'SAP STAR 가로',
    desc: '2×2 · 위 사진 / 아래 영상',
    width: 1800,
    height: 2400,
    background: '#ffffff',
    pieces: [
      { x: 0, y: 0, kind: 'photo' },
      { x: 0, y: 1200, kind: 'video' },
    ],
    pieceWidth: 1800,
    pieceHeight: 1200,
    cells: [cell(137, 191, 742, 393), cell(920, 192, 742, 390), cell(137, 622, 742, 421), cell(920, 622, 742, 421)],
    cellPlaceholder: '#eeeeee',
    overlay: 'assets/frame-landscape.png',
    photoScale: 1.4,
    videoWidth: 1200,
  },
  // 유연주 피겨 초급 합격 기념 프레임: 2026-12-27
  skating: {
    label: '유연주 피겨 세로',
    desc: '스트립 2장 · 사진 + 영상',
    width: 1200,
    height: 1800,
    background: '#ffffff',
    pieces: [
      { x: 0, y: 0, kind: 'photo' },
      { x: 600, y: 0, kind: 'video' },
    ],
    pieceWidth: 600,
    pieceHeight: 1800,
    cells: [cell(43, 214, 514, 328), cell(43, 587, 514, 330), cell(43, 956, 514, 309), cell(43, 1309, 514, 323)],
    cellPlaceholder: '#eeeeee',
    overlay: 'assets/frame-skating-20261227.webp',
    photoScale: 2,
    videoWidth: 800,
  },

};

export let LAYOUT = LAYOUTS.basic;
export function setLayout(id) {
  LAYOUT = LAYOUTS[id] || LAYOUTS.basic;
}

export const SHOTS = 4;
export const CELL_ASPECT = 3 / 2; // 카메라(80D) 원본 비율. 칸에 맞춰 자르는 건 그릴 때 처리
