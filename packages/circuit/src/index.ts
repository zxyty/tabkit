// 实时电路求解器（逐步推进，每一步解一次工作点）。
// 节点分析：每个电压源都带串联内阻，所以只有节点电压是未知数；二极管 / LED / 三极管用牛顿迭代线性化。
// 随时间变的元件：电容（后向欧拉：这一步里等效成一个电导并联一个电流源，记着上一步的电压）、直流电机（记着转速，转速决定反电动势；
// 有电感时还记着线圈里的电流）。有电感时，开关瞬间和 PWM 周期里的变化比 1 毫秒快得多，那一步会切成从 1 微秒起、越来越长的小段来算。
// 元件按额定值累积损伤，坏了以后按真实失效方式改变电气行为（开路 / 短路 / 变暗）。
// 所有量用国际单位：伏、安、欧、秒。节点 '0' 是地。

export type Rating = { value: number; unit?: string };
export type DamageRule = {
  over: string;                 // 额定值名：if_* 看正向电流，vr_* 看反向电压，i_* 看流出电流，p_* 看功率
  times?: number;               // 超过额定值的多少倍才算（默认 1）
  after: number;                // 持续多少秒后损坏
  becomes: 'open' | 'short' | 'dim' | 'stuck';
  explain?: string;             // 带 {i} {v} {limit} 占位的说明
};
type Base = { id: string; ratings?: Record<string, Rating>; damage?: DamageRule[]; label?: string };
export type Resistor = Base & { kind: 'resistor'; a: string; b: string; ohms: number };
export type VSource = Base & { kind: 'vsource'; a: string; b: string; volts: number; rs?: number };
export type Diode = Base & { kind: 'diode'; a: string; k: string; vf: number; ifRef?: number; n?: number; rs?: number };
/** 单片机引脚：输出时是带内阻的电压源，输入 / 高阻时只有极小的漏电 */
export type Pin = Base & { kind: 'pin'; node: string; gnd?: string; mode: 'out' | 'in'; level: 0 | 1; vhigh: number; rout: number; pull?: 'up' | 'down' | null; pullOhms?: number;
  /** PWM 输出的占空比 0–1（没有就是普通的高 / 低电平） */
  duty?: number;
  /** PWM 频率（赫兹）。只有电路里有电感时才用得到：要知道关断那一段到底有多长 */
  freq?: number };
/** 电容：两端电压不能突变，充放电要时间。vmax / vr 额定值在 ratings 里 */
export type Capacitor = Base & { kind: 'capacitor'; a: string; b: string; farads: number };
/** 有刷直流电机：电枢电阻串一个和转速成正比的反电动势。kv 是「每弧度每秒多少伏」（也等于每安多少牛·米），j 是转动惯量，drag 是和转速成正比的阻力，friction 是静摩擦力矩。l 是电枢电感（亨利，不给就是 0）：线圈里的电流不能突变 */
export type Motor = Base & { kind: 'motor'; a: string; b: string; ohms: number; kv: number; j: number; drag: number; friction?: number; l?: number };
/** NPN 三极管（Ebers–Moll 传输模型）：基极流进一点电流，集电极到发射极就能流过 beta 倍；集电极电压掉到底就饱和 */
export type Npn = Base & { kind: 'npn'; c: string; b: string; e: string; beta: number; is?: number;
  /** 集电极到发射极扛得住的电压：超过它就被击穿导通（线圈断电时的反冲电压会把它顶到这里） */
  bv?: number };
export type Comp = Resistor | VSource | Diode | Pin | Capacitor | Motor | Npn;

export type State = 'ok' | 'open' | 'short' | 'dim' | 'stuck';
export type DamageEvent = { t: number; id: string; becomes: State; rule: DamageRule; value: number; limit: number; text: string };
export type Solution = { v: Record<string, number>; i: Record<string, number>; converged: boolean; iterations: number;
  /** 有 PWM 时：v 和 i 是一个周期里的平均值，ipeak 是周期里的最大电流（没有 PWM 时不给） */
  ipeak?: Record<string, number>;
  /** 这一步里各三极管集电极对发射极出现过的最高电压（只在电路里有电感时给） */
  vpeak?: Record<string, number> };

const VT = 0.025852, GMIN = 1e-12, R_SHORT = 0.05, R_LEAK = 1e9;
/** 三极管击穿：超过 bv 以后电流指数上升（超过约 1V 就能流过 1A） */
const BV_SCALE = 0.15, BV_IS = 1e-3;

