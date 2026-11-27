/**
 * 插件：RGB 分离（色差 / 故障感）
 * 演示 pixel 类特效 API —— 直接读写像素。
 */
export function activate(api) {
  api.registerEffect({
    id: 'rgbSplit',
    name: 'RGB 分离',
    category: '风格',
    kind: 'pixel',
    params: [
      { key: 'distance', label: '偏移', type: 'range', min: 0, max: 40, step: 0.5, default: 6, unit: 'px' },
      { key: 'angle', label: '角度', type: 'range', min: 0, max: 180, step: 1, default: 0, unit: '°' },
      { key: 'mix', label: '混合', type: 'range', min: 0, max: 1, step: 0.01, default: 1 },
    ],
    apply(ctx, { w, h, p }) {
      const dist = p.distance || 0;
      if (dist < 0.5 || (p.mix ?? 1) <= 0.001) return;
      const rad = ((p.angle || 0) * Math.PI) / 180;
      const dx = Math.round(Math.cos(rad) * dist);
      const dy = Math.round(Math.sin(rad) * dist);
      if (!dx && !dy) return;

      const img = ctx.getImageData(0, 0, w, h);
      const d = img.data;
      const src = new Uint8ClampedArray(d);
      const mix = p.mix ?? 1;

      for (let y = 0; y < h; y++) {
        const rowSrc = y * w;
        const rowR = (y - dy) * w;
        const rowB = (y + dy) * w;
        for (let x = 0; x < w; x++) {
          const i = (rowSrc + x) * 4;
          const xr = x - dx;
          const xb = x + dx;
          const iR = rowR + xr;
          const iB = rowB + xb;
          const r = xr >= 0 && xr < w && rowR >= 0 && rowR < w * h ? src[iR * 4] : src[i];
          const b = xb >= 0 && xb < w && rowB >= 0 && rowB < w * h ? src[iB * 4 + 2] : src[i + 2];
          d[i] = d[i] + (r - d[i]) * mix;
          d[i + 2] = d[i + 2] + (b - d[i + 2]) * mix;
        }
      }
      ctx.putImageData(img, 0, 0);
    },
  });
}
