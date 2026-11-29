// 两轮小车和它跑的场地（俯视的平面）：两只轮子各转多快，决定车往哪走、怎么转；车头到前面的墙有多远，就是超声波该量到的距离。
// 单位是厘米和度。x 向右、y 向上，朝向 0 度是 +x，逆时针为正。车的位置指两个驱动轮连线的中点。
// 没有模拟的：轮子打滑、地面不平、两只马达快慢不一样、车身的惯性（减速马达带着轻的车身，加减速主要取决于马达自己，这部分在电路仿真里已经算了）。

export type CarConfig = {
  /** 左轮、右轮各是哪只马达（元件 id） */
  left: string; right: string;
  /** 装在车头的超声波（元件 id），可以没有 */
  sonar?: string;
  /** 哪几只马达是「对着装」的：同样的转向，轮子却往后滚。两只马达在车上通常是镜像安装的，所以总有一只是这样 */
  mirrored?: string[];
  /** 减速比（马达转多少圈轮子转一圈）、轮子半径、两轮间距、驱动轮到车头的距离、车宽 */
  gear: number; wheel: number; track: number; nose: number; width: number;
  /** 场地的宽和高；场地里的箱子 [x, y, 宽, 高]（左下角） */
  arena: [number, number]; boxes?: Array<[number, number, number, number]>;
  /** 出发的位置和朝向 [x, y, 度] */
  start: [number, number, number];
};

export class Car {
  x: number; y: number; th: number; hit = false; path = 0; c: CarConfig;
  constructor(c: CarConfig) { this.c = c; this.x = c.start[0]; this.y = c.start[1]; this.th = (c.start[2] * Math.PI) / 180; }
  get deg() { return (this.th * 180) / Math.PI; }
  /** 车头正中的位置 */
  noseAt(x = this.x, y = this.y, th = this.th): [number, number] { return [x + this.c.nose * Math.cos(th), y + this.c.nose * Math.sin(th)]; }
  private inside(px: number, py: number) { const [W, H] = this.c.arena; if (px < 0 || py < 0 || px > W || py > H) return false; return !(this.c.boxes ?? []).some(([bx, by, bw, bh]) => px >= bx && px <= bx + bw && py >= by && py <= by + bh); }
  /** 车头两个角和正中有没有撞进墙或者箱子里 */
  private fits(x: number, y: number, th: number) { const [nx, ny] = this.noseAt(x, y, th), sx = -Math.sin(th) * this.c.width / 2, sy = Math.cos(th) * this.c.width / 2; return this.inside(nx, ny) && this.inside(nx + sx, ny + sy) && this.inside(nx - sx, ny - sy) && this.inside(x, y); }
  /** 从车头正中沿着车头的方向，到最近的墙或者箱子有多远 */
  front(): number {
    const [ox, oy] = this.noseAt(), dx = Math.cos(this.th), dy = Math.sin(this.th), [W, H] = this.c.arena; let best = Infinity;
    const seg = (x1: number, y1: number, x2: number, y2: number) => { const ex = x2 - x1, ey = y2 - y1, den = dx * ey - dy * ex; if (Math.abs(den) < 1e-9) return; const t = ((x1 - ox) * ey - (y1 - oy) * ex) / den, u = ((x1 - ox) * dy - (y1 - oy) * dx) / den; if (t >= 0 && u >= 0 && u <= 1 && t < best) best = t; };
    const rect = (x: number, y: number, w: number, h: number) => { seg(x, y, x + w, y); seg(x + w, y, x + w, y + h); seg(x + w, y + h, x, y + h); seg(x, y + h, x, y); };
    rect(0, 0, W, H); for (const [bx, by, bw, bh] of this.c.boxes ?? []) rect(bx, by, bw, bh);
    return best;
  }
  /** 过 dt 秒：两只马达现在的转速（弧度每秒，带方向）→ 车挪到哪 */
  step(dt: number, omegaLeft: number, omegaRight: number) {
    const c = this.c, sign = (id: string) => (c.mirrored?.includes(id) ? -1 : 1), vl = (sign(c.left) * omegaLeft / c.gear) * c.wheel, vr = (sign(c.right) * omegaRight / c.gear) * c.wheel;
    const v = (vl + vr) / 2, w = (vr - vl) / c.track, th = this.th + w * dt, x = this.x + v * Math.cos(th) * dt, y = this.y + v * Math.sin(th) * dt;
    if (this.fits(x, y, th)) { this.path += Math.abs(v) * dt; this.x = x; this.y = y; this.th = th; this.hit = false; }
    else if (this.fits(this.x, this.y, th)) { this.th = th; this.hit = Math.abs(v) > 0.5; }      // 顶住了：原地还能转
    else this.hit = Math.abs(v) > 0.5 || Math.abs(w) > 0.05;
  }
}
