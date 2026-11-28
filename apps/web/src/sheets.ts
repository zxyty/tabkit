// 「手册」页：带着一个问题查数据手册的卡片。卡片内容在课程的 lesson.json（sheets）里；
// 示意图是照手册里的数自己重新画的（手册版权归厂家，这里不放原页面，只给链接）。
export type Sheet = { id: string; title: string; doc: string; page?: string; url?: string; figure?: string; intro: string; rows: Array<[string, string]>; tips: string[] };

const INK = '#e8e8ee', DIM = '#9a9aa6', LINE = '#5b5d6b', HOT = '#ffb340', BLUE = '#6fb6ff';
const t = (x: number, y: number, s: string, o: { size?: number; color?: string; anchor?: string; bold?: boolean } = {}) => `<text x="${x}" y="${y}" fill="${o.color ?? INK}" font-size="${o.size ?? 12}" text-anchor="${o.anchor ?? 'middle'}"${o.bold ? ' font-weight="700"' : ''}>${s}</text>`;
const box = (x: number, y: number, w: number, h: number, o: { stroke?: string; fill?: string; r?: number } = {}) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.r ?? 6}" fill="${o.fill ?? 'none'}" stroke="${o.stroke ?? LINE}" stroke-width="1.4"/>`;
const line = (x1: number, y1: number, x2: number, y2: number, color = LINE, dash = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1.4"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const pin = (x: number, y: number, n: string, color = INK) => `<circle cx="${x}" cy="${y}" r="9" fill="#17181d" stroke="${color}" stroke-width="1.8"/>` + t(x, y + 4, n, { size: 11, color, bold: true });

const FIGURES: Record<string, { h: number; svg: string; label: string }> = {
  anatomy: { h: 190, label: '一份手册常见的几个部分', svg: [
    ...([['封面：是什么、特点', 8], ['引脚图 / 尺寸图', 44], ['绝对最大值：超过会坏', 80], ['建议工作条件：平时这么用', 116], ['电气特性表：Min / Typ / Max', 152]] as Array<[string, number]>).map(([s, y], k) => box(60, y, 200, 28, { stroke: k === 2 ? '#ff6b7a' : k === 3 ? '#59e3a0' : LINE }) + t(160, y + 18, s, { size: 11.5 })),
    t(30, 26, '第 1 页', { size: 10, color: DIM }), t(30, 170, '往后翻', { size: 10, color: DIM }), line(30, 38, 30, 156, LINE, '3 3')] .join('') },
  pot: { h: 210, label: '3362P 引脚图（从有脚的底面看）和电路符号', svg: [
    t(80, 16, '从底面看（手册的画法）', { size: 11, color: DIM }), box(24, 26, 112, 118),
    line(40, 85, 120, 85, LINE, '4 3'), pin(46, 85, '1'), pin(114, 85, '3'), pin(80, 116, '2', HOT),
    line(46, 100, 46, 160), line(114, 100, 114, 160), t(80, 164, '5.08mm', { size: 10.5, color: DIM }), line(46, 156, 114, 156),
    line(142, 85, 154, 85), line(142, 116, 154, 116), line(148, 85, 148, 116), t(168, 105, '2.54', { size: 10.5, color: DIM }),
    t(250, 16, '电路符号', { size: 11, color: DIM }),
    `<polyline points="196,110 208,110 213,98 223,122 233,98 243,122 253,98 263,122 273,98 278,110 296,110" fill="none" stroke="${INK}" stroke-width="1.6"/>`,
    pin(192, 110, '1'), pin(304, 110, '3'), pin(248, 52, '2', HOT), line(248, 61, 248, 92, HOT), `<path d="M243 86 L248 96 L253 86 Z" fill="${HOT}"/>`,
    t(248, 34, 'WIPER 滑动端', { size: 11, color: HOT }), t(192, 136, 'CCW', { size: 10.5, color: DIM }), t(304, 136, 'CW', { size: 10.5, color: DIM }),
    t(160, 194, '两头（1、3）接电源和地，中间的 2 号接信号', { size: 11.5, color: BLUE })].join('') },
  ldr: { h: 200, label: '光敏电阻的阻值随亮度变化，两条线之间是 GL5528 在 10 Lux 时 10–20kΩ 的范围推出来的区间', svg: (() => {
    const X = (lux: number) => 46 + (Math.log10(lux) / 3) * 254, Y = (ohm: number) => 22 + ((Math.log10(1e5) - Math.log10(ohm)) / (5 - Math.log10(300))) * 140;
    const curve = (r10: number) => [1, 10, 100, 1000].map((l) => `${X(l)},${Y(r10 * Math.pow(l / 10, -0.6))}`).join(' ');
    return [line(46, 162, 300, 162), line(46, 22, 46, 162), ...[1, 10, 100, 1000].map((l) => line(X(l), 22, X(l), 162, '#31323c') + t(X(l), 176, String(l), { size: 10, color: DIM })),
      ...([[1e5, '100k'], [1e4, '10k'], [1e3, '1k']] as Array<[number, string]>).map(([o, s]) => line(46, Y(o), 300, Y(o), '#31323c') + t(40, Y(o) + 3.5, s, { size: 10, color: DIM, anchor: 'end' })),
      `<polygon points="${curve(20000)} ${curve(10000).split(' ').reverse().join(' ')}" fill="rgba(255,179,64,.18)"/>`, `<polyline points="${curve(20000)}" fill="none" stroke="${HOT}" stroke-width="1.6"/>`, `<polyline points="${curve(10000)}" fill="none" stroke="${HOT}" stroke-width="1.6"/>`,
      line(X(10), Y(20000), X(10), Y(10000), INK), t(X(10) + 6, Y(20000) - 6, '手册给的：10 Lux 时 10–20kΩ', { size: 10.5, anchor: 'start' }),
      t(173, 192, '亮度（Lux），越往右越亮', { size: 10.5, color: DIM }), t(52, 16, '阻值（Ω）', { size: 10.5, color: DIM, anchor: 'start' }), t(298, 150, '其余亮度按 γ = 0.6 推算', { size: 10, color: DIM, anchor: 'end' })].join('');
  })() },
  esp: { h: 190, label: '供电 3.3 伏时引脚电压的几条线：低电平上限、高电平下限、最高允许值', svg: (() => {
    const Y = (v: number) => 166 - (v / 5.4) * 150;
    const band = (a: number, b: number, c: string) => `<rect x="70" y="${Y(b)}" width="74" height="${Y(a) - Y(b)}" fill="${c}"/>`;
    return [band(0, 0.825, 'rgba(111,182,255,.30)'), band(2.475, 3.6, 'rgba(89,227,160,.30)'), band(3.6, 5.4, 'rgba(255,95,114,.28)'), box(70, Y(5.4), 74, 150, { r: 2 }),
      ...([[0, '0 V'], [0.825, '0.825 V = 0.25 × VDD'], [2.475, '2.475 V = 0.75 × VDD'], [3.6, '3.6 V = VDD + 0.3'], [5, '5 V']] as Array<[number, string]>).map(([v, s]) => line(144, Y(v), 156, Y(v), v >= 3.6 ? '#ff6b7a' : LINE) + t(160, Y(v) + 4, s, { size: 10.5, anchor: 'start', color: v >= 3.6 ? '#ff8f9a' : INK })),
      t(107, Y(0.4), '读到 0', { size: 11 }), t(107, Y(3.05), '读到 1', { size: 11 }), t(107, Y(4.5), '超过上限', { size: 11, color: '#ffb3bb' }), t(107, Y(1.65), '说不准', { size: 11, color: DIM }),
      t(36, Y(2.7), 'VDD =', { size: 10.5, color: DIM }), t(36, Y(2.3), '3.3 V', { size: 10.5, color: DIM }), t(160, 184, '引脚上的电压', { size: 10.5, color: DIM })].join('');
  })() },
  switch: { h: 120, label: '拨动开关的电路图：中间脚接两边之一，没有写拨柄方向和脚的对应', svg: [
    pin(80, 80, '?'), pin(160, 80, 'C', HOT), pin(240, 80, '?'), line(160, 71, 160, 40, HOT), line(160, 40, 80, 40, INK), line(80, 40, 80, 71), line(160, 40, 240, 40, DIM, '5 4'), line(240, 40, 240, 71, DIM, '5 4'),
    t(160, 22, '拨柄往哪边，实线就接哪边：手册没画', { size: 11.5 }), t(160, 112, '用万用表通断档量一下', { size: 11.5, color: BLUE })].join('') },
};
export const figureSvg = (name?: string) => { const f = name ? FIGURES[name] : null; return f ? `<svg class="dsfig" viewBox="0 0 320 ${f.h}" role="img" aria-label="${f.label}">${f.svg}</svg>` : ''; };

type El = (tag: string, attrs?: Record<string, any>, ...kids: any[]) => HTMLElement;
/** 画出「手册」页。pick 是现在选中的那张卡 */
export function renderSheets(el: El, sheets: Sheet[], pick: string, onPick: (id: string) => void): Node[] {
  const s = sheets.find((x) => x.id === pick) ?? sheets[0];
  const tabs = el('div', { class: 'dstabs', role: 'tablist' }, ...sheets.map((x) => el('button', { role: 'tab', 'aria-selected': String(x.id === s.id), onclick: () => onPick(x.id) }, x.title)));
  const fig = el('div', { class: 'dsfigure' }); fig.innerHTML = figureSvg(s.figure);       // 图是上面写死的，不含外来内容
  return [tabs, el('h3', {}, s.title), el('p', { class: 'dim' }, s.intro),
    el('div', { class: 'dsdoc' }, el('span', {}, s.doc + (s.page ? ' · ' + s.page : '')), s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, '打开原文 ↗') : null),
    ...(s.figure ? [fig, el('p', { class: 'dsnote' }, '示意图是照手册里的数重新画的，以原文为准。')] : []),
    el('h4', {}, s.id === 'how' ? '想知道什么 → 去哪找' : '手册里这么写'),
    ...s.rows.map(([k, v]) => el('div', { class: 'dsrow' }, el('span', {}, k), v ? el('b', {}, v) : null)),
    el('h4', {}, '看的时候注意'), ...s.tips.map((x) => el('p', { class: 'dstip' }, x))];
}
