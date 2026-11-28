import { readFileSync, readdirSync } from 'node:fs';
import { applyOps } from '../packages/lessons-sdk/src/index.ts';
import { buildNetlist } from '../packages/board/src/index.ts';
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const defs = Object.fromEntries(readdirSync('parts').map((d) => [d, read(`parts/${d}/part.json`)]));
const L = read('lessons/15-motor/lesson.json'); let d = read('lessons/15-motor/start.json'); d = applyOps(d, L.hints[1].fix.ops);
const n = buildNetlist(d, defs); for (const t of ['uno:D9', 'q1:B', 'q1:C', 'q1:E', 'bat:POS', 'bat:NEG', 'uno:GND', 'm1:POS', 'm1:NEG']) console.log(t, n.netOf(t));
console.log(n.comps.filter((c) => ['rb', 'q1', 'm1', 'bat'].includes(c.id) || c.id === 'uno:D9').map((c) => c.id + ' ' + [c.a, c.b, c.c, c.e, c.node, c.k].filter((x) => x !== undefined).join(',')).join(' | '));
