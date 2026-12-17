// 꾸안꾸 필터 프리셋 (LUT 기반)

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0);

// lift: 검정 올리기(0~1), gain: 전체 밝기 배수, gamma: 중간톤 곡선(>1 밝아짐)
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

export const FILTER_NAMES = ['없음', '맑음', '무드', '흑백'];

const PRESETS = {
  // 차갑고 맑은, 파랑 살짝 더 / 기존 대비 밝기 +3스텝, 선명도 -6스텝
  맑음: {
    rLUT: makeLUT(0.02, 1.04, 0.98),
    gLUT: makeLUT(0.03, 1.05, 1.00),
    bLUT: makeLUT(0.045, 1.075, 1.03),
    sat: 0.93,
    vignette: 0.15,
    blur: 0.3, // 선명도 -6 (기존 -10 = blur 0.5px 기준)
  },
  // 밝기 +8 / 대비 -5 / 선명도 -16 / 온도 -5(쿨) / 빨강 +2
  무드: {
    rLUT: makeLUT(0.025, 1.040, 1.03), // 온도 -5(R 소폭 하락) + 빨강 +2 → 거의 중립
    gLUT: makeLUT(0.018, 1.055, 1.01),
    bLUT: makeLUT(0.022, 1.075, 1.03), // 파랑 올려 쿨 톤
    sat: 0.93,
    vignette: 0.08,
    blur: 0.8, // 기존 0.5 + 0.3 (선명도 -6 추가)
  },
  // 흑백: 채도 0, 살짝 대비 있는 클래식 B&W
  흑백: {
    rLUT: makeLUT(0.012, 0.98, 0.93),
    gLUT: makeLUT(0.012, 1.02, 0.93), // 그린 채널 살짝 올려 자연스러운 B&W
    bLUT: makeLUT(0.012, 0.94, 0.93),
    sat: 0,
    vignette: 0.18,
    blur: 0,
  },
};

export function getFilterBlur(name) {
  return (name && PRESETS[name]?.blur) || 0;
}

/**
 * canvas ctx의 특정 셀 영역에 필터 적용.
 * lx, ly, lw, lh: layout 좌표 (ctx.setTransform(scale,…) 기준)
 */
export function applyFilter(ctx, lx, ly, lw, lh, scale, name) {
  if (!name || name === '없음') return;
  const preset = PRESETS[name];
  if (!preset) return;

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
