// 课程页面：3D 工作台上接线 → 通电（真固件 + 电路求解）→ 回放 → 「为什么」证据链 → 提示 / 修好 → 过关。
// 用 ?lesson=02 选课（默认第 1 课）。
import { schematic, compareWiring } from '../../../packages/board/src/schematic.ts';
import { canSerial, flashReal, flashVirtual, FlashError, type FlashProgress } from './flash.ts';
import { createScene, terminalPos, layoutBoards, boardIds, stripOf, allHoles, perfHole, perfAdjacent, type Moment } from './scene.ts';
import { setupAI } from './ai.ts';
import { customDefs, addCustom, removeCustom, setReal } from './mylib.ts';
import { openPartLab } from './partlab.ts';
import { renderSheets, type Sheet } from './sheets.ts';
import { listProjects, loadProject, saveProject, deleteProject, newProject, importProject, exportProject, benchLesson, wantChecks, cleanWants, footprint, placeHint, freshId, espPlacement, DEFAULT_CODE, TEMPLATES, type Project } from './bench.ts';
import { buildNetlist, ohmsNow, attrsOf, type Diagram, type PartDef } from '../../../packages/board/src/index.ts';
import { Circuit, fmt } from '../../../packages/circuit/src/index.ts';
import { applyOps, type Op, type Run, type Step, type Firmware } from '../../../packages/lessons-sdk/src/index.ts';

import CURRICULUM from '../../../lessons/curriculum.json';
import { gloss as glossRaw, quizBox } from './gloss.ts';
import { openRealSerial, guessBaud } from './rserial.ts';
// 一百多课的课文、起始电路、程序加起来有一兆多：首屏只带每一课的名字和项目信息（选课、步骤条要用），其余只取现在这一课的
// @ts-ignore 这个模块是 vite.config.ts 里现生成的
import LESSON_INDEX from 'virtual:lesson-index';
const LESSONS = LESSON_INDEX as Record<string, any>;
const LESSON_FILES = import.meta.glob('../../../lessons/*/lesson.json', { import: 'default' }) as Record<string, () => Promise<any>>;
const START_FILES = import.meta.glob('../../../lessons/*/start.json', { import: 'default' }) as Record<string, () => Promise<any>>;
const RAW_FILES = import.meta.glob('../../../lessons/*/*.{ino,hex,py}', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>;
const defs = { ...Object.fromEntries(Object.entries(import.meta.glob('../../../parts/*/part.json', { eager: true, import: 'default' })).map(([, d]: any) => [d.id, d])), ...customDefs() } as Record<string, PartDef>;
const params = new URLSearchParams(location.search);
/** 自由搭建：?bench=工程号。不跟课程走，工程存在浏览器里 */
const BENCH = params.has('bench');
let project: Project | null = null;
// ?bench=new-uno 这样的链接：直接照某个起点新建一个工程
if (BENCH) { const fresh = /^new-([a-z0-9]+)$/.exec(params.get('bench') ?? '')?.[1]; project = (fresh && TEMPLATES.some((t) => t.id === fresh) ? newProject(fresh, defs) : null) ?? loadProject(params.get('bench')!) ?? listProjects()[0] ?? newProject('esp32', defs); if (project.id !== params.get('bench')) history.replaceState(null, '', `?bench=${project.id}`); }
/** 课程表 lessons/curriculum.json 决定分哪几个阶段、先学什么，课号按它算。目录名只是固定的编号：链接和学习记录靠它，挪顺序不改 */
const numOf = (dir: string) => dir.slice(0, dir.indexOf('-')), dirOf = (k: string) => k.split('/').at(-2)!, keyOf = (dir: string) => `../../../lessons/${dir}/lesson.json`;
const ORDER = CURRICULUM.stages.flatMap((s) => s.lessons), COURSE = CURRICULUM.stages.filter((s) => !s.project).flatMap((s) => s.lessons);
const lessonLabel = (k: string) => (LESSONS[k].project ? `第 ${LESSONS[k].project.stage} 关` : `第 ${COURSE.indexOf(dirOf(k))} 课`);
const wanted = params.get('lesson') ?? '00';
const lessonKey = Object.keys(LESSONS).sort().find((k) => numOf(dirOf(k)) === wanted) ?? Object.keys(LESSONS).sort().find((k) => dirOf(k).startsWith(wanted)) ?? Object.keys(LESSONS).sort()[0];
const lessonDir = lessonKey.slice(0, lessonKey.lastIndexOf('/') + 1);
// 现在这一课的全部内容；自由搭建时板上有屏幕、温湿度模块的话要带它们的驱动，这两个文件也先取来
const LIBS = ['03-esp32-oled/ssd1306.py', '07-esp32-sensor/aht20.py'];
const [fullLesson, fullStart, rawList] = await Promise.all([BENCH ? null : LESSON_FILES[lessonKey](), BENCH ? null : START_FILES[lessonDir + 'start.json'](),
  Promise.all(Object.keys(RAW_FILES).filter((k) => (!BENCH && k.startsWith(lessonDir)) || LIBS.some((f) => k.endsWith(f))).map(async (k) => [k, await RAW_FILES[k]()] as [string, string]))]);
if (fullLesson) LESSONS[lessonKey] = fullLesson;
const STARTS: Record<string, any> = { [lessonDir + 'start.json']: fullStart }, RAW: Record<string, string> = Object.fromEntries(rawList);
const lesson = BENCH ? benchLesson(project!, Object.keys(customDefs())) : LESSONS[lessonKey], refStart = BENCH ? project!.diagram : STARTS[lessonDir + 'start.json'];
/** 项目课「看成品」（?demo）：桌上放的是这一步做完的样子，不记进度 */
const DEMO = !BENCH && params.has('demo') && !!lesson.target && !!lesson.project;
/** 项目里「板子带着走」的课：每改一步都把板子记在这台设备上，下一步接着它做 */
const CARRY = !BENCH && !DEMO && !!lesson.project?.carry;
const BOARDS_KEY = 'tabkit.boards.v1';
const savedBoards = (): Record<string, any> => { try { return JSON.parse(localStorage.getItem(BOARDS_KEY) ?? '{}') ?? {}; } catch { return {}; } };
const saveBoard = (d: any) => { try { const all = savedBoards(); if (d) all[lesson.id] = d; else delete all[lesson.id]; localStorage.setItem(BOARDS_KEY, JSON.stringify(all)); } catch { /* 存储用不了就不记 */ } };
/** 存下来的板子这一步还能不能用：元件都认识，数量不超过这一步元件盒里给的 */
const fitsBox = (d: any) => { if (!Array.isArray(d?.parts) || !Array.isArray(d?.wires) || !d.parts.every((p: any) => defs[p.type])) return false; const have: Record<string, number> = {}; for (const b of lesson.box) have[b.part] = (have[b.part] ?? 0) + (b.count ?? 1); return d.parts.every((p: any) => !defs[p.type].model || defs[p.type].breadboard || defs[p.type].mcu || defs[p.type].model.kind === 'battery' || d.parts.filter((q: any) => q.type === p.type).length <= (have[p.type] ?? 0)); };
const prevStage: any = CARRY ? Object.values(LESSONS).find((L: any) => L.project?.name === lesson.project.name && L.project.stage === lesson.project.stage - 1) : null;
const mineBoard = CARRY && fitsBox(savedBoards()[lesson.id]) ? savedBoards()[lesson.id] : null;
const prevBoard = prevStage && doneLessons().has(prevStage.id) && fitsBox(savedBoards()[prevStage.id]) ? savedBoards()[prevStage.id] : null;
/** 这一步开始时桌上的样子：上一步自己做好的板子；没有就用课程备好的标准接法 */
const stepStart = prevBoard ?? refStart, startFrom: 'mine' | 'prev' | 'ref' = mineBoard ? 'mine' : prevBoard ? 'prev' : 'ref';
const startDiagram = DEMO ? lesson.target : mineBoard ?? stepStart;
const isEsp = String(lesson.board).startsWith('esp32');
/** 有的课没有开发板也没有程序（第 0 课：电池、电阻、LED） */
const hasBoard = !!lesson.board, hasCode = !!lesson.start.code;
const codeFile = !hasCode ? '' : BENCH ? (isEsp ? 'main.py' : 'sketch.ino') : String(lesson.start.code.micropython ?? lesson.start.code.arduino).replace('./', '');
const startCode = !hasCode ? '' : BENCH ? project!.code ?? (isEsp ? DEFAULT_CODE.micropython : DEFAULT_CODE.arduino) : RAW[lessonDir + codeFile];
/** 现在的程序，可以在「代码」里改：MicroPython 直接传给板子；Arduino 先交给编译服务编成固件 */
let source = startCode;
/** Arduino：手上这份固件是哪份源码编出来的（课程自带一份编好的，没改程序就不用再编） */
let built: { source: string; hex: string } | null = !BENCH && lesson.start.firmware?.arduino ? { source: startCode, hex: RAW[lessonDir + String(lesson.start.firmware.arduino).replace('./', '')] } : null;
let buildNote = '', buildErr: null | { text: string; errors: Array<{ line: number; text: string }> } = null;
async function build(src: string): Promise<string> {
  if (built?.source === src) return built.hex;
  const r = await fetch('/compile/arduino', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: src }) }).then((x) => x.json()).catch(() => ({ ok: false, errors: [], text: '连不上编译服务（服务器上的 apps/server/compile.mjs 没在跑）' }));
  if (!r.ok) { const e: any = new Error('编译没通过：' + (r.errors?.[0] ? `第 ${r.errors[0].line} 行，${r.errors[0].text}` : String(r.text).split('\n')[0])); e.compile = { text: r.text, errors: r.errors ?? [] }; throw e; }
  built = { source: src, hex: r.hex }; buildNote = `编译通过：程序占 ${r.flash} 字节（Uno 上限 32256），全局变量占 ${r.ram} 字节（上限 2048）${r.warning ? '。' + r.warning : ''}`;
  return r.hex;
}
// ESP32 要用的芯片 ROM 和官方 MicroPython 固件，由开发服务器从 out/esp32c3/ 提供（不在仓库里，见 tools/get-esp32c3.sh）
let espFiles: { rom: Uint8Array; flash: Uint8Array } | null = null, espMissing = '';
if (isEsp) {
  try { const [rom, flash] = await Promise.all(['esp32c3_rev3_rom.elf', 'micropython.bin'].map(async (f) => { const r = await fetch('/fw/' + f); if (!r.ok) throw new Error(f); return new Uint8Array(await r.arrayBuffer()); })); espFiles = { rom, flash }; }
  catch (e: any) { espMissing = `服务器上没有 ${e.message}：先在仓库里运行 tools/get-esp32c3.sh`; }
}
/** 要先传到板子文件系统里的驱动库。课程里写明了带哪些；自由搭建时板上有哪种模块就带哪种的驱动 */
const libFiles = (d: Diagram): Record<string, string> => (!BENCH ? Object.fromEntries(Object.entries((lesson.start.files ?? {}) as Record<string, string>).map(([name, p]) => [name, RAW[lessonDir + p.replace('./', '')]]))
  : Object.fromEntries(Object.entries({ 'ssd1306.py': ['oled-ssd1306', '03-esp32-oled/ssd1306.py'], 'aht20.py': ['aht20', '07-esp32-sensor/aht20.py'] }).filter(([, [type]]) => d.parts.some((p) => p.type === type)).map(([name, [, file]]) => [name, RAW[Object.keys(RAW).find((k) => k.endsWith(file))!]])));

const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, attrs: Record<string, any> = {}, ...kids: any[]) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) (e as any)[k] = v; else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } for (const k of kids) if (k != null) e.append(k); return e; };
const esc = (s: any) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const T = (x: any) => (x && typeof x === 'object' ? x['zh-CN'] ?? Object.values(x)[0] : x) as string;
const phone = matchMedia('(max-width: 760px)');
/** 手机上右边那一栏排在画面下面：课文里指面板的「右边」改成「下面」（指桌上东西的「右边」不动） */
/** 课文里的名词带上解释（见 gloss.ts）。正在教这个词的那一课不标它 */
const gloss = (s: string) => glossRaw(s, (lesson as any)?.id, (id) => { const L = Object.entries(LESSONS).find(([k]) => k.includes(`/lessons/${id}/`))?.[1]; return L ? T(L.title) : undefined; });
const where = (s: string) => (phone.matches ? String(s).replace(/右边(?=「|能看到|的「)/g, '下面').replace(/左边的元件盒/g, '元件盒') : s);
const put = (box: Element, ...kids: any[]) => box.replaceChildren(...kids.filter((k) => k != null && k !== false));
function toast(text: string, ms = 3200) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout((toast as any).h); (toast as any).h = setTimeout(() => { t.hidden = true; }, ms); }

// ── 状态 ────────────────────────────────────────────────
let diagram: Diagram = structuredClone(startDiagram) as Diagram;
let run: Run | null = null, busy = false, cursor = 0, playing = false, burned = new Set<string>();
let selected: { part?: string; wire?: string; hole?: string } | null = null;
let arming: null | { kind: 'wire'; wire: string; end: 'from' | 'to' } | { kind: 'part'; type: string; attrs: Record<string, any> } | { kind: 'newwire'; color: string; from?: string } = null;
let hintLevel = 0, rightTab = 'why', uid = 1;
// AI 老师的演示：工作台上暂时放着它改过的副本，学生自己的电路存在 mine 里，点「回到我的电路」换回来
let demo: null | { say: string; mine: { diagram: Diagram; run: Run | null } } = null;
const scenario = (lesson as any).scenarios[0];

const scene = createScene($('scene') as HTMLCanvasElement, { defs, onPick, preferHole: () => meter.on, onGrab: (hit, e) => onGrab(hit, e), onHover: (hole) => { if (!selected?.hole && !drag) scene.strip(hole); } });
$('lessonTitle').textContent = T((lesson as any).title);
$('lessonNo').textContent = BENCH ? '工程' : DEMO ? `${lesson.project.name} · 成品` : lesson.project ? `${lesson.project.name} ${lesson.project.stage}/${lesson.project.of}` : lessonLabel(lessonKey);
document.body.classList.toggle('bench', BENCH);
{ const group = (label: string, ...kids: any[]) => { const g = el('optgroup', { label }); g.append(...kids); return g; };
  const num2 = (k: string) => numOf(dirOf(k)), done = doneLessons(), opt = (k: string, label: string) => el('option', { value: 'L' + num2(k), selected: !BENCH && k === lessonKey }, (done.has(LESSONS[k].id) ? '✓ ' : '') + label);
  ($('lessonPick') as HTMLSelectElement).replaceChildren(
    ...CURRICULUM.stages.map((s) => group(s.title, ...s.lessons.map((d) => opt(keyOf(d), `${lessonLabel(keyOf(d))} · ${T(LESSONS[keyOf(d)].title)}`)))),
    group('自由搭建：我的工程', ...listProjects().map((p) => el('option', { value: 'P' + p.id, selected: BENCH && p.id === project!.id }, p.name)), ...TEMPLATES.map((t) => el('option', { value: 'N' + t.id }, `＋ 新建：${t.name}`))));
  ($('lessonPick') as HTMLSelectElement).onchange = (e) => { const v = (e.target as HTMLSelectElement).value; location.search = v[0] === 'L' ? `?lesson=${v.slice(1)}` : `?bench=${v[0] === 'N' ? newProject(v.slice(1), defs).id : v.slice(1)}`; }; }
let xray = false;
const keyName = (id: string) => (id.includes('#') && defs[diagram.parts.find((p) => p.id === id.split('#')[0])?.type ?? '']?.model?.kind === 'keypad' ? `${id.slice(id.indexOf('#') + 1)} 键` : id);
const BOARD_NAME = !startDiagram.parts.some((p: any) => defs[p.type]?.breadboard?.isolated) ? '面包板' : startDiagram.parts.some((p: any) => defs[p.type]?.breadboard && !defs[p.type].breadboard.isolated) ? '板子' : '洞洞板';
function setXray(on: boolean) { xray = on; scene.xray(on); $('xrayBtn')?.setAttribute('aria-pressed', String(on)); }
function setView(v: string) { scene.view(v); document.querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.v === v))); }
put($('views'), ...(isEsp ? [['desk', '桌面'], ['esp', '开发板'], ['top', '俯视']] : hasBoard ? [['desk', '桌面'], ['uno', '开发板'], ['board', BOARD_NAME], ['top', '俯视']] : [['desk', '桌面'], ['board', BOARD_NAME], ['top', '俯视']]).map(([v, t], i) => el('button', { 'data-v': v, 'aria-pressed': String(i === 0), onclick: () => setView(v) }, t)),
  scenario.car ? el('button', { 'data-v': 'field', 'aria-pressed': 'false', title: '小车在地上跑的那块场地', onclick: () => setView('field') }, '场地') : null,
  el('button', { id: 'xrayBtn', class: 'xray', 'aria-pressed': 'false', title: '把面包板里面的金属片显示出来', onclick: () => setXray(!xray) }, '看内部'),
  el('button', { id: 'schBtn', class: 'xray', title: '同一个电路画成原理图：只看谁和谁连着', onclick: () => openSchematic() }, '原理图'),
  el('button', { id: 'bomBtn', class: 'xray', title: '照着在真的板子上接：要买什么、元件插哪、每根线从哪到哪', onclick: () => openBom() }, '清单'),
  el('button', { id: 'meterBtn', class: 'xray', 'aria-pressed': 'false', title: '两支表笔：量任意两点之间的电压，看它们通不通', onclick: () => toggleMeter() }, '万用表'),
  lesson.guide ? el('button', { class: 'xray', onclick: () => showGuide(0) }, '讲解') : null);
if (!hasCode) (document.querySelector('[data-rt="code"]') as HTMLElement).hidden = true;
if ((scenario as any).car) scene.field((scenario as any).car);

// ── 网表和预检（每次改线都立刻重算，不用通电）──────────────
let net = buildNetlist(diagram, defs), pre: ReturnType<Circuit['preflight']> = [];
const partName = (id: string) => { const o = net.owner[id], p = diagram.parts.find((x) => x.id === (o?.part ?? id)); return !p ? id : o?.pin ? `${T(defs[p.type].name)} 的 ${o.pin}` : T(defs[p.type].name); };
function relink() {
  net = buildNetlist(diagram, defs);
  try { pre = new Circuit(structuredClone(net.comps)).preflight(); } catch { pre = []; }
  scene.build(diagram);
}
/** 一根导线上的电流：这个节点上电流最大的那个元件的电流 */
function wireAmps(i: Record<string, number>) {
  const out: Record<string, number> = {};
  for (const w of diagram.wires) {
    const n = net.netOf(w.from); let best = 0;
    for (const c of net.comps as any[]) if ([c.a, c.b, c.k, c.node].includes(n) && Math.abs(i[c.id] ?? 0) > Math.abs(best)) best = i[c.id];
    out[`wire:${w.id}`] = best;
  }
  return out;
}

// ── 运行：后台线程跑完整个情景，再回放 ───────────────────
const worker = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
let jobId = 0;
async function simulate(d: Diagram = diagram, code?: string): Promise<Run> {
  if (isEsp && !espFiles) throw new Error(espMissing);
  const src = code ?? source;
  const fw: Firmware | undefined = !hasBoard ? undefined : isEsp ? { rom: espFiles!.rom, flash: espFiles!.flash, code: src, source: src, file: codeFile, files: libFiles(d) } : { hex: await build(src), source: src, file: codeFile };
  return new Promise((resolve, reject) => {
    const id = ++jobId, on = ({ data }: MessageEvent) => { if (data.id !== id) return; worker.removeEventListener('message', on); data.error ? reject(new Error(data.error)) : resolve(data.run); };
    worker.addEventListener('message', on);
    worker.postMessage({ id, job: { lesson, scenario, diagram: d, defs, firmware: fw } });
  });
}
async function start(): Promise<Run | null> {
  if (busy) return null;
  if (demo) exitDemo();
  busy = true; cancelArm(); render();
  try { buildErr = null; run = await simulate(); cursor = 0; burned = new Set(); playing = true; if (run.pass && !BENCH && !demo && !DEMO) { markDone(lesson.id); if (CARRY) saveBoard(diagram); } if (!run.pass && !ai?.busy) setRight('why'); }
  catch (e: any) { if (e.compile) { buildErr = e.compile; setRight('code'); } toast(e.compile ? e.message : '运行出错：' + e.message, 6000); }
  busy = false; render();
  return run;
}
/** 改动能不能做：孔存在、没被占、元件盒里还有 */
function validate(ops: Op[], base: Diagram = demo?.mine.diagram ?? diagram): string | null {
  let d: Diagram; try { d = applyOps(base, ops); } catch (e: any) { return e.message; }
  layoutBoards(d, defs);                              // 改动里可能多了一块面包板：按改完以后的样子认孔
  try { return check(d); } finally { layoutBoards(diagram, defs); }
}
function check(d: Diagram): string | null {
  const used = new Map<string, string>();
  const claim = (t: string, who: string) => { if (!terminalPos(t)) return `${t} is not a hole or pin on this bench`; if (/^bb\d*:/.test(t) && used.has(t)) return `hole ${t} is already taken by ${used.get(t)}`; used.set(t, who); return null; };
  for (const p of d.parts) { if (!defs[p.type]) return `no part type ${p.type}`; for (const h of Object.values(p.at ?? {})) { const e = claim(h, p.id); if (e) return e; } }
  for (const w of d.wires) for (const t of [w.from, w.to]) { const e = claim(t, w.id); if (e) return e; }
  const have: Record<string, number> = {}; for (const b of (lesson as any).box) have[b.part] = (have[b.part] ?? 0) + (b.count ?? 1);
  for (const [type, n] of Object.entries(have)) if (defs[type]?.model && d.parts.filter((p) => p.type === type).length > n) return `the box has only ${n} of ${type}`;
  for (const p of d.parts) if (p.type === 'resistor' && p.at) { const [a, b] = Object.values(p.at).map((h) => /^(bb\d*):([a-j])(\d+)$/.exec(h)); if (!a || !b || a[1] !== b[1] || a[2] !== b[2] || Math.abs(+a[3] - +b[3]) !== 4) return `a resistor's two legs must be in the same row, 4 holes apart (e.g. c8 and c12)`; }
  return null;
}
/** 「把一个两脚元件串进这根导线」：孔位由这里算，保证真的是串联。
 *  做法：导线这一头原来插在某一列，把它挪到旁边一列空着的金属片上，元件一只脚插那一列，另一只脚插回原来那一列。 */
function expandOps(raw: any[], base: Diagram): Op[] {
  let d = base; const out: Op[] = [];
  for (const o of raw) {
    if (o.op !== 'insert_series') { out.push(o); d = applyOps(d, [o]); continue; }
    const w = d.wires.find((x) => x.id === o.wire); if (!w) throw new Error(`no wire ${o.wire}; wires: ${d.wires.map((x) => x.id).join(', ')}`);
    const end: 'from' | 'to' = o.end ?? (/^bb\d*:/.test(w.to) ? 'to' : 'from'), mm = /^(bb\d*):([a-j])(\d+)$/.exec(w[end]), bbid = mm?.[1] ?? 'bb', m = mm && [mm[0], mm[2], mm[3]];
    if (!m) throw new Error(`insert_series needs the end of the wire that is in a breadboard hole (rows a-j); ${o.wire}.${end} is ${w[end]}`);
    const def = defs[o.type]; if (!def?.model || def.pins?.length !== 2) throw new Error(`insert_series works with two-pin parts in the box (resistor, led-5mm), not ${o.type}`);
    const span = o.type === 'resistor' ? 4 : 1, rows = 'abcde'.includes(m[1]) ? 'abcde' : 'fghij', col = +m[2];
    const taken = new Set<string>(); for (const p of d.parts) for (const h of Object.values(p.at ?? {})) taken.add(h); for (const x of d.wires) { taken.add(x.from); taken.add(x.to); }
    const stripFree = (c: number) => c >= 1 && c <= 30 && [...rows].every((r) => !taken.has(`${bbid}:${r}${c}`));
    let done = false;
    for (const c2 of [col - span, col + span]) {
      if (done || !stripFree(c2)) continue;
      const row = [...rows].find((r) => !taken.has(`${bbid}:${r}${col}`) && r !== m[1]); if (!row) continue;
      const wireRow = [...rows].find((r) => r !== row)!, id = o.id ?? `${o.type === 'resistor' ? 'r' : 'led'}${++uid}`, pins = def.pins.map((p: any) => p.id);
      // 二极管有方向：电流从导线那一侧流进来还是流出去，由调用方用 flip 指定；默认第一只脚朝导线
      const near = `${bbid}:${row}${c2}`, far = `${bbid}:${row}${col}`, at = o.flip ? { [pins[0]]: far, [pins[1]]: near } : { [pins[0]]: near, [pins[1]]: far };
      const two: Op[] = [{ op: 'move_wire', wire: w.id, end, to: `${bbid}:${wireRow}${c2}` }, { op: 'add_part', part: { id, type: o.type, attrs: o.attrs ?? {}, at } }];
      out.push(...two); d = applyOps(d, two); done = true;
    }
    if (!done) throw new Error(`no free column next to column ${col} for the part; place it yourself with add_part and move_wire`);
  }
  return out;
}
/** 改动之后电路长什么样：电气节点，以及哪些元件引脚哪也没接上 */
function topology(d: Diagram) {
  const n = buildNetlist(d, defs), nodes: string[] = [], floating: string[] = [];
  for (const [name, ts] of Object.entries(n.nets)) {
    const pins = ts.filter((t) => !/^bb\d*:/.test(t));
    if (pins.length) nodes.push(`${name === '0' ? 'GND' : name}: ${pins.join(', ')}`);
    if (pins.length === 1 && !defs[diagram.parts.find((p) => p.id === pins[0].split(':')[0])?.type ?? '']?.mcu) floating.push(pins[0]);
  }
  return { nodes, floating };
}
/** AI 的改动先过这一关：展开 → 能不能做 → 有没有悬空的脚 */
function planOps(raw: any[]): { error: string } | { ops: Op[]; diagram: Diagram; nodes: string[] } {
  const base = demo?.mine.diagram ?? diagram; let ops: Op[];
  try { ops = expandOps(raw, base); } catch (e: any) { return { error: e.message }; }
  const bad = validate(ops, base); if (bad) return { error: bad };
  const d = applyOps(base, ops), topo = topology(d);
  if (topo.floating.length) return { error: `after these changes ${topo.floating.join(', ')} would be connected to nothing, so no current can flow through that part. Resulting nodes: ${topo.nodes.join(' | ')}. Remember: holes a-e of one column are one node. To put a part in series use insert_series.` };
  return { ops, diagram: d, nodes: topo.nodes };
}
async function enterDemo(ops: Op[], say: string): Promise<Run> {
  const mine = demo?.mine ?? { diagram, run }, d = applyOps(mine.diagram, ops);
  busy = true; render();
  try { const r = await simulate(d); demo = { say, mine }; diagram = d; run = r; cursor = 0; burned = new Set(); playing = true; cancelArm(); relink(); return r; }
  finally { busy = false; render(); }
}
function exitDemo() { if (!demo) return; diagram = demo.mine.diagram; run = demo.mine.run; demo = null; cursor = 0; playing = false; burned = new Set(run ? momentAt(0).damaged.map((d) => d.id) : []); relink(); render(); }
$('run').onclick = start;
const undo: Array<{ diagram: Diagram; source: string }> = [];
if (BENCH) { $('reset').textContent = '撤销'; $('reset').title = '撤销上一步改动'; }
$('reset').onclick = () => {
  if (BENCH) { const u = undo.pop(); if (!u) { toast('没有可以撤销的了'); return; } diagram = u.diagram; source = u.source; run = null; cursor = 0; playing = false; selected = null; cancelArm(); persist(); relink(); render(); return; } swapBoard(DEMO ? startDiagram : stepStart); source = startCode; hintLevel = 0; render(); };