/** 牛顿迭代里给 PN 结电压限幅（SPICE 的 pnjlim）：指数曲线太陡，一步走太远会爆掉。v 是这一步算出来的，v0 是上一步用的 */
function limitJunction(v: number, v0: number, nvt: number, vcrit: number): number {
  if (!(v > vcrit && Math.abs(v - v0) > 2 * nvt)) return v;
  if (v0 > 0) { const arg = 1 + (v - v0) / nvt; return arg > 0 ? v0 + nvt * Math.log(arg) : vcrit; }      // 往下掉得太多时 arg 会小于 0：不能取对数
  return nvt * Math.log(v / nvt);
}

/** 高斯消元（带部分主元），就地解 A x = b */
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-300) continue;
    if (p !== c) { [A[p], A[c]] = [A[c], A[p]]; [b[p], b[c]] = [b[c], b[p]]; }
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c]; if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = b[r]; for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k]; x[r] = Math.abs(A[r][r]) < 1e-300 ? 0 : s / A[r][r]; }
  return x;
}

export class Circuit {
  comps: Comp[];
  state: Record<string, State> = {};
  t = 0;
  events: DamageEvent[] = [];
  private stress: Record<string, number> = {};     // `${id}:${ruleIndex}` → 已经持续超限的秒数
  private last: Solution | null = null;
  private guess: Record<string, number> = {};      // 二极管结电压的上一次解，作为牛顿迭代初值
  /** 每一步多长（秒）。电容的等效电导是 C / dt */
  dt = 0.001;
  /** 电容两端现在的电压（a 相对 b）、电机现在的转速（弧度每秒，电流从 a 流向 b 时为正转） */
  vc: Record<string, number> = {}; omega: Record<string, number> = {};
  /** 带电感的电机线圈里现在的电流 */
  il: Record<string, number> = {};
  private wSolved: Record<string, number> = {};   // 上一次真正求解时用的转速
  private nextVc: Record<string, number> | null = null; private nextIl: Record<string, number> | null = null;
  private steady = false;                          // 预检时把电容当成充满了（不通直流）

  constructor(comps: Comp[]) { this.comps = comps; for (const c of comps) this.state[c.id] = 'ok'; }

  comp<T extends Comp = Comp>(id: string): T { const c = this.comps.find((x) => x.id === id); if (!c) throw new Error(`没有元件 ${id}`); return c as T; }
  /** 改引脚输出、电阻值等之后调用，让下一次 solve 重新计算 */
  touch() { this.last = null; }
  /** 把元件恢复成没坏的状态（「撤销烧坏」） */
  repair(id?: string) { for (const k of Object.keys(this.state)) if (!id || k === id) this.state[k] = 'ok'; for (const k of Object.keys(this.stress)) if (!id || k.startsWith(id + ':')) delete this.stress[k]; this.last = null; }

  private isat(d: Diode) { const n = d.n ?? 2; return (d.ifRef ?? 0.02) / Math.exp(d.vf / (n * VT)); }

