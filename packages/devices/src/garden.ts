// 一盆花的「土壤水分」模型。时间为教学加快了很多：仿真里 1 秒大约相当于现实里的几个小时，数字都是为了让现象看得清楚而定的。
// 要紧的一点是实物也有的：水浇在土表面，要过一会儿才渗到探头那么深。刚浇完读数还没怎么动，这时接着浇就会浇过头。

export interface GardenConfig {
  /** 开始时探头那一层的湿度（%） */
  moisture: number;
  /** 变干的速度（每秒掉几个百分点） */
  dry: number;
  /** 水泵开着时，每秒往表面浇进多少（换算成能让探头那层升几个百分点） */
  flow: number;
  /** 表面的水往下渗：每秒渗下去剩余部分的多大比例 */
  soak: number;
}
export const GARDEN_DEFAULTS: GardenConfig = { moisture: 45, dry: 2, flow: 18, soak: 0.9 };

export class Garden {
  moisture: number; surface = 0; dry: number; flow: number; soak: number;
  /** 一共浇进去多少（同上的单位）和水泵一共开了多少秒 */
  poured = 0; pumped = 0;
  /** 探头还插在土里没有；拔出来以后它读到的是空气，和干透的土一样 */
  probeIn = true;
  constructor(c: Partial<GardenConfig> = {}) { const v = { ...GARDEN_DEFAULTS, ...c }; this.moisture = v.moisture; this.dry = v.dry; this.flow = v.flow; this.soak = v.soak; }
  step(dt: number, pumping: boolean) {
    if (pumping) { this.surface += this.flow * dt; this.poured += this.flow * dt; this.pumped += dt; }
    const down = this.surface * Math.min(1, this.soak * dt); this.surface -= down;
    this.moisture = Math.max(0, Math.min(100, this.moisture + down - this.dry * dt));
  }
  /** 探头现在感受到的湿度 */
  get reading() { return this.probeIn ? this.moisture : 0; }
}
