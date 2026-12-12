// BFS 节点查找(d8 §3.3,决议 3):当前关注节点子树内广度优先,匹配即返回(重名取浅层首个),
// 可命中非直属子节点;未命中 null(调用方失效 + console.error)。
import { describe, expect, it } from "vitest";

import { locateByName } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/scene-locator";

type N = { name?: string; children?: N[] };

/** 造树:Factory → 三建筑 → 各楼层 → 车间(对齐演示 prefab 物理树) */
function tree(): N {
  return {
    name: "Factory",
    children: [
      {
        name: "Building_A",
        children: [
          { name: "Building_A_F1", children: [{ name: "Building_A_WS_1", children: [] }, { name: "Building_A_WS_2", children: [] }] },
          { name: "Building_A_F2", children: [{ name: "Building_A_WS_3", children: [] }] },
        ],
      },
      {
        name: "Building_B",
        children: [
          { name: "Building_B_F1", children: [{ name: "Building_B_WS_1", children: [] }] },
        ],
      },
    ],
  };
}

describe("locateByName(广度优先,决议 3)", () => {
  it("跨层查找:可命中非直属子节点(孙级)", () => {
    const hit = locateByName(tree(), "Building_A_WS_1") as N;
    expect(hit?.name).toBe("Building_A_WS_1");
  });

  it("广度优先:同层先于深层命中", () => {
    // Building_B 在 Building_A 的兄弟层:BFS 先展开 A 的子树层序,A_F1 先于 A_WS_1
    const hit = locateByName(tree(), "Building_A_F1") as N;
    expect(hit?.name).toBe("Building_A_F1");
  });

  it("重名取 BFS 首个(浅层先入队者)", () => {
    const t: N = {
      name: "Root",
      children: [
        { name: "Dup", children: [{ name: "Deep", children: [] }] },
        { name: "Other", children: [{ name: "Dup", children: [] }] },
      ],
    };
    const hit = locateByName(t, "Dup") as N;
    expect(hit).toBe(t.children![0]); // 第一个分支上的重名节点先命中
  });

  it("不匹配 root 自身——查找范围是子树(父节点的下一层起)", () => {
    const t: N = { name: "Factory", children: [] };
    expect(locateByName(t, "Factory")).toBeNull();
  });

  it("未命中返回 null(调用方 console.error + 配置项失效)", () => {
    expect(locateByName(tree(), "No_Such_Node")).toBeNull();
  });

  it("空树/无 children 安全", () => {
    expect(locateByName({ name: "X" }, "X")).toBeNull();
    expect(locateByName({ name: "X", children: [] }, "Y")).toBeNull();
  });
});