  /** 求解。有引脚在输出 PWM 时，按占空比把一个周期切成几段（LEDC 的各通道都在周期开头变高，占空比小的先变低），
   *  每段各解一次直流工作点，再按时间加权平均。电路里没有电容电感时，这样算出来的平均电流是准确的。 */
  solve(): Solution {
    if (this.last) return this.last;
    this.wSolved = { ...this.omega };
    if (this.comps.some((c) => c.kind === 'motor' && (c.l ?? 0) > 0 && this.state[c.id] !== 'open') && !this.steady) return (this.last = this.solveInductive());
    this.nextIl = null;
    const pwm = this.comps.filter((c): c is Pin => c.kind === 'pin' && c.mode === 'out' && c.duty != null);
    const caps = this.comps.some((c) => c.kind === 'capacitor');
    if (!pwm.length) { const vc = { ...this.vc }, s = this.solveDC(this.dt, vc); this.nextVc = caps ? vc : null; return (this.last = s); }
    const vc = { ...this.vc };                          // 有电容时，一步里的几段按先后顺序接着算（相当于 PWM 的一个周期正好是一步）
    const saved = pwm.map((p) => p.level), cuts = [...new Set([0, 1, ...pwm.map((p) => Math.max(0, Math.min(1, p.duty!)))])].sort((a, b) => a - b);
    const v: Record<string, number> = {}, i: Record<string, number> = {}, ipeak: Record<string, number> = {}; let converged = true, iterations = 0;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const w = cuts[k + 1] - cuts[k]; if (w <= 0) continue;
      for (const p of pwm) p.level = p.duty! > cuts[k] ? 1 : 0;
      const s = this.solveDC(this.dt * w, vc); converged &&= s.converged; iterations += s.iterations;
      for (const [n, x] of Object.entries(s.v)) v[n] = (v[n] ?? 0) + x * w;
      for (const [n, x] of Object.entries(s.i)) { i[n] = (i[n] ?? 0) + x * w; if (Math.abs(x) > Math.abs(ipeak[n] ?? 0)) ipeak[n] = x; }
    }
    pwm.forEach((p, k) => { p.level = saved[k]; }); this.nextVc = caps ? vc : null;
    return (this.last = { v, i, converged, iterations, ipeak });
  }
  /** 有电感时的求解。没有 PWM 而且线圈电流这一步变化很小（稳定运行）：整步算一次就够。
   *  刚开关过：把这一步切成 1、2、4……微秒的小段，才看得到断电瞬间的反冲电压。
   *  有 PWM：按真实频率一个周期一个周期地算，直到周期末尾的线圈电流和开头差不多，取最后一个周期的平均。 */
  private solveInductive(): Solution {
    const pwm = this.comps.filter((c): c is Pin => c.kind === 'pin' && c.mode === 'out' && c.duty != null);
    const motors = this.comps.filter((c): c is Motor => c.kind === 'motor' && (c.l ?? 0) > 0);
    const hasCap = this.comps.some((c) => c.kind === 'capacitor');
    const il: Record<string, number> = {}; for (const m of motors) il[m.id] = this.il[m.id] ?? 0;
    const vc = { ...this.vc };
    if (!pwm.length) {
      const il1 = { ...il }, vc1 = { ...vc }, s = this.solveDC(this.dt, vc1, il1);
      if (s.converged && motors.every((m) => Math.abs(il1[m.id] - il[m.id]) <= Math.max(0.003, 0.02 * Math.abs(il[m.id])))) {
        this.nextIl = il1; this.nextVc = hasCap ? vc1 : null; s.vpeak = this.peaks(s, {}); return s;
      }
    }
    const v: Record<string, number> = {}, i: Record<string, number> = {}, ipeak: Record<string, number> = {}, vpeak: Record<string, number> = {};
    let converged = true, iterations = 0, total = 0;
    /** 从一个开关沿开始算 span 秒：小段从 1 微秒起翻倍，最长 longest */
    const segment = (span: number, longest: number, il1: Record<string, number>, vc1: Record<string, number>, record: boolean) => {
      for (let done = 0, h = 1e-6; done < span - 1e-12; h = Math.min(h * 2, longest)) {
        const step = Math.min(h, span - done), s = this.solveDC(step, vc1, il1); done += step; converged &&= s.converged; iterations += s.iterations;
        this.peaks(s, vpeak);
        if (!record) continue;
        total += step;
        for (const [n, x] of Object.entries(s.v)) v[n] = (v[n] ?? 0) + x * step;
        for (const [n, x] of Object.entries(s.i)) { i[n] = (i[n] ?? 0) + x * step; if (Math.abs(x) > Math.abs(ipeak[n] ?? 0)) ipeak[n] = x; }
      }
    };
    if (!pwm.length) segment(this.dt, this.dt / 4, il, vc, true);
    else {
      const T = 1 / Math.max(50, pwm[0].freq ?? 490), saved = pwm.map((p) => p.level), cuts = [...new Set([0, 1, ...pwm.map((p) => Math.max(0, Math.min(1, p.duty!)))])].sort((a, b) => a - b);
      const period = (record: boolean) => {
        for (let k = 0; k + 1 < cuts.length; k++) {
          const w = cuts[k + 1] - cuts[k]; if (w <= 0) continue;
          for (const p of pwm) p.level = p.duty! > cuts[k] ? 1 : 0;
          segment(w * T, T / 16, il, vc, record);
        }
      };
      for (let n = 0; n < 8; n++) {                                  // 一个周期一个周期地算，直到线圈电流进入周期稳态（通常从上一步接着算，第一个周期就够了）
        for (const k of Object.keys(v)) delete v[k]; for (const k of Object.keys(i)) delete i[k]; for (const k of Object.keys(ipeak)) delete ipeak[k]; total = 0;
        const before = motors.map((m) => il[m.id]); period(true);
        if (motors.every((m, k) => Math.abs(il[m.id] - before[k]) < 0.005)) break;
      }
      pwm.forEach((p, k) => { p.level = saved[k]; });
    }
    for (const k of Object.keys(v)) v[k] /= total;
    for (const k of Object.keys(i)) i[k] /= total;
    this.nextIl = il; this.nextVc = hasCap ? vc : null;
    return { v, i, converged, iterations, ipeak: pwm.length ? ipeak : undefined, vpeak };
  }
  private peaks(s: Solution, into: Record<string, number>) {
    for (const c of this.comps) if (c.kind === 'npn' && this.state[c.id] === 'ok') into[c.id] = Math.max(into[c.id] ?? -Infinity, (s.v[c.c] ?? 0) - (s.v[c.e] ?? 0));
    return into;
  }
  /** 解一次。h 是这一段的时长，vc 是这一段开始时各电容的电压，il 是线圈电流（解完都改成这一段结束时的） */
  private solveDC(h: number, vc: Record<string, number>, il: Record<string, number> = {}): Solution {
    // 节点编号；二极管有串联电阻时加一个内部节点
    const idx = new Map<string, number>();
    const node = (name: string) => { if (name === '0') return -1; if (!idx.has(name)) idx.set(name, idx.size); return idx.get(name)!; };
    for (const c of this.comps) {
      if (c.kind === 'resistor' || c.kind === 'vsource') { node(c.a); node(c.b); }
      else if (c.kind === 'diode') { node(c.a); node(c.k); node(`${c.id}#j`); }
      else if (c.kind === 'capacitor' || c.kind === 'motor') { node(c.a); node(c.b); }
      else if (c.kind === 'npn') { node(c.c); node(c.b); node(c.e); }
      else { node(c.node); node(c.gnd ?? '0'); }
    }
    const n = idx.size;
    let x = new Array(n).fill(0);
    const vd: Record<string, number> = { ...this.guess };
    let converged = false, iterations = 0;
    const stamp = (A: number[][], a: number, b: number, g: number) => { if (a >= 0) A[a][a] += g; if (b >= 0) A[b][b] += g; if (a >= 0 && b >= 0) { A[a][b] -= g; A[b][a] -= g; } };
    const inject = (z: number[], a: number, b: number, i: number) => { if (a >= 0) z[a] += i; if (b >= 0) z[b] -= i; };    // 电流 i 从 b 流向 a（进 a）
    for (; iterations < 200; iterations++) {
      const A = Array.from({ length: n }, () => new Array(n).fill(0)), z = new Array(n).fill(0);
      for (let k = 0; k < n; k++) A[k][k] += GMIN;
      for (const c of this.comps) {
        const st = this.state[c.id];
        if (c.kind === 'resistor') stamp(A, node(c.a), node(c.b), 1 / (st === 'open' ? R_LEAK : st === 'short' ? R_SHORT : Math.max(c.ohms, 1e-3)));
        else if (c.kind === 'vsource') { const g = 1 / Math.max(c.rs ?? 0.01, 1e-3); stamp(A, node(c.a), node(c.b), g); inject(z, node(c.a), node(c.b), c.volts * g); }
        else if (c.kind === 'pin') {
          const a = node(c.node), b = node(c.gnd ?? '0');
          if (c.mode === 'out' && st !== 'open') { const g = 1 / c.rout; stamp(A, a, b, g); inject(z, a, b, (st === 'stuck' ? 0 : c.level ? c.vhigh : 0) * g); }
          else if (c.pull && st !== 'stuck') { const g = 1 / (c.pullOhms ?? 45000); stamp(A, a, b, g); if (c.pull === 'up') inject(z, a, b, c.vhigh * g); }   // 输入 + 内部上拉 / 下拉
          else stamp(A, a, b, 1 / R_LEAK);
        } else if (c.kind === 'capacitor') {
          if (st === 'short') stamp(A, node(c.a), node(c.b), 1 / R_SHORT);
          else if (st !== 'open' && !this.steady) { const g = c.farads / h; stamp(A, node(c.a), node(c.b), g); inject(z, node(c.a), node(c.b), g * (vc[c.id] ?? 0)); }
        } else if (c.kind === 'motor') {
          if (st === 'open') stamp(A, node(c.a), node(c.b), 1 / R_LEAK);
          else { const lh = this.steady ? 0 : (c.l ?? 0) / h, g = 1 / (Math.max(c.ohms, 1e-3) + lh); stamp(A, node(c.a), node(c.b), g); inject(z, node(c.a), node(c.b), g * (c.kv * (this.omega[c.id] ?? 0) - lh * (il[c.id] ?? 0))); }
        } else if (c.kind === 'npn') {
          if (st === 'open') continue;
          const C = node(c.c), B = node(c.b), E = node(c.e), is = c.is ?? 1e-14, bf = c.beta, br = 1;
          if (st === 'short') { stamp(A, C, E, 1 / R_SHORT); continue; }
          const vbe = vd[c.id + '#be'] ?? 0, vbc = vd[c.id + '#bc'] ?? 0, ef = Math.exp(Math.min(vbe / VT, 80)), er = Math.exp(Math.min(vbc / VT, 80));
          const gbe = Math.max(is / (bf * VT) * ef, GMIN), ibe = is / bf * (ef - 1), gbc = Math.max(is / (br * VT) * er, GMIN), ibc = is / br * (er - 1);
          stamp(A, B, E, gbe); inject(z, E, B, ibe - gbe * vbe); stamp(A, B, C, gbc); inject(z, C, B, ibc - gbc * vbc);
          if (c.bv) {                                                                                                 // 击穿：C 到 E 之间超过 bv 就导通
            const u = vd[c.id + '#bv'] ?? -c.bv, eb = BV_IS * Math.exp(Math.min(u / BV_SCALE, 60)), g = Math.max(eb / BV_SCALE, GMIN);
            stamp(A, C, E, g); inject(z, E, C, eb - g * (u + c.bv));
          }
          // 集电极到发射极的受控电流 it = Is(e^{vbe/Vt} − e^{vbc/Vt})，在上一次的解附近线性化
          const gmf = is / VT * ef, gmr = is / VT * er, i0 = is * (ef - er) - gmf * vbe + gmr * vbc;
          if (C >= 0) { if (B >= 0) A[C][B] += gmf - gmr; if (E >= 0) A[C][E] -= gmf; A[C][C] += gmr; z[C] -= i0; }
          if (E >= 0) { if (B >= 0) A[E][B] -= gmf - gmr; A[E][E] += gmf; if (C >= 0) A[E][C] -= gmr; z[E] += i0; }
        } else {
          const a = node(c.a), j = node(`${c.id}#j`), k = node(c.k);
          stamp(A, a, j, 1 / Math.max(c.rs ?? 0, 1e-3));
          if (st === 'open') stamp(A, j, k, 1 / R_LEAK);
          else if (st === 'short') stamp(A, j, k, 1 / R_SHORT);
          else {
            // 伴随模型：I = Is(e^{V/nVt} − 1) 在 v0 处线性化成电导 g 并联电流源 ieq
            const nvt = (c.n ?? 2) * VT, is = this.isat(c), v0 = vd[c.id] ?? 0, e = Math.exp(Math.min(v0 / nvt, 80));
            const g = Math.max((is / nvt) * e, GMIN), i0 = is * (e - 1);
            stamp(A, j, k, g); inject(z, k, j, i0 - g * v0);
          }
        }
      }
      const nx = solveLinear(A, z);
      // 结电压限幅：一步最多前进几个 nVt，防止指数爆掉
      let moved = 0;
      for (const c of this.comps) if (c.kind === 'diode' && this.state[c.id] !== 'open' && this.state[c.id] !== 'short') {
        const j = node(`${c.id}#j`), k = node(c.k), nvt = (c.n ?? 2) * VT;
        let v = (j >= 0 ? nx[j] : 0) - (k >= 0 ? nx[k] : 0);
        const v0 = vd[c.id] ?? 0, vcrit = nvt * Math.log(nvt / (Math.SQRT2 * this.isat(c)));
        v = limitJunction(v, v0, nvt, vcrit);
        moved = Math.max(moved, Math.abs(v - v0)); vd[c.id] = v;
      }
      for (const c of this.comps) if (c.kind === 'npn' && this.state[c.id] !== 'open' && this.state[c.id] !== 'short') {
        const at = (k: number) => (k >= 0 ? nx[k] : 0), vb = at(node(c.b)), is = c.is ?? 1e-14, vcrit = VT * Math.log(VT / (Math.SQRT2 * is));
        for (const [key, other] of [['#be', at(node(c.e))], ['#bc', at(node(c.c))]] as const) {
          let v = vb - other; const v0 = vd[c.id + key] ?? 0;
          v = limitJunction(v, v0, VT, vcrit);
          moved = Math.max(moved, Math.abs(v - v0)); vd[c.id + key] = v;
        }
        if (c.bv) {
          const v0 = vd[c.id + '#bv'] ?? -c.bv, u = limitJunction(at(node(c.c)) - at(node(c.e)) - c.bv, v0, BV_SCALE, BV_SCALE * Math.log(BV_SCALE / (Math.SQRT2 * BV_IS)));
          if (u > -2 || v0 > -2) moved = Math.max(moved, Math.abs(u - v0));            // 离击穿还远的时候它不起作用，不用等它不动
          vd[c.id + '#bv'] = u;
        }
      }
      let dx = 0; for (let k = 0; k < n; k++) dx = Math.max(dx, Math.abs(nx[k] - x[k]));
      x = nx;
      if (iterations > 0 && dx < 1e-7 && moved < 1e-7) { converged = true; break; }
      if (!this.comps.some((c) => c.kind === 'diode' || c.kind === 'npn')) { converged = true; break; }
    }
    this.guess = vd;
    const V = (name: string) => (name === '0' ? 0 : x[idx.get(name)!] ?? 0);
    const v: Record<string, number> = { '0': 0 }; for (const [name, k] of idx) if (!name.endsWith('#j')) v[name] = x[k];
    const i: Record<string, number> = {};
    for (const c of this.comps) {
      const st = this.state[c.id];
      if (c.kind === 'resistor') i[c.id] = (V(c.a) - V(c.b)) / (st === 'open' ? R_LEAK : st === 'short' ? R_SHORT : Math.max(c.ohms, 1e-3));
      else if (c.kind === 'vsource') i[c.id] = (c.volts - (V(c.a) - V(c.b))) / Math.max(c.rs ?? 0.01, 1e-3);                 // 从 a 端流出
      else if (c.kind === 'pin') i[c.id] = c.mode === 'out' && st !== 'open' ? ((st === 'stuck' ? 0 : c.level ? c.vhigh : 0) - (V(c.node) - V(c.gnd ?? '0'))) / c.rout : c.pull && st !== 'stuck' ? ((c.pull === 'up' ? c.vhigh : 0) - (V(c.node) - V(c.gnd ?? '0'))) / (c.pullOhms ?? 45000) : -(V(c.node) - V(c.gnd ?? '0')) / R_LEAK;   // 从引脚流出为正
      else if (c.kind === 'capacitor') { const now = V(c.a) - V(c.b); i[c.id] = st === 'short' ? now / R_SHORT : st === 'open' || this.steady ? 0 : (c.farads / h) * (now - (vc[c.id] ?? 0)); if (st !== 'short' && st !== 'open' && !this.steady) vc[c.id] = now; else if (st === 'short') vc[c.id] = 0; }   // 充电为正
      else if (c.kind === 'motor') { const lh = this.steady ? 0 : (c.l ?? 0) / h; i[c.id] = st === 'open' ? 0 : (V(c.a) - V(c.b) - c.kv * (this.omega[c.id] ?? 0) + lh * (il[c.id] ?? 0)) / (Math.max(c.ohms, 1e-3) + lh); if (c.l && !this.steady) il[c.id] = i[c.id]; }
      else if (c.kind === 'npn') {                                                                                                // 集电极电流；基极电流记在「id#b」
        if (st === 'open') { i[c.id] = 0; i[c.id + '#b'] = 0; } else if (st === 'short') { i[c.id] = (V(c.c) - V(c.e)) / R_SHORT; i[c.id + '#b'] = 0; }
        else { const is = c.is ?? 1e-14, ef = Math.exp(Math.min((V(c.b) - V(c.e)) / VT, 80)), er = Math.exp(Math.min((V(c.b) - V(c.c)) / VT, 80)); i[c.id] = is * (ef - er) - is * (er - 1) + (c.bv ? BV_IS * Math.exp(Math.min((V(c.c) - V(c.e) - c.bv) / BV_SCALE, 60)) : 0); i[c.id + '#b'] = is / c.beta * (ef - 1) + is * (er - 1); }
      }
      else i[c.id] = (V(c.a) - V(`${c.id}#j`)) / Math.max(c.rs ?? 0, 1e-3);                                                    // 正向为正
    }
    return { v, i, converged, iterations };
  }

  /** 悬空的节点：既没有通到地、也没有通到任何电源或输出脚的节点。接在上面的输入脚读到的是噪声。
   *  这里把「通」定义成：电阻（没烧断、阻值小于 100MΩ）、电压源、二极管、处于输出状态的引脚、带上下拉的输入脚。 */
  floatingNodes(): Set<string> {
    const adj = new Map<string, string[]>(), link = (a: string, b: string) => { (adj.get(a) ?? adj.set(a, []).get(a)!).push(b); (adj.get(b) ?? adj.set(b, []).get(b)!).push(a); };
    const all = new Set<string>();
    for (const c of this.comps) {
      const st = this.state[c.id];
      if (c.kind === 'resistor') { all.add(c.a); all.add(c.b); if (st !== 'open' && c.ohms < 1e8) link(c.a, c.b); }
      else if (c.kind === 'vsource') { all.add(c.a); all.add(c.b); link(c.a, c.b); }
      else if (c.kind === 'diode') { all.add(c.a); all.add(c.k); if (st !== 'open') link(c.a, c.k); }
      else if (c.kind === 'capacitor') { all.add(c.a); all.add(c.b); if (st === 'short') link(c.a, c.b); }                       // 电容不通直流
      else if (c.kind === 'motor') { all.add(c.a); all.add(c.b); if (st !== 'open') link(c.a, c.b); }
      else if (c.kind === 'npn') { all.add(c.c); all.add(c.b); all.add(c.e); if (st !== 'open') link(c.b, c.e); }
      else { all.add(c.node); if ((c.mode === 'out' && st !== 'open') || (c.mode === 'in' && c.pull)) link(c.node, c.gnd ?? '0'); }
    }
    const seen = new Set<string>(['0']), queue = ['0'];
    while (queue.length) for (const n of adj.get(queue.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
    return new Set([...all].filter((n) => !seen.has(n)));
  }

  /** 这条规则现在的被测量和限值：返回 [当前值, 限值]，不适用返回 null */
  private measure(c: Comp, r: DamageRule, s: Solution): [number, number] | null {
    const rating = c.ratings?.[r.over]; if (!rating) return null;
    const limit = rating.value * (r.times ?? 1);
    if (r.over === 'if_peak' && c.kind === 'diode') return [s.ipeak?.[c.id] ?? s.i[c.id], limit];      // 瞬间峰值看 PWM 周期里的最大值，发热看平均值
    if (r.over.startsWith('if_') && c.kind === 'diode') return [s.i[c.id], limit];
    if (r.over.startsWith('vr_') && c.kind === 'diode') return [s.v[c.k] - s.v[c.a], limit];
    if (r.over.startsWith('vr_') && c.kind === 'capacitor') return [s.v[c.b] - s.v[c.a], limit];                   // 电解电容反着接
    if (r.over.startsWith('v_') && c.kind === 'capacitor') return [s.v[c.a] - s.v[c.b], limit];
    if (r.over.startsWith('v_') && c.kind === 'pin') return [s.v[c.node] - (s.v[c.gnd ?? '0'] ?? 0), limit];      // 引脚上的电压（比如 5V 信号进了 3.3V 的脚）
    if (r.over === 'i_total') return null;
    if (r.over.startsWith('i_')) return [Math.abs(s.i[c.id]), limit];
    if (r.over.startsWith('v_') && c.kind === 'npn') return [s.vpeak?.[c.id] ?? s.v[c.c] - s.v[c.e], limit];
    if (r.over.startsWith('p_') && c.kind === 'npn') return [Math.abs(s.i[c.id] * (s.v[c.c] - s.v[c.e])), limit];
    if (r.over.startsWith('p_') && c.kind === 'resistor') return [s.i[c.id] ** 2 * c.ohms, limit];
    return null;
  }

  /** 推进 dt 秒：累积损伤，返回这一步里坏掉的元件 */
  step(dt: number): DamageEvent[] {
    if (dt !== this.dt) { this.dt = dt; this.last = null; }
    const s = this.solve(), out: DamageEvent[] = [];
    // 随时间变的状态往前走一步：电容记下这一步结束时的电压；电机按力矩加速或减速
    let moved = false;
    if (this.nextIl) { for (const [id, x] of Object.entries(this.nextIl)) { if (Math.abs(x - (this.il[id] ?? 0)) > 1e-3) moved = true; this.il[id] = x; } }
    if (this.nextVc) { for (const [id, v] of Object.entries(this.nextVc)) { if (Math.abs(v - (this.vc[id] ?? 0)) > 1e-7) moved = true; this.vc[id] = v; } }
    for (const c of this.comps) if (c.kind === 'motor') {
      const w0 = this.omega[c.id] ?? 0, torque = this.state[c.id] === 'open' ? 0 : c.kv * (s.i[c.id] ?? 0), fr = c.friction ?? 0;
      let w = w0;
      if (Math.abs(w0) < 1e-6 && Math.abs(torque) <= fr) w = 0;                                       // 力矩不够克服静摩擦：转不起来
      else { const net = torque - c.drag * w0 - Math.sign(w0 || torque) * fr; w = w0 + dt * net / c.j; if (w0 !== 0 && Math.sign(w) !== Math.sign(w0) && Math.abs(torque) <= fr) w = 0; }
      this.omega[c.id] = w;
      if (Math.abs(w - (this.wSolved[c.id] ?? 0)) > (c.l ? 2 : 1e-6) || (w === 0 && w0 !== 0)) moved = true;
    }
    for (const c of this.comps) {
      if (this.state[c.id] !== 'ok' && this.state[c.id] !== 'dim') continue;
      (c.damage ?? []).forEach((r, k) => {
        if (this.state[c.id] === r.becomes || (this.state[c.id] !== 'ok' && r.becomes === 'dim')) return;
        const m = this.measure(c, r, s), key = `${c.id}:${k}`;
        if (!m || !(m[0] > m[1])) { delete this.stress[key]; return; }
        this.stress[key] = (this.stress[key] ?? 0) + dt;
        if (this.stress[key] < r.after) return;
        if (this.state[c.id] !== 'ok' && this.state[c.id] !== 'dim') return;
        this.state[c.id] = r.becomes;
        const unit = r.over.startsWith('v') ? 'V' : r.over.startsWith('p') ? 'W' : 'A', rated = c.ratings![r.over].value;
        const text = (r.explain ?? '{value} 超过了 {limit}').replace('{i}', fmt(m[0], 'A')).replace('{v}', fmt(m[0], 'V')).replace('{value}', fmt(m[0], unit)).replace('{limit}', fmt(m[1], unit)).replace(`{${r.over}}`, fmt(rated, unit));
        const e = { t: this.t + dt, id: c.id, becomes: r.becomes, rule: r, value: m[0], limit: m[1], text };
        out.push(e); this.events.push(e); this.last = null;
      });
    }
    if (moved) this.last = null;
    this.t += dt;
    return out;
  }

  /** 上电前预检：把每个输出脚依次设成高电平，看谁会超额定值。不改变电路状态。 */
  preflight(): Array<{ id: string; over: string; value: number; limit: number; rated: number; pin: string }> {
    const pins = this.comps.filter((c): c is Pin => c.kind === 'pin'), saved = pins.map((p) => [p.mode, p.level] as const), found = [];
    const savedState = { ...this.state }, savedGuess = { ...this.guess }; this.steady = true;
    for (const p of pins) {
      pins.forEach((q) => { q.mode = q === p ? 'out' : q.mode; q.level = q === p ? 1 : 0; });
      this.last = null;
      const s = this.solve();
      for (const c of this.comps) for (const r of c.damage ?? []) {
        const m = this.measure(c, { ...r, times: 1 }, s);
        if (m && m[0] > m[1] && !found.some((f) => f.id === c.id && f.over === r.over)) found.push({ id: c.id, over: r.over, value: m[0], limit: m[1], rated: c.ratings![r.over].value, pin: p.id });
      }
      pins.forEach((q, k) => { q.mode = saved[k][0]; q.level = saved[k][1]; });
    }
    this.state = savedState; this.guess = savedGuess; this.last = null; this.steady = false; this.nextVc = null; this.nextIl = null;
    return found;
  }
}

/** 12.3mA、2.05V、220Ω 这样的读法 */
export function fmt(x: number, unit: string): string {
  const a = Math.abs(x);
  if (a === 0) return `0${unit}`;
  const [k, p] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : [1e-9, 'n'];
  const n = x / k, d = Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2;
  return `${+n.toFixed(d)}${p}${unit}`;
}
