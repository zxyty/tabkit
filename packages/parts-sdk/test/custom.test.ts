// 自做元件的校验和自检；以及生成流程（用假模型，不联网）：通不过就带着错误重来，做不了就如实说。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSpec } from '../src/custom.ts';
import { selftest } from '../src/selftest.ts';

const reed = () => ({
  name: '干簧管', summary: '磁铁靠近就接通', docs: '玻璃管里两片簧片，磁铁靠近时吸到一起。两只脚不分正负。',
  pins: [{ id: '1', name: '一端', col: 0 }, { id: '2', name: '另一端', col: 5 }],
  behaviour: { kind: 'resistor', a: '1', b: '2', control: { key: 'magnet', label: '磁铁', options: [[0, '拿开'], [1, '靠近']], default: 0 }, points: [[0, 1e9], [1, 1]] },
  visual: { leg_top: 3, shapes: [{ type: 'cylinder', at: [0, 3.5, 0], r: 1.1, h: 10, axis: 'x', color: '#bfe3ea', glossy: true }] }, uncertain: ['接通电阻按 1Ω 写的'],
});
const fan = () => ({ name: '小风扇', summary: '', docs: '通电就转', pins: [{ id: 'P', name: '正', col: 0 }, { id: 'N', name: '负', col: 1 }], behaviour: { kind: 'load', a: 'P', b: 'N', ohms: 33, on_volts: 3, says: '在转' }, visual: { shapes: [{ type: 'box', at: [0, 6, 0], size: [20, 7, 20], color: '#111111' }] } });

test('通得过的说明书变成元件定义；自检把读数算出来', () => {
  const r = checkSpec(reed(), 'u-test', { prompt: '干簧管' }); assert.equal(r.ok, true, JSON.stringify(r));
  const def = (r as any).def; assert.equal(def.shape, 'custom'); assert.equal(def.model.kind, 'resistor'); assert.deepEqual(def.ai.uncertain, ['接通电阻按 1Ω 写的']);
  const rep = selftest(def); assert.equal(rep.rows.length, 2); assert.match(rep.rows[0].reads, /1000MΩ|1GΩ|1000000kΩ|阻值/); console.log('   ' + rep.rows.map((x) => `${x.when} → ${x.reads}`).join('；'));
  const f = checkSpec(fan(), 'u-fan'); assert.equal(f.ok, true);
  const fr = selftest((f as any).def); assert.ok(fr.warnings.some((w) => /20mA/.test(w)), JSON.stringify(fr.warnings)); assert.match(fr.rows[1].reads, /在转/); assert.match(fr.rows[2].reads, /没动/);
  console.log('   风扇：' + fr.rows.map((x) => `${x.when} → ${x.reads}`).join('；') + '\n   提醒：' + fr.warnings.join('；'));
});