/** 把桌上整块板子换成另一个样子（重来、换成标准接法）。换之前的样子记着，可以撤销 */
function swapBoard(d: any, say?: string) { if (demo) exitDemo(); undo.push({ diagram, source }); if (undo.length > 60) undo.shift(); diagram = structuredClone(d) as Diagram; run = null; cursor = 0; playing = false; selected = null; cancelArm(); persist(); relink(); render(); if (say) toast(say); }
function undoStep() { const u = undo.pop(); if (!u) { toast('没有可以撤销的了'); return; } diagram = u.diagram; source = u.source; run = null; cursor = 0; playing = false; selected = null; cancelArm(); persist(); relink(); render(); }
$('play').onclick = () => { if (!run) return; if (cursor >= run.seconds - 0.01) { cursor = 0; burned = new Set(); } playing = !playing; render(); };

// 光标所在时刻的样子
const atT = <E extends { t: number }>(list: E[], t: number) => { let v: E | null = null; for (const e of list) { if (e.t > t) break; v = e; } return v; };
function momentAt(t: number): Moment & { reading: any; damaged: any[] } {
  const m = { light: {} as Record<string, number>, state: {} as Record<string, string>, amps: {} as Record<string, number>, pins: {} as Record<string, 0 | 1>, pressed: {} as Record<string, boolean>, inputs: {} as Record<string, { level: 0 | 1; floating: boolean; volts: number }>, modes: {} as Record<string, { mode: string; pull?: string | null }>, screens: {} as Record<string, { on: boolean; invert: boolean; lit: number; ram: Uint8Array; t: number }>, air: false, wifi: [] as any[], env: {} as Record<string, { temp: number; humidity: number }>, attrs: {} as Record<string, Record<string, any>>, states: {} as Record<string, boolean>, measured: {} as Record<string, { temp: number; humidity: number; t: number; n: number }>, reading: null as any, damaged: [] as any[] };
  if (!run) return m;
  for (const [id, series] of Object.entries(run.lights)) { let b = 0; for (const [tt, v] of series) { if (tt > t) break; b = v; } m.light[id] = b; }
  for (const e of run.events) {
    if (e.t > t) break;
    if (e.kind === 'damage') { m.state[e.id] = e.becomes; m.damaged.push(e); }
    else if (e.kind === 'pin') { m.pins[e.id] = e.mode === 'out' ? e.level : 0; m.modes[e.id] = { mode: e.mode, pull: e.pull }; if (e.mode === 'out') delete m.inputs[e.id]; }
    else if (e.kind === 'press') m.pressed[e.id] = e.pressed;
    else if (e.kind === 'input') m.inputs[e.id] = { level: e.level, floating: e.floating, volts: e.volts };
    else if (e.kind === 'screen') m.screens[e.id] = e;
    else if (e.kind === 'env') m.env[e.id] = e;
    else if (e.kind === 'attr') (m.attrs[e.id] ??= {})[e.attr] = e.value;
    else if (e.kind === 'state') m.states[e.id] = e.on;
    else if (e.kind === 'measure') m.measured[e.id] = { temp: e.temp, humidity: e.humidity, t: e.t, n: (m.measured[e.id]?.n ?? 0) + 1 };
    else if (e.kind === 'wifi') { m.wifi.push(e); if (e.t > t - 0.3) m.air = true; }
  }
  { const c = atT(run.events.filter((e) => e.kind === 'car') as any[], t); if (c) (m as any).car = c; }
  m.reading = atT(run.events.filter((e) => e.kind === 'reading') as any[], t);
  if (m.reading) Object.assign(m.amps, m.reading.i, wireAmps(m.reading.i)); (m as any).speed = m.reading?.w ?? {};
  { const servo: Record<string, any> = {}, ping: Record<string, any> = {}, dht: Record<string, any> = {}; for (const e of run.events as any[]) { if (e.t > t) break; if (e.kind === 'servo') servo[e.id] = e; else if (e.kind === 'ping') ping[e.id] = { ...e, n: (ping[e.id]?.n ?? 0) + 1 }; else if (e.kind === 'dht') dht[e.id] = { ...e, n: (dht[e.id]?.n ?? 0) + 1 }; } Object.assign(m as any, { servo, ping, dht }); }
  if (scenario.garden) { let g: any = { moisture: scenario.garden.moisture ?? 45, surface: 0, pumping: false, probe: true, pumped: 0 }; for (const e of run.events as any[]) { if (e.t > t) break; if (e.kind === 'garden') g = e; } (m as any).garden = g; (m as any).routerOff = ((scenario.steps ?? []) as any[]).filter((q: any) => q.router && q.power && q.at <= t).at(-1)?.power === 'off'; const put2 = (id: string, a: any) => { if (id) m.attrs[id] = { ...(m.attrs[id] ?? {}), ...a }; }; put2(scenario.garden.sensor, { moisture: g.moisture, surface: g.surface, probe: g.probe ? 1 : 0 }); put2(scenario.garden.pump, { poured: g.pumped * (scenario.garden.flow ?? 18) }); }
  return m;
}
let lastFrame = performance.now();
function tick() {
  const now = performance.now(), dt = (now - lastFrame) / 1000; lastFrame = now;
  if (run && playing) { cursor = Math.min(run.seconds, cursor + dt); if (cursor >= run.seconds) { playing = false; render(); } }
  const m = momentAt(cursor);
  const fresh = m.damaged.find((d) => !burned.has(d.id)); if (fresh) burned.add(fresh.id);
  scene.power(!!run); scene.setMoment(m, playing && fresh ? fresh.id : undefined);
  $('clock').textContent = run ? `${cursor.toFixed(2)} 秒` : '没通电';
  drawScrub(); liveReadout(m); markChain(); if (meter.on) renderMeter(m); if (scenario.car) renderField();
  requestAnimationFrame(tick);
}

// ── 左栏：承诺、元件盒、提示 ─────────────────────────────
/** 过了的课记在这台设备上 */
function doneLessons(): Set<string> { try { const x = JSON.parse(localStorage.getItem('tabkit.done.v1') ?? '[]'); return new Set(Array.isArray(x) ? x : []); } catch { return new Set(); } }
function markDone(id: string) { try { const d = doneLessons(); d.add(id); localStorage.setItem('tabkit.done.v1', JSON.stringify([...d])); } catch { /* 存储用不了就不记 */ } }
/** 过关以后接着学哪一课（按课程表的顺序） */
function nextLesson() {
  const next = ORDER[ORDER.indexOf(dirOf(lessonKey)) + 1]; if (!next) return null;
  const L = LESSONS[keyOf(next)], lead = L.project ? `下一步做项目「${L.project.name}」` : '下一课';
  return el('button', { class: 'primary nextlesson', onclick: () => { location.search = `?lesson=${numOf(next)}`; } }, `${lead}：${T(L.title)}`);
}
/** 项目课过关以后：几关过了几关，下一关在哪 */
function nextStage() {
  const P = lesson.project, mine = Object.keys(LESSONS).sort().filter((k) => LESSONS[k].project?.name === P.name), done = doneLessons(), next = mine.find((k) => LESSONS[k].project.stage === P.stage + 1);
  return el('div', { class: 'stages' }, el('div', { class: 'stagedots' }, ...mine.map((k) => el('i', { class: (done.has(LESSONS[k].id) ? 'ok' : '') + (k === lessonKey ? ' now' : ''), title: T(LESSONS[k].title) }, String(LESSONS[k].project.stage)))),
    next ? el('button', { class: 'primary', onclick: () => { location.search = `?lesson=${numOf(dirOf(next))}`; } }, `${P.carry ? '下一步' : '下一关'}：${T(LESSONS[next].title)}`) : P.carry ? el('div', { class: 'projdone' }, el('p', {}, `「${P.name}」做完了：从一块空板到成品，都是你自己一步一步接出来的。想做一个真的，点下面的清单，照着买、照着接。`), el('div', { class: 'btnrow' }, el('button', { class: 'small primary', onclick: () => openBom() }, '实物接线清单'), nextLesson())) : el('p', {}, `「${P.name}」做完了。把同样的接线和程序搬到实物上之前，先读一遍每个元件面板里「和实物不同的地方」。`));
}
const checkOf = (id: string) => { const all = run?.checks.filter((x) => x.promise === id) ?? []; return all.find((c) => !c.pass) ?? all.at(-1); };
/** 项目课：左栏最上面列出这个项目的每一步，做到哪了一眼能看到 */
const projSec = el('section', { class: 'navsec projsec', id: 'projSec', hidden: true }); document.querySelector('.nav')!.prepend(projSec);
function renderProject() {
  const P = BENCH ? null : (lesson as any).project; projSec.hidden = !P; if (!P) return;
  const mine = Object.keys(LESSONS).filter((k) => LESSONS[k].project?.name === P.name).sort((a, b) => LESSONS[a].project.stage - LESSONS[b].project.stage), done = doneLessons(), n2 = (k: string) => numOf(dirOf(k));
  const demoKey = P.demo ? keyOf(P.demo) : null;
  put(projSec, el('h2', {}, `项目：${P.name}`, el('span', { class: 'dim' }, `${mine.filter((k) => done.has(LESSONS[k].id)).length} / ${mine.length} 步`)),
    el('ol', { class: 'projsteps' }, ...mine.map((k) => el('li', { class: (done.has(LESSONS[k].id) ? 'ok' : '') + (k === lessonKey && !DEMO ? ' now' : '') }, el('a', { href: `?lesson=${n2(k)}`, 'aria-current': k === lessonKey && !DEMO ? 'step' : null }, el('i', {}, done.has(LESSONS[k].id) ? '✓' : String(LESSONS[k].project.stage)), el('span', {}, T(LESSONS[k].title)))))),
    DEMO ? el('p', { class: 'dim' }, '现在桌上是做完的样子，改了也不会记下来。') : CARRY ? el('p', { class: 'dim' }, P.stage === 1 ? '桌上是空的，从这里一步一步做出来。板子会一直记着，下一步接着做。' : startFrom === 'mine' ? '桌上是你上次做到的样子。' : startFrom === 'prev' ? '桌上是你上一步做好的板子，接着往上加。' : '这台设备上没有你上一步的板子，桌上放的是上一步的标准接法。') : null,
    demoKey && !DEMO ? el('a', { class: 'small btn', href: `?lesson=${n2(demoKey)}&demo&noguide` }, '先看做完的样子') : null);
}
function renderNav() {
  renderProject(); if (!BENCH && (lesson as any).project?.carry) $('navTitle').textContent = '这一步要做到';
  const P = (lesson as any).promises;
  put($('promises'), ...P.map((p: any) => { const c = checkOf(p.id), s = busy ? 'run' : !c ? 'none' : c.pass ? 'ok' : 'bad';
    return el('div', { class: 'promise ' + s }, el('span', { class: 'cell ' + s }, { ok: '✓', bad: '✕', none: '·', run: '…' }[s]), el('div', {}, el('b', {}, T(p.text)), c ? el('small', {}, c.detail) : null)); }));
  $('goal').textContent = `情景：${T(scenario.name)}。${P.length} 条都守住就过关。`;
  const kept = run ? P.filter((p: any) => checkOf(p.id)?.pass).length : 0, n = P.length;
  $('kept').textContent = run ? `${kept} / ${n}` : `— / ${n}`; $('keptSub').textContent = busy ? '正在通电…' : !run ? '还没通电' : run.pass ? '过关了' : `${n - kept} 条没守住`;
  $('score').className = 'score' + (run ? (run.pass ? ' good' : ' bad') : '');
  ($('run') as HTMLButtonElement).disabled = busy; $('run').textContent = busy ? '通电中…' : run ? '再通电一次' : '通电运行';
  if (BENCH) { renderBenchNav(); return; }
  // 元件盒里只放能自己动手插的两脚元件（电阻、LED）；同一种元件不同参数分开算
  const same = (p: Diagram['parts'][number], b: any) => p.type === b.part && Object.entries(b.attrs ?? {}).every(([k, v]) => (p.attrs?.[k] ?? v) === v);
  // 从空板做起的课（lesson.build）：盒里给的东西只要能插在板上，都能自己拿
  const takeable = (b: any) => { const d = defs[b.part]; return !!d?.model && !d.mcu && !d.breadboard && !['battery', 'wifi-ap'].includes(d.model.kind) && typeof footprint(d, 'bb:c5') !== 'string'; };
  const LED_CN: Record<string, string> = { red: '红', green: '绿', yellow: '黄', blue: '蓝', white: '白' };
  const boxLabel = (b: any, def: any) => (b.part === 'resistor' ? `电阻 ${fmt(b.attrs.ohms, 'Ω')}` : !(lesson as any).build ? T(def.name) : b.part === 'led-5mm' ? `${LED_CN[b.attrs?.color] ?? ''}色 LED` : b.attrs?.value && def.variants?.value?.[b.attrs.value] ? `${T(def.short ?? def.name)} ${def.variants.value[b.attrs.value].label}` : T(def.short ?? def.name));
  put($('box'), el('button', { class: 'boxitem' + (arming?.kind === 'newwire' ? ' on' : ''), disabled: busy, title: '点两个孔接一根线；也可以从一个空孔直接拖到另一个孔', onclick: () => arm({ kind: 'newwire', color: '' }) }, el('i', { class: 'ico wire' }), el('span', {}, '导线'), el('small', {}, '点两个孔')),
    ...(lesson as any).box.filter((b: any) => ((lesson as any).build ? takeable(b) : ['diode', 'resistor'].includes(defs[b.part]?.model?.kind))).map((b: any) => {
    const used = diagram.parts.filter((p) => same(p, b)).length, left = (b.count ?? 1) - used, def = defs[b.part];
    const label = boxLabel(b, def);
    const on = arming?.kind === 'part' && arming.type === b.part && JSON.stringify(arming.attrs) === JSON.stringify(b.attrs ?? {});
    const take = () => arm({ kind: 'part', type: b.part, attrs: b.attrs ?? {} });
    return el('button', { class: 'boxitem' + (on ? ' on' : ''), disabled: left <= 0 || busy, onclick: take, onpointerdown: (e: PointerEvent) => boxGrab(e, take), title: '点一下再点孔，或者直接拖到板上' }, el('i', { class: 'ico ' + (def.shape && !['led-5mm', 'resistor', 'button-6mm'].includes(b.part) ? 'shape ' + def.shape : b.part), style: (lesson as any).build && b.part === 'led-5mm' && def.variants?.color?.[b.attrs?.color] ? `--led:${def.variants.color[b.attrs.color].tint}` : null }), el('span', {}, label), el('small', {}, `还有 ${left} 个`));
  }));
  if ((lesson as any).build) $('box').append(el('div', { class: 'buildrow' }, el('button', { class: 'small', disabled: busy || !undo.length, onclick: undoStep }, '撤销上一步'), CARRY && startFrom !== 'ref' ? el('button', { class: 'small', disabled: busy, title: '不用自己的板子，换成课程备好的接法来做这一步', onclick: () => swapBoard(refStart, '换成课程备好的起点了') }, '换成标准起点') : null));
  const extra = diagram.parts.filter((p) => defs[p.type]?.breadboard).slice(1), lastBb = extra.at(-1), inUse = (id: string) => [...occupied()].some((h) => h.startsWith(id + ':'));
  $('box').append(el('button', { class: 'boxitem wide', disabled: busy || extra.length >= 2 || diagram.parts.some((p) => defs[p.type]?.breadboard?.isolated), onclick: () => { const n = boardIds().length + 1; edit([{ op: 'add_part', part: { id: `bb${n}`, type: 'breadboard-half', attrs: { dock: 'back' } } }], '拼上了一块。两块板子里面不相通，要用导线连过去'); setView('desk'); } }, el('i', { class: 'ico breadboard' }), el('span', {}, '再拼一块面包板'), el('small', {}, extra.length ? `现在 ${extra.length + 1} 块` : '地方不够时用')),
    lastBb && !inUse(lastBb.id) ? el('button', { class: 'boxitem wide plain', disabled: busy, onclick: () => { edit([{ op: 'remove_part', id: lastBb.id }]); setView('desk'); } }, '把最后拼的那块拿走') : '');
  const H = (lesson as any).hints;
  const fixDone = (h: any) => (h.fix.target ? JSON.stringify(diagram) === JSON.stringify((lesson as any).target) : h.fix.ops ? (() => { try { return JSON.stringify(applyOps(diagram, h.fix.ops)) === JSON.stringify(diagram); } catch { return true; } })() : (h.fix.code ?? []).every((c: any) => !source.includes(c.find) || source.includes(c.replace)));
  const applyFix = (h: any) => { if (h.fix.target) swapBoard((lesson as any).target, '换成标准接法了，通电试试。想找回自己的接法，点元件盒下面的「撤销上一步」'); else if (h.fix.ops) edit(h.fix.ops, '已经帮你接上了，通电试试'); else { setCode((h.fix.code as any[]).reduce((s, c) => s.replace(c.find, c.replace), source)); setRight('code'); toast('已经帮你改了代码，通电试试'); } };
  put($('hints'), ...H.slice(0, hintLevel).map((h: any) => el('div', { class: 'hint' }, el('small', {}, `提示 ${h.level}`), el('p', {}, ...gloss(where(T(h.text)))),
    h.point || h.part ? el('button', { class: 'small', onclick: () => { if (h.point) scene.focus(h.point); else { onPick({ part: h.part }); scene.focusPart(h.part); } } }, '指给我看') : null,
    h.fix ? el('button', { class: 'small primary', disabled: busy || fixDone(h), onclick: () => applyFix(h) }, h.fix.target ? '换成标准接法' : h.fix.ops ? '帮我接上' : '帮我改代码') : null)),
    ...(hintLevel < H.length ? [el('button', { class: 'more', onclick: () => { hintLevel++; renderNav(); } }, hintLevel ? '再给一点提示' : '给我一点提示')] : []));
}

// ── 接线编辑：点导线插头再点孔 = 挪线；点元件盒再点孔 = 放元件 ──
function occupied() { const s = new Set<string>(); for (const p of diagram.parts) for (const h of Object.values(p.at ?? {})) s.add(h); for (const w of diagram.wires) { s.add(w.from); s.add(w.to); } return s; }
function arm(a: NonNullable<typeof arming>) {
  if (probing) { probed = a; return; }
  if (demo) { toast('现在是 AI 老师的演示，先点「回到我的电路」'); return; }
  arming = a; scene.armHoles(true, new Set(), occupied());
  $('armbar').hidden = false; $('armText').textContent = a.kind === 'wire' ? '点一个孔，把这头插过去' : a.kind === 'newwire' ? (a.from ? '再点另一个孔，线就接好了' : '点导线的第一个孔（面包板的孔，或者开发板上的针脚）') : placeHint(defs[a.type]);
  selected = a.kind === 'wire' ? selected : null; scene.strip(null);
  renderNav();
}
function cancelArm() { arming = null; scene.armHoles(false); $('armbar').hidden = true; }
$('armCancel').onclick = () => { cancelArm(); renderNav(); };
function edit(ops: Op[], say?: string) {
  if (demo) exitDemo();
  const before = diagram;
  try { diagram = applyOps(diagram, ops); } catch (e: any) { toast(e.message); return; }
  undo.push({ diagram: before, source }); if (undo.length > 60) undo.shift(); persist();
  run = null; cursor = 0; playing = false; cancelArm(); relink(); render(); if (say) toast(say);
}
// ── 小车的场地：从上往下看的一张小图。车现在在哪、朝哪边、走过的路、车头前面量到多远；跟着时间轴的光标走 ──
const fieldBox = el('div', { id: 'field', hidden: true }); document.querySelector('.stage')!.append(fieldBox); let fieldShown = '';
function renderField() {
  const c = (scenario as any).car; if (!c) return;
  const ev = ((run?.events ?? []) as any[]).filter((e) => e.kind === 'car'), upto = ev.filter((e) => e.t <= cursor + 1e-9), now = upto.at(-1) ?? { x: c.start[0], y: c.start[1], deg: c.start[2], front: NaN, hit: false, path: 0 };
  const key = [run ? 1 : 0, upto.length, now.x, now.y, now.deg].join(); if (key === fieldShown) return; fieldShown = key; fieldBox.hidden = false;
  const [W, H] = c.arena as [number, number], Y = (y: number) => H - y, th = (now.deg * Math.PI) / 180, nx = now.x + c.nose * Math.cos(th), ny = now.y + c.nose * Math.sin(th), far = Number.isFinite(now.front) ? now.front : 0;
  const trail = upto.filter((_, k) => k % 3 === 0 || k === upto.length - 1).map((e) => `${e.x.toFixed(1)},${Y(e.y).toFixed(1)}`).join(' ');
  const body = `<g transform="translate(${now.x} ${Y(now.y)}) rotate(${-now.deg})"><rect x="${-c.nose * 0.35}" y="${-c.width / 2}" width="${c.nose * 1.35}" height="${c.width}" rx="2" fill="${now.hit ? '#ff5f72' : '#f0b429'}" stroke="#141418" stroke-width="0.8"/><rect x="-4" y="${-c.track / 2 - 1.6}" width="8" height="3.2" rx="1" fill="#1c1c1e"/><rect x="-4" y="${c.track / 2 - 1.6}" width="8" height="3.2" rx="1" fill="#1c1c1e"/><rect x="${c.nose - 3}" y="-5" width="3" height="10" fill="#4f8fe0"/></g>`;
  fieldBox.innerHTML = `<div class="fhead"><b>场地（从上往下看）</b><span>${!run ? '还没通电' : now.hit ? '撞上了' : `前面 ${Math.round(now.front)} 厘米`}</span></div><svg viewBox="-3 -3 ${W + 6} ${H + 6}"><rect x="0" y="0" width="${W}" height="${H}" fill="#2b2f36" stroke="#8b919c" stroke-width="2"/>`
    + ((c.boxes ?? []) as number[][]).map(([bx, by, bw, bh]) => `<rect x="${bx}" y="${Y(by + bh)}" width="${bw}" height="${bh}" fill="#8a6a45" stroke="#c9a66b" stroke-width="1"/>`).join('')
    + (trail ? `<polyline points="${trail}" fill="none" stroke="#59e3a0" stroke-width="1.2" stroke-dasharray="3 2" opacity=".8"/>` : '')
    + (run && far > 0 ? `<line x1="${nx}" y1="${Y(ny)}" x2="${nx + far * Math.cos(th)}" y2="${Y(ny + far * Math.sin(th))}" stroke="#6ab0ff" stroke-width="0.8" stroke-dasharray="2 2"/>` : '') + body + '</svg>';
}

// ── 万用表：两支表笔，量任意两点之间的电压，看它们是不是直接连着 ──
// 红表笔比黑表笔高多少伏；时间轴的光标在哪一刻，量的就是哪一刻。只量电压和通断：电流点导线或者元件就能看，不用把表串进去。
const meter: { on: boolean; red: string | null; black: string | null; next: 'red' | 'black'; shown: string } = { on: false, red: null, black: null, next: 'red', shown: '' };
const meterBox = el('div', { id: 'meter', hidden: true }); document.querySelector('.stage')!.append(meterBox);
/** 一个孔 / 针脚的短名字 */
function spot(t: string | null, d: Diagram = diagram): string {
  if (!t) return '还没放：点一个孔';
  const [pid, pin] = t.split(':'), bbm = /^([a-j])(\d+)$/.exec(pin), rail = /^([tb])([pn])\.(\d+)$/.exec(pin), p = d.parts.find((x) => x.id === pid), n = /^bb(\d+)$/.exec(pid)?.[1];
  const where = bbm ? `${bbm[1]}${bbm[2]}（第 ${bbm[2]} 列）` : rail ? `${rail[1] === 't' ? '上' : '下'}面${rail[2] === 'p' ? '红色（＋）' : '蓝色（−）'}电源轨` : p && defs[p.type] ? `${T(defs[p.type].short ?? defs[p.type].name)} 的 ${/^GND[0-9]+$/.test(pin) ? 'GND（板上有好几只 GND，接哪只都行）' : pin}` : t;
  return (n ? `第 ${n} 块板 ` : '') + where;
}
function toggleMeter(on = !meter.on) {
  meter.on = on; $('meterBtn')?.setAttribute('aria-pressed', String(on)); meterBox.hidden = !on; meter.shown = '';
  if (on) { cancelArm(); if (!meter.black) { meter.black = (net.nets['0'] ?? []).filter((t) => terminalPos(t)).sort((a, b) => +/^bb/.test(a) - +/^bb/.test(b))[0] ?? allHoles().find((h) => net.netOf(h) === '0') ?? null; meter.next = 'red'; } toast('万用表：点一个孔放红表笔。黑表笔先放在地上，点下面那一行可以改放它'); }
  scene.probes(on ? meter.red : null, on ? meter.black : null); renderMeter(momentAt(cursor));
}
function meterPick(hole: string) {
  meter[meter.next] = hole; if (meter.next === 'red' && !meter.black) meter.next = 'black'; else if (meter.next === 'black') meter.next = 'red';
  scene.probes(meter.red, meter.black); scene.strip(hole); blip(); renderMeter(momentAt(cursor));
}
function renderMeter(m: ReturnType<typeof momentAt>) {
  const { red, black } = meter, both = !!red && !!black, nr = red ? net.netOf(red) : '', nb = black ? net.netOf(black) : '', volt = (n: string) => (n === '0' ? 0 : (m.reading?.v?.[n] as number | undefined));
  const vr = volt(nr), vb = volt(nb), same = both && nr === nb, floating = both && !!m.reading && (vr == null || vb == null);
  const value = !both ? '— —' : !run ? '没通电' : floating ? '悬空' : fmt((vr ?? 0) - (vb ?? 0), 'V');
  const note = !both ? '两支表笔都放好才有读数。' : same ? '这两点直接连着（通）：电压差是 0。' : !run ? '这两点不直接相连。点「通电运行」以后才量得到电压。' : floating ? '有一支表笔所在的那条金属片什么都没接，读数没有意义。' : '这两点不直接相连。读数是红表笔比黑表笔高多少伏；拖时间轴可以量别的时刻。';
  const key = [red, black, meter.next, value, note].join('|'); if (key === meter.shown) return; meter.shown = key;
  const probe = (which: 'red' | 'black', color: string, label: string) => el('button', { class: 'mprobe' + (meter.next === which ? ' next' : ''), title: '点这里，再点一个孔，就改放这支表笔', onclick: () => { meter.next = which; meter.shown = ''; renderMeter(momentAt(cursor)); } }, el('i', { style: `background:${color}` }), el('span', {}, `${label}：${spot(meter[which])}`));
  put(meterBox, el('div', { class: 'mhead' }, el('span', {}, '万用表 · 电压'), el('button', { 'aria-label': '收起万用表', onclick: () => toggleMeter(false) }, '×')),
    el('div', { class: 'mval' + (both && run && !floating ? '' : ' off') }, value), probe('red', '#e5332a', '红表笔'), probe('black', '#8a8f99', '黑表笔'), el('p', { class: 'mnote' + (same ? ' on' : '') }, note));
}

