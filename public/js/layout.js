// ───────── 4×6 레이아웃 정의 ─────────
// 프레임 PNG(투명 구멍)를 맨 위에 덮어씌우고, 사진은 구멍 뒤에 깔립니다.
// 구멍 좌표는 PNG의 투명 영역을 측정한 값이고, 테두리 밑으로 4px 더 깔아 틈이 안 보이게 했습니다.

const BLEED_X = 6;
const BLEED_Y = 4; // 3:2 비율이 유지되도록 가로:세로 = 3:2로 넓힘
const cell = (x, y, w, h) => ({ x: x - BLEED_X, y: y - BLEED_Y, w: w + BLEED_X * 2, h: h + BLEED_Y * 2 });

export const LAYOUTS = {
  // 기본형: 프레임 없이 흰 배경 + 하단 문구(시작 화면에서 입력). 스트립 2장 (왼쪽 사진 / 오른쪽 각 컷 영상)
  basic: {
    label: '기본형',
    desc: '문구 직접 입력 · 스트립 2장',
    width: 1200,
    height: 1800,
    background: '#ffffff',
    strips: [
      { x: 0, kind: 'photo' },
      { x: 600, kind: 'video' },
    ],
    stripWidth: 600,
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
    videoWidth: 800,
  },

  // 세로형: 2×6 스트립 2장 (왼쪽 사진 / 오른쪽 각 컷 영상). frame-portrait.png = 스트립 1장(600×1800)
  portrait: {
    label: 'SAP STAR 세로',
    desc: '스트립 2장 · 사진 + 영상',
    width: 1200,
    height: 1800,
    background: '#ffffff',
    strips: [
      { x: 0, kind: 'photo' },
      { x: 600, kind: 'video' },
    ],
    stripWidth: 600,
    cells: [cell(75, 190, 450, 300), cell(75, 550, 450, 300), cell(75, 910, 450, 300), cell(75, 1270, 450, 300)],
    cellPlaceholder: '#eeeeee',
    overlay: 'assets/frame-portrait.png',
    overlayScope: 'strip',
    videoWidth: 800,
  },

  // 가로형: 6×4, 2×2 격자. 사진 파일은 정지 컷, 영상 파일은 같은 판에서 각 컷이 움직임
  landscape: {
    label: 'SAP STAR 가로',
    desc: '2×2 격자',
    width: 1800,
    height: 1200,
    background: '#ffffff',
    strips: [{ x: 0, kind: 'both' }],
    stripWidth: 1800,
    cells: [cell(131, 100, 719, 480), cell(949, 100, 721, 480), cell(131, 620, 719, 479), cell(949, 620, 721, 479)],
    cellPlaceholder: '#eeeeee',
    overlay: 'assets/frame-landscape.png',
    overlayScope: 'sheet',
    videoWidth: 1200,
  },
};

export let LAYOUT = LAYOUTS.basic;
export function setLayout(id) {
  LAYOUT = LAYOUTS[id] || LAYOUTS.basic;
}

export const SHOTS = 4;
export const CELL_ASPECT = 3 / 2; // 카메라(80D) 원본 비율. 칸에 맞춰 자르는 건 그릴 때 처리
