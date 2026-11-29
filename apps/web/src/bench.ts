// 自由搭建的「工程」：不跟着课程走，自己摆元件、接线、写程序、通电。
// 工程存在这台设备的浏览器里（localStorage），可以导出成一个 JSON 文件带走、再导入。
import type { Diagram, PartDef } from '../../../packages/board/src/index.ts';
import { adopt, customDefs, storedOf } from './mylib.ts';

export type ScriptStep = { at: number; press?: string; for?: number; set?: string; temp?: number; humidity?: number };
export type Project = {
  id: string; name: string; updated: number;
  diagram: Diagram;
  /** 板子上的程序（没有开发板就是 null） */
  code: string | null;
  /** 通电脚本：通电几秒，中途做哪些动作 */
  seconds: number; steps: ScriptStep[];
  /** 自己定的「应该发生什么」 */
  wants?: Want[];
};

const KEY = 'tabkit.projects.v1';
const read = (): Record<string, Project> => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } };
const write = (all: Record<string, Project>): boolean => { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; } };

export const listProjects = (): Project[] => Object.values(read()).sort((a, b) => b.updated - a.updated);
export const loadProject = (id: string): Project | null => read()[id] ?? null;
/** 存不进去（浏览器禁用了存储、或者满了）返回 false */
export function saveProject(p: Project): boolean { const all = read(); all[p.id] = { ...p, updated: Date.now() }; return write(all); }
export function deleteProject(id: string) { const all = read(); delete all[id]; write(all); }
const newId = () => 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);

export const DEFAULT_CODE = {
  micropython: `# 板子上的程序（MicroPython）。改完点「用这份代码」，再通电
from machine import Pin
import time

led = Pin(5, Pin.OUT)
while True:
    led.value(not led.value())
    time.sleep_ms(500)
`,
  arduino: `// 板子上的程序（Arduino）。改完点「用这份代码」，会先编译，再通电
void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}
`,
};

/** ESP32-C3-DevKitM-1 插在面包板上的位置：两排针分别落在 b 行和 i 行，USB 口朝左 */
export function espPlacement(def: PartDef, c0 = 3): Record<string, string> {
  const at: Record<string, string> = {};
  for (const p of def.pins) { const [hdr, n] = String(p.id).split('.'); at[p.id] = `bb:${hdr === 'J1' ? 'i' : 'b'}${c0 + 15 - +n}`; }
  return at;
}

