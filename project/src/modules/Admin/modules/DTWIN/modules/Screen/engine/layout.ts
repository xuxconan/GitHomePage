// 盒内网格排布规划(d8 动态实例装盒;模型原点 = 外接盒底部中心,由模型资产约定):
// 挂点(父节点原点)位于容器盒一角,朝盒内方向自适应排布——X/Z 每轴独立选剩余空间大的一侧,
// 沿排布向排满换行(另一水平轴)、再向上堆叠;首格做半宽补偿(模型中心 = 格点,不补偿则半个身子出盒);
// 硬约束 = 实例不越出容器盒,容量不足如实标记 overflow(顺延出盒,不静默压缩间距);
// 容器缺失时退化为从挂点原点沿 +X 线性排布(兜底)。
// 数量分配(用户裁决):按实际数量装载,总需求超容量时按需求比例摊配、四舍五入不求精确。
// 纯数值函数,不依赖 three,可裸测;controller 负责容器盒测量(剥离实例防污染)、世界盒→父局部系转换与落位。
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

/** 网格容量:沿排布向列数 × 换行向行数 × 堆叠层数 */
export interface GridCapacity {
  cols: number;
  rows: number;
  layers: number;
  /** 可容纳实例总数;无容器 = Infinity(不设限) */
  capacity: number;
}

export interface GridLayoutResult {
  /** 每实例落位(父节点局部系,直接 inst.position.set) */
  positions: Vec3[];
  /** true = 容器容量不足,超出部分沿堆叠方向顺延出盒 */
  overflow: boolean;
}

/** 容量规划:盒尺寸/挂点/模型尺寸 → 网格列×行×层容量(无容器 = Infinity) */
export function planGridCapacity(params: Pick<GridLayoutParams, "modelSize" | "anchor" | "box" | "gap">): GridCapacity {
  const { modelSize, anchor } = params;
  const gap = params.gap ?? 0.4;
  const stepX = modelSize.x + gap;
  const stepZ = modelSize.z + gap;
  const stepY = modelSize.y + gap;
  if (!params.box) return { cols: 1, rows: 1, layers: 1, capacity: Number.POSITIVE_INFINITY };

  const { box } = params;
  // 挂点朝盒内方向的单向可用长度(挂点在盒角 → 即整盒该向尺寸)
  const availOf = (a: number, lo: number, hi: number) => Math.max(hi - a, a - lo);
  const availX = availOf(anchor.x, box.min.x, box.max.x);
  const availZ = availOf(anchor.z, box.min.z, box.max.z);
  // 堆叠固定向上(重力语义),可用高度 = 盒顶 - 挂点高度
  const availY = Math.max(0, box.max.y - anchor.y);
  // floor 截断:首格半宽补偿贴 anchor 侧壁,步进含 gap
  const cols = Math.max(1, Math.floor((availX + gap) / stepX));
  const rows = Math.max(1, Math.floor((availZ + gap) / stepZ));
  const layers = Math.max(1, Math.floor((availY + gap) / stepY));
  return { cols, rows, layers, capacity: cols * rows * layers };
}

/**
 * 超容量按比例分配(用户裁决):不超容量(或无界)原样返回;
 * 超容量时按需求比例摊配、四舍五入不求精确——例:容量 100,A 需 200、B 需 300 → A 40、B 60。
 */
export function planQuantitiesByCapacity(demands: number[], capacity: number): number[] {
  const total = demands.reduce((sum, d) => sum + d, 0);
  if (!Number.isFinite(capacity) || total <= capacity) return [...demands];
  return demands.map((d) => Math.max(0, Math.round((capacity * d) / total)));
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
  const dirOf = (a: number, lo: number, hi: number) => (hi - a >= a - lo ? 1 : -1);
  const dirX = dirOf(anchor.x, box.min.x, box.max.x);
  const dirZ = dirOf(anchor.z, box.min.z, box.max.z);
  const { cols, rows, capacity } = planGridCapacity({ modelSize, anchor, box, gap });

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
  return { positions, overflow: count > capacity };
}
