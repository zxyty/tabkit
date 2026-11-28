// 真的调用模型做一批元件（要页面服务和 apps/server/agent.mjs 在跑）：
//   node tools/ai-parts.mjs ["想要的元件" …]
// 每个的说明书和自检读数记在 out/aiparts/；预览截图也在那里。好不好要人看过才算数。
import { writeFileSync, mkdirSync } from 'node:fs';
const wants = process.argv.slice(2).length ? process.argv.slice(2) : ['干簧管，磁铁靠近就接通', '土壤湿度传感器模块，三脚，输出模拟电压', '5V 小风扇', '震动传感器模块，震动时输出高电平', 'HC-SR04 超声波测距模块'];
const base = process.env.AGENT ?? 'http://127.0.0.1:5312'; mkdirSync('out/aiparts', { recursive: true });
for (const [k, description] of wants.entries()) {
  const t0 = Date.now(), res = await fetch(`${base}/agent/part?sid=cli-part-${k}${t0}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ description }) });
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l)), r = lines.at(-1);
  writeFileSync(`out/aiparts/${k}.json`, JSON.stringify(r, null, 2));
  console.log(`== ${description}  （${((Date.now() - t0) / 1000).toFixed(0)}s）`);
  if (r.type === 'error') console.log('  出错：' + r.text);
  else if (!r.ok) console.log('  ' + (r.cannot ? '说做不了：' + r.cannot : '没通过检查：' + r.errors.join('；')));
  else {
    const d = r.def; console.log(`  ${d.name['zh-CN']}｜行为 ${d.ai.behaviour}｜脚 ${d.pins.map((p) => p.id + '@' + p.col).join(' ')}｜形状 ${d.visual.shapes.length} 个｜改了 ${r.rounds - 1} 次`);
    for (const x of r.report.rows) console.log('    ' + x.when + ' → ' + x.reads);
    for (const w of r.report.warnings) console.log('    提醒：' + w);
    for (const u of d.ai.uncertain) console.log('    待核对：' + u);
  }
}
