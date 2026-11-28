// 自己的元件库：AI 做的元件存在这台设备的浏览器里。存的是「说明书」，每次读出来都重新过一遍校验。
import { checkSpec, checkReal, type Real } from '../../../packages/parts-sdk/src/custom.ts';
import type { PartDef } from '../../../packages/board/src/index.ts';

export type Stored = { id: string; spec: unknown; prompt?: string; model?: string; real?: unknown };
const KEY = 'tabkit.parts.v1';
const read = (): Stored[] => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(x) ? x : []; } catch { return []; } };
const okId = (id: unknown): id is string => typeof id === 'string' && /^u-[a-z0-9]{4,16}$/.test(id);

export function customDefs(): Record<string, PartDef> {
  const out: Record<string, PartDef> = {};
  for (const s of read()) { if (!okId(s.id)) continue; const r = checkSpec(s.spec, s.id, { prompt: s.prompt, model: s.model, real: s.real }); if (r.ok) out[s.id] = r.def; }
  return out;
}
export const storedOf = (def: PartDef): Stored => ({ id: def.id, spec: def.ai.spec, prompt: def.ai.prompt, model: def.ai.model, real: def.ai.real });
/** 放进库里（同一个 id 就换掉）。存不进去返回 false */
export function addCustom(def: PartDef): boolean { try { localStorage.setItem(KEY, JSON.stringify([...read().filter((s) => s.id !== def.id), storedOf(def)])); return true; } catch { return false; } }
export function removeCustom(id: string) { try { localStorage.setItem(KEY, JSON.stringify(read().filter((s) => s.id !== id))); } catch { /* 存储用不了 */ } }
/** 记下这个元件在现实里有没有（人填的）。返回清洗过的结果；填得不全会退回「没核实」 */
export function setReal(def: PartDef, real: unknown): Real { def.ai.real = checkReal(real); addCustom(def); return def.ai.real; }
/** 导入工程时带进来的元件：校验过、库里没有的才收下。返回收下了几个、拒了几个 */
export function adopt(list: unknown): { added: number; refused: number } {
  let added = 0, refused = 0; const have = new Set(read().map((s) => s.id));
  for (const s of Array.isArray(list) ? list.slice(0, 30) : []) {
    const r = okId(s?.id) ? checkSpec(s.spec, s.id, { prompt: s.prompt, model: s.model, real: s.real }) : null;
    if (!r?.ok) { refused++; continue; } if (!have.has(s.id)) { addCustom(r.def); added++; }
  }
  return { added, refused };
}
