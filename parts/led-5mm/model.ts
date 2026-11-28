// 5mm LED 的程序化 3D 模型：尺寸按常见规格（直径 5mm、高 8.6mm、引脚 0.5mm 方、间距 2.54mm，长脚 A）。
// 返回网格和引脚坐标（毫米，引脚根部在 y=0），场景层负责缩放、材质发光和插进面包板。
import type { PartModel } from '@tabkit/parts-sdk';

export default function led5mm({ color = 'red' }: { color?: string }): PartModel {
  return {
    body: [
      { shape: 'cylinder', r: 2.5, h: 5.8, at: [1.27, 1.0, 0], material: { kind: 'epoxy', tint: color } },
      { shape: 'sphere-cap', r: 2.5, at: [1.27, 6.8, 0], material: { kind: 'epoxy', tint: color } },
      { shape: 'cylinder', r: 2.9, h: 1.0, at: [1.27, 0.5, 0], flat: { side: 'K', depth: 0.4 }, material: { kind: 'epoxy', tint: color } },
    ],
    legs: [
      { pin: 'A', from: [0, 1.0, 0], length: 28, section: 0.5 },
      { pin: 'K', from: [2.54, 1.0, 0], length: 26, section: 0.5 },
    ],
    glow: { at: [1.27, 4.5, 0], radius: 2.2, from: 'model.light' },
  };
}
