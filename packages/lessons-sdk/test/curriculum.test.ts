// 课程表：每一课都排进去一次，前置课排在前面，课文里不写死课号
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../../../lessons/', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const cur = JSON.parse(read('curriculum.json'));
const dirs = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
const order: string[] = cur.stages.flatMap((s: any) => s.lessons);

test('每一课在课程表里正好出现一次', () => {
  assert.deepEqual([...order].sort(), dirs);
});

test('项目阶段里是同一个项目按关数排好的课，普通阶段里没有项目课', () => {
  for (const s of cur.stages) {
    const P = s.lessons.map((d: string) => JSON.parse(read(d + '/lesson.json')).project);
    if (s.project) assert.deepEqual(P.map((p: any) => [p?.name, p?.stage]), s.lessons.map((_: string, i: number) => [s.project, i + 1]), s.title);
    else assert.ok(P.every((p: any) => !p), s.title + ' 里混进了项目课');
  }
});

test('前置课都排在前面', () => {
  for (const [dir, needs] of Object.entries(cur.after as Record<string, string[]>)) for (const n of needs) {
    assert.ok(order.includes(dir) && order.includes(n), dir + ' / ' + n);
    assert.ok(order.indexOf(n) < order.indexOf(dir), dir + ' 要排在 ' + n + ' 后面');
  }
});

test('课文里不写死课号；说「上一课」的地方，上一课确实是它指的那一课', () => {
  const previous: Record<string, string> = { '05-esp32-http': '04-esp32-wifi' };     // 哪一课提到「上一课」、指的是哪一课
  for (const dir of dirs) {
    const text = read(dir + '/lesson.json');
    assert.ok(!('no' in JSON.parse(text)), dir + ' 不要自己写课号');
    assert.equal(text.match(/第 ?\d+ ?课/)?.[0], undefined, dir + ' 里写死了课号');
    if (/上一课|下一课/.test(text)) assert.equal(order[order.indexOf(dir) - 1], previous[dir], dir + ' 提到了上一课');
  }
});
