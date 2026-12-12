// 状态 → 表现决策(d8 §6.2,决议 10):纯映射、集中可改——目视后预期调整只动这里。
// idle=基色静止 / occupied=工作色+履带动画 / maintenance=黄色慢闪。

export type EquipmentVisual = "idle" | "occupied" | "maintenance";

/** 设备状态 → 视觉决策(未知状态按 idle 处理) */
export function visualOf(status: string): EquipmentVisual {
  if (status === "occupied") return "occupied";
  if (status === "maintenance") return "maintenance";
  return "idle";
}

/** 各视觉的材质参数(设备本体色调) */
export interface VisualMaterial {
  /** 本体基色 */
  color: number;
  /** 自发光色(occupied 绿 / maintenance 黄 / idle 无) */
  emissive: number;
  /** 自发光强度(maintenance 由 animator 正弦调制,此处为峰值) */
  emissiveIntensity: number;
}

export const VISUAL_MATERIALS: Record<EquipmentVisual, VisualMaterial> = {
  idle: { color: 0x6a7a8a, emissive: 0x000000, emissiveIntensity: 0 },
  occupied: { color: 0x5fae8f, emissive: 0x1d5c46, emissiveIntensity: 0.5 },
  maintenance: { color: 0x8a7a4a, emissive: 0xb8860b, emissiveIntensity: 1.2 },
};