// ── 采购清单和接线表：把搭好的东西搬到实物上要用的两张单子 ──
const CN_COLOR: Record<string, string> = { red: '红色', green: '绿色', yellow: '黄色', blue: '蓝色', white: '白色', '#ff453a': '红', '#1c1c1e': '黑', '#ffd60a': '黄', '#30d158': '绿', '#0a84ff': '蓝', '#ff9f0a': '橙', '#f2f2f7': '白', '#bf5af2': '紫' };
function shoppingList(d: Diagram = diagram) {
  const rows = new Map<string, { name: string; spec: string; n: number; search: string; price: number | null; note: string }>();
  for (const p of d.parts) {
    const def = defs[p.type]; if (!def) continue; const a = attrsOf(def, p);
    const spec = p.type === 'resistor' ? fmt(+a.ohms, 'Ω') : Object.keys(def.variants ?? {}).filter((k) => k !== 'default' && k !== 'labels').map((k) => def.variants[k]?.[a[k]]?.label ?? CN_COLOR[a[k]] ?? String(a[k] ?? '')).filter(Boolean).join(' ');
    const key = p.type + '|' + spec, r = rows.get(key) ?? { name: T(def.name), spec, n: 0, search: !def.buy?.search ? '' : !spec ? T(def.buy.search) : /\d+(\.\d+)?\s*[uµnp]F/i.test(T(def.buy.search)) ? T(def.buy.search).replace(/\d+(\.\d+)?\s*[uµnp]F/i, spec.split('（')[0]) : `${T(def.buy.search)} ${spec}`, price: def.buy?.price_cny ?? null, note: def.ai ? 'AI 做的元件：市面上有没有、参数对不对，要自己核实' : def.mcu ? '带一根 USB 线' : '' };
    r.n++; rows.set(key, r);
  }
  const loose = d.wires.filter((w) => !(w as any).solder).length; if (loose) rows.set('wire', { name: '杜邦线（公对公）', spec: '约 20cm', n: loose, search: '杜邦线 公对公 20cm', price: 0.1, note: '一般成排卖，40 根一排' });
  const list = [...rows.values()], total = list.reduce((s, r) => s + (r.price ?? 0) * r.n, 0), unpriced = list.filter((r) => r.price == null).length;
  const wiring = d.wires.map((w) => (w as any).solder ? `焊锡：把 ${spot(w.from, d).split('（')[0]} 和 ${spot(w.to, d).split('（')[0]} 这两个相邻的焊盘焊在一起` : `${CN_COLOR[w.color ?? ''] ? CN_COLOR[w.color!] + '线' : '导线'}：${spot(w.from, d)} → ${spot(w.to, d)}`);
  const placing = d.parts.filter((p) => p.at && !defs[p.type]?.breadboard).map((p) => `${T(defs[p.type].name)}${p.type === 'resistor' ? ' ' + fmt(+attrsOf(defs[p.type], p).ohms, 'Ω') : ''}（${p.id}）：${Object.entries(p.at!).map(([pin, h]) => { const nm = defs[p.type].pins?.find((q: any) => q.id === pin)?.name; return `${nm ? String(T(nm)).split('：')[0] : pin + ' 脚'}插 ${spot(h, d).split('（')[0]}`; }).join('，')}`);
  return { list, total, unpriced, wiring, placing };
}
/** 原理图：同一个电路，只画「谁和谁连着」。白纸黑线，和书上、手册上的画法一样 */
function schematicSvg(d: Diagram = diagram): string {
  const s = schematic(d, defs), esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!)), L = 'stroke="#111" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"';
  let o = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s.w} ${s.h}" width="${s.w}" height="${s.h}" font-family="ui-sans-serif, system-ui, sans-serif"><rect width="${s.w}" height="${s.h}" fill="#fbfaf6"/>`;
  for (const w of s.wires) o += `<path d="M${w.from[0]} ${w.from[1]}L${w.to[0]} ${w.to[1]}" ${L}/>`;
  for (const m of s.syms) {
    if (m.shape === 'mcu' || m.shape === 'box') {
      o += `<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="3" fill="#fff" ${L.replace('fill="none"', '')}/><text x="${m.x + m.w / 2}" y="${m.y + 15}" font-size="11" font-weight="700" text-anchor="middle" fill="#111">${esc(m.shape === 'mcu' ? m.name : m.value)}</text>`;
      if (m.shape === 'box') o += `<text x="${m.x + m.w / 2}" y="${m.y + m.h + 13}" font-size="10" text-anchor="middle" fill="#555">${esc(m.name)}</text>`;
      for (const p of m.pins) o += p.side === 'r' ? `<text x="${p.x - 6}" y="${p.y + 4}" font-size="11" text-anchor="end" fill="#111">${esc(p.label)}</text>` : `<text x="${p.x + 6}" y="${p.y + 4}" font-size="11" fill="#111">${esc(p.label)}</text>`;
      continue;
    }
    const x = m.x, y = m.y, g = (d: string) => `<g transform="translate(${x} ${y})${m.flip ? ' scale(-1 1)' : ''}">${d}</g>`, lead = (a: number) => `<path d="M-30 0L${-a} 0M${a} 0L30 0" ${L}/>`;
    if (m.shape === 'resistor') o += g(lead(18) + `<rect x="-18" y="-6" width="36" height="12" fill="#fff" ${L.replace('fill="none"', '')}/>`);
    else if (m.shape === 'led' || m.shape === 'diode') o += g(lead(9) + `<path d="M-9 -9L-9 9L9 0Z" fill="#fff" ${L.replace('fill="none"', '')}/><path d="M9 -9L9 9" ${L}/>` + (m.shape === 'led' ? `<path d="M2 -12L9 -20M9 -20L4.5 -18.5M9 -20L8 -15.2M10 -9L17 -17M17 -17L12.5 -15.5M17 -17L16 -12.2" ${L.replace('1.6', '1.2')}/>` : ''));
    else if (m.shape === 'switch') o += g(lead(11) + `<circle cx="-11" cy="0" r="2.2" fill="#fff" ${L.replace('fill="none"', '')}/><circle cx="11" cy="0" r="2.2" fill="#fff" ${L.replace('fill="none"', '')}/><path d="M-12 -8L12 -8M0 -8L0 -15M-5 -15L5 -15" ${L}/>`);
    else if (m.shape === 'cap') o += g(lead(3.5) + `<path d="M-3.5 -11L-3.5 11M3.5 -11L3.5 11" ${L.replace('1.6', '2')}/>` + (m.polar ? `<path d="M-13 -11L-7 -11M-10 -14L-10 -8" ${L.replace('1.6', '1.2')}/>` : ''));
    else if (m.shape === 'battery') o += g(lead(3.5) + `<path d="M-3.5 -12L-3.5 12" ${L}/><path d="M3.5 -6L3.5 6" ${L.replace('1.6', '3')}/><path d="M-13 -11L-7 -11M-10 -14L-10 -8" ${L.replace('1.6', '1.2')}/>`);
    else if (m.shape === 'motor') o += g(lead(13) + `<circle r="13" fill="#fff" ${L.replace('fill="none"', '')}/>`) + `<text x="${x}" y="${y + 4.5}" font-size="13" font-weight="700" text-anchor="middle" fill="#111">M</text>`;
    else o += g(lead(18) + `<rect x="-18" y="-9" width="36" height="18" rx="2" fill="#fff" ${L.replace('fill="none"', '')}/>`);
    o += `<text x="${x}" y="${y - (m.shape === 'led' ? 24 : m.shape === 'switch' ? 20 : 17)}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#111">${esc(m.name)}</text><text x="${x}" y="${y + 25}" font-size="10" text-anchor="middle" fill="#555">${esc(m.value)}</text>`;
  }
  for (const e of s.ends) {
    const d = e.side === 'r' ? 1 : -1;
    if (e.side === 'l' && (e.kind === 'gnd' || e.kind === 'power')) { const tw = e.text.length * 6.6 + 10, c = e.kind === 'gnd' ? ['#f0f0ee', '#444', '#222'] : ['#fdeeee', '#b3261e', '#8f1d17']; o += `<rect x="${e.x - tw}" y="${e.y - 8}" width="${tw}" height="16" rx="3" fill="${c[0]}" stroke="${c[1]}" stroke-width="1.1"/><text x="${e.x - tw / 2}" y="${e.y + 4}" font-size="10.5" font-weight="700" text-anchor="middle" fill="${c[2]}">${esc(e.text)}</text>`; }      // 模块脚旁边的地和电源：写成标号，挤在一起也看得清
    else if (e.kind === 'gnd') o += `<path d="M${e.x} ${e.y}L${e.x + d * 8} ${e.y}L${e.x + d * 8} ${e.y + 9}M${e.x + d * 8 - 8} ${e.y + 9}L${e.x + d * 8 + 8} ${e.y + 9}M${e.x + d * 8 - 5} ${e.y + 12.5}L${e.x + d * 8 + 5} ${e.y + 12.5}M${e.x + d * 8 - 2} ${e.y + 16}L${e.x + d * 8 + 2} ${e.y + 16}" ${L}/>`;
    else if (e.kind === 'power') o += `<path d="M${e.x} ${e.y}L${e.x + d * 8} ${e.y}L${e.x + d * 8} ${e.y - 9}M${e.x + d * 8 - 7} ${e.y - 9}L${e.x + d * 8 + 7} ${e.y - 9}" ${L}/><text x="${e.x + d * 8}" y="${e.y - 13}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#b3261e">${esc(e.text)}</text>`;
    else if (e.kind === 'open') o += `<path d="M${e.x - 3} ${e.y - 3}L${e.x + 3} ${e.y + 3}M${e.x - 3} ${e.y + 3}L${e.x + 3} ${e.y - 3}" ${L.replace('#111', '#b3261e')}/><text x="${e.x + d * 8}" y="${e.y + 4}" font-size="10" text-anchor="${d > 0 ? 'start' : 'end'}" fill="#b3261e">没接</text>`;
    else { const tw = [...e.text].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 11 : 6.6), 0) + 10, x0 = d > 0 ? e.x : e.x - tw; o += `<rect x="${x0}" y="${e.y - 8}" width="${tw}" height="16" rx="3" fill="#eef4ff" stroke="#2f5fb3" stroke-width="1.1"/><text x="${x0 + tw / 2}" y="${e.y + 4}" font-size="10.5" text-anchor="middle" fill="#1f458a">${esc(e.text)}</text>`; }
  }
  return o + '</svg>';
}
function openSchematic(tab?: 'target' | 'now') {
  const target = (lesson as any).target as Diagram | undefined, page = tab ?? (target ? 'target' : 'now'), svg = schematicSvg(page === 'target' && target ? target : diagram), name = project?.name ?? T(lesson.title), diff = target && (lesson as any).compare !== false ? compareWiring(diagram, target, defs) : null;
  const dlg = (document.getElementById('sch') ?? el('dialog', { id: 'sch' })) as HTMLDialogElement; if (!dlg.isConnected) document.body.append(dlg);
  const paper = el('div', { class: 'paper' }); paper.innerHTML = svg;
  put(dlg, el('div', { class: 'bwrap' }, el('header', {}, el('h3', {}, '原理图'),
    el('button', { class: 'small', onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), download: `${name}-原理图.svg` }); a.click(); } }, '下载'),
    el('button', { class: 'small primary', onclick: () => dlg.close() }, '关闭')),
    el('div', { class: 'bbody' },
      target ? el('div', { class: 'schtabs' }, el('button', { class: 'small', 'aria-pressed': String(page === 'target'), onclick: () => openSchematic('target') }, '要接成这样'), el('button', { class: 'small', 'aria-pressed': String(page === 'now'), onclick: () => openSchematic('now') }, '桌上现在的')) : null,
      paper,
      diff ? el('div', { class: 'schdiff' + (diff.ok ? ' ok' : '') }, el('h4', {}, diff.ok ? '对照：桌上的连接和图上一致' : `对照：桌上和图上还有 ${diff.items.length} 处不一样`), diff.ok ? el('p', { class: 'dim' }, '只比了谁和谁连着。插在哪个孔、用了几根线都不要紧。') : el('ol', {}, ...diff.items.map((t) => el('li', {}, t)))) : null,
      el('p', { class: 'dim' }, page === 'target' && target ? '这是这一课要你接出来的电路。它只说谁和谁连着，不管插在面包板的哪个孔——怎么摆、走哪根线由你定。' : '这是桌上这个电路的原理图：只画谁和谁连着，不管它们插在面包板的哪个孔。改了接线再打开，图会跟着变。'),
      el('h4', {}, '怎么读'),
      el('ol', {}, el('li', {}, '一条线 = 一根导线，或者面包板里的一条金属片：线两头的脚是直接连在一起的。'), el('li', {}, '三条横线是「地」（GND），顶上一横、写着 5V / 3V3 的是电源。图上所有的地都是连在一起的，所有同名的电源也是——只是不把线画出来。'), el('li', {}, '模块的脚旁边，地和电源写成灰色、红色的小框（GND、5V），意思一样。'), el('li', {}, '蓝色小框是「网络标号」：两个地方写着同一个名字，就表示它们是连着的（比如模块的一只脚旁边写 D9，就是接到开发板的 D9）。'), el('li', {}, '红色的叉和「没接」：这只脚现在什么都没连上。'), el('li', {}, '元件上面是它在桌上的名字，下面是参数。LED 和二极管的三角形尖头指的方向，就是电流能走的方向。')),
      el('p', { class: 'dim' }, '这是按固定规则自动排出来的图：元件一行一行排，不会像人画的那样把相关的部分摆在一起，复杂的电路会比较散。'))));
  if (!dlg.open) dlg.showModal();
}
/** 把现在这份程序烧进真的 Uno，或者先烧进虚拟板子试一遍 */
function openFlash() {
  const dlg = (document.getElementById('flash') ?? el('dialog', { id: 'flash' })) as HTMLDialogElement; if (!dlg.isConnected) document.body.append(dlg);
  const log = el('ol', { class: 'flog' }), bar = el('div', { class: 'fbar' }, el('i', {})), result = el('div', { class: 'fresult' }); let working = false, last = '';
  const line = (t: string, cls = '') => { const li = el('li', { class: cls }, t); log.append(li); li.scrollIntoView({ block: 'nearest' }); return li; };
  const onProgress = (p: FlashProgress) => { (bar.firstChild as HTMLElement).style.width = (p.stage === 'write' ? 10 + 45 * (p.done / p.total) : p.stage === 'verify' ? 55 + 40 * (p.done / p.total) : p.stage === 'run' ? 100 : 6) + '%'; if ((p.stage === 'write' || p.stage === 'verify' || p.stage === 'sync') && last === p.stage) { (log.lastChild as HTMLElement).textContent = p.text; return; } last = p.stage; line(p.text); };
  const go = async (real: boolean) => {
    if (working) return; working = true; put(log); put(result); last = ''; (bar.firstChild as HTMLElement).style.width = '2%'; dlg.querySelectorAll('button.go').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try {
      line('编译现在这份程序'); const hex = await build(source);
      if (real) { const r = await flashReal(hex, onProgress); if (!r) { line('没有选串口', 'dim'); return; } line(`烧好了：${r.bytes} 字节，${r.pages} 页，读回来逐字节一致。板子已经重启，在跑新程序。`, 'ok'); }
      else {
        const boot = await fetch('/compile/optiboot').then((x) => (x.ok ? x.text() : Promise.reject(new Error('服务器上没有 Uno 的引导程序文件（没装 Arduino AVR 核心）'))));
        const r = await flashVirtual(hex, boot, onProgress); line(`烧好了：${r.bytes} 字节，${r.pages} 页；引导程序擦写了 ${r.erased} 页，读回来逐字节一致。`, 'ok');
        put(result, el('h4', {}, '虚拟板子重启后的头 2 秒'), el('p', { class: 'dim' }, `板上的灯（13 脚）变了 ${r.blinks} 次。${r.serial ? '串口打印：' : '串口什么都没打印（程序里没有往串口写东西的话，这是正常的）。'}`), r.serial ? el('pre', { class: 'src mono' }, r.serial.slice(0, 600)) : null);
      }
    } catch (e: any) { line((e instanceof FlashError ? '' : '出错了：') + String(e?.message ?? e), 'err'); if (e?.compile) line('先在「代码」里把编译错误改掉', 'dim'); }
    finally { working = false; dlg.querySelectorAll('button.go').forEach((b) => ((b as HTMLButtonElement).disabled = (b as HTMLElement).dataset.real === '1' && !canSerial())); }
  };
  put(dlg, el('div', { class: 'bwrap' }, el('header', {}, el('h3', {}, '把程序烧进真的 Uno'), el('button', { class: 'small primary', onclick: () => { if (!working) dlg.close(); } }, '关闭')),
    el('div', { class: 'bbody' },
      el('p', {}, '仿真里跑通以后，可以把同一份程序写进真的 Arduino Uno。写进去以后它就留在板子里，断电也不丢，下次上电自己跑。'),
      el('h4', {}, '要准备的'),
      el('ol', {}, el('li', {}, '一块 Arduino Uno，和一根能传数据的 USB 线（有的线只能充电）。'), el('li', {}, '电脑上的 Chrome 或 Edge。手机、Safari、Firefox 不行（它们没有让网页用串口的功能）。'), el('li', {}, '关掉别的正在用这个串口的程序（Arduino IDE 的串口监视器、别的网页）。'), el('li', {}, '便宜的兼容板多半用 CH340 芯片，电脑上要先装它的驱动，系统里才看得到串口。')),
      el('p', { class: 'dim' }, '会盖掉板子上原来的程序。不会动引导程序，所以烧坏了也能重新烧。'),
      canSerial() ? null : el('div', { class: 'warn' }, '这个浏览器现在用不了串口：要电脑上的 Chrome 或 Edge，而且页面得是 https 或 localhost 打开的。可以先用下面的虚拟板子试一遍。'),
      el('div', { class: 'btnrow' }, el('button', { class: 'small primary go', 'data-real': '1', disabled: !canSerial(), onclick: () => go(true) }, '选串口，烧进去'), el('button', { class: 'small go', id: 'flashVirtual', onclick: () => go(false) }, '先烧进虚拟板子试一遍')),
      bar, log, result,
      el('h4', {}, '这个功能验证到了哪一步'),
      el('p', { class: 'dim' }, '「虚拟板子」里跑的是 Uno 上真的那份引导程序（Optiboot），烧录的每一步——打招呼、认芯片、一页一页写、读回来核对、重启去跑新程序——都是它在回答，自动测试每次都跑这一遍。'),
      el('p', { class: 'dim' }, '还没有在真的开发板上试过：做这个项目的机器上没有接板子。所以 USB 转串口芯片、插线时的自动复位、真实的收发时序这一段没有验证。真板子上烧不进去的话，把上面的记录原样发给我们。'))));
  if (!dlg.open) dlg.showModal();
}
function openBom() {
  const b = shoppingList(), name = project?.name ?? T(lesson.title);
  const csv = '﻿' + [['名称', '规格', '数量', '搜索词', '参考单价（元）', '备注'], ...b.list.map((r) => [r.name, r.spec, r.n, r.search, r.price ?? '', r.note])].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const text = [`${name} · 采购清单`, ...b.list.map((r) => `- ${r.name}${r.spec ? ' ' + r.spec : ''} × ${r.n}${r.search ? `（搜「${r.search}」）` : ''}`), '', '怎么插', ...b.placing.map((s, i) => `${i + 1}. ${s}`), '', '怎么接线', ...b.wiring.map((s, i) => `${i + 1}. ${s}`)].join('\n');
  const dlg = (document.getElementById('bom') ?? el('dialog', { id: 'bom' })) as HTMLDialogElement; if (!dlg.isConnected) document.body.append(dlg);
  put(dlg, el('div', { class: 'bwrap' }, el('header', {}, el('h3', {}, BENCH ? '采购清单和接线表' : '实物接线清单'),
    el('button', { class: 'small', id: 'bomPrint', title: '打印出来，接一根勾一根', onclick: () => window.print() }, '打印'),
    el('button', { class: 'small', onclick: () => { navigator.clipboard?.writeText(text).then(() => toast('已经复制成文字'), () => toast('复制不了，用「下载表格」')); } }, '复制成文字'),
    el('button', { class: 'small', onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `${name}-采购清单.csv` }); a.click(); } }, '下载表格'),
    el('button', { class: 'small primary', onclick: () => dlg.close() }, '关闭')),
    el('div', { class: 'bbody' },
      el('h2', { class: 'printonly' }, `${name} · 实物接线清单`),
      BENCH ? null : el('p', { class: run?.pass ? 'dim' : 'warn' }, run?.pass ? '下面是你现在板上、已经过关的接法。照着它在真的板子上接：先插元件，再一根一根接线；全部接完、对过一遍，最后才插 USB 线或者装电池。' : '这一课还没过关。下面列的是你现在板上的接法，不一定对——过关以后再照着接实物。'),
      el('table', {}, el('thead', {}, el('tr', {}, ...['名称', '规格', '数量', '搜这个词', '参考价'].map((h) => el('th', {}, h)))),
        el('tbody', {}, ...b.list.map((r) => el('tr', {}, el('td', {}, r.name, r.note ? el('div', { class: 'dim' }, r.note) : null), el('td', {}, r.spec), el('td', { class: 'n' }, `× ${r.n}`), el('td', {}, r.search), el('td', { class: 'n' }, r.price == null ? '—' : `¥${(r.price * r.n).toFixed(2)}`))))),
      el('p', { class: 'dim' }, `合计大约 ¥${b.total.toFixed(1)}${b.unpriced ? `（有 ${b.unpriced} 样没有参考价，没算进去）` : ''}。价格是元件说明里写的参考价，不是报价；搜索词只是帮你找到同类的东西，买之前对一下型号和引脚。电阻、LED、杜邦线这些通常成包卖。`),
      b.placing.length ? el('h4', {}, '怎么插（孔的编号印在面包板上）') : null, b.placing.length ? el('ol', { class: 'ticks' }, ...b.placing.map((s) => el('li', {}, el('label', {}, el('input', { type: 'checkbox' }), el('span', {}, s))))) : null,
      b.wiring.length ? el('h4', {}, `怎么接线（${b.wiring.length} 根）`) : null, b.wiring.length ? el('ol', { class: 'ticks' }, ...b.wiring.map((s) => el('li', {}, el('label', {}, el('input', { type: 'checkbox' }), el('span', {}, s))))) : null,
      el('p', { class: 'dim' }, '搬到实物上之前，先读一遍每个元件面板里「和实物不同的地方」：有的模块针序各家不一样，要看板上的丝印。'))));
  if (!dlg.open) dlg.showModal();
}

// ── 拖着接：从孔里拉出一根线、拖导线的插头、拖元件（盒子里的，或者板上已有的）──
// 手还没松开就先算一遍：落点能不能插、接上以后和谁连在一起、会不会短路或者烧东西。
type Drag = ({ kind: 'newwire'; from: string } | { kind: 'wire'; wire: string; end: 'from' | 'to'; anchor: string } | { kind: 'part'; type: string; attrs: Record<string, any> } | { kind: 'move'; part: string })
  & { x0: number; y0: number; id: number; touch: boolean; live: boolean; xray: boolean; hole?: string | null; verdict?: Verdict; hint?: string; at?: [number, number] };
