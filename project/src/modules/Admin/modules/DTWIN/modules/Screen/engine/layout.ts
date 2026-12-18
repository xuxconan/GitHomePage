// 盒内网格排布规划(d8 动态实例装盒;模型原点 = 外接盒底部中心,由模型资产约定):
// 挂点(父节点原点)位于容器盒一角,朝盒内方向自适应排布——X/Z 每轴独立选剩余空间大的一侧,
// 沿排布向排满换行(另一水平轴)、再向上堆叠;首格做半宽补偿(模型中心 = 格点,不补偿则半个身子出盒);
// 硬约束 = 实例不越出容器盒,容量不足如实标记 overflow(顺延出盒,不静默压缩间距);
// 容器缺失时退化为从挂点原点沿 +X 线性排布(兜底)。纯数值函数,不依赖 three,可裸测;
// controller 负责容器盒测量(剥离实例防污染)、世界盒→父局部系转换与落位。
import type { Vec3 } from "./orbit";

/** 轴对齐盒(min/max 角) */
export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export interface GridLayoutParams {
  /** 实例总数 */
  count: number;
  /** 单实例外接盒尺寸(首实例实测) */
  modelSize: Vec3;
  /** 排布起点(父节点局部系,= 挂点原点,位于容器盒一角) */
  anchor: Vec3;
  /** 容器盒(父节点局部系);null = 无容器(线性兜底) */
  box: Aabb | null;
  /** 格间间隙(含在步进中;缺省 0.4) */
  gap?: number;
}

export interface GridLayoutResult {
  /** 每实例落位(父节点局部系,直接 inst.position.set) */
  positions: Vec3[];
  /** true = 容器容量不足,超出部分沿堆叠方向顺延出盒 */
  overflow: boolean;
}

export function planGridLayout(params: GridLayoutParams): GridLayoutResult {
  const { count, modelSize, anchor } = params;
  const gap = params.gap ?? 0.4;
  const stepX = modelSize.x + gap;
  const stepZ = modelSize.z + gap;
  const stepY = modelSize.y + gap;

  if (!params.box) {
    // 兜底:无容器从挂点原点沿 +X 线性;首格不做半宽补偿(无壁可贴)
    return {
      positions: Array.from({ length: count }, (_, i) => ({
        x: anchor.x + i * stepX,
        y: anchor.y,
        z: anchor.z,
      })),
      overflow: false,
    };
  }

  const { box } = params;
  // X/Z 每轴朝剩余空间大的一侧(挂点在盒角 → 该侧即盒内);到两侧距离相等时取 + 向
  const availOf = (a: number, lo: number, hi: number) => Math.max(hi - a, a - lo);
  const dirOf = (a: number, lo: number, hi: number) => (hi - a >= a - lo ? 1 : -1);
  const availX = availOf(anchor.x, box.min.x, box.max.x);
  const availZ = availOf(anchor.z, box.min.z, box.max.z);
  const dirX = dirOf(anchor.x, box.min.x, box.max.x);
  const dirZ = dirOf(anchor.z, box.min.z, box.max.z);
  // 堆叠固定向上(重力语义),可用高度 = 盒顶 - 挂点高度
  const availY = Math.max(0, box.max.y - anchor.y);

  // 容量:沿排布向能放下几列/几行/几层(floor 截断,首格半宽补偿贴 anchor 侧壁)
  const cols = Math.max(1, Math.floor((availX + gap) / stepX));
  const rows = Math.max(1, Math.floor((availZ + gap) / stepZ));
  const layers = Math.max(1, Math.floor((availY + gap) / stepY));

  const positions = Array.from({ length: count }, (_, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols) % rows;
    const layer = Math.floor(i / (cols * rows));
    return {
      // 半宽补偿:首格模型内侧贴 anchor 侧盒壁,整体不出盒;步进含 gap
      x: anchor.x + dirX * (col * stepX + modelSize.x / 2),
      z: anchor.z + dirZ * (row * stepZ + modelSize.z / 2),
      // 堆叠:模型原点在底部中心,层高直接叠加
      y: anchor.y + layer * stepY,
    };
  });
  return { positions, overflow: count > cols * rows * layers };
}
