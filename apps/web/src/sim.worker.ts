// 情景在后台线程里一口气跑完（10 秒仿真大约 1–2 秒），页面拿到整段记录后按时间回放。
import { runScenario } from '../../../packages/lessons-sdk/src/index.ts';

self.onmessage = ({ data }) => {
  try { (self as any).postMessage({ id: data.id, run: runScenario(data.job) }); }
  catch (e: any) { (self as any).postMessage({ id: data.id, error: String(e?.message ?? e) }); }
};
