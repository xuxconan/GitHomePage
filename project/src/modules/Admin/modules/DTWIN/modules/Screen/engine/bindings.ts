// 状态 → 视觉决策(d8 v2,决议 10 修订):集中映射、预期目视后调整。
// idle = 模型自带外观静止;occupied = 材料沿管道动画(挂点驱动,animator 实现);maintenance = 灰度化(目标态 3-1,替代旧黄闪)。

export type EquipmentVisual = "idle" | "occupied" | "maintenance";

/** 设备状态 → 视觉决策(未知状态按 idle 处理) */
export function visualOf(status: string): EquipmentVisual {
  if (status === "occupied") return "occupied";
  if (status === "maintenance") return "maintenance";
  return "idle";
}