type Verdict = { level: 'ok' | 'warn' | 'bad' | 'none'; text: string; ops?: Op[]; holes?: string[] };
let drag: Drag | null = null, probing = false, probed: NonNullable<typeof arming> | null = null;
const AUTO_COLORS = ['#ff9f0a', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2'];
const dragTip = el('div', { id: 'dragTip', hidden: true }); document.body.append(dragTip);
let audio: AudioContext | null = null;
function blip(ok = true) { try { audio ??= new AudioContext(); const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime; o.type = 'triangle'; o.frequency.setValueAtTime(ok ? 720 : 200, t); if (ok) o.frequency.exponentialRampToValueAtTime(1180, t + 0.06); g.gain.setValueAtTime(0.07, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.12); } catch { /* 没有声音也不要紧 */ } }
/** 一个孔 / 针脚叫什么，上面现在连着谁 */
function describe(t: string): string {
  const [pid, pin] = t.split(':'), bbm = /^([a-j])(\d+)$/.exec(pin), rail = /^([tb])([pn])\./.exec(pin), p = diagram.parts.find((x) => x.id === pid);
  const name = bbm ? `第 ${bbm[2]} 列` : rail ? `${rail[1] === 't' ? '上' : '下'}面的${rail[2] === 'p' ? '红色（＋）' : '蓝色（−）'}电源轨` : p && defs[p.type]?.mcu ? pin : t;
  const mates = (net.nets[net.netOf(t)] ?? []).filter((x) => !/^bbd*:/.test(x) && x !== t).map(partName);
  return mates.length ? `${name}，和${[...new Set(mates)].slice(0, 3).join('、')}连在一起` : name;
}
/** 新线该是什么颜色：接到地的黑，接到电源正极的红，别的轮着给 */
function autoColor(a: string, b: string): string {
  const nodes = [net.netOf(a), net.netOf(b)], rails = [a, b].map((t) => /:([tb])([pn])./.exec(t)?.[2]);
  if (nodes.includes('0') || rails.includes('n')) return '#1c1c1e';
  if (rails.includes('p') || (net.comps as any[]).some((c) => c.kind === 'vsource' && nodes.includes(c.a))) return '#ff453a';
  return AUTO_COLORS[diagram.wires.filter((w) => AUTO_COLORS.includes(w.color ?? '')).length % AUTO_COLORS.length];
}
/** 这只脚该接到哪：顺着线头所在的节点找到元件的脚，看它是电源、地、I2C 还是信号，把合适的空孔 / 针脚列出来 */
function suggest(from: string): { holes: Set<string>; text: string } | null {
  const terms = (net.nets[net.netOf(from)] ?? []).filter((t) => !/^bb\d*:/.test(t)); if (!terms.length) return null;
  if (terms.some((t) => defs[diagram.parts.find((p) => p.id === t.split(':')[0])?.type ?? '']?.mcu)) return null;      // 已经接到开发板上了，不用再提示
  let role = '', who = '';
  for (const t of terms) { const [pid, pin] = t.split(':'), p = diagram.parts.find((x) => x.id === pid), mm: any = p && defs[p.type]?.model; if (!mm) continue;
    const key = Object.entries({ ...(mm.pins ?? {}), ...Object.fromEntries(['vcc', 'gnd', 'in', 'pos', 'neg'].filter((k) => typeof mm[k] === 'string').map((k) => [k, mm[k]])) }).find(([, v]) => v === pin)?.[0];
    const r = key === 'gnd' || key === 'neg' ? 'gnd' : key === 'vcc' || key === 'pos' ? (mm.kind === 'battery' ? '' : 'vcc') : key === 'sda' || key === 'scl' ? key : key && ['sig', 'trig', 'echo', 'data', 'in'].includes(key) ? 'signal' : '';
    if (r) { role = r; const pd = defs[p!.type].pins?.find((q: any) => q.id === pin); who = `${T(defs[p!.type].name)}的${pd?.name ? String(T(pd.name)).split('（')[0] : pin}`; break; } }
  if (!role) return null;
  const board = diagram.parts.find((p) => defs[p.type]?.mcu), uno = board && defs[board.type].mcu.core === 'avr' ? board.id : null, taken = occupied();
  const all = [...allHoles(), ...(uno ? defs[board!.type].pins.map((q: any) => `${uno}:${q.id}`) : [])].filter((h) => !taken.has(h) && terminalPos(h));
  const plus = new Set((net.comps as any[]).filter((c) => c.kind === 'vsource').map((c) => c.a));
  let holes: string[] = [], text = '';
  if (role === 'gnd') { holes = all.filter((h) => net.netOf(h) === '0'); text = `${who}要接地：亮着的地方都是地`; }
  else if (role === 'vcc') { holes = all.filter((h) => plus.has(net.netOf(h))); text = `${who}要接电源：亮着的地方有电（看清是几伏）`; }
  else if (role === 'sda' || role === 'scl') { if (!uno) return null; const pin = `${uno}:${role === 'sda' ? 'A4' : 'A5'}`; holes = all.filter((h) => net.netOf(h) === net.netOf(pin)); text = `${who}：Uno 上 ${role === 'sda' ? 'SDA 是 A4' : 'SCL 是 A5'}`; }
  else { if (!uno) return null; holes = all.filter((h) => /:D([2-9]|1[0-3])$/.test(h)); text = `${who}：接到开发板的数字脚（亮着的都行，程序里写同一个号）`; }
  return holes.length ? { holes: new Set(holes), text } : null;
}
/** 触屏上手指会盖住落点：在手指上方放一面放大镜，照着落点周围 */
const loupe = el('canvas', { id: 'loupe', width: 300, height: 300, hidden: true }) as HTMLCanvasElement; document.body.append(loupe);
function loupeLoop() {
  const d = drag; if (!d?.live || !d.at) { if (d?.live) requestAnimationFrame(loupeLoop); return; }
  const cv = $('scene') as HTMLCanvasElement, r = cv.getBoundingClientRect(), k = cv.width / r.width, [x, y] = d.at, half = 34, g = loupe.getContext('2d')!;
  g.fillStyle = '#101013'; g.fillRect(0, 0, 300, 300);
  try { g.drawImage(cv, (x - r.left - half) * k, (y - r.top - half) * k, half * 2 * k, half * 2 * k, 0, 0, 300, 300); } catch { /* 画不出来就空着 */ }
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 2; g.beginPath(); g.moveTo(150, 128); g.lineTo(150, 172); g.moveTo(128, 150); g.lineTo(172, 150); g.stroke();
  const size = 132, left = Math.max(8, Math.min(innerWidth - size - 8, x - size / 2)), top = y - size - 78;
  loupe.hidden = false; loupe.style.left = left + 'px'; loupe.style.top = (top < 8 ? Math.min(innerHeight - size - 8, y + 70) : top) + 'px';
  requestAnimationFrame(loupeLoop);
}
/** 自由搭建：要不要像实物一样（按键会弹、读数会跳、USB 供电有上限）。改了以后重新载入，检查项跟着变 */
function realRow() {
  const r = ((scenario as any).real ??= {}) as Record<string, boolean>;
  const box = (k: string, label: string, title: string) => { const i = el('input', { type: 'checkbox', checked: !!r[k] }) as HTMLInputElement; i.onchange = () => { r[k] = i.checked; persist(); location.reload(); }; return el('label', { class: 'realopt', title }, i, label); };
  return el('div', { class: 'srow realrow' }, el('span', { class: 'dim' }, '像实物一样：'), box('bounce', '按键会弹', '按下、松开的几毫秒里触点会通断好几次'), box('noise', '读数会跳', '模拟输入的读数在几个数之间跳'), box('supply', '供电有上限', '开发板自己加上电源脚往外供的，超过 USB 的 500mA 就报出来'));
}
function judge(d: Drag, hole: string | null): Verdict {
  const isPart = d.kind === 'part' || d.kind === 'move';
  if (!hole) return { level: 'none', text: isPart ? '拖到面包板中间的孔上' : '拖到一个孔或者开发板的针脚上' };
  const mine = new Set<string>(d.kind === 'move' ? Object.values(diagram.parts.find((p) => p.id === d.part)?.at ?? {}) : d.kind === 'wire' ? [diagram.wires.find((w) => w.id === d.wire)![d.end]] : []);
  const taken = occupied(); for (const h of mine) taken.delete(h);
  let ops: Op[], holes: string[] | undefined, a = '', b = '';
  if (isPart) {
    const part = d.kind === 'move' ? diagram.parts.find((p) => p.id === d.part)! : null, def = defs[part?.type ?? (d as any).type], at = footprint(def, hole, !!perfHole(hole));
    if (typeof at === 'string') return { level: 'bad', text: at };
    holes = Object.values(at);
    if (holes.some((h) => taken.has(h))) return { level: 'bad', text: '要用到的孔里已经插了东西，换个位置', holes };
    if (new Set(holes.map((h) => stripOf(h))).size < holes.length && def.pins.length === 2) return { level: 'warn', text: '两只脚落在同一条金属片上，会被短接，电流不经过它', holes, ops: part ? [{ op: 'move_part', id: part.id, at }] : [{ op: 'add_part', part: { id: freshId(diagram, (d as any).type), type: (d as any).type, attrs: { ...(d as any).attrs }, at } }] };
    ops = part ? [{ op: 'move_part', id: part.id, at }] : [{ op: 'add_part', part: { id: freshId(diagram, (d as any).type), type: (d as any).type, attrs: { ...(d as any).attrs }, at } }];
  } else {
    a = d.kind === 'newwire' ? d.from : d.anchor; b = hole;
    if (b === a) return { level: 'none', text: '拖到另一个孔上' };
    if (taken.has(b) && !(perfHole(b) && d.kind === 'newwire')) return { level: 'bad', text: '这个孔已经插了东西' };      // 洞洞板上元件的脚就焊在焊盘上：焊锡和导线要能连到它
    ops = d.kind === 'newwire' ? [{ op: 'add_wire', wire: { id: freshId(diagram, 'wire'), from: a, to: b, color: autoColor(a, b), ...(perfAdjacent(a, b) ? { solder: true } : {}) } }] : [{ op: 'move_wire', wire: d.wire, end: d.end, to: b }];
    if (stripOf(a) && stripOf(a) === stripOf(b)) return { level: 'warn', text: '这两个孔本来就在同一条金属片上，接了等于没接', ops };
  }
  // 试着接上，先算一遍
  let next: Diagram; try { next = applyOps(diagram, ops); } catch (e: any) { return { level: 'bad', text: e.message, holes }; }
  const n2 = buildNetlist(next, defs);
  if (!isPart) {
    const na = net.netOf(a), nb = net.netOf(b), plus = (node: string) => (net.comps as any[]).some((c) => c.kind === 'vsource' && c.a === node && c.b === (node === na ? nb : na));
    if (na !== nb && (plus(na) || plus(nb))) return { level: 'warn', text: '这样接，电源的正极和负极就直接连在一起了（短路）', ops };
  }
  let found: ReturnType<Circuit['preflight']> = []; try { found = new Circuit(structuredClone(n2.comps)).preflight(); } catch { /* 算不出来就不预判 */ }
  const fresh = found.find((f) => !pre.some((q) => q.id === f.id && q.over === f.over));
  if (fresh) { const label = (n2.comps as any[]).find((c) => c.id === fresh.id)?.label ?? fresh.id, unit = fresh.over.startsWith('v') ? 'V' : 'A'; return { level: 'warn', text: `这样接，${label}会超限：${fmt(fresh.value, unit)}，它最多 ${fmt(fresh.rated, unit)}`, ops, holes }; }
  return { level: 'ok', text: isPart ? `放在${describe(hole)}` : `接到${/^[A-Za-z0-9]/.test(describe(b)) ? ' ' : ''}${describe(b)}`, ops, holes };
}
function onGrab(hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string; near: string | null }, e: PointerEvent): boolean {
  if (busy || demo || arming || drag || meter.on) return false;                                // 拿着万用表的时候不拉线
  const base = { x0: e.clientX, y0: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch', live: false, xray: scene.xrayOn };
  if (hit.wire && hit.end) { const w = diagram.wires.find((x) => x.id === hit.wire); if (!w) return false; drag = { kind: 'wire', wire: w.id, end: hit.end, anchor: hit.end === 'from' ? w.to : w.from, ...base }; }
  else if (hit.part && !defs[diagram.parts.find((p) => p.id === hit.part)?.type ?? '']?.mcu) {
    const p = diagram.parts.find((x) => x.id === hit.part), first = p?.at && Object.values(p.at)[0];
    if ((!BENCH && !(lesson as any).movable) || !p || !first || typeof footprint(defs[p.type], first, !!perfHole(first)) === 'string') return false;      // 课程里已经摆好的元件不让拖走；不插在面包板上的（电池盒、路由器）也不拖
    drag = { kind: 'move', part: p.id, ...base };
  }
  else if (!hit.wire && hit.near && !occupied().has(hit.near)) drag = { kind: 'newwire', from: hit.near, ...base };      // 课程里也能自己拉一根新导线
  else return false;
  watchDrag(); return true;
}
/** 元件盒里的按钮：按住往外拖。问一下这个按钮本来要放什么（借用它的点击），是元件就开始拖。触屏上盒子要能滑动，所以只认鼠标和笔 */
function boxGrab(e: PointerEvent, click: () => void) {
  if (busy || demo || drag || e.pointerType === 'touch' || e.button > 0) return;
  probing = true; probed = null; try { click(); } catch { /* 这个按钮不是放元件的 */ } finally { probing = false; }
  const a = probed as any; if (!a || a.kind !== 'part') return;
  drag = { kind: 'part', type: a.type, attrs: a.attrs ?? {}, x0: e.clientX, y0: e.clientY, id: e.pointerId, touch: false, live: false, xray: scene.xrayOn }; watchDrag();
}
function watchDrag() {
  const move = (e: PointerEvent) => {
    const d = drag; if (!d || e.pointerId !== d.id) return;
    if (!d.live) { if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 7) return; d.live = true; cancelArm(); setXray(true); document.body.classList.add('dragging'); if (d.kind === 'newwire' || d.kind === 'wire') { const s = suggest(d.kind === 'newwire' ? d.from : d.anchor); if (s) { d.hint = s.text; scene.lightHoles(s.holes); } } if (d.touch) loupeLoop(); }
    // 触屏上手指会盖住孔：落点取手指上方一截
    const x = e.clientX, y = d.touch ? e.clientY - 46 : e.clientY, hole = scene.holeNear(x, y, d.touch ? 26 : 18);
    if (hole !== d.hole || !d.verdict) { d.hole = hole; d.verdict = judge(d, hole); scene.strip(hole); }
    d.at = [x, y]; const v = d.verdict.level === 'none' && d.hint ? { ...d.verdict, text: d.hint } : d.verdict, color = v.level === 'bad' ? '#ff5f72' : v.level === 'warn' ? '#ffb340' : '#3ad17f';
    if (d.kind === 'part' || d.kind === 'move') { const op = v.ops?.[0] as any, moved = d.kind === 'move' ? diagram.parts.find((p) => p.id === d.part) : null, shape = op?.part ? op.part : moved && op?.at ? { type: moved.type, attrs: moved.attrs, at: op.at } : undefined; scene.ghost(v.holes ?? [], v.level !== 'bad' && v.level !== 'warn', shape); } else scene.rubber(d.kind === 'newwire' ? d.from : d.anchor, hole, [x, y], color);
    dragTip.hidden = false; dragTip.textContent = v.text; dragTip.className = v.level; const w = dragTip.offsetWidth;
    dragTip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px'; dragTip.style.top = Math.max(8, y - (d.touch ? 64 : d.kind === 'part' || d.kind === 'move' ? 70 : 46)) + 'px';
  };
  const done = (drop: boolean) => {
    const d = drag; removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', cancel); removeEventListener('pointerdown', second, true);
    drag = null; if (!d) return;
    scene.rubber(null, null, null); scene.ghost([]); scene.lightHoles(null); dragTip.hidden = true; loupe.hidden = true; document.body.classList.remove('dragging');
    if (!d.live) return;
    setXray(d.xray); scene.strip(null);
    const v = d.verdict;
    if (!drop || !v?.ops || v.level === 'bad' || v.level === 'none') { if (drop && v?.level === 'bad') { blip(false); toast(v.text); } return; }
    edit(v.ops, v.level === 'warn' ? v.text : undefined); blip(v.level === 'ok');
    for (const h of v.holes ?? [d.hole!]) scene.pulse(h, v.level === 'ok' ? '#3ad17f' : '#ffb340');
    if (d.kind === 'part') { const id = (v.ops[0] as any).part?.id; if (id) { selected = { part: id }; scene.select(id); setRight('part'); } }
    if (BENCH && !isEsp && !busy) start();                                                    // 接上就通电：没有程序的电路和 Uno 都很快；ESP32 要算好几秒，还是等人点
  };
  const up = (e: PointerEvent) => { if (drag && e.pointerId === drag.id) done(true); }, cancel = () => done(false);
  const second = (e: PointerEvent) => { if (drag && e.pointerId !== drag.id) done(false); };   // 第二根手指落下来：是要缩放，不是要拖
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', cancel); addEventListener('pointerdown', second, true);
}
function onPick(hit: { part?: string; wire?: string; end?: 'from' | 'to'; hole?: string } | null) {
  if (busy) return;
  if (meter.on && hit?.hole) { meterPick(hit.hole); return; }
  if (arming && hit?.hole) {
    const busyHoles = occupied();
    if (busyHoles.has(hit.hole) && !(arming.kind === 'newwire' && perfHole(hit.hole))) { toast('这个孔已经插了东西'); return; }      // 洞洞板：元件的脚就焊在焊盘上，焊锡和导线可以连到它
    if (arming.kind === 'wire') { edit([{ op: 'move_wire', wire: arming.wire, end: arming.end, to: hit.hole }]); return; }
    if (arming.kind === 'newwire') {
      if (!arming.from) { arming = { ...arming, from: hit.hole }; scene.armHoles(true, new Set(), new Set([...busyHoles, hit.hole])); $('armText').textContent = '再点另一个孔，线就接好了'; return; }
      const again = { kind: 'newwire' as const, color: arming.color };
      if (arming.from === hit.hole) { toast('点另一个孔'); return; }
      const bridge = perfAdjacent(arming.from, hit.hole);
      edit([{ op: 'add_wire', wire: { id: freshId(diagram, 'wire'), from: arming.from, to: hit.hole, color: arming.color || autoColor(arming.from, hit.hole), ...(bridge ? { solder: true } : {}) } }], bridge ? '这两个焊盘挨着：用一道焊锡连上了' : undefined); arm(again);      // 接完一根，接着接下一根
      return;
    }
    const def = defs[arming.type], at = footprint(def, hit.hole, !!perfHole(hit.hole));
    if (typeof at === 'string') { toast(at); return; }
    if (Object.values(at).some((h) => busyHoles.has(h))) { toast('旁边要用到的孔已经被占了，换个位置'); return; }
    edit([{ op: 'add_part', part: { id: freshId(diagram, arming.type), type: arming.type, attrs: { ...arming.attrs }, at } }]);
    return;
  }
  if (hit?.hole) { selected = { hole: hit.hole }; scene.select(null); scene.strip(hit.hole); setRight('part'); return; }
  scene.strip(null);
  if (hit?.wire && hit.end) { selected = { wire: hit.wire }; arm({ kind: 'wire', wire: hit.wire, end: hit.end }); scene.select(`wire:${hit.wire}`); setRight('part'); return; }
  selected = hit?.part ? { part: hit.part } : hit?.wire ? { wire: hit.wire } : null;
  scene.select(selected?.wire ? `wire:${selected.wire}` : null);
  if (selected) setRight('part'); else renderPart();
}

