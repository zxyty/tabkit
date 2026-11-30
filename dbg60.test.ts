import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { runScenario, applyOps } from './packages/lessons-sdk/src/index.ts';
import { compile } from './apps/server/arduino.mjs';
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const defs = Object.fromEntries(readdirSync(new URL('parts/', import.meta.url)).map((d) => [d, JSON.parse(read(`parts/${d}/part.json`))]));
test('dbg', async () => {
  const lesson = JSON.parse(read('lessons/60-button-pullup/lesson.json')); let d = JSON.parse(read('lessons/60-button-pullup/start.json')); const code = read('lessons/60-button-pullup/sketch.ino');
  for (const h of lesson.hints) if (h.fix?.ops) d = applyOps(d, h.fix.ops);
  const c = await compile(code); const r: any = await runScenario({ lesson, scenario: lesson.scenarios[0], diagram: d, defs, firmware: { hex: c.hex, source: code, file: 'sketch.ino' } });
  console.log(JSON.stringify(r.events.filter((e: any) => ['input', 'floating', 'pin', 'press', 'damage'].includes(e.kind)).slice(0, 25)));
  console.log(JSON.stringify(r.events.filter((e: any) => e.kind === 'reading').slice(0, 1)).slice(0, 600));
});