export const TEMPLATES: Array<{ id: string; name: string; about: string; make: (defs: Record<string, PartDef>) => Pick<Project, 'diagram' | 'code'> }> = [
  { id: 'esp32', name: 'ESP32 + 面包板', about: '写 MicroPython，能连 Wi-Fi', make: (defs) => ({ diagram: { parts: [{ id: 'bb', type: 'breadboard-half' }, { id: 'esp', type: 'esp32-c3-devkitm-1', at: espPlacement(defs['esp32-c3-devkitm-1']) }], wires: [] }, code: DEFAULT_CODE.micropython }) },
  { id: 'uno', name: 'Arduino Uno + 面包板', about: '写 Arduino 程序，5V', make: () => ({ diagram: { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'breadboard-half' }], wires: [] }, code: DEFAULT_CODE.arduino }) },
  { id: 'perf', name: 'Arduino Uno + 洞洞板', about: '焊上去的做法：孔互不相通，要自己用焊锡连', make: () => ({ diagram: { parts: [{ id: 'uno', type: 'arduino-uno' }, { id: 'bb', type: 'perfboard-5x7' }], wires: [] }, code: DEFAULT_CODE.arduino }) },
  { id: 'battery', name: '电池盒 + 面包板', about: '不写程序，只搭电路', make: () => ({ diagram: { parts: [{ id: 'bb', type: 'breadboard-half' }, { id: 'bat', type: 'battery-3aa', at: { POS: 'bb:bp.1', NEG: 'bb:bn.1' } }], wires: [] }, code: null }) },
  { id: 'blank', name: '只有面包板', about: '从零开始', make: () => ({ diagram: { parts: [{ id: 'bb', type: 'breadboard-half' }], wires: [] }, code: null }) },
];
export function newProject(template: string, defs: Record<string, PartDef>, name?: string): Project {
  const t = TEMPLATES.find((x) => x.id === template) ?? TEMPLATES[0], n = listProjects().length + 1;
  const p: Project = { id: newId(), name: name ?? `我的工程 ${n}`, updated: Date.now(), seconds: 5, steps: [], ...t.make(defs) };
  saveProject(p); return p;
}
/** 导入别处导出的工程文件：只认识的字段才留下 */
export function importProject(text: string): Project {
  const j = JSON.parse(text);
  if (!j || !Array.isArray(j.diagram?.parts) || !Array.isArray(j.diagram?.wires)) throw new Error('这不是 Tabkit 的工程文件');
  const p: Project = { id: newId(), name: String(j.name ?? '导入的工程').slice(0, 60), updated: Date.now(), diagram: { parts: j.diagram.parts, wires: j.diagram.wires }, code: typeof j.code === 'string' ? j.code : null, seconds: Math.max(1, Math.min(60, +j.seconds || 5)), steps: Array.isArray(j.steps) ? j.steps : [], wants: cleanWants(j.wants) };
  const parts = adopt(j.parts); if (parts.refused) console.warn(`工程里有 ${parts.refused} 个自做元件没通过检查，没有收下`);
  const known = new Set([...Object.keys(customDefs())]);
  const missing = p.diagram.parts.filter((x) => String(x.type).startsWith('u-') && !known.has(x.type)); if (missing.length) throw new Error('工程里用到的自做元件没通过检查：' + missing.map((x) => x.id).join('、'));
  saveProject(p); return p;
}
/** 导出的文件里带上工程用到的自做元件，换台设备导入也能打开 */
export const exportProject = (p: Project) => { const mine = customDefs(), used = [...new Set(p.diagram.parts.map((x) => x.type))].filter((t) => mine[t]); return JSON.stringify({ tabkit: 1, name: p.name, diagram: p.diagram, code: p.code, seconds: p.seconds, steps: p.steps, ...(p.wants?.length ? { wants: p.wants } : {}), ...(used.length ? { parts: used.map((t) => storedOf(mine[t])) } : {}) }, null, 2); };

export const boardOf = (d: Diagram): 'esp32-c3-devkitm-1' | 'arduino-uno' | null => (d.parts.some((p) => p.type.startsWith('esp32')) ? 'esp32-c3-devkitm-1' : d.parts.some((p) => p.type === 'arduino-uno') ? 'arduino-uno' : null);

