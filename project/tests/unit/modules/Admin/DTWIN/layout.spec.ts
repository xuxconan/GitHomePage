// 盒内网格排布规划(d8 动态实例装盒):朝盒内方向自适应、排满换行/向上堆叠、
// 首格半宽补偿不出盒、容量溢出标记、容器缺失线性兜底。
import { describe, expect, it } from "vitest";

import { planGridLayout } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/layout";
import type { Aabb } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/layout";

/** 车间实测近似场景:挂点在盒 (max,max) 角,盒向 -X/-Z 展开 */
const CORNER_BOX: Aabb = {
  min: { x: -9.85, y: -0.05, z: -7.85 },
  max: { x: 0.05, y: 3.85, z: 0.05 },
};
const ANCHOR = { x: 0, y: 0, z: 0 }; // 挂点原点(父局部系)
const MODEL = { x: 1.54, y: 0.91, z: 3.0 }; // 设备外接盒尺寸
const GAP = 0.4;

describe("planGridLayout(朝盒内自适应)", () => {
  it("挂点在 max 角 → 方向朝 -X/-Z,首格半宽补偿贴壁不出盒", () => {
    const r = planGridLayout({ count: 1, modelSize: MODEL, anchor: ANCHOR, box: CORNER_BOX, gap: GAP });
    const p = r.positions[0]!;
    expect(p.x).toBeCloseTo(-(MODEL.x / 2), 5); // 0 - (0 + 0.77)
    expect(p.z).toBeCloseTo(-(MODEL.z / 2), 5); // 0 - (0 + 1.5)
    expect(p.y).toBe(0);
    // 模型整体在盒内:X ∈ [min.x, max.x]
    expect(p.x - MODEL.x / 2).toBeGreaterThanOrEqual(CORNER_BOX.min.x);
    expect(p.x + MODEL.x / 2).toBeLessThanOrEqual(CORNER_BOX.max.x);
    expect(r.overflow).toBe(false);
  });

  it("挂点在 min 角 → 方向朝 +X/+Z", () => {
    const box: Aabb = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 3, z: 8 } };
    const r = planGridLayout({ count: 1, modelSize: MODEL, anchor: { x: 0, y: 0, z: 0 }, box, gap: GAP });
    const p = r.positions[0]!;
    expect(p.x).toBeCloseTo(MODEL.x / 2, 5);
    expect(p.z).toBeCloseTo(MODEL.z / 2, 5);
  });

  it("排满换行:列数 = floor(可用宽/步进),第 N+1 个换行(Z 步进)", () => {
    // 可用 X = 9.9 → cols = floor((9.9+0.4)/1.94) = 5;第 6 个换行
    const r = planGridLayout({ count: 6, modelSize: MODEL, anchor: ANCHOR, box: CORNER_BOX, gap: GAP });
    const first = r.positions[0]!;
    const sixth = r.positions[5]!;
    expect(first.x).toBeCloseTo(sixth.x, 5); // 同列首行首列 → 同 x
    expect(sixth.z).toBeCloseTo(first.z - (MODEL.z + GAP), 5); // dirZ = -1,换行向 -Z 步进一行
  });

  it("排满堆叠:超过 cols×rows → y 向上步进一层", () => {
    // cols=5, rows=floor((7.9+0.4)/3.4)=2 → 第 11 个(索引 10)进入第 2 层
    const r = planGridLayout({ count: 11, modelSize: MODEL, anchor: ANCHOR, box: CORNER_BOX, gap: GAP });
    const p11 = r.positions[10]!;
    expect(p11.y).toBeCloseTo(MODEL.y + GAP, 5);
    expect(p11.x).toBeCloseTo(r.positions[0]!.x, 5); // 层内回到首列
  });

  it("容量不足 → overflow 标记,位置仍全部生成(顺延出盒)", () => {
    // capacity = 5×2×3 = 30
    const r = planGridLayout({ count: 31, modelSize: MODEL, anchor: ANCHOR, box: CORNER_BOX, gap: GAP });
    expect(r.overflow).toBe(true);
    expect(r.positions).toHaveLength(31);
    const p31 = r.positions[30]!;
    expect(p31.y).toBeCloseTo(3 * (MODEL.y + GAP), 5); // 第 4 层,超出盒顶(顺延)
  });

  it("count=0 → 空位置表,无溢出", () => {
    const r = planGridLayout({ count: 0, modelSize: MODEL, anchor: ANCHOR, box: CORNER_BOX, gap: GAP });
    expect(r.positions).toHaveLength(0);
    expect(r.overflow).toBe(false);
  });

  it("容器缺失 → 从挂点原点沿 +X 线性兜底(首格无半宽补偿)", () => {
    const r = planGridLayout({ count: 3, modelSize: MODEL, anchor: ANCHOR, box: null, gap: GAP });
    expect(r.overflow).toBe(false);
    expect(r.positions[0]).toEqual({ x: 0, y: 0, z: 0 });
    expect(r.positions[1]!.x).toBeCloseTo(MODEL.x + GAP, 5);
    expect(r.positions[2]!.x).toBeCloseTo(2 * (MODEL.x + GAP), 5);
    expect(r.positions.every((p) => p.y === 0 && p.z === 0)).toBe(true);
  });
});