test('不合格的一条条说出来；多余的字段和危险内容进不了元件定义', () => {
  const bad: any = reed(); bad.pins[1].col = 0; bad.behaviour.a = 'X'; bad.visual.shapes = [{ type: 'mesh', at: [0, 0, 0] }, { type: 'box', at: [0, 999, 0], size: [1, 1, 1], color: 'red' }]; bad.docs = '';
  const r = checkSpec(bad, 'u-bad') as any; assert.equal(r.ok, false);
  for (const want of [/同一列/, /behaviour\.a/, /type 只能是/, /at y/, /#rrggbb/, /docs/]) assert.ok(r.errors.some((e: string) => want.test(e)), `没报 ${want}：${r.errors.join(' | ')}`);
  const evil: any = reed(); evil.name = '<img src=x onerror=alert(1)>'; evil.script = 'fetch("x")'; evil.mcu = { core: 'avr' }; evil.ratings = { v_max: { value: 1 } }; evil.visual.shapes[0].onClick = 'x';
  const e = checkSpec(evil, 'u-evil') as any; assert.equal(e.ok, true);
  assert.ok(!/[<>]/.test(e.def.name['zh-CN'])); assert.equal(e.def.mcu, undefined); assert.equal(e.def.ratings, undefined); assert.equal(e.def.visual.shapes[0].onClick, undefined); assert.equal((e.def as any).script, undefined);
  assert.equal(checkSpec({ ...reed(), behaviour: { kind: 'ultrasonic' } }, 'u-x').ok, false);
  for (const junk of [null, [], 'x', 3]) assert.equal(checkSpec(junk, 'u-j').ok, false);
});

test('生成流程：第一版不合格就带着错误让模型改；做不了就如实返回', async () => {
  const { generatePart } = await import('../../../apps/server/partgen.mjs');
  const replies = ['这是结果：{', JSON.stringify({ ...reed(), pins: [{ id: '1', name: 'a', col: 0 }] }), '```json\n' + JSON.stringify(reed()) + '\n```'], seen: any[] = [];
  const llm = { invoke: async (m: any[]) => { seen.push(m.at(-1).content); return { content: replies.shift() }; } };
  const r: any = await generatePart(llm, { description: '干簧管' }, 'fake');
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.rounds, 3); assert.match(seen[1], /JSON/); assert.match(seen[2], /2 到 8 只脚/);
  const no: any = await generatePart({ invoke: async () => ({ content: '{"cannot":"超声波要微秒级时序，仿真做不了"}' }) }, { description: '超声波测距' });
  assert.equal(no.ok, false); assert.match(no.cannot, /时序/);
});

test('外形模板：挑一种、填尺寸；不认识的模板、放不下的板子、挨得太近的卧式管都会报；多余字段进不来', async () => {
  const { checkReal } = await import('../src/custom.ts');
  const soil = (template: any) => ({ name: '土壤湿度模块', summary: '', docs: '探针插进土里，越湿输出电压越低。', pins: [{ id: 'VCC', name: '电源', col: 0 }, { id: 'GND', name: '地', col: 1 }, { id: 'AO', name: '输出', col: 2 }],
    behaviour: { kind: 'sensor', vcc: 'VCC', out: 'AO', gnd: 'GND', control: { key: 'wet', label: '湿度', unit: '%', min: 0, max: 100, step: 1, default: 30 }, points: [[0, 0.95], [100, 0.05]] }, visual: { template }, search: '土壤湿度传感器模块 <b>' });
  const ok = checkSpec(soil({ type: 'board', size: [16, 20], color: '#1a1a1d', label: 'SOIL', probe: 30, evil: 'x', on: [{ kind: 'chip', at: [0, 9], size: [5, 4], mark: 'LM393', onload: 'x' }, { kind: 'led', at: [-5, 5], color: '#ff3b30', lights: 'power' }] }), 'u-soil') as any;
  assert.equal(ok.ok, true, JSON.stringify(ok)); const t = ok.def.visual.template;
  assert.equal(t.type, 'board'); assert.equal(t.probe, 30); assert.equal(t.evil, undefined); assert.equal(t.on[0].onload, undefined); assert.equal(t.on[1].lights, 'power'); assert.deepEqual(ok.def.visual.shapes, []);
  assert.ok(!/[<>]/.test(ok.def.ai.search)); assert.equal(ok.def.ai.real.status, 'unverified');
  const errs = (template: any, spec = soil(template)) => (checkSpec(spec, 'u-x') as any).errors ?? [];
  assert.ok(errs({ type: 'pcb' }).some((e: string) => /template\.type 只能是/.test(e)));
  assert.ok(errs({ type: 'board', size: [6, 20], on: [] }).some((e: string) => /放不下这排引脚/.test(e)));
  assert.ok(errs({ type: 'board', size: [16, 20], on: [{ kind: 'laser', at: [0, 5] }, { kind: 'chip', at: [30, 5] }] }).filter((e: string) => /kind 只能是|要在板子上/.test(e)).length === 2);
  assert.ok(errs({ type: 'can', r: 5, h: 8 }).some((e: string) => /只适合两只脚/.test(e)));
  const reedSpec = (cols: number) => ({ name: '干簧管', summary: '', docs: '磁铁靠近就接通', pins: [{ id: '1', name: 'a', col: 0 }, { id: '2', name: 'b', col: cols }], behaviour: { kind: 'resistor', a: '1', b: '2', control: { key: 'magnet', label: '磁铁', options: [[0, '拿开'], [1, '靠近']] }, points: [[0, 1e9], [1, 1]] }, visual: { template: { type: 'axial', len: 13, r: 1.2, body: 'glass', color: '#bfe3ea', reeds: true } } });
  assert.ok(((checkSpec(reedSpec(3), 'u-r') as any).errors ?? []).some((e: string) => /至少要隔 7 列/.test(e)));
  assert.equal(checkSpec(reedSpec(7), 'u-r').ok, true);
  assert.ok(((checkSpec({ ...reedSpec(7), visual: {} }, 'u-r') as any).errors ?? []).some((e: string) => /template（优先）或者至少一个 shapes/.test(e)));
  // 实物情况只有人能填：没写型号不算有现成货；链接只收 http(s)
  assert.equal(checkReal({ status: 'available' }).status, 'unverified');
  assert.deepEqual(checkReal({ status: 'available', model: ' YL-69 ', link: 'javascript:alert(1)', bom: '' }), { status: 'available', model: 'YL-69', link: '', bom: '' });
  assert.equal(checkReal({ status: 'available', model: 'x', link: 'https://example.org/a b' }).link, '');
  assert.equal(checkReal({ status: 'diy', bom: 'LM393 + 光敏电阻' }).status, 'diy'); assert.equal(checkReal({ status: 'hacked' }).status, 'unverified');
  const kept = checkSpec(reedSpec(7), 'u-r', { real: { status: 'sim' } }) as any; assert.equal(kept.def.ai.real.status, 'sim');
});
