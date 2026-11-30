// 项目「手机上开关一盏灯」三关：板子自己当网页服务器，热点上的一部手机来连它。
// 每一关测：开局错在该错的地方；做完的程序过关；一种「看着像修好了其实没有」的改法过不了；做完的程序放回前面的情景里仍然对。
// 板子上跑的是真的 ROM 和官方 MicroPython 固件；没有这两个文件就跳过。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runScenario } from '../src/index.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const fwDir = new URL('out/esp32c3/', ROOT), have = existsSync(new URL('micropython.bin', fwDir)) && existsSync(new URL('esp32c3_rev3_rom.elf', fwDir));
const skip = !have && '没有固件和 ROM：先跑 tools/get-esp32c3.sh';
const defs = Object.fromEntries(readdirSync(new URL('parts/', ROOT)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
const DIRS = ['39-switch-path', '40-switch-button', '41-switch-offline'];
const load = (dir: string) => ({ lesson: JSON.parse(read(`lessons/${dir}/lesson.json`)), start: JSON.parse(read(`lessons/${dir}/start.json`)), code: read(`lessons/${dir}/main.py`), solution: read(`lessons/${dir}/solution.py`), wrong: read(`lessons/${dir}/wrong.py`) });
const fw = have ? { rom: readFileSync(new URL('esp32c3_rev3_rom.elf', fwDir)), flash: readFileSync(new URL('micropython.bin', fwDir)) } : null;
const run = (L: any, source: string, scenario = L.lesson.scenarios[0]) => runScenario({ lesson: L.lesson, scenario, diagram: L.start, defs, firmware: { ...fw!, code: source, source, file: 'main.py' } });
const why = (r: any) => r.checks.map((c: any) => `${c.promise}:${c.pass ? '过' : '没过'} ${c.detail}`).join(' | ');
const passed = (r: any, id: string) => r.checks.filter((c: any) => c.promise === id).every((c: any) => c.pass);

test('开关三关：电路都一样；头一条提示只讲方向，最后一条带「帮我改」，照着改完正好是答案；下一关从上一关做完的程序开始', { skip }, () => {
  const all = DIRS.map(load), body = (s: string) => s.split('\n').slice(1).join('\n');
  for (const L of all) { assert.deepEqual(L.start, all[0].start); assert.ok(!L.lesson.hints[0].fix); let code = L.code; for (const h of L.lesson.hints) for (const c of h.fix?.code ?? []) { assert.equal(code.split(c.find).length, 2, '程序里应该正好有一处：' + c.find); code = code.replace(c.find, () => c.replace); } assert.equal(code, L.solution); }
  assert.equal(body(all[2].code), body(all[1].solution));
});

test('第 1 关：在整段请求里找 on，手机只是看一眼状态灯就亮了；只看第一行里的页面就对了；把先后顺序对调也不行', { skip }, () => {
  const L = load(DIRS[0]), a = run(L, L.code); assert.equal(passed(a, 'look'), false, why(a));
  const b = run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = run(L, L.wrong); assert.equal(c.pass, false, '对调顺序不算修好：' + why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('第 2 关：一直等手机来连，墙上的开关没人管；给等待设 0.05 秒的期限就都灵了；期限设成 3 秒开关还是迟钝', { skip }, () => {
  const L = load(DIRS[1]), a = run(L, L.code); assert.equal(passed(a, 'button'), false, why(a));
  const b = run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = run(L, L.wrong); assert.equal(passed(c, 'button'), false, '3 秒的期限太长：' + why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b));
});

test('第 3 关：路由器没开时卡在等连网，开关失灵；不等网、连上了再开网页服务就对了；改成最多等 3 秒的话，开头那 3 秒开关还是失灵', { skip }, () => {
  const L = load(DIRS[2]), a = run(L, L.code); assert.equal(passed(a, 'nonet'), false, why(a));
  const b = run(L, L.solution); assert.equal(b.pass, true, why(b));
  const c = run(L, L.wrong); assert.equal(c.pass, false, '等 3 秒就放弃：' + why(c));
  console.log('   开局：' + why(a) + '\n   修好：' + why(b) + '\n   等 3 秒就放弃：' + why(c));
});

test('最后一关做完的程序放回前两关的情景里仍然对', { skip }, () => {
  const all = DIRS.map(load);
  for (const early of [0, 1]) { const r = run(all[early], all[2].solution); assert.equal(r.pass, true, `在第 ${early + 1} 关的情景里：` + why(r)); }
});
