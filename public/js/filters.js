// SODA 꾸안꾸 스타일 필터 프리셋
// LUT(채널별 256값 변환표) + 채도 조정 + 비네팅

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0);

// lift: 검정 올리기(0~1), gain: 전체 밝기 배수, gamma: 중간톤 밝기(>1 밝아짐)
function makeLUT(lift, gain, gamma) {
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i / 255;
    v = v * (1 - lift) + lift;
    v *= gain;
    v = Math.pow(Math.max(0, v), 1 / gamma);
    lut[i] = clamp(v * 255);
  }
  return lut;
}

export const FILTER_NAMES = ['없음', '소다', '뽀얀', '맑음', '봄'];

const PRESETS = {
  // 밝고 자연스러운, 살짝 따뜻한 — SODA 기본 느낌
  소다: {
    rLUT: makeLUT(0.045, 1.04, 1.03),
    gLUT: makeLUT(0.035, 1.02, 1.01),
    bLUT: makeLUT(0.025, 1.00, 0.99),
    sat: 0.90,
    vignette: 0.10,
  },
  // 뽀얗고 아련한 — 검정 크게 올려 흰 안개 낀 느낌
  뽀얀: {
    rLUT: makeLUT(0.08, 1.07, 1.10),
    gLUT: makeLUT(0.075, 1.06, 1.08),
    bLUT: makeLUT(0.08, 1.05, 1.07),
    sat: 0.78,
    vignette: 0.04,
  },
  // 차갑고 맑은, 파랑 살짝 더
  맑음: {
    rLUT: makeLUT(0.02, 1.01, 0.98),
    gLUT: makeLUT(0.03, 1.02, 1.00),
    bLUT: makeLUT(0.045, 1.045, 1.03),
    sat: 0.93,
    vignette: 0.15,
  },
  // 따뜻한 봄 느낌 — 빨강 올리고 파랑 살짝 내림
  봄: {
    rLUT: makeLUT(0.06, 1.055, 1.07),
    gLUT: makeLUT(0.04, 1.025, 1.03),
    bLUT: makeLUT(0.02, 0.97, 0.94),
    sat: 0.95,
    vignette: 0.08,
  },
};

/**
 * canvas ctx의 특정 셀 영역에 필터를 적용합니다.
 * lx, ly, lw, lh: layout 좌표 (ctx.setTransform(scale,…) 기준)
 * scale: canvas 물리 픽셀 / layout 단위
 */
export function applyFilter(ctx, lx, ly, lw, lh, scale, name) {
  if (!name || name === '없음') return;
  const preset = PRESETS[name];
  if (!preset) return;

  // getImageData/putImageData 는 항상 canvas 물리 픽셀 좌표
  const px = Math.round(lx * scale);
  const py = Math.round(ly * scale);
  const pw = Math.max(1, Math.round(lw * scale));
  const ph = Math.max(1, Math.round(lh * scale));

  const id = ctx.getImageData(px, py, pw, ph);
  const d = id.data;
  const { rLUT, gLUT, bLUT, sat } = preset;

  for (let i = 0; i < d.length; i += 4) {
    let r = rLUT[d[i]];
    let g = gLUT[d[i + 1]];
    let b = bLUT[d[i + 2]];
    if (sat < 1) {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = gray + (r - gray) * sat;
      g = gray + (g - gray) * sat;
      b = gray + (b - gray) * sat;
      d[i]     = clamp(r);
      d[i + 1] = clamp(g);
      d[i + 2] = clamp(b);
    } else {
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  ctx.putImageData(id, px, py);

  // 비네팅: transform(scale)이 살아있으므로 layout 좌표로 그림
  if (preset.vignette > 0) {
    const cx = lx + lw / 2;
    const cy = ly + lh / 2;
    const radius = Math.sqrt(lw * lw + lh * lh) / 2;
    const grad = ctx.createRadialGradient(cx, cy, radius * 0.4, cx, cy, radius);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(0,0,0,${preset.vignette})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(lx, ly, lw, lh);
    ctx.restore();
  }
}
