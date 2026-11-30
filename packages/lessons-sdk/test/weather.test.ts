// 项目「桌面气象站」五关。每一关测：开局错在该错的地方；照提示改完（最后一关用做完的程序）过关；
// 一种「看着像修好了其实没有」的改法过不了；后面做完的程序放回前面的情景里仍然对。
// 板子上跑的是真的 ROM 和官方 MicroPython 固件；没有这两个文件就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const DIRS = ['34-weather-bus', '35-weather-screen', '36-weather-pace', '37-weather-alert', '38-weather-offline'];
const load = (dir: string) => { const lesson = JSON.parse(read(`lessons/${dir}/lesson.json`)); return { lesson, start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/main.py`), solution: read(`lessons/${dir}/solution.py`), files: Object.fromEntries(Object.entries(lesson.start.files as Record<string, string>).map(([name, p]) => [name, read(`lessons/${dir}/${p.replace('./', '')}`)])) }; };
const fw = have ? { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)) } : null;
const run = (L: any, source: string, scenario = L.lesson.scenarios[0]) => runScenario({ lesson: L.lesson, scenario, diagram: L.start, defs, firmware: { ...fw!, code: source, source, file: 'main.py', files: L.files } });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);
const hinted = (L: any) => { let code = L.code; for (const h of L.lesson.hints) for (const c of h.fix?.code ?? []) { assert.ok(code.includes(c.find), '程序里找不到提示要改的那一段'); code = code.replace(c.find, c.replace); } return code; };
const lit = (r: any) => (r.events.filter((e: any) => e.kind === 'screen') as any[]).at(-1)?.lit;

test('气象站五关：电路都一样；提示改出来的就是做完的样子；最后一关头两条只讲方向', { skip }, () => {
  const all = DIRS.map(load);
  for (const L of all) assert.deepEqual(L.start, all[0].start);
  for (const L of all) assert.equal(hinted(L), L.solution);
  assert.ok(all[4].lesson.hints.slice(0, 2).every((h: any) => !h.fix), '第 5 关头两条不该有帮我改'); assert.equal(all[4].code.split('\n').slice(1).join('\n'), all[3].solution.split('\n').slice(1).join('\n'), '第 5 关从第 4 关做完的程序开始');
});

test('第 1 关：总线建了两次、第二次引脚写反，两个器件都用不了；只建一次就都找到了', { skip }, () => {
  const L = load(DIRS[0]), a = run(L, L.code); assert.equal(passed(a, 'bus'), false, why(a)); assert.equal(passed(a, 'shows'), false, why(a));
  const b = run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b) + '  屏上亮着 ' + lit(b) + ' 个点');
});

test('第 2 关：不清屏，新旧数字叠在一起；先清再画就干净了；只清不 show 的话屏根本不变', { skip }, () => {
  const L = load(DIRS[1]), a = run(L, L.code), b = run(L, hinted(L));
  console.log(`   叠着的时候亮 ${lit(a)} 个点，干净的时候亮 ${lit(b)} 个点`);
  assert.equal(passed(a, 'clean'), false, why(a)); assert.equal(passed(a, 'value'), true, why(a)); assert.equal(b.pass, true, why(b));
});

test('第 3 关：睡 5 秒的循环里屏也 5 秒才动；分开计时以后屏 1.5 秒内跟上，上报的条数不变', { skip }, () => {
  const L = load(DIRS[2]), a = run(L, L.code); assert.equal(passed(a, 'fresh'), false, why(a)); assert.equal(passed(a, 'report'), true, why(a));
  const b = run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  // 把睡的时间改成 1 秒：屏跟上了，可上报变成每秒一条
  const c = run(L, L.code.replace('time.sleep(5)', 'time.sleep(1)')); assert.equal(passed(c, 'report'), false, '每秒报一次太勤：' + why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('第 4 关：一个门限，温度在 30℃ 上下晃时红灯闪个不停；两个门限以后只亮一次，凉下来才灭', { skip }, () => {
  const L = load(DIRS[3]), a = run(L, L.code); assert.equal(passed(a, 'once'), false, why(a));
  const b = run(L, hinted(L)); assert.equal(b.pass, true, why(b));
  // 把门限抬到 31：不闪了，可是 30.4℃ 也不亮
  const c = run(L, L.code.replace('hot = temp >= 30', 'hot = temp >= 31')); assert.equal(c.pass, false, '抬高门限不算修好：' + why(c));
  console.log('   开局：' + a.checks[0].detail + '；修好：' + b.checks[0].detail);
});

test('第 5 关：路由器一断电，不设期限的上报把整个程序卡住；设了期限以后屏和红灯照常', { skip }, () => {
  const L = load(DIRS[4]), a = run(L, L.code); assert.equal(passed(a, 'before'), true, why(a)); assert.equal(passed(a, 'fresh'), false, why(a)); assert.equal(passed(a, 'lamp'), false, why(a));
  const b = run(L, L.solution); assert.equal(b.pass, true, why(b));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('做完的程序放回前面几关的情景里仍然对', { skip }, () => {
  const all = DIRS.map(load);
  for (const [late, early] of [[4, 0], [4, 1], [4, 2], [4, 3], [2, 1], [3, 2]]) { const r = run(all[early], all[late].solution); assert.equal(r.pass, true, `第 ${late + 1} 关做完的程序在第 ${early + 1} 关的情景里：` + why(r)); }
});
