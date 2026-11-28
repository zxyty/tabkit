// 逐课实测 AI 老师（需要页面服务和 apps/server/agent.mjs 都在跑，会真的调用模型接口）：
//   node tools/ai-lessons.mjs [00 03 …]
// 每课：先问一个这课的典型问题 → 说「帮我改好」→ 它给出改动就点确认 → 重新通电看过没过。
// 回答原文记在 out/ai/<课号>.json，要人看过才算数：这里只能自动判断「改完能不能过关」。
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const QUESTIONS = {
  '00': '灯为什么不亮？', '01': 'LED 为什么会烧？', '02': '没人按，灯为什么自己在变？', '03': '屏幕为什么不亮？',
  '04': '为什么扫得到却连不上？', '05': '为什么灯不亮？', '06': '密码明明差不多，为什么连不上？', '07': '为什么温度变了，上报的数没变？',
};
const lessons = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(QUESTIONS);
mkdirSync('out/ai', { recursive: true });
const ask = (text) => `
  const done = { v: false }, p = tk.ai.ask(${JSON.stringify(text)}).finally(() => { done.v = true; });
  const cards = []; const t0 = Date.now();
  while (!done.v && Date.now() - t0 < 150000) {
    const c = document.querySelector('.propose:not(.yes):not(.no)');
    if (c) { cards.push(c.textContent); c.querySelector('button.primary')?.click(); }
    await new Promise((r) => setTimeout(r, 600));
  }
  return { seconds: Math.round((Date.now() - t0) / 1000), finished: done.v, cards, tools: [...document.querySelectorAll('.steps .tool')].map((e) => e.textContent), answer: [...document.querySelectorAll('.msg.ai')].at(-1)?.textContent ?? '' };`;
for (const n of lessons) {
  const steps = [
    { name: 'wait', js: 'for (let i = 0; i < 40 && !tk.ai.available; i++) await new Promise((r) => setTimeout(r, 500)); return { available: tk.ai.available };', shot: false, wait: 100 },
    { name: 'why', js: 'await tk.start(); tk.setRight("ai"); ' + ask(QUESTIONS[n]), wait: 800 },
    { name: 'fix', js: 'if (tk.demo) tk.exitDemo(); tk.setRight("ai"); ' + ask('明白了，帮我改好'), wait: 800 },
    { name: 'after', js: 'if (tk.demo) tk.exitDemo(); await tk.start(); return { pass: tk.run.pass, checks: tk.run.checks.map((c) => c.detail) };', wait: 800 },
  ];
  const file = `out/ai/${n}.steps.json`; writeFileSync(file, JSON.stringify(steps));
  let log = '';
  try { log = execFileSync('node', ['tools/shot.mjs', `http://127.0.0.1:5311/?lesson=${n}&noguide=1`, `out/ai/${n}`, '--steps', file], { encoding: 'utf8', timeout: 420000, env: process.env, maxBuffer: 1 << 24 }); }
  catch (e) { log = String(e.stdout ?? '') + '\n' + e.message; }
  const got = {}; for (const line of log.split('\n')) { const m = /^(\w+) → (.*)$/.exec(line); if (m) { try { got[m[1]] = JSON.parse(m[2]); } catch { got[m[1]] = m[2]; } } }
  writeFileSync(`out/ai/${n}.json`, JSON.stringify(got, null, 2));
  console.log(`== 第 ${n} 课  问「${QUESTIONS[n]}」  ${got.why?.seconds ?? '?'}s / 改 ${got.fix?.seconds ?? '?'}s  改动卡片 ${((got.why?.cards?.length ?? 0) + (got.fix?.cards?.length ?? 0))} 张  改完过关：${got.after?.pass}`);
  console.log('  答：' + String(got.why?.answer ?? log.slice(-300)).replace(/\s+/g, ' ').slice(0, 520));
  console.log('  改：' + ((got.why?.cards ?? []).concat(got.fix?.cards ?? []).join(' || ').replace(/\s+/g, ' ').slice(0, 260) || '（没提改动）'));
  console.log('  结果：' + (got.after?.checks ?? []).join('；').slice(0, 200));
}
