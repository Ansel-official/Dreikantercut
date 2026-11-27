/**
 * 插件：宽银幕遮幅
 * 演示 overlay 类特效 API。
 */
export function activate(api) {
  api.registerEffect({
    id: 'letterbox',
    name: '宽银幕遮幅',
    category: '画幅',
    kind: 'overlay',
    params: [
      {
        key: 'ratio', label: '画幅比例', type: 'select', default: '2.39',
        options: [
          { value: '1.85', label: '1.85 : 1' },
          { value: '2', label: '2.00 : 1' },
          { value: '2.39', label: '2.39 : 1' },
          { value: '2.76', label: '2.76 : 1' },
        ],
      },
      { key: 'center', label: '垂直偏移', type: 'range', min: 0, max: 1, step: 0.01, default: 0.5 },
      { key: 'feather', label: '边缘羽化', type: 'range', min: 0, max: 24, step: 1, default: 0, unit: 'px' },
      { key: 'color', label: '遮幅颜色', type: 'color', default: '#000000' },
    ],
    apply(ctx, { w, h, p }) {
      const ratio = parseFloat(p.ratio) || 2.39;
      const visibleH = Math.min(h, w / ratio);
      const totalBar = Math.max(0, h - visibleH);
      const top = totalBar * (p.center ?? 0.5);
      const feather = Math.max(0, p.feather || 0);

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = p.color || '#000';

      if (feather > 0.5) {
        const gTop = ctx.createLinearGradient(0, top - feather, 0, top);
        gTop.addColorStop(0, 'rgba(0,0,0,0)');
        gTop.addColorStop(1, p.color || '#000');
        ctx.fillStyle = gTop;
        ctx.fillRect(0, Math.max(0, top - feather), w, feather);
        const gBot = ctx.createLinearGradient(0, h - totalBar + top, 0, h - totalBar + top + feather);
        gBot.addColorStop(0, p.color || '#000');
        gBot.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gBot;
        ctx.fillRect(0, h - totalBar + top, w, feather);
      }

      ctx.fillStyle = p.color || '#000';
      ctx.fillRect(0, 0, w, Math.max(0, top - (feather > 0.5 ? feather : 0)));
      ctx.fillRect(0, h - totalBar + top + (feather > 0.5 ? feather : 0), w, totalBar);
      ctx.restore();
    },
  });
}