// ── 右栏 ────────────────────────────────────────────────
function setRight(name: string) { rightTab = name; document.querySelectorAll<HTMLElement>('[data-rt]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.rt === name))); document.querySelectorAll<HTMLElement>('[data-rp]').forEach((p) => { p.hidden = p.dataset.rp !== name; }); if (name === 'ai') $('aiDot').hidden = true; renderRight(); }
document.querySelectorAll<HTMLElement>('[data-rt]').forEach((b) => { b.onclick = () => setRight(b.dataset.rt!); });
// 有的课带「手册」页
const SHEETS = ((lesson as any).sheets ?? []) as Sheet[]; let sheetAt = SHEETS[0]?.id ?? '';
function showSheet(id: string) { sheetAt = id; renderSheet(); $('sheet').scrollTop = 0; }
function renderSheet() { if (SHEETS.length) put($('sheet'), ...renderSheets(el, SHEETS, sheetAt, showSheet)); }
$('sheetTab').hidden = !SHEETS.length; renderSheet();
const LANE: Record<string, [string, string]> = { air: ['空中', '#59e3a0'], code: ['程序', '#a993ff'], circuit: ['电路', '#6fd2f5'], board: ['开发板', '#f5b14c'], result: ['结果', '#ff5f72'], look: ['先看这里', '#f5b14c'], think: ['再想一想', '#ff5f72'] };
function chainNow(): Step[] | null { if (!run || run.pass) return null; return [...run.chains].sort((a, b) => b.steps.length - a.steps.length)[0]?.steps ?? null; }
/** 换程序（MicroPython 的课）：上一次通电的结果作废 */
function setCode(code: string) { if (code === source) return; undo.push({ diagram, source }); source = code; buildErr = null; buildNote = ''; persist(); run = null; cursor = 0; playing = false; hotLine = null; render(); }
function renderWhy() {
  const box = $('why'), steps = chainNow();
  if (steps) {
    put(box, el('p', { class: 'sub' }, hasCode ? '从程序做了什么，到为什么没做到，一环一环看。点任意一环，工作台回到那一刻。' : '量到了什么、该先看哪里、再想什么，一环一环看。点任意一环，工作台回到那一刻。'),
      el('div', { class: 'chain' }, ...steps.map((s, i) => { const [lane, color] = LANE[s.lane] ?? [s.lane, '#aaa'];
        const lines = s.file ? source.split('\n') : null, code = lines && s.line ? el('code', {}, ...[s.line - 1, s.line, s.line + 1].filter((n) => n >= 1 && n <= lines.length).map((n) => el('div', { class: n === s.line ? 'hl' : '' }, el('span', { class: 'ln' }, String(n)), lines[n - 1]))) : null;
        return el('button', { class: `step${s.broken || s.kind === 'broken' ? ' broken' : ''}${s.end ? ' end' : ''}`, 'data-i': i, style: `--c:${color}`, onclick: () => { cursor = Math.min(run!.seconds, s.t + (s.kind === 'broken' ? 0.02 : 0.05)); playing = false; if (s.part) { const p = diagram.parts.find((x) => x.id === (net.owner[s.part!]?.part ?? s.part)); const at = p?.at && Object.values(p.at)[0]; if (at) scene.focus(at); else if (p) scene.focusPart(p.id); } render(); } },
          el('div', { class: 'tm' }, el('em', {}, lane), `第 ${s.t.toFixed(2)} 秒`, s.kind === 'broken' ? el('b', {}, run!.events.some((e) => e.kind === 'damage') ? '在这里坏的' : '于是出错') : s.broken ? el('b', {}, '问题出在这') : s.end ? el('b', {}, '后果') : null),
          el('div', { class: 'tx' }, s.text), code, s.data ? el('span', { class: 'data' }, s.data) : null); })));
    return;
  }
  if (run?.pass) { put(box, el('div', { class: 'okbox' }, el('h3', {}, '过关了'), ...(lesson as any).promises.map((p: any) => el('div', { class: 'okline' }, el('b', {}, '✓'), el('span', {}, T(p.text)), el('small', {}, [...new Set(run!.checks.filter((c) => c.promise === p.id).map((c) => c.detail))].join('；')))),
    el('p', { class: 'dim' }, ...gloss(T(lesson.explain_pass) ?? '')), BENCH ? null : quizBox((lesson as any).quiz, lesson.id), lesson.project ? nextStage() : BENCH ? null : nextLesson())); return; }
  // 还没通电：预检
  if (pre.length) put(box, el('p', { class: 'sub' }, '还没通电，但按现在的接法可以先算一遍：'), ...pre.map((p) => { const unit = p.over.startsWith('v') ? 'V' : 'A';
    return el('div', { class: 'warn' }, el('b', {}, partName(p.id)), el('p', {}, `通电后会到 ${fmt(p.value, unit)}，它的上限是 ${fmt(p.rated, unit)}。`)); }), el('p', { class: 'dim' }, '想亲眼看看会怎样，就点「通电运行」——虚拟的元件烧了可以重来。'));
  else put(box, el('p', { class: 'sub' }, '按现在的接法预检没发现会超额定值的元件。点「通电运行」，看看是不是做到了左边那几条。'), espMissing ? el('div', { class: 'warn' }, el('b', {}, '这一课现在跑不了'), el('p', {}, espMissing)) : null);
}
function markChain() { const steps = chainNow(); if (!steps) return; let best = -1; steps.forEach((s, i) => { if (s.t <= cursor + 1e-6) best = i; }); document.querySelectorAll<HTMLElement>('.step').forEach((e) => e.classList.toggle('on', +e.dataset.i! === best)); }
function renderPart() {
  const box = $('part');
  if (selected?.wire) { const w = diagram.wires.find((x) => x.id === selected!.wire); if (!w) { put(box, ); return; }
    if ((w as any).solder) { put(box, el('h3', {}, '焊锡'), el('p', { class: 'dim' }, `${w.from} 和 ${w.to} 这两个相邻焊盘之间的一道焊锡，把它们连成了一个点。实物上要去掉它，用烙铁把锡带走，或者用吸锡器吸掉。`), el('div', { class: 'kv', id: 'live' }),
      el('button', { class: 'small danger', onclick: () => edit([{ op: 'remove_wire', id: w.id }]) }, '去掉这道焊锡')); return; }
    put(box, el('h3', {}, '杜邦线'), el('p', { class: 'dim' }, `从 ${w.from} 到 ${w.to}。导线两头是同一个电气节点。点线两头的黑色插头可以把它挪到别的孔。`), el('div', { class: 'kv', id: 'live' }),
      el('button', { class: 'small danger', onclick: () => edit([{ op: 'remove_wire', id: w.id }]) }, '拔掉这根线')); return; }
  if (selected?.hole) {
    // 这个孔所在的那条金属片：哪些孔是连着的、上面现在插着什么
    const key = stripOf(selected.hole)!, [bbid, name] = key.split(':'), rail = /^[a-z]{2}$/.test(name), col = rail ? '' : name.split('c')[1], rows = rail ? '' : name.startsWith('g0') ? 'a–e' : 'f–j';
    const onIt = (net.nets[net.netOf(selected.hole)] ?? []).filter((t) => !/^bb\d*:/.test(t)), plugged: string[] = [];
    for (const p2 of diagram.parts) for (const [pin, h] of Object.entries(p2.at ?? {})) if (stripOf(h) === key) plugged.push(`${T(defs[p2.type].name)}的${T(defs[p2.type].pins?.find((q: any) => q.id === pin)?.name) ?? pin}（孔 ${h.split(':')[1]}）`);
    for (const w2 of diagram.wires) for (const t of [w2.from, w2.to]) if (stripOf(t) === key) plugged.push(`一根导线的一头（孔 ${t.split(':')[1]}）`);
    put(box, el('h3', {}, rail ? `电源轨（${name[1] === 'p' ? '红线 +' : '蓝线 −'}）` : `第 ${col} 列的 ${rows} 这 5 个孔`),
      el('p', { class: 'dim' }, rail ? '这一整排 25 个孔在面包板里面是一根长金属条，全都连在一起。习惯上红线那排接电源正极，蓝线那排接负极（地），这样板子上哪里要用电都能就近取。' : `这 5 个孔下面是同一条金属片（工作台上亮起来的那条）：插进这 5 个孔里的脚，等于已经用导线连在一起了。中间那道槽把上下两半隔开，${rows === 'a–e' ? 'f–j' : 'a–e'} 那 5 个孔是另一条；左右相邻的两列也互不相通。`),
      el('h4', {}, '现在插在这条金属片上的'), ...(plugged.length ? plugged.map((t) => el('div', { class: 'row' }, el('span', {}, t))) : [el('p', { class: 'dim' }, '什么都没插。')]),
      plugged.length > 1 ? el('p', { class: 'dim' }, `这 ${plugged.length} 样东西因此连在了一起${onIt.length > plugged.length ? '（再加上通过导线连过来的）' : ''}。`) : null,
      el('div', { class: 'kv', id: 'live' }), bbid !== boardIds()[0] ? el('p', { class: 'dim' }, '这是后拼上去的那块面包板。两块板子只是塑料卡在一起，里面的金属片并不相通，要用导线连。') : null);
    return;
  }
  const p = selected?.part && diagram.parts.find((x) => x.id === selected!.part);
  if (!p) { put(box, el('p', { class: 'dim' }, '点工作台上的元件或导线，这里会显示它是什么、每只脚干什么、能承受多少，以及光标那一刻它身上的电压和电流。')); return; }
  const def = defs[p.type], gp = def.gpio;
  put(box, el('h3', {}, T(def.name)), def.docs && typeof def.docs === 'object' ? el('p', { class: 'dim' }, T(def.docs)) : null,
    BENCH || (lesson as any).tune?.includes(p.id) ? attrEditor(p, def) : null,                // 课程里点了名的元件（lesson.tune）也可以改参数，比如换一只电阻
    def.controls ? controlsEditor(p, def) : null,
    def.model?.screen ? el('canvas', { id: 'screenView', class: 'screenview', width: 128, height: 64 }) : null,
    def.model?.device === 'aht20' ? envSliders(p, def) : null,
    el('div', { class: 'kv', id: 'live' }),
    def.pins && !def.mcu ? el('div', {}, el('h4', {}, '引脚'), ...def.pins.map((pin: any) => el('div', { class: 'row' }, el('span', { class: 'mono' }, pin.id), el('span', {}, T(pin.name)), el('small', { class: 'mono' }, p.at?.[pin.id]?.replace(/^bb(\d*):/, (_: string, n: string) => (n ? `第 ${n} 块板 ` : '孔 ')) ?? (pin.terminal ? (def.model?.kind === 'keypad' ? '排针' : '螺丝端子') : ''))))) : null,
    def.ratings || gp ? el('div', {}, el('h4', {}, '能承受多少'), ...Object.entries((def.ratings ?? gp.ratings) as Record<string, any>).map(([, r]) => el('div', { class: 'row' }, el('span', {}, T(r.note)), el('small', { class: 'mono' }, fmt(r.value, r.unit))))) : null,
    def.buy ? el('p', { class: 'dim buy' }, `实物：搜「${T(def.buy.search)}」，约 ¥${def.buy.price_cny}`) : null,
    def.limits ? el('p', { class: 'dim' }, T(def.limits)) : null,
    def.ai ? null : el('div', { class: 'sources' }, el('h4', {}, '数据从哪来'), def.provenance ? el('p', { class: 'dim' }, T(def.provenance)) : null,
      ...(def.sources ?? []).map((u: string, k: number) => el('p', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, `手册 / 资料 ${k + 1}：${new URL(u).hostname} ↗`))),
      !def.sources?.length ? el('p', { class: 'dim' }, '这个元件没有对照某一份数据手册，具体数字当参考值看。') : def.mechanical?.note ? el('p', { class: 'dim' }, '哪些数来自手册、哪些是估的：' + (typeof def.mechanical.note === 'string' ? def.mechanical.note : T(def.mechanical.note))) : null),
    def.ai ? realBox(def) : null,
    def.ai ? el('div', { class: 'warn amber' }, el('b', {}, 'AI 做的 · 参数未核对'), ...def.ai.uncertain.map((t: string) => el('p', {}, t))) : null,
    def.ai && BENCH ? el('div', { class: 'btnrow' }, el('button', { class: 'small', onclick: () => makePart(def) }, '看自检、改一改'),
      !diagram.parts.some((q) => q.type === def.id && q.id !== p.id) ? el('button', { class: 'small danger', onclick: () => { selected = null; edit([{ op: 'remove_part', id: p.id }]); removeCustom(def.id); delete defs[def.id]; lesson.box = lesson.box.filter((b: any) => b.part !== def.id); render(); toast('已经从你的元件库删掉了'); } }, '从元件库删掉') : null) : null,
    p.at && Object.keys(p.at).length === 2 && def.model && (['diode', 'motor'].includes(def.model.kind) || def.ratings?.vr_max || def.model.active) ? el('button', { class: 'small', disabled: busy || !!demo, title: '拔下来转个身再插回原来的两个孔', onclick: () => { const [x, y] = Object.keys(p.at!); const part = p.id; edit([{ op: 'move_part', id: part, at: { [x]: p.at![y], [y]: p.at![x] } }], '调了个方向：两只脚换了孔'); selected = { part }; scene.select(part); renderPart(); } }, '调个方向（两只脚对换）') : null,
    def.model && !def.mcu && (BENCH || (def.model.kind !== 'battery' && def.model.kind !== 'wifi-ap')) ? el('button', { class: 'small danger', onclick: () => { selected = null; edit([{ op: 'remove_part', id: p.id }, ...diagram.wires.filter((w) => w.from.startsWith(p.id + ':') || w.to.startsWith(p.id + ':')).map((w) => ({ op: 'remove_wire' as const, id: w.id }))]); } }, p.at ? '从面包板上拿掉' : '从桌上拿走') : null,
    BENCH && def.mcu ? el('button', { class: 'small danger', onclick: () => setBoard(null) }, '拿走这块开发板（接在它上面的线也一起拿走）') : null);
}
function liveReadout(m: ReturnType<typeof momentAt>) {
  const box = document.getElementById('live'); if (!box || rightTab !== 'part') return;
  const rows: Array<[string, string, string?]> = [], r = m.reading;
  if (!run || !r) rows.push(['状态', '没通电']);
  else if (selected?.part) {
    const p = diagram.parts.find((x) => x.id === selected!.part)!, def = defs[p.type], c: any = net.comps.find((x) => x.id === p.id);
    if (c?.kind === 'diode') { const st = m.state[p.id]; const averaged = !def.model.light && r.i[p.id] > 0.001 && r.v[c.a] - r.v[c.k] < 0.3;      // 平均电压是反的、平均电流却是正的：一个周期里它轮流导通和截止
      rows.push(['状态', st === 'open' ? '烧断了' : st === 'short' ? '击穿了' : averaged ? '轮流工作：三极管一关断它就导通续流，三极管导通时它反着不通（下面是一个周期的平均值）' : !def.model.light ? (r.i[p.id] > 0.001 ? '正向导通' : '不通（反着或电压不够）') : (m.light[p.id] ?? 0) > 0.05 ? '亮着' : '灭着', st ? 'bad' : '']); rows.push(['两端电压', fmt(r.v[c.a] - r.v[c.k], 'V')]); rows.push(['电流', fmt(r.i[p.id], 'A'), r.i[p.id] > def.ratings.if_max.value ? 'bad' : '']); }
    else if (def.id === 'soil-sensor' || def.id === 'water-pump') {
      const vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0, g = (m as any).garden;
      if (def.id === 'soil-sensor') { rows.push(['花盆里（探头那一层）', g ? `${Math.round(g.moisture)}%${g.probe ? '' : '（探头已经拔出来了）'}` : `${attrsOf(def, p).moisture}%`, g && !g.probe ? 'bad' : '']); rows.push(['AO 脚的电压', fmt(vAt('AO') - vAt('GND'), 'V')]); rows.push(['VCC 到 GND 的电压', fmt(vAt('VCC') - vAt('GND'), 'V')]); if (g && g.surface > 3) rows.push(['表面还有水没渗下去', '读数还会接着涨']); }
      else { const v = vAt('POS') - vAt('NEG'), on = !!m.states[p.id]; rows.push(['状态', on ? '在抽水' : v > 0.3 ? '电压不够，抽不动' : '停着', !on && v > 0.3 ? 'bad' : '']); rows.push(['两端电压', fmt(v, 'V'), v > 0.3 && v < def.model.active.volts ? 'bad' : '']); rows.push(['电流', fmt(Math.abs(r.i[p.id] ?? 0), 'A')]); if (g) rows.push(['这次一共开了', `${g.pumped.toFixed(1)} 秒`]); }
    }
    else if (def.model?.kind === 'timed') {
      const mm = def.model, vAt = (k: string) => r.v[net.netOf(`${p.id}:${mm.pins[k]}`)] ?? 0, supply = vAt('vcc') - vAt('gnd'), now = attrsOf(def, p), live = { ...now, ...(m.attrs[p.id] ?? {}) };
      const onUno = lesson.board === 'arduino-uno', sigKey = mm.device === 'servo' ? 'sig' : mm.device === 'hcsr04' ? 'trig' : 'data', sigNet = net.netOf(`${p.id}:${mm.pins[sigKey]}`), wired = net.comps.some((x: any) => x.kind === 'pin' && x.node === sigNet);
      rows.push(['供电', fmt(supply, 'V'), supply < mm.supply.min ? 'bad' : '']); rows.push(['耗电', fmt(Math.abs(r.i[p.id] ?? 0), 'A')]);
      if (!onUno) rows.push(['提醒', '它靠微秒级的时间说话，现在只在 Arduino Uno 上能用', 'bad']); else if (!wired) rows.push(['提醒', '信号线还没接到开发板的引脚上', 'bad']);
      if (mm.device === 'servo') { const s = (m as any).servo?.[p.id]; rows.push(['摇臂角度', s ? `${s.angle}°` : '还没收到过脉冲（停在中间）']); if (s) rows.push(['收到的脉冲宽度', `${s.us} 微秒（每 20 毫秒一个）`]); }
      else if (mm.device === 'hcsr04') { const g = (m as any).ping?.[p.id]; rows.push(['前面的东西', `${live.distance} 厘米${live.distance > 400 ? '（超出量程）' : ''}`]); rows.push(['最近一次测量', g ? `第 ${g.t.toFixed(2)} 秒，回波高了 ${g.us} 微秒${g.cm > 400 ? '（等到超时）' : ` ≈ ${Math.round(g.us / 58)} 厘米`}，共测了 ${g.n} 次` : '还没被触发过', g ? '' : 'bad']); }
      else { const g = (m as any).dht?.[p.id]; rows.push(['周围实际', `${live.temp}℃，湿度 ${live.humidity}%`]); rows.push(['最近一次读走的', g ? `${Math.floor(g.temp)}℃，${Math.floor(g.humidity)}%（第 ${g.t.toFixed(1)} 秒，共读了 ${g.n} 次）` : '还没被读过', g && Math.floor(g.temp) !== Math.floor(live.temp) ? 'bad' : '']); }
    }
    else if (def.model?.kind === 'capacitor') {
      const vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0, v = vAt(def.model.a) - vAt(def.model.b), i = r.i[p.id] ?? 0, st = m.state[p.id], F = +attrsOf(def, p).value ? def.variants.value[attrsOf(def, p).value].farads : 0;
      rows.push(['状态', st === 'short' ? '坏了（内部短路）' : Math.abs(i) < 2e-5 ? (Math.abs(v) < 0.05 ? '空的' : '稳住了，不再充放') : i > 0 ? '正在充电' : '正在放电', st ? 'bad' : '']);
      rows.push(['两端电压', fmt(v, 'V'), def.ratings?.vr_max && v < -def.ratings.vr_max.value ? 'bad' : '']); rows.push([i >= 0 ? '流进来的电流' : '流出去的电流', fmt(Math.abs(i), 'A')]);
      if (def.ratings?.vr_max && v < -0.3) rows.push(['提醒', '接反了：电解电容的负极（有白条的那边）要接在电压低的一侧', 'bad']);
    }
    else if (def.model?.kind === 'npn') {
      const vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0, mm = def.model, ic = r.i[p.id] ?? 0, ib = r.i[p.id + '#b'] ?? 0, vce = vAt(mm.c) - vAt(mm.e), vbe = vAt(mm.b) - vAt(mm.e), st = m.state[p.id];
      rows.push(['状态', st ? '烧坏了' : ib < 1e-6 ? '截止：基极没有电流，集电极不通' : vce < 0.3 ? '饱和：完全导通，像一个合上的开关' : '放大：集电极电流是基极电流的 ' + Math.round(ic / ib) + ' 倍', st ? 'bad' : '']);
      rows.push(['基极电流', fmt(ib, 'A')]); rows.push(['集电极电流', fmt(ic, 'A'), ic > def.ratings.i_max.value ? 'bad' : '']); rows.push(['基极到发射极的电压', fmt(vbe, 'V')]); rows.push(['集电极到发射极的电压', fmt(vce, 'V')]); rows.push(['它自己发热', fmt(Math.abs(ic * vce), 'W'), Math.abs(ic * vce) > def.ratings.p_max.value ? 'bad' : '']);
      const peak = Math.max(0, ...(run.events.filter((e: any) => e.kind === 'peak' && e.id === p.id) as any[]).map((e) => e.volts)), top = def.ratings.vce_max?.value;
      if (peak > 0) rows.push(['整次通电 C–E 最高冲到过', `${peak.toFixed(1)}V（含开关那几微秒${top ? `；上限 ${top}V` : ''}）`, top && peak > top ? 'bad' : '']);
    }
    else if (def.model?.kind === 'motor') {
      const vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0, v = vAt(def.model.a) - vAt(def.model.b), i = r.i[p.id] ?? 0, w = (m as any).speed?.[p.id] ?? 0, rpm = w * 60 / (2 * Math.PI);
      rows.push(['状态', Math.abs(w) > 20 ? (w > 0 ? '在转' : '在反着转') : Math.abs(i) > 0.05 ? '堵着没转起来（电流很大）' : '没转', Math.abs(w) <= 20 && Math.abs(i) > 0.05 ? 'bad' : '']);
      rows.push(['转速', `每分钟 ${Math.round(Math.abs(rpm) / 10) * 10} 转`]); rows.push(['两端电压', fmt(v, 'V')]); rows.push(['电流', fmt(Math.abs(i), 'A')]); rows.push(['反电动势', fmt(Math.abs(def.model.params.kv * w), 'V')]);
    }
    else if (def.model?.kind === 'rgb') {
      const vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0;
      for (const ch of def.model.channels) { const id = `${p.id}#${ch.id}`, st = m.state[id], i = r.i[id] ?? 0; rows.push([ch.label.replace('芯片', ''), st === 'open' ? '烧断了' : st === 'short' ? '击穿了' : (m.light[id] ?? 0) > 0.05 ? `亮着，${fmt(i, 'A')}` : '灭着', st || i > def.ratings.if_max.value ? 'bad' : '']); }
      rows.push(['公共负极的电压', fmt(vAt(def.model.k), 'V'), vAt(def.model.k) > 0.3 ? 'bad' : '']);
    }
    else if (def.model?.kind === 'relay') {
      const mm = def.model, vAt = (k: string) => r.v[net.netOf(`${p.id}:${mm[k]}`)] ?? 0, supply = vAt('vcc') - vAt('gnd'), on = !!m.states[p.id];
      rows.push(['状态', on ? '吸合：公共端接常开' : '释放：公共端接常闭']); rows.push(['模块电源', fmt(supply, 'V'), supply < mm.params.pickup_volts ? 'bad' : '']);
      rows.push(['控制脚 IN 的电压', fmt(vAt('in') - vAt('gnd'), 'V')]); rows.push(['线圈这一侧耗电', fmt(Math.abs(r.i[p.id] ?? 0), 'A')]); rows.push(['流过触点的电流', fmt(Math.abs(r.i[p.id + (on ? '#no' : '#nc')] ?? 0), 'A')]);
      if (supply < mm.params.pickup_volts && supply > 0.5) rows.push(['提醒', `电源只有 ${fmt(supply, 'V')}，要 ${mm.params.pickup_volts}V 以上才吸得动`, 'bad']);
    }
    else if (def.shape) {
      // 第二批元件：按它是哪种电气行为显示
      const now = { ...attrsOf(def, p), ...(m.attrs[p.id] ?? {}) }, k = def.model.kind, vAt = (pin: string) => r.v[net.netOf(`${p.id}:${pin}`)] ?? 0;
      for (const ctl of def.controls ?? []) rows.push([ctl.label, ctl.kind === 'choice' ? String((ctl.options.find((o: any) => String(o[0]) === String(now[ctl.attr])) ?? ['', '?'])[1]) : ctl.percent ? `${Math.round(now[ctl.attr] * 100)}%` : `${now[ctl.attr]}${ctl.unit ?? ''}`]);
      if (k === 'resistor') { const ohms = ohmsNow(p.id, def, now)[p.id]; rows.push(['现在的阻值', fmt(ohms, 'Ω')]); rows.push(['两端电压', fmt(Math.abs(vAt(def.model.a) - vAt(def.model.b)), 'V')]); rows.push(['电流', fmt(Math.abs(vAt(def.model.a) - vAt(def.model.b)) / ohms, 'A')]); }
      else if (k === 'divider') { rows.push([`${def.model.w} 脚的电压`, fmt(vAt(def.model.w), 'V')]); rows.push([`${def.model.a} 到 ${def.model.b} 的电压`, fmt(vAt(def.model.a) - vAt(def.model.b), 'V')]); }
      else if (k === 'load') { const v = vAt(def.model.a) - vAt(def.model.b); const need = typeof def.model.active.volts === 'string' ? def.variants.rated[now.rated].on : def.model.active.volts; rows.push(['状态', m.states[p.id] ? T(def.model.active.says) : v < -0.5 ? '接反了，不动' : v > 0.3 ? `电压不够，没动（至少要 ${need}V）` : '没通电', m.states[p.id] ? '' : 'bad']); rows.push(['两端电压', fmt(v, 'V')]); rows.push(['电流', fmt(Math.abs(r.i[p.id] ?? 0), 'A')]); }
      else if (k === 'spdt') { const one = String(now[def.model.attr ?? 'pos']) === '1'; rows.push(['接通的是', `中间脚 ↔ ${one ? '左脚' : '右脚'}`]); rows.push(['中间脚的电压', fmt(vAt(def.model.c), 'V')]); }
    }
    else if (c?.kind === 'resistor' && def.model?.kind !== 'switch' && def.model?.kind !== 'i2c') { rows.push(['两端电压', fmt(Math.abs(r.v[c.a] - r.v[c.b]), 'V')]); rows.push(['电流', fmt(Math.abs(r.i[p.id]), 'A')]); rows.push(['发热', fmt(r.i[p.id] ** 2 * c.ohms, 'W')]); }
    else if (c?.kind === 'resistor' && def.model?.kind === 'switch') rows.push(['状态', m.pressed[p.id] ? '按下（两侧接通）' : '松开（两侧不通）']);
    else if (def.model?.device === 'aht20') {
      const env = m.env[p.id], got = m.measured[p.id];
      rows.push(['供电', fmt(Math.abs(r.v[c.a] - r.v[c.b]), 'V'), Math.abs(r.v[c.a] - r.v[c.b]) < def.model.supply.min ? 'bad' : '']);
      rows.push(['周围实际', env ? `${env.temp}℃，湿度 ${env.humidity}%` : '—']);
      rows.push(['最近一次读走的', got ? `${got.temp}℃（第 ${got.t.toFixed(1)} 秒，共读了 ${got.n} 次）` : '还没被读过', got && env && Math.abs(got.temp - env.temp) > 0.5 ? 'bad' : '']);
      rows.push(['I2C 地址', '0x' + def.model.addr.toString(16)]);
    }
    else if (def.model?.kind === 'i2c') { const sc = m.screens[p.id]; rows.push(['供电', fmt(Math.abs(r.v[c.a] - r.v[c.b]), 'V'), Math.abs(r.v[c.a] - r.v[c.b]) < def.model.supply.min ? 'bad' : '']); rows.push(['耗电', fmt(Math.abs(r.i[p.id]), 'A')]); rows.push(['画面', !sc ? '没收到过数据（黑的）' : !sc.on ? '收到了数据，显示没打开' : `亮着 ${sc.lit} 个点`, sc?.on ? '' : 'bad']); rows.push(['I2C 地址', '0x' + def.model.addr.toString(16)]); const cv = document.getElementById('screenView') as HTMLCanvasElement | null; if (cv) paintScreen(cv, sc); }
    else if (def.model?.kind === 'wifi-ap') {
      // 空中的对话：到光标这一刻为止，板子和这台热点互相说过什么（探测请求太多，同样的只留第一次和次数）
      const mine = m.wifi.filter((e: any) => e.id === p.id), lines: Array<{ t: number; dir: string; what: string; n: number }> = [];
      for (const e of mine) { const last = lines.find((l) => l.what === e.what && l.dir === e.dir && /探测/.test(e.what)); if (last) last.n++; else lines.push({ t: e.t, dir: e.dir, what: e.what, n: 1 }); }
      const joined = mine.some((e: any) => e.code === 'dhcp-ack'), assoc = mine.some((e: any) => e.code === 'assoc-ok');
      rows.push(['网络名（SSID）', String(p.attrs?.ssid ?? def.attrs.ssid.default)]); { const pw = String(p.attrs?.password ?? def.attrs.password?.default ?? ''); rows.push(['加密', pw ? 'WPA2（要密码）' : '开放（不要密码）']); if (pw) rows.push(['密码（机身标签上印着）', pw]); } rows.push(['网关地址', '192.168.4.1']); rows.push(['网关上的网页', Object.entries({ ...(def.attrs.pages?.default ?? {}), ...(p.attrs?.pages ?? {}) }).map(([k, v]) => `${k} → ${v}`).join('，') || '没有']); rows.push(['信道', String(p.attrs?.channel ?? def.attrs.channel.default)]);
      { const inbox = (p.attrs?.inbox ?? def.attrs.inbox?.default ?? []) as string[], got = mine.filter((e: any) => e.code === 'http-200' && e.body != null); if (inbox.length && run!.events.some((e) => e.kind === 'env')) rows.push([`收到的数据（${inbox.join('、')}）`, got.length ? `${got.length} 条，最新「${got.at(-1)!.body}」` : '还没有']); }
      rows.push(['板子', joined ? '已连上，地址 192.168.4.2' : assoc ? '已关联，还没拿到地址' : mine.length ? '来问过，没连上' : '还没出现', joined ? '' : 'bad']);
      box.innerHTML = '<h4>光标这一刻</h4>' + rows.map(([k, v, cls]) => `<div class="row"><span>${esc(k)}</span><small class="mono ${cls ?? ''}">${esc(v)}</small></div>`).join('') + '<h4>空中的对话</h4>' + (lines.length ? lines.slice(-14).map((l) => `<div class="air ${l.dir}"><small class="mono">${l.t.toFixed(2)}s</small><em>${l.dir === 'rx' ? '板子 → 热点' : '热点 → 板子'}</em><span>${esc(l.what)}${l.n > 1 ? `（共 ${l.n} 次）` : ''}</span></div>`).join('') : '<p class="dim">还没有任何帧。通电以后，板子打开 Wi-Fi 才会开始说话。</p>');
      return;
    }
    else if (c?.kind === 'vsource') { rows.push(['两端电压', fmt(r.v[c.a] - r.v[c.b], 'V')]); rows.push(['输出电流', fmt(Math.abs(r.i[p.id] ?? 0), 'A')]); }
    else if (def.mcu) {
      // 程序用到的引脚：输出脚看电平和电流，输入脚看读到什么、是不是悬空
      const usedPins = isEsp ? Object.keys(m.modes).filter((id) => id.startsWith(p.id + ':')) : [`${p.id}:D13`], lim = def.gpio.ratings.i_max.value;
      for (const id of usedPins) {
        const name = (net.owner[id]?.pin ?? id).replace(/^IO/, 'GPIO'), mode = m.modes[id]?.mode ?? 'out', volts = r.v[net.netOf(id)] ?? 0;
        if (mode === 'out') { rows.push([`${name} 输出`, m.pins[id] ? `高（${fmt(volts, 'V')}）` : '低']); rows.push([`${name} 电流`, fmt(Math.abs(r.i[id] ?? 0), 'A'), Math.abs(r.i[id] ?? 0) > lim ? 'bad' : '']); }
        else { const inp = m.inputs[id]; rows.push([`${name} 输入`, inp?.floating ? `悬空，读到 ${inp.level}（噪声）` : `读到 ${inp?.level ?? '—'}（${fmt(volts, 'V')}）${m.modes[id]?.pull === 'up' ? '，内部上拉' : ''}`, inp?.floating ? 'bad' : '']); }
      }
    }
  } else if (selected?.hole) { rows.push(['这条金属片的电压', fmt(r.v[net.netOf(selected.hole)] ?? 0, 'V')]);
  } else if (selected?.wire) { const w = diagram.wires.find((x) => x.id === selected!.wire); if (w) { rows.push(['对地电压', fmt(r.v[net.netOf(w.from)] ?? 0, 'V')]); rows.push(['电流', fmt(Math.abs(m.amps[`wire:${w.id}`] ?? 0), 'A')]); } }
  box.innerHTML = `<h4>光标这一刻</h4>` + rows.map(([k, v, cls]) => `<div class="row"><span>${esc(k)}</span><small class="mono ${cls ?? ''}">${esc(v)}</small></div>`).join('');
}
/** 把屏幕显存画到一个 128×64 的画布上（一个字节是一列里竖着的 8 个点） */
function paintScreen(cv: HTMLCanvasElement, sc?: { on: boolean; invert: boolean; ram: Uint8Array }) {
  const g = cv.getContext('2d')!, img = g.createImageData(128, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) { const on = !!sc?.on && ((((sc.ram[(y >> 3) * 128 + x] >> (y & 7)) & 1) === 1) !== sc.invert), k = (y * 128 + x) * 4; img.data[k] = on ? 127 : 4; img.data[k + 1] = on ? 227 : 6; img.data[k + 2] = on ? 255 : 10; img.data[k + 3] = 255; }
  g.putImageData(img, 0, 0);
}
/** 元件上能动手调的东西（旋钮、拨杆），和它周围的环境（光照、温度、有没有人）。这是通电开始时的样子，中途要变就写进通电脚本 */
function controlsEditor(p: Diagram['parts'][number], def: any) {
  const now = attrsOf(def, p), set = (attr: string, value: any) => edit([{ op: 'set_attr', id: p.id, attr, value }]);
  return el('div', { class: 'envbox' }, el('h4', {}, '通电开始时'), ...def.controls.map((c: any) => {
    if (c.kind === 'choice') { const sel = el('select', { class: 'field', 'aria-label': c.label, disabled: busy || !!demo }, ...c.options.map(([v, t]: any) => el('option', { value: v, selected: String(v) === String(now[c.attr]) }, t))) as HTMLSelectElement; sel.onchange = () => set(c.attr, isNaN(+sel.value) ? sel.value : +sel.value); return el('label', { class: 'frow' }, el('span', {}, c.label), sel); }
    const show = (v: number) => (c.percent ? `${Math.round(v * 100)}%` : `${v}${c.unit ?? ''}`), out = el('b', { class: 'mono' }, show(+now[c.attr]));
    const input = el('input', { type: 'range', min: c.min, max: c.max, step: c.step, value: now[c.attr], 'aria-label': c.label, disabled: busy || !!demo }) as HTMLInputElement;
    input.oninput = () => { out.textContent = show(+input.value); }; input.onchange = () => set(c.attr, +input.value);
    return el('label', { class: 'slider' }, el('span', {}, c.label), input, out);
  }));
}
/** 传感器周围的温湿度：真实世界里是房间决定的，这里用滑块来拨。改完要重新通电 */
function envSliders(p: Diagram['parts'][number], def: any) {
  const one = (key: 'temp' | 'humidity', label: string, min: number, max: number, unit: string) => {
    const now = +(p.attrs?.[key] ?? def.attrs[key].default), out = el('b', { class: 'mono' }, `${now}${unit}`);
    const input = el('input', { type: 'range', min, max, step: 0.5, value: now, 'aria-label': label, disabled: busy || !!demo }) as HTMLInputElement;
    input.oninput = () => { out.textContent = `${input.value}${unit}`; };
    input.onchange = () => edit([{ op: 'set_attr', id: p.id, attr: key, value: +input.value }], '改了周围的环境，通电看看读数');
    return el('label', { class: 'slider' }, el('span', {}, label), input, out);
  };
  return el('div', { class: 'envbox' }, el('h4', {}, '传感器周围的环境（开始时）'), one('temp', '温度', -20, 60, '℃'), one('humidity', '湿度', 5, 95, '%'),
    (scenario.steps ?? []).some((s: any) => s.set === p.id) ? el('p', { class: 'dim' }, `情景还会在中途改它：${(scenario.steps as any[]).filter((s) => s.set === p.id).map((s) => `第 ${s.at} 秒变成 ${s.temp}℃`).join('，')}`) : null);
}
function renderCode() {
  if (!hasCode) { put($('code')); return; }
  const hots = new Set([hotLine, ...(buildErr?.errors ?? []).map((e) => e.line), ...(chainNow() ?? []).map((s) => s.line)].filter((n): n is number => !!n));
  const listing = el('pre', { class: 'src mono' }, ...source.replace(/\n$/, '').split('\n').map((l, i) => el('div', { class: hots.has(i + 1) ? 'hl' : '' }, el('span', { class: 'ln' }, String(i + 1)), l || ' ')));
  const serial = run?.serial.length ? el('div', {}, el('h4', {}, run.serial.some((s: any) => s.sent) ? '串口（→ 是你发给板子的，其余是板子打印的）' : '串口输出（print 的内容和报错）'), el('pre', { class: 'src mono serial' }, ...run.serial.slice(-60).map((s) => el('div', { class: s.error ? 'err' : (s as any).sent ? 'sent' : '' }, el('span', { class: 'ln' }, s.t.toFixed(1)), (s as any).sent ? '→ ' + s.text : s.text)))) : null;
  // MicroPython：直接改，下次通电就跑新的（真的板子上也是把 main.py 传上去）
  const box = $('code'), editing = box.dataset.editing === '1';
  const area = el('textarea', { class: 'src mono editor', spellcheck: 'false', 'aria-label': codeFile }) as HTMLTextAreaElement; area.value = source;
  area.addEventListener('keydown', (e) => { if (e.key === 'Tab') { e.preventDefault(); const s = area.selectionStart; area.setRangeText('    ', s, area.selectionEnd, 'end'); } });
  const save = () => { box.dataset.editing = ''; setCode(area.value.replace(/\r\n/g, '\n')); renderCode(); };
  const errBox = buildErr ? el('div', { class: 'warn' }, el('b', {}, '编译没通过'), ...(buildErr.errors.length ? buildErr.errors.slice(0, 6).map((e) => el('p', {}, `第 ${e.line} 行：${e.text}`)) : [el('p', {}, buildErr.text.slice(0, 300))])) : buildNote && !isEsp ? el('p', { class: 'dim' }, buildNote) : null;
  put(box, el('p', { class: 'sub' }, `${codeFile}：板子上跑的 ${isEsp ? 'MicroPython' : 'Arduino'} 程序。${editing ? `改完点「用这份代码」，再通电${isEsp ? '' : '（会先编译成固件）'}。` : '红色标出的是证据链或报错指到的行。'}`), errBox,
    !isEsp && BENCH ? el('p', { class: 'dim' }, '能 #include 的库：Wire.h（I2C：SDA 是 A4，SCL 是 A5）、SPI.h、EEPROM.h、SoftwareSerial.h，Servo.h（舵机，占用定时器 1，9 和 10 脚的 PWM 不能用），以及 Tabkit 自带的小驱动 Tabkit_OLED.h（OLED 屏）、Tabkit_AHT20.h（温湿度传感器）、Tabkit_DHT11.h（DHT11）。超声波测距不用库，pulseIn 就行。别的第三方库现在还用不了。') : null,
    el('div', { class: 'codebar' }, ...(editing ? [el('button', { class: 'small primary', onclick: save }, '用这份代码'), el('button', { class: 'small', onclick: () => { box.dataset.editing = ''; renderCode(); } }, '不改了')] : [!isEsp ? el('button', { class: 'small', id: 'flashBtn', disabled: busy, title: '把这份程序写进真的 Arduino Uno', onclick: () => openFlash() }, '烧进真板子') : el('button', { class: 'small', id: 'flashBtn', disabled: busy, title: '把这份程序放进真的 ESP32-C3 开发板', onclick: () => { import('./flash-esp.ts').then((m) => m.openEspFlash({ source, files: libFiles(diagram), firmwareUrl: '/fw/micropython.bin' })); } }, '放进真板子'), el('button', { class: 'small', id: 'rserialBtn', title: '程序烧进真板子以后，在这里看它打印的字', onclick: () => openRealSerial({ baud: guessBaud(source, isEsp), esp: isEsp, sim: run ? run.events.filter((e: any) => e.kind === 'serial' && !e.error).map((e: any) => String(e.text).trimEnd()).join(String.fromCharCode(10)) : '' }) }, '真板的串口'), el('button', { class: 'small', disabled: busy, onclick: () => { box.dataset.editing = '1'; renderCode(); (box.querySelector('textarea') as HTMLTextAreaElement)?.focus(); } }, '改代码'), source !== startCode ? el('button', { class: 'small', disabled: busy, onclick: () => setCode(startCode) }, '恢复成一开始的') : null])),
    editing ? area : listing, serial);
}
function renderRight() { if (rightTab === 'why') renderWhy(); else if (rightTab === 'part') renderPart(); else if (rightTab === 'code') renderCode(); }

// ── 时间坞 ──────────────────────────────────────────────
function drawScrub() {
  const svg = $('scrub') as unknown as SVGSVGElement, W = svg.clientWidth || 600, H = svg.clientHeight || 110, L = 44, R = 14, Tp = 10, B = 22;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!run) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2 + 4}" fill="#6b6b74" font-size="13" text-anchor="middle">${W < 520 ? '通电以后这里是这次运行的过程' : '通电以后，这里是这次运行的过程（电流、按键、屏幕刷新），拖动可以回到任意时刻'}</text>`; return; }
  if (BENCH) { drawSignals(svg, W, H); return; }
  if (scenario.watch) { drawWatch(svg, W, H); return; }
  if (scenario.garden) { drawGarden(svg, W, H); return; }
  if (lesson.signals) { drawSignals(svg, W, H); return; }
  const end = run.seconds, x = (t: number) => L + (t / end) * (W - L - R), led = Object.keys(run.lights)[0];
  if (!led && run.events.some((e) => e.kind === 'env')) {
    // 白线：传感器周围的实际温度；圆点：网关收到的温度（和实际对不上的是红色）；下面的小竖线：传感器被读了一次
    const env = run.events.filter((e) => e.kind === 'env') as any[], got = (run.events as any[]).filter((e) => e.kind === 'wifi' && e.code === 'http-200' && e.body != null).map((e) => ({ t: e.t, v: +(/temp=(-?[\d.]+)/.exec(e.body)?.[1] ?? NaN) })).filter((g) => !Number.isNaN(g.v));
    const stale = new Set((run.checks.find((c) => c.stale)?.stale ?? []).map((q: any) => q.t)), all = [...env.map((e) => e.temp), ...got.map((g) => g.v)], lo = Math.floor(Math.min(...all) - 3), hi = Math.ceil(Math.max(...all) + 4), top = Tp + 16, y = (v: number) => top + (1 - (v - lo) / (hi - lo)) * (H - top - B);
    let s = `<text x="${L + 4}" y="${Tp + 8}" fill="#9a9aa4" font-size="10">${W < 520 ? '白线 实际　圆点 网关收到　紫线 读传感器' : '白线：实际温度　圆点：网关收到的温度　底部短线：读了一次传感器'}</text>`;
    for (const v of [...new Set(env.map((e) => e.temp))]) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.07)"/><text x="${L - 6}" y="${y(v) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">${v}℃</text>`;
    let d = '', prev = env[0].temp; d = `M${x(0)} ${y(prev)}`; for (const e of env.slice(1)) { d += `L${x(e.t).toFixed(1)} ${y(prev).toFixed(1)}L${x(e.t).toFixed(1)} ${y(e.temp).toFixed(1)}`; prev = e.temp; } d += `L${x(end)} ${y(prev)}`;
    s += `<path d="${d}" fill="none" stroke="#f4f4f5" stroke-width="2"/>`;
    for (const q of run.events.filter((e) => e.kind === 'measure') as any[]) s += `<line x1="${x(q.t)}" x2="${x(q.t)}" y1="${H - B - 7}" y2="${H - B}" stroke="#a993ff" stroke-width="2"/>`;
    for (const g of got) { const bad = stale.has(g.t), col = bad ? '#ff5f72' : '#59e3a0'; s += `<circle cx="${x(g.t)}" cy="${y(g.v)}" r="4.5" fill="${col}" stroke="#0c0c0e" stroke-width="1.5"/><text x="${x(g.t)}" y="${y(g.v) - 8}" fill="${col}" font-size="10" text-anchor="middle">${g.v}</text>`; }
    const bus = run.events.find((e) => e.kind === 'i2c' && !e.ok) as any; if (bus) s += `<text x="${L + 8}" y="${top + 14}" fill="#ff5f72" font-size="11" font-weight="700">0x${bus.addr.toString(16)} 没有应答</text>`;
    for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(0)}s</text>`;
    const cx = x(cursor), lx = Math.max(L + 28, Math.min(W - 28, cx));
    s += `<line x1="${cx}" x2="${cx}" y1="${top}" y2="${H - B}" stroke="#fff" stroke-width="1" opacity=".7"/><rect x="${lx - 28}" y="${H - B + 2}" width="56" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0c0c0e" font-size="10.5" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
    svg.innerHTML = s; (svg as any)._x = { L, R, W, end }; return;
  }
  if (!led) {
    // 这一课没有 LED：画屏幕每次刷新时亮着多少个点，和板子在 I2C 上每次寻址有没有应答
    const fr = run.events.filter((e) => e.kind === 'screen') as any[], bus = run.events.filter((e) => e.kind === 'i2c') as any[], top = Tp + 16, max = Math.max(400, ...fr.map((f) => f.lit)) * 1.2, y = (n: number) => top + (1 - n / max) * (H - top - B);
    let s = `<text x="${L + 4}" y="${Tp + 8}" fill="#6b6b74" font-size="10">${fr.length ? '屏幕每次刷新时亮着的点数' : '屏幕没有收到过数据'}</text><text x="${L - 6}" y="${y(0) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">0</text>`;
    if (fr.length) { let d = `M${x(0)} ${y(0)}`, prev = 0; for (const f of fr) { const n = f.on ? f.lit : 0; d += `L${x(f.t).toFixed(1)} ${y(prev).toFixed(1)}L${x(f.t).toFixed(1)} ${y(n).toFixed(1)}`; prev = n; } d += `L${x(end)} ${y(prev)}`; s += `<path d="${d}L${x(end)} ${y(0)}Z" fill="rgba(127,227,255,.12)"/><path d="${d}" fill="none" stroke="#7fe3ff" stroke-width="2"/><text x="${L - 6}" y="${y(Math.max(...fr.map((f) => f.lit))) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">${Math.max(...fr.map((f) => f.lit))}</text>`; }
    for (const b of bus.filter((e) => !e.ok).slice(0, 6)) s += `<line x1="${x(b.t)}" x2="${x(b.t)}" y1="${top}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><text x="${x(b.t) + 5}" y="${top + 12}" fill="#ff5f72" font-size="11" font-weight="700">0x${b.addr.toString(16)} 没有应答</text>`;
    const firstOk = bus.find((e) => e.ok); if (firstOk) s += `<circle cx="${x(firstOk.t)}" cy="${top + 4}" r="4" fill="#4fd69c"/><text x="${x(firstOk.t) + 8}" y="${top + 8}" fill="#4fd69c" font-size="10">0x${firstOk.addr.toString(16)} 应答</text>`;
    const crash = run.serial.find((q) => q.error); if (crash) s += `<text x="${W - R - 4}" y="${H - B - 6}" fill="#ff5f72" font-size="10" text-anchor="end">程序在第 ${crash.t.toFixed(2)} 秒出错停下</text>`;
    for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(1)}s</text>`;
    const cx = x(cursor), lx = Math.max(L + 28, Math.min(W - 28, cx));
    s += `<line x1="${cx}" x2="${cx}" y1="${Tp}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${lx - 28}" y="${H - B + 2}" width="56" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0c0c0e" font-size="10.5" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
    svg.innerHTML = s; (svg as any)._x = { L, R, W, end }; return;
  }
  const rd = run.events.filter((e) => e.kind === 'reading') as any[], real = Math.max(0, ...rd.map((e) => e.i[led] ?? 0)), peak = (real > 0.012 ? Math.max(0.025, real) : Math.max(0.006, real)) * 1.25, hasIn = run.events.some((e) => e.kind === 'input'), top = Tp + (hasIn ? 26 : 0), y = (a: number) => top + (1 - a / peak) * (H - top - B);
  let s = peak > 0.02 ? `<rect x="${L}" y="${top}" width="${W - L - R}" height="${Math.max(0, y(0.02) - top)}" fill="rgba(255,95,114,.07)"/><line x1="${L}" x2="${W - R}" y1="${y(0.02)}" y2="${y(0.02)}" stroke="rgba(255,95,114,.5)" stroke-dasharray="4 4"/><text x="${W - R - 4}" y="${y(0.02) - 4}" fill="rgba(255,95,114,.85)" font-size="10" text-anchor="end">额定 20mA，以上会伤 LED</text>` : `<text x="${W - R - 4}" y="${top + 10}" fill="#6b6b74" font-size="10" text-anchor="end">LED 电流（额定 20mA）</text>`;
  for (const a of peak > 0.02 ? [0, 0.02, peak / 1.25 > 0.04 ? Math.round(peak / 1.25 * 100) / 100 : 0.01] : [0, Math.round(real * 1000) / 1000]) s += `<text x="${L - 6}" y="${y(a) + 3}" fill="#6b6b74" font-size="10" text-anchor="end">${(a * 1000).toFixed(0)}mA</text>`;
  let d = `M${x(0)} ${y(0)}`, prev = 0; for (const e of rd) { const a = Math.max(0, e.i[led] ?? 0); d += `L${x(e.t).toFixed(1)} ${y(prev).toFixed(1)}L${x(e.t).toFixed(1)} ${y(a).toFixed(1)}`; prev = a; } d += `L${x(end)} ${y(prev)}`;
  s += `<path d="${d}L${x(end)} ${y(0)}Z" fill="rgba(111,210,245,.12)"/><path d="${d}" fill="none" stroke="#6fd2f5" stroke-width="2"/>`;
  // 按键按下的时段（蓝色竖带）和输入脚读到的电平（底部细线：悬空时是红色的乱跳）
  const presses = run.events.filter((e) => e.kind === 'press') as any[];
  for (let k = 0; k < presses.length; k++) if (presses[k].pressed) { const off = presses.slice(k + 1).find((p) => p.id === presses[k].id && !p.pressed)?.t ?? end; s += `<rect x="${x(presses[k].t)}" y="${Tp}" width="${Math.max(2, x(off) - x(presses[k].t))}" height="${H - Tp - B}" fill="rgba(10,132,255,.16)"/>${W < 520 && presses.slice(0, k).some((q) => q.pressed) ? '' : `<text x="${x(presses[k].t) + 3}" y="${H - B - 4}" fill="#6ab0ff" font-size="10">${W < 520 ? '蓝带＝按键按下' : '按键按下'}</text>`}`; }
  const ins = run.events.filter((e) => e.kind === 'input') as any[];
  if (ins.length) { const y1 = Tp + 22, y0 = Tp + 12; let p = `M${x(0)} ${y0}`, prevL = 0, anyFloat = false; for (const e of ins) { anyFloat ||= e.floating; p += `L${x(e.t).toFixed(1)} ${prevL ? y0 : y1}L${x(e.t).toFixed(1)} ${e.level ? y0 : y1}`; prevL = e.level; } p += `L${x(end)} ${prevL ? y0 : y1}`; s += `<path d="${p}" fill="none" stroke="${anyFloat ? '#ff5f72' : '#a993ff'}" stroke-width="1.3"/><text x="${L - 6}" y="${y0 + 4}" fill="#6b6b74" font-size="10" text-anchor="end">1</text><text x="${L - 6}" y="${y1 + 3}" fill="#6b6b74" font-size="10" text-anchor="end">0</text><text x="${L + 4}" y="${Tp + 6}" fill="${anyFloat ? '#ff5f72' : '#a993ff'}" font-size="10">${anyFloat ? '输入脚读到的：悬空，没人按也在乱跳' : '输入脚读到的：松开是 1，按下是 0'}</text>`; }
  { const e = (run.events as any[]).find((q) => q.kind === 'wifi' && q.code === 'hs-bad'); if (e) s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.2" stroke-dasharray="3 3"/><text x="${x(e.t) + 5}" y="${Tp + 10}" fill="#ff5f72" font-size="10">密码对不上</text>`; }
  for (const [code, label] of [['assoc-ok', '连上热点'], ['dhcp-ack', '拿到地址']] as const) { const e = run.events.find((q) => q.kind === 'wifi' && q.code === code); if (e) s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp + (code === 'dhcp-ack' ? 14 : 0)}" y2="${H - B}" stroke="#59e3a0" stroke-width="1.2" stroke-dasharray="3 3"/><text x="${x(e.t) + (code === 'dhcp-ack' ? 5 : -5)}" y="${Tp + (code === 'dhcp-ack' ? 24 : 10)}" fill="#59e3a0" font-size="10" text-anchor="${code === 'dhcp-ack' ? 'start' : 'end'}">${label}</text>`; }
  for (const e of run.events as any[]) if (e.kind === 'wifi' && /^http-\d/.test(e.code ?? '')) { const ok = e.code === 'http-200', col = ok ? '#59e3a0' : '#ff5f72'; s += `<circle cx="${x(e.t)}" cy="${H - B - 12}" r="3.5" fill="${col}"/><text x="${x(e.t)}" y="${H - B - 19}" fill="${col}" font-size="10" text-anchor="middle">${e.code.slice(5)}</text>`; }
  { const sc = run.events.filter((q) => q.kind === 'wifi' && q.code === 'probe') as any[]; if (sc.length) { const a = sc[0].t, b2 = sc.filter((q) => !q.ssid).at(-1)?.t ?? a; s += `<rect x="${x(Math.max(0, a - 1.2))}" y="${H - B - 5}" width="${Math.max(3, x(b2 + 1.2) - x(Math.max(0, a - 1.2)))}" height="3" rx="1.5" fill="#59e3a0" opacity=".55"/><text x="${x(Math.max(0, a - 1.2))}" y="${H - B - 9}" fill="#59e3a0" font-size="10">扫描</text>`; } }
  for (const e of run.events) if (e.kind === 'damage') s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><circle cx="${x(e.t)}" cy="${Tp + 5}" r="5" fill="#ff5f72"/><text x="${x(e.t) + 9}" y="${Tp + 9}" fill="#ff5f72" font-size="11" font-weight="700">LED 烧断</text>`;
  for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(end < 10 ? 1 : 0)}s</text>`;
  const cx = x(cursor), lx = Math.max(L + 28, Math.min(W - 28, cx));
  s += `<line x1="${cx}" x2="${cx}" y1="${Tp}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${lx - 28}" y="${H - B + 2}" width="56" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0c0c0e" font-size="10.5" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
  svg.innerHTML = s; (svg as any)._x = { L, R, W, end };
}
{ const svg = $('scrub') as unknown as SVGSVGElement; let drag = false;
  const toT = (e: PointerEvent) => { const r = svg.getBoundingClientRect(), k = (svg as any)._x; if (!k) return 0; return Math.max(0, Math.min(k.end, ((e.clientX - r.left) * (k.W / r.width) - k.L) / (k.W - k.L - k.R) * k.end)); };
  svg.addEventListener('pointerdown', (e) => { if (!run) return; drag = true; svg.setPointerCapture(e.pointerId); playing = false; cursor = toT(e); burned = new Set(momentAt(cursor).damaged.map((d) => d.id)); render(); });
  svg.addEventListener('pointermove', (e) => { if (drag) { cursor = toT(e); burned = new Set(momentAt(cursor).damaged.map((d) => d.id)); } });
  svg.addEventListener('pointerup', () => { drag = false; }); }

function renderHead() {
  const b = $('hBadge'), bad = run && !run.pass, dmg = run?.events.find((e) => e.kind === 'damage') as any;
  b.className = 'badge ' + (busy ? 'run' : !run ? '' : run.pass ? 'ok' : 'bad'); b.textContent = busy ? '…' : !run ? '·' : run.pass ? '✓' : '✕';
  const P = (lesson as any).promises, failed = run?.checks.find((c) => !c.pass), goal = P.map((p: any) => T(p.text)).slice(0, 2).join('；');
  $('hTitle').textContent = busy ? (isEsp ? '正在通电：ESP32 启动 MicroPython，跑你的程序…' : hasBoard ? '正在通电，固件在跑…' : '正在通电…') : !run ? goal : run.pass ? `过关：${P.length} 条都做到了` : dmg ? `${partName(dmg.id)}烧了` : `没做到：${T(P.find((p: any) => p.id === failed?.promise)?.text) ?? ''}`;
  $('hSub').textContent = where(busy ? (isEsp ? '芯片是一条指令一条指令真跑的，这种一直在忙的程序算起来比真实时间慢，稍等几秒。' : '') : !run ? (espMissing || (pre.length ? '电路已经接好了一部分。先通电看看会发生什么——虚拟的，烧了不心疼。' : isEsp ? '电路和程序都准备好了。先通电，看它是不是真的做到了。' : '接好了就通电。')) : run.pass ? '拖时间轴看看每个时刻电路里的电压和电流。' : dmg ? `通电 ${(dmg.t * 1000).toFixed(0)} 毫秒后烧断。右边「为什么」里是从程序到这颗 LED 的每一环。` : `${failed?.detail ?? ''}。右边「为什么」里是原因。`);
  const chips: string[] = []; if (run && run.events.some((e) => e.kind === 'env')) { const got = (run.events as any[]).filter((e) => e.kind === 'wifi' && e.code === 'http-200' && e.body != null).length; chips.push(`传感器读了 <b>${run.events.filter((e) => e.kind === 'measure').length} 次</b>`, `网关收到 <b>${got} 条</b>`, `程序 <b>${run.serial.some((q) => q.error) ? '出错停下' : '在跑'}</b>`); } else if (run && BENCH && !Object.keys(run.lights).length) { chips.push(`损坏 <b>${Object.values(run.state).filter((q) => q !== 'ok').length} 个</b>`, ...(hasCode ? [`程序 <b>${run.serial.some((q) => q.error) ? '出错停下' : '在跑'}</b>`] : [])); } else if (run && !Object.keys(run.lights).length) { const fr = run.events.filter((e) => e.kind === 'screen') as any[], okBus = run.events.some((e) => e.kind === 'i2c' && e.ok); chips.push(`I2C <b>${okBus ? '找到屏幕' : '没找到屏幕'}</b>`, `屏幕刷新 <b>${fr.length} 次</b>`, `程序 <b>${run.serial.some((q) => q.error) ? '出错停下' : '在跑'}</b>`); } else if (run) { const led = Object.keys(run.lights)[0], rd = run.events.filter((e) => e.kind === 'reading') as any[], peak = Math.max(0, ...rd.map((e) => e.i[led] ?? 0)), presses = run.events.filter((e) => e.kind === 'press' && e.pressed).length; if (run.checks.some((c) => c.http)) { const hs = (run.events as any[]).filter((e) => e.kind === 'wifi' && /^http-\d/.test(e.code ?? '')); chips.push(`网关回答 <b>${hs.length ? [...new Set(hs.map((e) => e.code.slice(5)))].join('、') : '没问过'}</b>`); }
    if (run.checks.some((c) => c.wifi)) chips.push(`Wi-Fi <b>${run.checks.find((c) => c.wifi)!.pass ? '连上了' : '没连上'}</b>`);
    chips.push(`LED 最大电流 <b>${fmt(peak, 'A')}</b>`, scenario.watch ? `灯 <b>${Object.values(run.lights).some((l) => l.some(([, b]) => b > 0.05)) ? '亮过' : '一直没亮'}</b>` : presses ? `按了 <b>${presses} 次</b>` : run.checks.some((c) => c.glow) ? `LED <b>${(run.checks.find((c) => c.glow)!.amps ?? 0) > 1e-4 ? '亮着' : '没亮'}</b>` : `亮了 <b>${run.checks.find((c) => c.light)?.count ?? 0} 次</b>`, `损坏 <b>${Object.values(run.state).filter((s) => s !== 'ok').length} 个</b>`); }
  // 浇花项目的标签：湿度范围、水泵开了多久
  if (run && scenario.garden) { const g = run.events.filter((e) => e.kind === 'garden') as any[]; chips.length = 0; chips.push(`湿度 <b>${Math.round(Math.min(...g.map((e) => e.moisture)))}–${Math.round(Math.max(...g.map((e) => e.moisture)))}%</b>`, `水泵共开 <b>${(g.at(-1)?.pumped ?? 0).toFixed(1)} 秒</b>`, `损坏 <b>${Object.values(run.state).filter((q) => q !== 'ok').length} 个</b>`, ...(run.serial.some((q) => q.error) ? ['程序 <b>出错停下</b>'] : [])); }
  if (run && lesson.signals) { chips.length = 0; chips.push(`损坏 <b>${Object.values(run.state).filter((q) => q !== 'ok').length} 个</b>`, ...(hasCode ? [`程序 <b>${run.serial.some((q) => q.error) ? '出错停下' : '在跑'}</b>`] : [])); }
  $('chips').innerHTML = chips.map((c) => `<span class="chip2">${c}</span>`).join(''); $('play').textContent = playing ? '❚❚' : '▶'; ($('play') as HTMLButtonElement).disabled = !run;
}
function render() { renderNav(); renderHead(); renderRight(); $('demobar').hidden = !demo; if (demo) $('demoText').textContent = `AI 老师的演示：${demo.say}`; }
$('demoBack').onclick = exitDemo;

// ── AI 老师 ─────────────────────────────────────────────
let hotLine: number | null = null;
const ai = setupAI({
  lesson, defs, code: () => source, codeFile, editable: hasCode,
  dryRunCode: (code) => simulate(demo?.mine.diagram ?? diagram, code), setCode: (code) => { if (demo) exitDemo(); setCode(code); setRight('code'); },
  mine:() => { const d = demo?.mine.diagram ?? diagram, n = demo ? buildNetlist(d, defs) : net; let p = pre; if (demo) { try { p = new Circuit(structuredClone(n.comps)).preflight(); } catch { p = []; } } return { diagram: d, run: demo ? demo.mine.run : run, net: n, pre: p }; },
  shown: () => ({ run, net, cursor }),
  plan: planOps, dryRun: (d) => simulate(d), apply: (ops) => edit(ops),
  start, demo: enterDemo,
  hintLevel: () => hintLevel,
  point(target, t) {
    if (t != null && run) { cursor = Math.max(0, Math.min(run.seconds, t)); playing = false; burned = new Set(momentAt(cursor).damaged.map((d) => d.id)); }
    const code = /^code:(\d+)$/.exec(target);
    if (code) { hotLine = +code[1]; renderCode(); document.querySelector('.src .hl')?.scrollIntoView({ block: 'center' }); flashTab('code'); return null; }
    const p = diagram.parts.find((x) => x.id === target), own = p && defs[p.type]?.pins?.[0] ? `${p.id}:${defs[p.type].pins[0].id}` : '', at = p ? (p.at && Object.values(p.at)[0]) ?? (p.type === 'arduino-uno' ? 'uno:D13' : terminalPos(own) ? own : null) : terminalPos(target) ? target : null;
    if (!at) return `nothing called ${target} on the bench`;
    scene.focus(at); selected = p ? { part: p.id } : null; renderPart(); flashTab('part'); render();
    return null;
  },
});
function flashTab(name: string) { const b = document.querySelector<HTMLElement>(`[data-rt="${name}"]`); if (!b || rightTab === name) return; b.classList.add('flash'); setTimeout(() => b.classList.remove('flash'), 2400); }

// ── 自由搭建 ─────────────────────────────────────────────
/** 把现在的样子存进工程（每改一步都存） */
function persist() {
  if (CARRY && !demo) { saveBoard(diagram); return; }
  if (!BENCH || !project || demo) return;
  project = { ...project, diagram, code: hasCode ? source : null, seconds: scenario.run, steps: scenario.steps ?? [], real: scenario.real ?? {} } as any;
  if (!saveProject(project)) toast('这个浏览器存不了工程（可能禁用了存储）。用「导出」把它存成文件');
}
/** AI 做的元件在现实里有没有：只有人能填。四种：没核实、有现成货（要写型号）、要自己拼（要写清单）、只能仿真 */
const REAL_TEXT: Record<string, [string, string]> = { unverified: ['还没核实买不买得到', '仿真里能跑，不代表市面上有一模一样的东西。'], available: ['有现成货', '引脚顺序、电压、输出方向以买到的实物为准；和这里不一样就改这个元件。'], diy: ['没有现成的，要自己拼', '用下面这些零件在面包板或洞洞板上搭出来。'], sim: ['只能仿真', '没有找到能实现它的现成器件：可以拿来验证想法，做不出实物。'] };
function realBox(def: PartDef) {
  const r = def.ai.real ?? { status: 'unverified', model: '', link: '', bom: '' }, [title, hint] = REAL_TEXT[r.status];
  const view = el('div', { class: 'warn real ' + r.status }, el('b', {}, '实物：' + title), el('p', {}, hint),
    r.status === 'available' ? el('p', {}, '型号：' + r.model) : null,
    r.status === 'available' && r.link ? el('p', {}, el('a', { href: r.link, target: '_blank', rel: 'noopener noreferrer nofollow' }, '你记下的资料链接 ↗')) : null,
    r.status === 'diy' ? el('p', {}, '零件：' + r.bom) : null,
    r.status === 'unverified' && def.ai.search ? el('p', {}, `可以先搜「${def.ai.search}」看看（AI 给的搜索词，不保证有）。`) : null);
  if (!BENCH) return view;
  const sel = el('select', { class: 'field', 'aria-label': '实物情况' }, ...Object.entries(REAL_TEXT).map(([k, [t]]) => el('option', { value: k, selected: k === r.status }, t))) as HTMLSelectElement;
  const model = el('input', { class: 'field', placeholder: '实物的型号（必填）', value: r.model, maxlength: 60, 'aria-label': '实物型号' }) as HTMLInputElement;
  const link = el('input', { class: 'field', placeholder: '商品页或数据手册链接（https://…，可不填）', value: r.link, maxlength: 300, inputmode: 'url', 'aria-label': '资料链接' }) as HTMLInputElement;
  const bom = el('textarea', { class: 'field', rows: 2, placeholder: '要用哪些零件拼（必填）', maxlength: 400, 'aria-label': '零件清单' }, r.bom) as HTMLTextAreaElement;
  const form = el('div', { class: 'realform' }, sel, model, link, bom, el('button', { class: 'small', onclick: () => {
    if (sel.value === 'available' && !model.value.trim()) { toast('写上实物的型号，才算「有现成货」'); model.focus(); return; }
    if (sel.value === 'diy' && !bom.value.trim()) { toast('写上要用哪些零件'); bom.focus(); return; }
    if (link.value.trim() && !/^https?:\/\//.test(link.value.trim())) { toast('链接要以 http:// 或 https:// 开头'); link.focus(); return; }
    setReal(def, { status: sel.value, model: model.value, link: link.value.trim(), bom: bom.value }); render(); toast('记下了');
  } }, '记下'));
  const sync = () => { model.hidden = link.hidden = sel.value !== 'available'; bom.hidden = sel.value !== 'diy'; }; sel.onchange = sync; sync();
  return el('div', {}, view, el('details', { class: 'realedit' }, el('summary', {}, '改实物情况'), form));
}
/** 打开「让 AI 做元件」面板。做出来的放进元件库，马上就能往板上放 */
let lab: ReturnType<typeof openPartLab> | null = null;
function makePart(initial?: PartDef) {
  lab = openPartLab({ sid: 'part-' + Math.random().toString(36).slice(2, 10), initial, onAdd: (def) => {
    if (!addCustom(def)) toast('这个浏览器存不了元件，关掉页面就没了');
    const used = diagram.parts.filter((p) => p.type === def.id);
    defs[def.id] = def; if (!lesson.box.some((b: any) => b.part === def.id)) lesson.box.push({ part: def.id, count: 99 });
    if (used.length) { run = null; relink(); render(); toast('元件改好了，板上的也换成新的了'); }      // 改的是板上正用着的元件
    else { render(); arm({ kind: 'part', type: def.id, attrs: {} }); }
  } });
}
/** 换开发板要重新载入页面（芯片的仿真是开页面时准备的） */
function setBoard(type: string | null) {
  if (type === 'esp32-c3-devkitm-1' && diagram.parts.some((p) => defs[p.type]?.breadboard?.isolated)) { toast('ESP32 开发板现在只能插在面包板上，洞洞板上还放不了'); return; }
  const mcu = diagram.parts.filter((p) => defs[p.type]?.mcu).map((p) => p.id), gone = (t: string) => mcu.some((id) => t.startsWith(id + ':'));
  const esp = type === 'esp32-c3-devkitm-1', at = esp ? espPlacement(defs[type!]) : undefined, taken = occupied();
  if (at && Object.values(at).some((h) => taken.has(h) && !mcu.some((id) => Object.values(diagram.parts.find((p) => p.id === id)!.at ?? {}).includes(h)))) { toast('ESP32 要插在第 3–17 列的 b 行和 i 行，那里现在有东西，先挪开'); return; }
  diagram = { parts: [...diagram.parts.filter((p) => !mcu.includes(p.id)), ...(type ? [{ id: esp ? 'esp' : 'uno', type, ...(at ? { at } : {}) }] : [])], wires: diagram.wires.filter((w) => !gone(w.from) && !gone(w.to)) };
  project = { ...project!, diagram, code: type ? (esp ? DEFAULT_CODE.micropython : DEFAULT_CODE.arduino) : null, seconds: scenario.run, steps: scenario.steps ?? [], real: scenario.real ?? {} } as any;
  saveProject(project); location.reload();
}
const picked = { ohms: 220, color: 'red', wire: '#ff453a' };
const WIRE_COLORS: Array<[string, string]> = [['#ff453a', '红'], ['#1c1c1e', '黑'], ['#ffd60a', '黄'], ['#30d158', '绿'], ['#0a84ff', '蓝'], ['#ff9f0a', '橙'], ['#f2f2f7', '白']];
function renderBenchNav() {
  const P = project!, board = lesson.board as string | null;
  $('navTitle').textContent = '每次通电都检查'; $('goal').textContent = `${T(scenario.name)}${(scenario.steps ?? []).length ? `，中途 ${scenario.steps.length} 个动作` : ''}。`;
  ($('benchSec') as HTMLElement).hidden = false; ($('hints').closest('section') as HTMLElement).hidden = true;
  // 工程：名字、导出导入、删除
  const name = el('input', { class: 'field', value: P.name, 'aria-label': '工程名字', maxlength: 60 }) as HTMLInputElement;
  name.onchange = () => { project = { ...project!, name: name.value.trim() || '没起名的工程' }; saveProject(project); $('lessonTitle').textContent = project.name; };
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true }) as HTMLInputElement;
  file.onchange = async () => { const f = file.files?.[0]; if (!f) return; try { location.search = `?bench=${importProject(await f.text()).id}`; } catch (e: any) { toast('导入不了：' + e.message); } };
  const del = el('button', { class: 'small danger', onclick: () => { if (del.dataset.sure) { deleteProject(P.id); location.search = '?bench'; } else { del.dataset.sure = '1'; del.textContent = '再点一次，真的删掉'; } } }, '删除');
  put($('projectBox'), name, el('div', { class: 'btnrow' },
    el('button', { class: 'small', onclick: () => { const a = el('a', { href: URL.createObjectURL(new Blob([exportProject(project!)], { type: 'application/json' })), download: `${project!.name}.tabkit.json` }); a.click(); } }, '导出'),
    el('button', { class: 'small', title: '要买哪些东西、每根线从哪接到哪', onclick: () => openBom() }, '采购清单'),
    el('button', { class: 'small', onclick: () => file.click() }, '导入'), del, file),
    el('p', { class: 'dim' }, '每改一步都自动存在这个浏览器里。换设备或者想备份，用「导出」。'));
  // 通电脚本
  const steps = (scenario.steps ?? []) as any[], buttons = diagram.parts.flatMap((p) => { const m = defs[p.type]?.model; return m?.kind === 'switch' ? [{ id: p.id }] : m?.kind === 'keypad' ? (m.keys as string[][]).flat().map((k) => ({ id: `${p.id}#${k}` })) : []; }), sensors = diagram.parts.filter((p) => defs[p.type]?.model?.device === 'aht20');
  const script = (seconds: number, list: any[]) => { scenario.run = Math.max(1, Math.min(60, seconds || 5)); scenario.steps = list.filter((q) => q.at < scenario.run).sort((a, b) => a.at - b.at); scenario.name = { 'zh-CN': `通电 ${scenario.run} 秒` }; run = null; cursor = 0; persist(); render(); };
  const num = (value: number, on: (v: number) => void, attrs: any = {}) => { const i = el('input', { class: 'field num', type: 'number', value, step: 0.1, min: 0, ...attrs }) as HTMLInputElement; i.onchange = () => on(+i.value); return i; };
  put($('scriptBox'), realRow(), el('div', { class: 'srow' }, '通电', num(scenario.run, (v) => script(v, steps), { step: 1, min: 1, max: 60, 'aria-label': '通电多少秒' }), '秒'),
    ...steps.map((st, k) => el('div', { class: 'srow' }, '第', num(st.at, (v) => script(scenario.run, steps.map((q, n) => (n === k ? { ...q, at: v } : q))), { 'aria-label': '第几秒' }), '秒',
      ...(st.press ? [el('span', {}, `按一下 ${st.press}`)] : typeof st.type === 'string' ? (() => { const i = el('input', { class: 'field grow', value: st.type, maxlength: 200, placeholder: '发给板子的一行字', 'aria-label': '往串口发的字' }) as HTMLInputElement; i.onchange = () => script(scenario.run, steps.map((q, n) => (n === k ? { ...q, type: i.value } : q))); return [el('span', {}, '往串口发'), i]; })() : st.attr != null ? (() => { const ctl = (defs[diagram.parts.find((p) => p.id === st.set)?.type ?? '']?.controls ?? []).find((c: any) => c.attr === st.attr), change = (value: any) => script(scenario.run, steps.map((q, n) => (n === k ? { ...q, value } : q)));
        if (ctl?.kind === 'choice') { const sel = el('select', { class: 'field', 'aria-label': ctl.label }, ...ctl.options.map(([v, t]: any) => el('option', { value: v, selected: String(v) === String(st.value) }, String(t).split('（')[0]))) as HTMLSelectElement; sel.onchange = () => change(isNaN(+sel.value) ? sel.value : +sel.value); return [el('span', {}, `${st.set} ${ctl.label}`), sel]; }
        return [el('span', {}, `${st.set} 的${ctl?.label ?? st.attr}变成`), num(ctl?.percent ? Math.round(st.value * 100) : st.value, (v) => change(ctl?.percent ? v / 100 : v), { step: ctl?.percent ? 1 : ctl?.step ?? 1, min: ctl?.percent ? 0 : ctl?.min, max: ctl?.percent ? 100 : ctl?.max, 'aria-label': ctl?.label ?? st.attr }), ctl?.percent ? '%' : (ctl?.unit ?? '').trim()]; })()
        : [el('span', {}, `${st.set} 周围变成`), num(st.temp, (v) => script(scenario.run, steps.map((q, n) => (n === k ? { ...q, temp: v } : q))), { step: 0.5, min: -20, max: 60, 'aria-label': '温度' }), '℃']),
      el('button', { class: 'x', 'aria-label': '删掉这一步', onclick: () => script(scenario.run, steps.filter((_, n) => n !== k)) }, '×'))),
    el('div', { class: 'btnrow' }, ...buttons.map((b) => el('button', { class: 'small', onclick: () => script(scenario.run, [...steps, { at: Math.min(scenario.run - 0.5, 1 + steps.filter((q) => q.press).length), press: b.id, for: 0.3 }]) }, `＋ 按 ${keyName(b.id)}`)),
      ...sensors.map((q) => el('button', { class: 'small', onclick: () => script(scenario.run, [...steps, { at: Math.min(scenario.run - 0.5, 2), set: q.id, temp: 30, humidity: 50 }]) }, `＋ 改 ${q.id} 的温度`)),
      diagram.parts.some((q) => defs[q.type]?.mcu) ? el('button', { class: 'small', onclick: () => script(scenario.run, [...steps, { at: Math.min(scenario.run - 0.5, 1), type: 'hello' }]) }, '＋ 往串口发一行') : null,
      ...diagram.parts.flatMap((q) => (defs[q.type]?.controls ?? []).map((c: any) => el('button', { class: 'small', onclick: () => { const cur = attrsOf(defs[q.type], q)[c.attr], value = c.kind === 'choice' ? c.options.find((o: any) => String(o[0]) !== String(cur))[0] : c.percent ? (cur > 0.5 ? 0.1 : 0.9) : cur > (c.min + c.max) / 2 ? c.min : c.max; script(scenario.run, [...steps, { at: Math.min(scenario.run - 0.5, 1 + steps.length), set: q.id, attr: c.attr, value }]); } }, `＋ 改 ${q.id} 的${c.label}`)))),
    !buttons.length && !sensors.length && !diagram.parts.some((q) => defs[q.type]?.controls || defs[q.type]?.mcu) ? el('p', { class: 'dim' }, '板上有按键、旋钮、开关或者传感器时，这里可以安排「第几秒按一下」「第几秒拧到多少」「第几秒有人经过」，每次通电照着做一遍。') : null);
  const choose = (value: any, options: Array<[any, string]>, on: (v: string) => void, label: string) => { const sel = el('select', { class: 'field', 'aria-label': label }, ...options.map(([v, t]) => el('option', { value: v, selected: String(v) === String(value) }, t))) as HTMLSelectElement; sel.onchange = () => on(sel.value); return sel; };
  // 自己定的检查：每次通电以后和「不损坏」一起判
  const wants = cleanWants(project!.wants), setWants = (list: any[]) => { project = { ...project!, wants: cleanWants(list) }; saveProject(project); const c = wantChecks(project.wants); lesson.promises = [...lesson.promises.filter((q: any) => q.mine == null), ...c.promises]; scenario.expect = [...scenario.expect.filter((q: any) => !String(q.promise).startsWith('want')), ...c.expect]; run = null; cursor = 0; render(); };
  const lightsOrLoads = diagram.parts.filter((q) => defs[q.type]?.model?.light || defs[q.type]?.model?.active || defs[q.type]?.model?.kind === 'load'), screens = diagram.parts.filter((q) => defs[q.type]?.model?.screen);
  $('scriptBox').append(el('div', { class: 'wants' }, el('small', {}, '还要检查（自己定）'),
    ...wants.map((w, k) => el('div', { class: 'srow' },
      ...(w.kind === 'says' ? (() => { const i = el('input', { class: 'field grow', value: w.text, maxlength: 60, 'aria-label': '串口里要出现的字' }) as HTMLInputElement; i.onchange = () => setWants(wants.map((q, n) => (n === k ? { ...q, text: i.value } : q))); return [el('span', {}, '串口打印出'), i]; })()
        : w.kind === 'screen' ? [el('span', {}, `${w.part} 屏上有画面`)]
        : [el('span', {}, '第'), num(w.at, (v) => setWants(wants.map((q, n) => (n === k ? { ...q, at: v } : q))), { 'aria-label': '第几秒' }), el('span', {}, `秒 ${w.part}`), choose(w.is ? 1 : 0, [[1, '在亮（在响）'], [0, '没有动']], (v) => setWants(wants.map((q, n) => (n === k ? { ...q, is: v === '1' } : q))), '应该怎样')]),
      el('button', { class: 'x', 'aria-label': '删掉这条检查', onclick: () => setWants(wants.filter((_, n) => n !== k)) }, '×'))),
    el('div', { class: 'btnrow' },
      board ? el('button', { class: 'small', onclick: () => setWants([...wants, { kind: 'says', text: 'ok' }]) }, '＋ 串口要打印出…') : null,
      ...lightsOrLoads.slice(0, 6).map((q) => el('button', { class: 'small', onclick: () => setWants([...wants, { kind: 'active', part: q.id, at: Math.min(scenario.run, 1), is: true }]) }, `＋ 某一刻 ${q.id} 要亮（响）`)),
      ...screens.map((q) => el('button', { class: 'small', onclick: () => setWants([...wants, { kind: 'screen', part: q.id }]) }, `＋ ${q.id} 屏上要有画面`))),
    !board && !lightsOrLoads.length ? el('p', { class: 'dim' }, '板上有灯、蜂鸣器、屏幕或者开发板以后，可以在这里定「应该发生什么」，每次通电自动核对。') : null));
  // 元件盒：想放多少放多少
  const armed = (type: string) => arming?.kind === 'part' && arming.type === type;
  const item = (ico: string, label: string, sub: string, on: boolean, onclick: () => void, disabled = false) => el('button', { class: 'boxitem' + (on ? ' on' : ''), disabled: busy || disabled, onclick, onpointerdown: (e: PointerEvent) => boxGrab(e, onclick) }, el('i', { class: 'ico ' + ico }), el('span', {}, label), el('small', {}, sub));
  const has = (kind: string) => diagram.parts.some((p) => defs[p.type]?.model?.kind === kind), extra = diagram.parts.filter((p) => defs[p.type]?.breadboard).slice(1), lastBb = extra.at(-1), inUse = (id: string) => [...occupied()].some((h) => h.startsWith(id + ':'));
  const colors = Object.keys(defs['led-5mm'].variants.color), CN: Record<string, string> = { red: '红', green: '绿', yellow: '黄', blue: '蓝', white: '白' };
  put($('box'),
    el('div', { class: 'boxrow' }, item('wire', '导线', '从孔里直接拖，或点两个孔', arming?.kind === 'newwire', () => arm({ kind: 'newwire', color: picked.wire })), choose(picked.wire, WIRE_COLORS, (v) => { picked.wire = v; arm({ kind: 'newwire', color: v }); }, '导线颜色')),
    el('div', { class: 'boxrow' }, item('resistor', '电阻', '跨 4 个孔', armed('resistor'), () => arm({ kind: 'part', type: 'resistor', attrs: { ohms: picked.ohms } })), choose(picked.ohms, [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000].map((o) => [o, fmt(o, 'Ω')]), (v) => { picked.ohms = +v; arm({ kind: 'part', type: 'resistor', attrs: { ohms: +v } }); }, '阻值')),
    el('div', { class: 'boxrow' }, item('led-5mm', 'LED', '长脚在左', armed('led-5mm'), () => arm({ kind: 'part', type: 'led-5mm', attrs: { color: picked.color } })), choose(picked.color, colors.map((c) => [c, CN[c] ?? c]), (v) => { picked.color = v; arm({ kind: 'part', type: 'led-5mm', attrs: { color: v } }); }, 'LED 颜色')),
    item('button-6mm', '按键', '跨在中槽上', armed('button-6mm'), () => arm({ kind: 'part', type: 'button-6mm', attrs: {} })),
    item('oled-ssd1306', 'OLED 屏', 'I2C，4 只脚', armed('oled-ssd1306'), () => arm({ kind: 'part', type: 'oled-ssd1306', attrs: {} })),
    item('aht20', '温湿度传感器', 'I2C，4 只脚', armed('aht20'), () => arm({ kind: 'part', type: 'aht20', attrs: {} })),
    ...Object.values(defs).filter((d: any) => d.shape && d.shape !== 'custom').map((d: any) => item('shape ' + d.shape, T(d.short ?? d.name), `占 ${Math.max(...d.pins.map((q: any) => q.col)) + 1} 列`, armed(d.id), () => arm({ kind: 'part', type: d.id, attrs: {} }))),
    item('battery-3aa', '电池盒 4.5V', has('battery') ? '已经有了' : '接到下面的电源轨', false, () => { if (diagram.parts.some((p) => defs[p.type]?.breadboard?.isolated)) { toast('电池盒现在只能接在面包板的电源轨上，洞洞板上还放不了'); return; } const t = occupied(); if (t.has('bb:bp.1') || t.has('bb:bn.1')) { toast('电池盒的两根线要插在最下面电源轨的第 1 个孔，那里现在有东西'); return; } edit([{ op: 'add_part', part: { id: freshId(diagram, 'battery-3aa'), type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } } }], '电池盒放好了：红线在下面红色电源轨，黑线在蓝色电源轨'); }, has('battery')),
    item('keypad-4x4', '矩阵键盘', has('keypad') ? '已经有了' : '16 个键，8 根线', false, () => edit([{ op: 'add_part', part: { id: freshId(diagram, 'keypad-4x4'), type: 'keypad-4x4' } }], '键盘放在面包板前面的桌面上了：导线直接插到它后沿那排针上（左四只是行，右四只是列）'), has('keypad')),
    item('wifi-router', '路由器', has('wifi-ap') ? '已经有了' : isEsp ? '给 ESP32 连 Wi-Fi' : '要有 ESP32 才用得上', false, () => edit([{ op: 'add_part', part: { id: freshId(diagram, 'wifi-router'), type: 'wifi-router' } }], '路由器放在桌子右边了，点它可以改名字和密码'), has('wifi-ap')),
    el('button', { class: 'boxitem wide', disabled: busy || extra.length >= 2 || diagram.parts.some((p) => defs[p.type]?.breadboard?.isolated), onclick: () => { const n = boardIds().length + 1; edit([{ op: 'add_part', part: { id: `bb${n}`, type: 'breadboard-half', attrs: { dock: 'back' } } }], '拼上了一块。两块板子里面不相通，要用导线连过去'); setView('desk'); } }, el('i', { class: 'ico breadboard' }), el('span', {}, '再拼一块面包板'), el('small', {}, extra.length ? `现在 ${extra.length + 1} 块` : '地方不够时用')),
    lastBb && !inUse(lastBb.id) ? el('button', { class: 'boxitem wide plain', disabled: busy, onclick: () => { edit([{ op: 'remove_part', id: lastBb.id }]); setView('desk'); } }, '把最后拼的那块拿走') : null,
    el('div', { class: 'mylib' }, el('small', {}, '我的元件（AI 做的：参数未经核对，不一定买得到）'),
      ...Object.values(defs).filter((d: any) => d.shape === 'custom').map((d: any) => item('shape custom', T(d.short ?? d.name), `占 ${Math.max(...d.pins.map((q: any) => q.col)) + 1} 列`, armed(d.id), () => arm({ kind: 'part', type: d.id, attrs: {} }))),
      el('button', { class: 'boxitem wide make', disabled: busy, onclick: () => makePart() }, '＋ 让 AI 做一个元件')),
    el('div', { class: 'boardpick' }, el('small', {}, board ? `开发板：${T(defs[board].name)}` : '没有开发板（只有电路，不写程序）'),
      el('div', { class: 'btnrow' }, board !== 'esp32-c3-devkitm-1' ? el('button', { class: 'small', disabled: busy, onclick: () => setBoard('esp32-c3-devkitm-1') }, board ? '换成 ESP32' : '＋ ESP32') : null, board !== 'arduino-uno' ? el('button', { class: 'small', disabled: busy, onclick: () => setBoard('arduino-uno') }, board ? '换成 Uno' : '＋ Arduino Uno') : null),
      board ? el('small', { class: 'dim' }, '换开发板会换成那块板子的示例程序，接在旧板子上的线会拿掉。') : null));
}
/** 自由搭建时，元件的参数可以直接改 */
function attrEditor(p: Diagram['parts'][number], def: any) {
  const set = (attr: string, value: any, say?: string) => edit([{ op: 'set_attr', id: p.id, attr, value }], say);
  const sel = (value: any, options: Array<[any, string]>, on: (v: string) => void, label: string) => { const x = el('select', { class: 'field', 'aria-label': label, disabled: busy }, ...options.map(([v, t]) => el('option', { value: v, selected: String(v) === String(value) }, t))) as HTMLSelectElement; x.onchange = () => on(x.value); return x; };
  const text = (value: string, on: (v: string) => void, label: string, attrs: any = {}) => { const x = el('input', { class: 'field', value, 'aria-label': label, disabled: busy, ...attrs }) as HTMLInputElement; x.onchange = () => on(x.value); return x; };
  const row = (label: string, control: any) => el('label', { class: 'frow' }, el('span', {}, label), control);
  const kind = def.model?.kind;
  if (kind === 'resistor') return el('div', { class: 'envbox' }, row('阻值', sel(p.attrs?.ohms ?? 220, [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000].map((o) => [o, fmt(o, 'Ω')]), (v) => set('ohms', +v), '阻值')));
  if (kind === 'diode') return el('div', { class: 'envbox' }, row('颜色', sel(p.attrs?.color ?? 'red', Object.keys(def.variants.color).map((c) => [c, ({ red: '红', green: '绿', yellow: '黄', blue: '蓝', white: '白' } as any)[c] ?? c]), (v) => set('color', v), '颜色')));
  if (def.variants && kind !== 'diode') return el('div', { class: 'envbox' }, ...Object.keys(def.variants).filter((k) => k !== 'default' && k !== 'labels').map((k) => row(def.variants.labels?.[k] ?? k, sel(p.attrs?.[k] ?? def.variants.default[k], Object.entries(def.variants[k]).map(([v, o]: any) => [v, o.label ?? v]), (v) => set(k, v), def.variants.labels?.[k] ?? k))));
  if (kind === 'wifi-ap') { const pages = { ...(def.attrs.pages?.default ?? {}), ...(p.attrs?.pages ?? {}) } as Record<string, string>;
    return el('div', { class: 'envbox' }, row('网络名', text(String(p.attrs?.ssid ?? def.attrs.ssid.default), (v) => set('ssid', v.trim().slice(0, 32) || 'Tabkit-Lab'), '网络名', { maxlength: 32 })),
      row('密码', text(String(p.attrs?.password ?? ''), (v) => { if (v && (v.length < 8 || v.length > 63)) { toast('WPA2 的密码要 8 到 63 位'); renderPart(); return; } set('password', v); }, '密码', { placeholder: '留空 = 开放网络', maxlength: 63 })),
      row('/lamp 的内容', sel(pages['/lamp'] ?? 'on', [['on', 'on'], ['off', 'off']], (v) => set('pages', { ...pages, '/lamp': v }), '网关上 /lamp 的内容'))); }
  return null;
}
/** 自由搭建的时间轴：像逻辑分析仪那样，一行一个信号 */
/** 盯着看的几个点的电压曲线（课程情景里的 watch）。灰色底色是这盏灯亮着的时间段 */
function drawWatch(svg: SVGSVGElement, W: number, H: number) {
  const r = run!, L = 30, R = 12, Tp = 20, B = 20, end = r.seconds, x = (t: number) => L + (t / end) * (W - L - R), y = (v: number) => Tp + (1 - Math.max(0, Math.min(5.2, v)) / 5.2) * (H - Tp - B);
  const readings = r.events.filter((e) => e.kind === 'reading') as any[], colors = ['#6fd2f5', '#ffb340', '#a993ff'];
  let s = '';
  const lit = Object.values(r.lights)[0] ?? []; lit.forEach(([t, b], k) => { if (b > 0.05) { const off = lit[k + 1]?.[0] ?? end; s += `<rect x="${x(t)}" y="${Tp}" width="${Math.max(1, x(off) - x(t))}" height="${H - Tp - B}" fill="rgba(255,214,10,.10)"/><text x="${x(t) + 4}" y="${H - B - 4}" fill="#c9a91f" font-size="9.5">灯亮着</text>`; } });
  for (const v of [0, 3.3]) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.08)"/><text x="${L - 4}" y="${y(v) + 3.5}" fill="#6b6b74" font-size="9.5" text-anchor="end">${v}V</text>`;
  (scenario.watch as Array<{ at: string; text: string }>).forEach((q, k) => {
    const node = net.netOf(q.at); let d = '', prev: number | null = null;
    for (const e of readings) { const v = e.v[node] ?? 0; d += prev == null ? `M${x(e.t).toFixed(1)} ${y(v).toFixed(1)}` : `L${x(e.t).toFixed(1)} ${y(prev).toFixed(1)}L${x(e.t).toFixed(1)} ${y(v).toFixed(1)}`; prev = v; }
    if (prev != null) d += `L${x(end).toFixed(1)} ${y(prev).toFixed(1)}`;
    const now = (readings.filter((e) => e.t <= cursor + 1e-9).at(-1)?.v[node] ?? 0) as number, lx = L + k * ((W - L - R) / 2);
    s += `<path d="${d}" fill="none" stroke="${colors[k % 3]}" stroke-width="1.8"/><text x="${lx}" y="12" fill="${colors[k % 3]}" font-size="${W < 520 ? 9.5 : 11}" font-weight="600">${esc(W < 520 ? q.text.split('（')[0] : q.text)} ${now.toFixed(2)}V</text>`;
  });
  for (const e of r.events as any[]) if (e.kind === 'damage') s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><text x="${x(e.t) + 5}" y="${Tp + 10}" fill="#ff5f72" font-size="10.5" font-weight="700">引脚坏了</text>`;
  for (let k = 0; k <= 6; k++) s += `<text x="${x(end * k / 6)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 6 ? 'end' : 'middle'}">${(end * k / 6).toFixed(0)}s</text>`;
  s += `<line x1="${x(cursor)}" x2="${x(cursor)}" y1="${Tp - 4}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${Math.min(W - 46, Math.max(0, x(cursor) - 23))}" y="${H - B + 2}" width="46" height="15" rx="7" fill="#fff"/><text x="${Math.min(W - 23, Math.max(23, x(cursor)))}" y="${H - B + 13}" fill="#111" font-size="10" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
  svg.innerHTML = s; (svg as any)._x = { L, R, W, end };
}
/** 浇花项目的时间轴：湿度曲线、要守住的范围（绿色带）、水泵开着的时间段（蓝色）、中途出的事 */
function drawGarden(svg: SVGSVGElement, W: number, H: number) {
  const r = run!, L = 34, R = 12, Tp = 18, B = 20, end = r.seconds, x = (t: number) => L + (t / end) * (W - L - R), y = (v: number) => Tp + (1 - v / 100) * (H - Tp - B);
  const g = r.events.filter((e) => e.kind === 'garden') as any[], bands = (scenario.expect as any[]).filter((e) => e.soil_keep);
  let s = '';
  for (const b of bands) s += `<rect x="${x(b.from ?? 0)}" y="${y(b.soil_keep[1])}" width="${x(b.to ?? end) - x(b.from ?? 0)}" height="${y(b.soil_keep[0]) - y(b.soil_keep[1])}" fill="rgba(89,227,160,.13)" stroke="rgba(89,227,160,.45)" stroke-dasharray="4 3"/>`;
  g.forEach((e, k) => { if (e.pumping) s += `<rect x="${x(e.t)}" y="${Tp}" width="${Math.max(1.5, x(g[k + 1]?.t ?? end) - x(e.t))}" height="${H - Tp - B}" fill="rgba(79,155,208,.28)"/>`; });
  for (const v of [0, 50, 100]) s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.07)"/><text x="${L - 4}" y="${y(v) + 3.5}" fill="#6b6b74" font-size="9.5" text-anchor="end">${v}%</text>`;
  let d = '', prev: number | null = null; for (const e of g) { d += prev == null ? `M${x(e.t).toFixed(1)} ${y(e.moisture).toFixed(1)}` : `L${x(e.t).toFixed(1)} ${y(e.moisture).toFixed(1)}`; prev = e.moisture; } if (prev != null) d += `L${x(end)} ${y(prev)}`;
  s += `<path d="${d}" fill="none" stroke="#8fd36a" stroke-width="2"/>`;
  for (const st of (scenario.steps ?? []) as any[]) if (st.garden) s += `<line x1="${x(st.at)}" x2="${x(st.at)}" y1="${Tp}" y2="${H - B}" stroke="#ffb340" stroke-dasharray="3 3"/><text x="${x(st.at) + 4}" y="${Tp + 10}" fill="#ffb340" font-size="10">${esc(st.label ?? '')}</text>`;
  for (const e of r.events as any[]) if (e.kind === 'damage') s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><text x="${x(e.t) + 5}" y="${H - B - 6}" fill="#ff5f72" font-size="10.5" font-weight="700">烧了</text>`;
  const now = g.filter((e) => e.t <= cursor + 1e-9).at(-1) ?? g[0];
  s += `<text x="${L}" y="12" fill="#8fd36a" font-size="11" font-weight="600">土壤湿度 ${now ? Math.round(now.moisture) : '—'}%</text><text x="${L + (W < 520 ? 104 : 130)}" y="12" fill="#6fc2f2" font-size="11" font-weight="600">${now?.pumping ? '水泵开着' : '水泵停着'}</text>${bands.length && W >= 520 ? `<text x="${W - R}" y="12" fill="#59e3a0" font-size="10" text-anchor="end">绿框：要守住的范围</text>` : ''}`;
  for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(0)}s</text>`;
  s += `<line x1="${x(cursor)}" x2="${x(cursor)}" y1="${Tp - 4}" y2="${H - B}" stroke="#fff" stroke-width="1.5"/><rect x="${Math.min(W - 46, Math.max(0, x(cursor) - 23))}" y="${H - B + 2}" width="46" height="15" rx="7" fill="#fff"/><text x="${Math.min(W - 23, Math.max(23, x(cursor)))}" y="${H - B + 13}" fill="#111" font-size="10" font-weight="700" text-anchor="middle">${cursor.toFixed(1)}s</text>`;
  svg.innerHTML = s; (svg as any)._x = { L, R, W, end };
}
function drawSignals(svg: SVGSVGElement, W: number, H: number) {
  const r = run!, end = r.seconds, L = W < 520 ? 62 : 96, R = 12, Tp = 6, B = 20, x = (t: number) => L + (Math.max(0, Math.min(end, t)) / end) * (W - L - R);
  type Lane = { label: string; color: string; pts: Array<[number, number]>; note?: string };
  const lanes: Lane[] = [];
  for (const [id, series] of Object.entries(r.lights)) lanes.push({ label: `${id} 亮度`, color: '#ffb340', pts: series as any });
  const pinName = (id: string) => (net.owner[id]?.pin ?? id.split(':')[1]).replace(/^IO/, 'GPIO');
  const byPin = new Map<string, { out: Array<[number, number]>; in: Array<[number, number]>; pwm?: string; floating?: boolean }>();
  for (const e of r.events as any[]) {
    if (e.kind === 'pin') { const q = byPin.get(e.id) ?? { out: [], in: [] }; if (e.mode === 'out') { q.out.push([e.t, e.pwm ? e.pwm.duty : e.level]); if (e.pwm) q.pwm = `PWM ${Math.round(e.pwm.duty * 100)}%`; } byPin.set(e.id, q); }
    else if (e.kind === 'input') { const q = byPin.get(e.id) ?? { out: [], in: [] }; q.in.push([e.t, e.level]); q.floating ||= e.floating; byPin.set(e.id, q); }
  }
  for (const [id, q] of byPin) { if (q.out.length) lanes.push({ label: `${pinName(id)} 输出`, color: '#6fd2f5', pts: q.out, note: q.pwm }); if (q.in.length) lanes.push({ label: `${pinName(id)} 输入`, color: q.floating ? '#ff5f72' : '#a993ff', pts: q.in, note: q.floating ? '悬空' : undefined }); }
  { const byPart = new Map<string, Array<[number, number]>>();
    for (const e of r.events as any[]) if (e.kind === 'state') { const q = byPart.get(e.id) ?? []; q.push([e.t, e.on ? 1 : 0]); byPart.set(e.id, q); }
    for (const [id, pts] of byPart) { const d = defs[diagram.parts.find((p) => p.id === id)?.type ?? '']; lanes.push({ label: `${id} ${T(d?.model?.active?.says) ?? '动作'}`, color: '#ffd27a', pts }); }
    // 电容上的电压、电机的转速：连续变化的量，按这次通电里的最大值画成 0–1
    const curves = new Map<string, { pts: Array<[number, number]>; max: number; unit: string }>();
    for (const e of r.events as any[]) if (e.kind === 'reading') {
      for (const q of diagram.parts) { const d = defs[q.type], k = d?.model?.kind;
        if (k === 'capacitor') { const v = (e.v[net.netOf(`${q.id}:${d.model.a}`)] ?? 0) - (e.v[net.netOf(`${q.id}:${d.model.b}`)] ?? 0), c = curves.get(`${q.id} 电压`) ?? { pts: [], max: 0.1, unit: 'V' }; c.pts.push([e.t, v]); c.max = Math.max(c.max, Math.abs(v)); curves.set(`${q.id} 电压`, c); }
        else if (k === 'motor' && e.w) { const v = Math.abs(e.w[q.id] ?? 0) * 60 / (2 * Math.PI), c = curves.get(`${q.id} 转速`) ?? { pts: [], max: 100, unit: '转/分' }; c.pts.push([e.t, v]); c.max = Math.max(c.max, v); curves.set(`${q.id} 转速`, c); } }
    }
    for (const q of diagram.parts) if (defs[q.type]?.model?.device === 'servo') { const pts = (r.events as any[]).filter((e) => e.kind === 'servo' && e.id === q.id).map((e) => [e.t, e.angle / 180] as [number, number]); if (pts.length) lanes.push({ label: `${q.id} 角度`, color: '#ff9f6b', pts, note: '0–180°' }); }
    for (const [label, c] of curves) lanes.push({ label, color: '#ff9f6b', pts: c.pts.map(([t, v]) => [t, Math.abs(v) / c.max] as [number, number]), note: `最高 ${c.unit === 'V' ? fmt(c.max, 'V') : Math.round(c.max / 10) * 10 + ' ' + c.unit}` });
    const changed = new Map<string, Array<[number, number]>>();
    for (const e of r.events as any[]) if (e.kind === 'attr') { const p = diagram.parts.find((q) => q.id === e.id), d = defs[p?.type ?? ''], c = (d?.controls ?? []).find((q: any) => q.attr === e.attr); if (!p || !c) continue;
      const norm = (v: any) => (c.kind === 'choice' ? c.options.findIndex((o: any) => String(o[0]) === String(v)) / Math.max(1, c.options.length - 1) : (+v - c.min) / (c.max - c.min)), key = `${e.id} ${c.label}`;
      const q = changed.get(key) ?? [[0, norm(attrsOf(d, p)[e.attr])]]; q.push([e.t, norm(e.value)]); changed.set(key, q); }
    for (const [label, pts] of changed) lanes.push({ label, color: '#59e3a0', pts }); }
  const rank = (l: { label: string }) => (/角度$/.test(l.label) ? 0 : /亮度$|转速$|电压$/.test(l.label) ? 1 : 2); lanes.sort((a, b) => rank(a) - rank(b));
  const presses = (r.events as any[]).filter((e) => e.kind === 'press'), crowded = presses.length > 12, shown = lanes.slice(0, H > 150 ? 8 : 5), h = shown.length ? Math.min(26, (H - Tp - B) / shown.length) : 0;
  let s = '';
  for (let k = 0; k < presses.length; k++) if (presses[k].pressed) { const off = presses.slice(k + 1).find((p: any) => p.id === presses[k].id && !p.pressed)?.t ?? end; s += `<rect x="${x(presses[k].t)}" y="${Tp}" width="${Math.max(2, x(off) - x(presses[k].t))}" height="${H - Tp - B}" fill="rgba(10,132,255,.16)"/>${crowded ? '' : `<text x="${x(presses[k].t) + 3}" y="${H - B - 3}" fill="#6ab0ff" font-size="9.5">按 ${keyName(presses[k].id)}</text>`}`; }      // 按得很密的时候只画色块，不写字（字会叠在一起）
  shown.forEach((lane, k) => {
    const top = Tp + k * h + 3, bot = Tp + (k + 1) * h - 3, y = (v: number) => bot - Math.max(0, Math.min(1, v)) * (bot - top);
    let d = `M${x(0)} ${y(0)}`, prev = 0; for (const [t, v] of lane.pts) { d += `L${x(t).toFixed(1)} ${y(prev).toFixed(1)}L${x(t).toFixed(1)} ${y(v).toFixed(1)}`; prev = v; } d += `L${x(end)} ${y(prev)}`;
    s += `<text x="${L - 6}" y="${(top + bot) / 2 + 3.5}" fill="#9a9aa4" font-size="10" text-anchor="end">${esc(lane.label)}</text><line x1="${L}" x2="${W - R}" y1="${bot + 3}" y2="${bot + 3}" stroke="rgba(255,255,255,.05)"/><path d="${d}L${x(end)} ${y(0)}L${x(0)} ${y(0)}Z" fill="${lane.color}" opacity=".13"/><path d="${d}" fill="none" stroke="${lane.color}" stroke-width="1.6"/>${lane.note ? `<text x="${W - R - 3}" y="${top + 9}" fill="${lane.color}" paint-order="stroke" stroke="#141418" stroke-width="3.5" stroke-linejoin="round" font-size="9.5" text-anchor="end">${esc(lane.note)}</text>` : ''}`;
  });
  if (!shown.length) s += `<text x="${W / 2}" y="${H / 2}" fill="#6b6b74" font-size="12" text-anchor="middle">这次通电没有哪只引脚或哪颗灯动过</text>`;
  if (lanes.length > shown.length) s += `<text x="${W - R}" y="${H - B - 3}" fill="#6b6b74" font-size="9.5" text-anchor="end">还有 ${lanes.length - shown.length} 个信号没显示</text>`;
  for (const e of r.events as any[]) if (e.kind === 'damage') s += `<line x1="${x(e.t)}" x2="${x(e.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-width="1.5"/><text x="${x(e.t) + 5}" y="${Tp + 9}" fill="#ff5f72" font-size="10.5" font-weight="700">${esc(e.id)} 损坏</text>`;
  const crash = r.serial.find((q) => q.error); if (crash) s += `<line x1="${x(crash.t)}" x2="${x(crash.t)}" y1="${Tp}" y2="${H - B}" stroke="#ff5f72" stroke-dasharray="3 3"/><text x="${x(crash.t) + 5}" y="${H - B - 14}" fill="#ff5f72" font-size="10">程序出错</text>`;
  for (let k = 0; k <= 5; k++) s += `<text x="${x(end * k / 5)}" y="${H - 6}" fill="#6b6b74" font-size="10" text-anchor="${k === 0 ? 'start' : k === 5 ? 'end' : 'middle'}">${(end * k / 5).toFixed(end < 10 ? 1 : 0)}s</text>`;
  const cx = x(cursor), lx = Math.max(L + 28, Math.min(W - 28, cx));
  s += `<line x1="${cx}" x2="${cx}" y1="${Tp}" y2="${H - B}" stroke="#fff" stroke-width="1.2"/><rect x="${lx - 28}" y="${H - B + 2}" width="56" height="16" rx="8" fill="#fff"/><text x="${lx}" y="${H - B + 14}" fill="#0c0c0e" font-size="10.5" font-weight="700" text-anchor="middle">${cursor.toFixed(2)}s</text>`;
  svg.innerHTML = s; (svg as any)._x = { L, R, W, end };
}

