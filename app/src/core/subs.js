/**
 * 字幕：SRT 解析 / 生成。
 * 只做纯文本 + 时间轴，不涉及样式（样式在文字片段里）。
 */

/**
 * 解析 SRT。容忍 CRLF、序号缺失、逗号/点号毫秒分隔。
 * @returns {{start:number,end:number,text:string}[]}
 */
export function parseSRT(src) {
  if (!src) return [];
  const text = String(src).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const out = [];
  const re = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trimEnd());
    const idx = lines.findIndex((l) => re.test(l));
    if (idx < 0) continue;
    const m = lines[idx].match(re);
    const toSec = (h, mm, ss, ms) => +h * 3600 + +mm * 60 + +ss + Number(`0.${ms.padEnd(3, '0')}`);
    const start = toSec(m[1], m[2], m[3], m[4]);
    const end = toSec(m[5], m[6], m[7], m[8]);
    const body = lines.slice(idx + 1).join('\n').trim();
    if (!body) continue;
    const clean = body.replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').trim();
    if (!clean) continue;
    out.push({ start: Math.max(0, start), end: Math.max(start + 0.05, end), text: clean });
  }
  return out.sort((a, b) => a.start - b.start);
}

const pad = (n, l = 2) => String(n).padStart(l, '0');

function ts(sec) {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${pad(hh)}:${pad(mm)}:${pad(ss)},${pad(ms, 3)}`;
}

/**
 * 由文字片段生成 SRT。
 * @param {{start:number,duration:number,text?:{content:string}}[]} clips
 */
export function buildSRT(clips) {
  const list = clips
    .filter((c) => c.text && c.text.content)
    .slice()
    .sort((a, b) => a.start - b.start);
  return list
    .map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.start + c.duration)}\n${c.text.content}\n`)
    .join('\n');
}
