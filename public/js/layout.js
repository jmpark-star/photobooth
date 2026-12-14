// ───────── 4×6 레이아웃 정의 (1200×1800px = 300dpi 기준) ─────────
// 나중에 프레임/문구가 정해지면 이 파일만 고치면 됩니다.
//
// overlay: 1200×1800 투명 PNG를 public/assets/ 에 넣고 경로를 적으면 맨 위에 덮어씌웁니다.

export const LAYOUT = {
  width: 1200,
  height: 1800,
  background: '#ffffff',

  // 왼쪽 스트립은 사진, 오른쪽 스트립은 각 컷의 영상
  strips: [
    { x: 0, kind: 'photo' },
    { x: 600, kind: 'video' },
  ],
  stripWidth: 600,

  // 스트립 안에서의 사진 칸 위치 (3:2, 카메라 비율과 동일)
  cells: [
    { x: 30, y: 30, w: 540, h: 360 },
    { x: 30, y: 410, w: 540, h: 360 },
    { x: 30, y: 790, w: 540, h: 360 },
    { x: 30, y: 1170, w: 540, h: 360 },
  ],

  footer: {
    y: 1530,
    h: 270,
    title: 'PHOTO BOOTH', // 임시 문구
    showDate: false,
    color: '#222222',
    font: "'Pretendard', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
  },

  cellPlaceholder: '#eeeeee',
  cutLine: true, // 두 스트립 사이 점선
  overlay: null, // 예: 'assets/frame.png'
};

export const SHOTS = LAYOUT.cells.length;
export const CELL_ASPECT = LAYOUT.cells[0].w / LAYOUT.cells[0].h;