/** 把工程包装成和一节课一样的结构，页面其余部分就不用分两套写 */
/** 自己定的「应该发生什么」。says：串口里出现过这段字；active：第 at 秒时这个元件在亮 / 在响（is = false 是没动）；screen：这块屏上有画面 */
export type Want = { kind: 'says'; text: string } | { kind: 'active'; part: string; at: number; is: boolean } | { kind: 'screen'; part: string };
export function cleanWants(list: unknown): Want[] {
  const out: Want[] = [], id = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,24}$/.test(v) ? v : null);
  for (const w of Array.isArray(list) ? list.slice(0, 12) : []) {
    if (w?.kind === 'says' && typeof w.text === 'string' && w.text.trim()) out.push({ kind: 'says', text: w.text.slice(0, 60) });
    else if (w?.kind === 'active' && id(w.part)) out.push({ kind: 'active', part: w.part, at: Math.max(0, Math.min(60, +w.at || 0)), is: w.is !== false });
    else if (w?.kind === 'screen' && id(w.part)) out.push({ kind: 'screen', part: w.part });
  }
  return out;
}
/** 自己定的检查 → 课程格式里的「承诺」和「每次通电要查的」 */
export function wantChecks(wants: Want[] = []) {
  const text = (w: Want) => (w.kind === 'says' ? `串口打印出「${w.text}」` : w.kind === 'screen' ? `${w.part} 屏上有画面` : `第 ${w.at} 秒时 ${w.part} ${w.is ? '在亮（在响）' : '没有动'}`);
  return { promises: wants.map((w, k) => ({ id: 'want' + k, text: { 'zh-CN': text(w) }, mine: k })), expect: wants.map((w, k) => ({ promise: 'want' + k, ...(w.kind === 'says' ? { says: w.text } : w.kind === 'screen' ? { screen: w.part, lit: [1, 8192] } : { active: w.part, at: w.at, is: w.is }) })) };
}
export function benchLesson(p: Project, mine: string[] = []) {
  const mineChecks = wantChecks(p.wants);
  const board = boardOf(p.diagram), esp = board?.startsWith('esp32');
  return {
    id: 'bench', bench: true, title: { 'zh-CN': p.name }, board, hints: [],
    box: [{ part: 'resistor', count: 99 }, { part: 'led-5mm', count: 99 }, { part: 'button-6mm', count: 99 }, { part: 'oled-ssd1306', count: 9 }, { part: 'aht20', count: 9 }, { part: 'pot-10k', count: 99 }, { part: 'ldr-gl5528', count: 99 }, { part: 'ntc-10k', count: 99 }, { part: 'buzzer-active', count: 99 }, { part: 'switch-slide', count: 99 }, { part: 'pir-am312', count: 99 }, { part: 'led-rgb', count: 99 }, { part: 'relay-5v', count: 9 }, { part: 'cap-electrolytic', count: 99 }, { part: 'cap-ceramic', count: 99 }, { part: 'npn-s8050', count: 99 }, { part: 'diode-1n4007', count: 99 }, { part: 'motor-130', count: 9 }, { part: 'servo-sg90', count: 9 }, { part: 'hcsr04', count: 9 }, { part: 'dht11', count: 9 }, { part: 'soil-sensor', count: 1 }, { part: 'water-pump', count: 1 }, ...mine.map((part) => ({ part, count: 99 })), { part: 'battery-3aa', count: 1 }, { part: 'battery-2aa', count: 1 }, { part: 'wifi-router', count: 1 }],
    start: board ? { code: esp ? { micropython: './main.py' } : { arduino: './sketch.ino' } } : {},
    promises: [...((p as any).real?.supply && board ? [{ id: 'supply', text: { 'zh-CN': '开发板的电源脚带得动（不超过 USB 的 500mA）' } }] : []), { id: 'safe', text: { 'zh-CN': '什么都不损坏' } }, ...(esp ? [{ id: 'alive', text: { 'zh-CN': '程序没有出错停下' } }] : []), ...mineChecks.promises],
    scenarios: [{ id: 'script', name: { 'zh-CN': `通电 ${p.seconds} 秒` }, run: p.seconds, steps: p.steps, real: (p as any).real ?? {}, expect: [...((p as any).real?.supply && board ? [{ promise: 'supply', supply: true }] : []), { promise: 'safe', damaged: [] }, ...(esp ? [{ promise: 'alive', damaged: [], running: true }] : []), ...mineChecks.expect] }],
  };
}