// ── 讲解：一步一步看懂，再动手 ─────────────────────────────
let guideAt = -1;
function showGuide(i: number) {
  const G = lesson.guide as any[] | undefined, box = $('guide');
  document.body.classList.toggle('guiding', !!G && i >= 0 && i < G.length);
  if (!G || i < 0 || i >= G.length) { guideAt = -1; box.hidden = true; frameScene(); setXray(false); scene.strip(null); selected = null; setView('desk'); renderPart(); return; }
  guideAt = i; const g = G[i];
  setXray(!!g.xray); if (g.view) setView(g.view); scene.strip(g.strip ?? null); if (g.focus) scene.focus(g.focus);
  if (g.tab) setRight(g.tab);
  if (g.sheet) showSheet(g.sheet);
  if (g.part) { const p = diagram.parts.find((x) => x.id === g.part), at = p?.at && Object.values(p.at)[0]; if (p) { selected = { part: p.id }; setRight('part'); if (at) scene.focus(at); else scene.focusPart(p.id); } }
  put(box, el('small', {}, `讲解 ${i + 1} / ${G.length}`), el('b', {}, T(g.title)), el('p', {}, ...gloss(where(T(g.text)))),
    el('div', { class: 'guidebar' }, i > 0 ? el('button', { class: 'small', onclick: () => showGuide(i - 1) }, '上一步') : null, el('button', { class: 'small primary', onclick: () => showGuide(i + 1) }, i === G.length - 1 ? '开始动手' : '下一步'), i < G.length - 1 ? el('button', { class: 'small ghost', onclick: () => showGuide(-1) }, '跳过') : null));
  box.hidden = false; frameScene(g.view);
}
/** 浮层盖住了多少画面，告诉镜头让开。手机上讲解卡片放在画面下面，不盖画面 */
function frameScene(view?: string) {
  const box = $('guide'), stage = document.querySelector('.stage') as HTMLElement;
  if (phone.matches) { if (box.parentElement === stage) stage.after(box); scene.inset(0, document.body.classList.contains('guiding') ? 40 : (document.querySelector('.hud') as HTMLElement).offsetHeight * 0.7, 0); return; }
  if (box.parentElement !== stage) stage.insertBefore(box, $('armbar'));
  if (box.hidden) { scene.inset(0, 0, 0); return; }
  const r = box.getBoundingClientRect(), s = stage.getBoundingClientRect();
  // 「凑近看面包板」的镜头本来就把画面下半留给了卡片，只往上让一点
  scene.inset(view === 'close' ? 0 : Math.min(r.width * 0.72, s.width * 0.3), 0, Math.min(r.height * 0.75, s.height * 0.28));
}

