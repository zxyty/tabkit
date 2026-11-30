// 名词表和过关小测。
// 名词表：课文（引导、提示、过关讲解）里出现的名词，第一次出现时带一道虚线，点一下弹出一两句大白话的解释。词条在 lessons/glossary.json。
// 小测：课程里写了 quiz 的，过关以后在讲解下面出两三道选择题，点了当场告诉对错和原因。不记分，不挡下一课。
import GLOSSARY from '../../../lessons/glossary.json';

export type Term = { word: string; also?: string[]; text: string; lesson?: string };
export const TERMS = (GLOSSARY as any).terms as Term[];

const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };

const BY_WORD = new Map<string, Term>(); for (const t of TERMS) for (const w of [t.word, ...(t.also ?? [])]) BY_WORD.set(w, t);
/** 所有词拼成一条正则：长的排前面（「上拉电阻」先于「电阻」）；纯字母数字的词两边不能再贴着字母数字（GND 不认 GND2，LOW 不认 LOWER） */
const RE = new RegExp([...BY_WORD.keys()].sort((a, b) => b.length - a.length).map((w) => { const e = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return /^[A-Za-z0-9]+$/.test(w) ? `(?<![A-Za-z0-9])${e}(?![A-Za-z0-9])` : e; }).join('|'), 'g');

/** 把一段课文切成「文字 + 带解释的名词」。每个词条在一段里只标第一次；正在教这个词的那一课不标它 */
export function gloss(text: string, lessonId?: string, titleOf?: (id: string) => string | undefined): Array<string | HTMLElement> {
  const out: Array<string | HTMLElement> = [], seen = new Set<Term>(); let last = 0;
  for (const m of String(text ?? '').matchAll(RE)) {
    const t = BY_WORD.get(m[0])!; if (seen.has(t) || t.lesson === lessonId) continue; seen.add(t);
    if (m.index! > last) out.push(text.slice(last, m.index));
    out.push(el('button', { class: 'term', type: 'button', 'aria-label': `${m[0]}：是什么意思`, onclick: (e: MouseEvent) => { e.stopPropagation(); showTerm(t, e.currentTarget as HTMLElement, lessonId, titleOf); } }, m[0]));
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

let pop: HTMLElement | null = null;
function hide() { if (pop) { pop.remove(); pop = null; document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc, true); } }
const outside = (e: Event) => { if (pop && !pop.contains(e.target as Node)) hide(); };
const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
function showTerm(t: Term, anchor: HTMLElement, lessonId?: string, titleOf?: (id: string) => string | undefined) {
  hide();
  const title = t.lesson && t.lesson !== lessonId ? titleOf?.(t.lesson) : undefined;
  pop = el('div', { id: 'termpop', role: 'dialog', 'aria-label': t.word }, el('b', {}, t.word), el('p', {}, t.text),
    title ? el('a', { href: `?lesson=${t.lesson!.split('-')[0]}` }, `专门讲它的课：${title} ›`) : null);
  document.body.append(pop);
  // 放在词的下面；下面放不下就放上面；左右不出屏幕
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = document.documentElement.clientWidth, vh = innerHeight;
  pop.style.left = Math.max(8, Math.min(vw - w - 8, r.left)) + 'px';
  pop.style.top = Math.max(8, Math.min(vh - h - 8, r.bottom + 6 + h > vh - 8 && r.top - 6 - h > 8 ? r.top - 6 - h : r.bottom + 6)) + 'px';
  // 卡片是钉在屏幕上的：页面一滚，词就不在原地了，把卡片收掉
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', esc, true); addEventListener('scroll', hide, { capture: true, once: true, passive: true }); }, 0);
}

export type Quiz = Array<{ q: string; options: string[]; answer: number; why: string }>;
/** 过关以后的小测。答过的题记在 picked 里（按课程 id），重画面板时还在 */
const picked: Record<string, Record<number, number>> = {};
export function quizBox(quiz: Quiz | undefined, lessonId: string): HTMLElement | null {
  if (!quiz?.length) return null;
  const mine = (picked[lessonId] ??= {});
  const one = (item: Quiz[number], i: number) => {
    const why = el('p', { class: 'qwhy', hidden: true }), opts = item.options.map((o, k) => el('button', { class: 'opt', type: 'button', onclick: () => choose(k) }, o));
    const show = (k: number) => { opts.forEach((b, n) => { (b as HTMLButtonElement).disabled = true; b.classList.toggle('right', n === item.answer); b.classList.toggle('wrong', n === k && k !== item.answer); }); why.textContent = (k === item.answer ? '对。' : '不对。') + item.why; why.hidden = false; };
    const choose = (k: number) => { mine[i] = k; show(k); };
    if (mine[i] != null) show(mine[i]);
    return el('div', { class: 'q' }, el('p', {}, `${i + 1}. ${item.q}`), el('div', { class: 'opts' }, ...opts), why);
  };
  return el('div', { class: 'quiz' }, el('h4', {}, '考考自己'), el('small', {}, '不记分，答错了也能去下一课。'), ...quiz.map(one));
}