/** 把一个元件放到面包板上：点的那个孔是第一只脚，其余的脚按元件的形状落在哪些孔。放不了返回原因 */
export function footprint(def: PartDef, hole: string, perf = false): Record<string, string> | string {
  // perf：这个孔在洞洞板上（24 列 × a–r 共 18 行，行距处处一样，没有中间那道槽）
  const m = (perf ? /^(bb\d*):([a-r])(\d+)$/ : /^(bb\d*):([a-j])(\d+)$/).exec(hole); if (!m) return perf ? '点洞洞板上的一个孔' : '元件要插在中间的孔里（a–j 行）';
  const PR = 'abcdefghijklmnopqr';
  const [, bb, row, c] = m, col = +c, kind = def.model?.kind, at = (r: string, k: number) => `${bb}:${r}${col + k}`;
  const fits = (n: number) => col + n <= (perf ? 24 : 30);
  // 元件定义里写了每只脚在第几列（第一只脚算 0）：照着排
  const plugged = (def.pins ?? []).filter((p: any) => !p.terminal) as any[];              // 插在面包板上的脚；螺丝端子上的脚不占孔
  if (plugged.length && plugged.every((p: any) => typeof p.col === 'number')) { const span = Math.max(...plugged.map((p: any) => p.col)); const ROWS = perf ? PR : 'abcdefghij', side = (d: number) => { const i = ROWS.indexOf(row), j = i + d; return perf ? ROWS[j] ?? ROWS[i - d] : j >= 0 && j < 10 && Math.floor(j / 5) === Math.floor(i / 5) ? ROWS[j] : ROWS[i - d]; };
    return fits(span) ? Object.fromEntries(plugged.map((p: any) => [p.id, at(p.row ? side(p.row) : row, p.col)])) : `右边放不下（它要占 ${span + 1} 列），换个孔`; }
  if (kind === 'diode') return fits(1) ? { [def.model.a]: hole, [def.model.k]: at(row, 1) } : '右边放不下另一只脚，换个孔';
  if (kind === 'resistor') return fits(4) ? { [def.model.a]: hole, [def.model.b]: at(row, 4) } : '右边放不下另一只脚（要隔 4 个孔），换个孔';
  if (kind === 'switch' && perf) { const far = PR[PR.indexOf(row) + 3]; return !fits(2) ? '右边放不下，换个孔' : !far ? '后面放不下（按键前后两排脚隔 3 个孔），换靠前一点的孔' : { '1a': at(row, 0), '1b': at(far, 0), '2a': at(row, 2), '2b': at(far, 2) }; }      // 洞洞板没有槽：按键两排脚隔 3 个孔（7.62mm）
  if (kind === 'switch') return fits(2) ? { '1a': at('e', 0), '1b': at('f', 0), '2a': at('e', 2), '2b': at('f', 2) } : '右边放不下，换个孔';
  if (kind === 'i2c') { const pins = def.pins.map((p: any) => p.id as string); return fits(pins.length - 1) ? Object.fromEntries(pins.map((id: string, k: number) => [id, at(row, k)])) : '右边放不下这一排针，换个孔'; }
  return '这个元件不是插在面包板上的';
}
/** 放的时候给人看的一句话 */
export function placeHint(def: PartDef): string {
  const kind = def.model?.kind;
  const forward = def.shape === 'custom' && (def.visual.template?.type === 'board' || (def.visual.shapes ?? []).some((q: any) => q.at[2] > 5));
  if (forward) return `点一个孔放最左边那只脚（它的电路板朝你这边伸出来：插在 a 行最合适，导线接到同一列后面的孔）`;
  if (def.pins?.length && def.pins.filter((p: any) => !p.terminal).every((p: any) => typeof p.col === 'number')) return `点一个孔放最左边那只脚（${String(Object.values(def.pins[0].name)[0]).split('（')[0]}），它一共占 ${Math.max(...def.pins.filter((p: any) => !p.terminal).map((p: any) => p.col)) + 1} 列`;
  return kind === 'diode' ? '点一个孔放 LED 的长脚（短脚在右边一个孔）' : kind === 'resistor' ? '点一个孔放电阻的一只脚（另一只脚在右边第 4 个孔）' : kind === 'switch' ? '点一个孔：按键会跨在中间的槽上，占这一列和右边隔一列' : kind === 'i2c' ? `点一个孔放最左边那只脚（${def.pins[0].id}），其余 ${def.pins.length - 1} 只脚往右排；模块朝你这边平躺` : '点一个孔';
}
/** 给新元件起一个没用过的名字：r1、led2、btn1… */
export function freshId(d: Diagram, type: string): string {
  const base = ({ resistor: 'r', 'led-5mm': 'led', 'button-6mm': 'btn', 'oled-ssd1306': 'oled', aht20: 'sensor', 'battery-3aa': 'bat', 'wifi-router': 'router', 'keypad-4x4': 'kp', wire: 'w', 'pot-10k': 'pot', 'ldr-gl5528': 'ldr', 'ntc-10k': 'ntc', 'buzzer-active': 'bz', 'switch-slide': 'sw', 'pir-am312': 'pir', 'led-rgb': 'rgb', 'relay-5v': 'relay', 'cap-electrolytic': 'c', 'cap-ceramic': 'c', 'npn-s8050': 'q', 'diode-1n4007': 'd', 'motor-130': 'm', 'servo-sg90': 'servo', hcsr04: 'sonar', dht11: 'dht', 'soil-sensor': 'soil', 'water-pump': 'pump' } as Record<string, string>)[type] ?? type.replace(/[^a-z]/g, '').slice(0, 4);
  const used = new Set([...d.parts.map((p) => p.id), ...d.wires.map((w) => w.id)]);
  if ((type === 'battery-3aa' || type === 'wifi-router') && !used.has(base)) return base;
  for (let n = 1; ; n++) if (!used.has(base + n)) return base + n;
}