relink(); render(); requestAnimationFrame(tick);
// 看成品：顶上一条说明，一打开就自己通电演示一遍
if (DEMO) { const P = (lesson as any).project, first = Object.keys(LESSONS).filter((k) => LESSONS[k].project?.name === P.name).sort((a, b) => LESSONS[a].project.stage - LESSONS[b].project.stage), todo = first.find((k) => !doneLessons().has(LESSONS[k].id)) ?? first[0];
  const bar = el('div', { class: 'armbar demobar', id: 'showbar' }, el('span', {}, `这是「${P.name}」做完的样子。下面的时间轴会把它演示一遍，可以拖着看。`), el('a', { class: 'small primary btn', href: `?lesson=${numOf(dirOf(todo))}` }, first.every((k) => doneLessons().has(LESSONS[k].id)) ? '回到项目' : `去做第 ${LESSONS[todo].project.stage} 步`));
  document.querySelector('.stage')!.insertBefore(bar, $('armbar')); document.body.classList.add('showing'); setTimeout(() => { start(); }, 600); }
if (lesson.guide && !new URLSearchParams(location.search).has('noguide')) showGuide(0); else frameScene();
phone.addEventListener('change', () => (guideAt >= 0 ? showGuide(guideAt) : frameScene()));
(window as any).tk = { swapBoard, undoStep, savedBoards, carry: { CARRY, DEMO, startFrom }, wiringDiff: () => ((lesson as any).target && (lesson as any).compare !== false ? compareWiring(diagram, (lesson as any).target, defs) : null), start, edit, setCode, get code() { return source; }, lesson, get run() { return run; }, get diagram() { return diagram; }, setCursor: (t: number) => { cursor = t; playing = false; burned = new Set(momentAt(t).damaged.map((d) => d.id)); render(); }, setRight, scene, hint: (n: number) => { hintLevel = n; renderNav(); }, terminalPos, get project() { return project; }, arm, bench: BENCH, makePart, get lab() { return lab; }, defs, showGuide, setXray, setView, pick: onPick, get selected() { return selected; }, ai, get demo() { return demo; }, exitDemo };
