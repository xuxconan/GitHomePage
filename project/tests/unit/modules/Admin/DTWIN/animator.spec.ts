// 流水线动画(d8 目标态 3-1 v3):配方节拍发射、Start→End 单向飞行、到端回收入池、
// 池复用不重建、同状态同配方幂等、状态切换清理。THREE 对象 jsdom 可构造,注入假实例化器裸测。
import { describe, expect, it } from "vitest";
import * as THREE from "three";

import { Animator } from "../../../../../src/modules/Admin/modules/DTWIN/modules/Screen/engine/animator";

/** 假实例化器:每文件返回带一个 Mesh 的 Group(同步 Promise,经微任务就绪) */
const fakeInstantiate = (file: string): Promise<THREE.Object3D> => {
  const g = new THREE.Group();
  g.name = `model:${file}`;
  g.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1)));
  return Promise.resolve(g);
};

/** 标准设备:MaterialParent + Start(0,0,0) + End(3,0,0) */
const makeDevice = (): THREE.Group => {
  const d = new THREE.Group();
  const parent = new THREE.Group();
  parent.name = "IdPipelineMaterialParent";
  d.add(parent);
  const start = new THREE.Group();
  start.name = "IdPipelineStart";
  d.add(start);
  const end = new THREE.Group();
  end.name = "IdPipelineEnd";
  end.position.set(3, 0, 0);
  d.add(end);
  return d;
};

const REC = ["a.json", "a.json", "b.json"];
const flush = () => Promise.resolve();

describe("Animator(流水线单向动画)", () => {
  it("按节拍从配方序列发射材料模型,沿 Start→End 移动", async () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, REC);
    await flush();
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    a.update(0.5); // 第一拍:发射 seq[0]
    expect(parent.children.filter((c) => c.visible)).toHaveLength(1);
    a.update(0.5); // 第二拍:发射 seq[1];首个已飞行 0.33
    expect(parent.children.filter((c) => c.visible)).toHaveLength(2);
    const flying = parent.children.filter((c) => c.visible)[0]!;
    expect(flying.position.x).toBeGreaterThan(0); // 已离 Start 向 End
  });

  it("飞行到 End 回收入池:脱离 parent,后续发射复用池模型不重建", async () => {
    let created = 0;
    const a = new Animator((file) => {
      created += 1;
      return fakeInstantiate(file);
    });
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, ["a.json"]);
    await flush();
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    a.update(0.5); // 发射 seq[0](池预热 2,出 1)
    a.update(1.6); // 飞行 1.6s > FLIGHT_TIME → 两个飞行均超程回收;本帧发射一次(复用回收模型)
    expect(created).toBe(2); // 仅预热两次实例化,发射全部复用
    a.update(0.5); // 下一拍发射,池仍有余量
    expect(parent.children.filter((c) => c.visible)).toHaveLength(1);
    a.update(1.6); // 飞完全程回收
    expect(parent.children.filter((c) => c.visible)).toHaveLength(0); // 回收 = 脱离 parent + visible 关
  });

  it("同状态同配方重复 apply 幂等:飞行进度不被打断", async () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, REC);
    await flush();
    a.update(0.5);
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    const before = parent.children.filter((c) => c.visible).length;
    a.apply("EQ-1", "occupied", d, REC); // 轮询重复调用
    a.update(0.01);
    expect(parent.children.filter((c) => c.visible).length).toBe(before); // 未清场重启
  });

  it("池空时该拍跳过,预热完成后自动续上", () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, REC); // 未 await flush:预热未完成,池空
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    a.update(0.5);
    expect(parent.children.filter((c) => c.visible)).toHaveLength(0); // 跳拍
  });

  it("配方缺失的 occupied 不发射", () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d);
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    a.update(2);
    expect(parent.children.filter((c) => c.visible)).toHaveLength(0);
  });

  it("状态切换 occupied → idle:飞行回收、run 清理", async () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, REC);
    await flush();
    a.update(0.5);
    const parent = d.getObjectByName("IdPipelineMaterialParent")!;
    expect(parent.children.filter((c) => c.visible).length).toBeGreaterThan(0);
    a.apply("EQ-1", "idle", d);
    expect(parent.children.filter((c) => c.visible)).toHaveLength(0); // 飞行回收
    a.update(2); // 不再发射
    expect(parent.children.filter((c) => c.visible)).toHaveLength(0);
  });

  it("reset 清动画态保留池;clear 连池销毁", async () => {
    const a = new Animator(fakeInstantiate);
    const d = makeDevice();
    a.apply("EQ-1", "occupied", d, REC);
    await flush();
    a.update(0.5);
    a.reset();
    const d2 = makeDevice();
    a.apply("EQ-2", "occupied", d2, ["a.json"]);
    await flush();
    a.update(0.5);
    // 池未销毁:reset 前预热的模型可被新设备复用
    const parent2 = d2.getObjectByName("IdPipelineMaterialParent")!;
    expect(parent2.children.filter((c) => c.visible).length).toBeGreaterThan(0);
    a.clear(); // 销毁后不再发射
    a.update(0.5);
    expect(parent2.children.filter((c) => c.visible)).toHaveLength(0);
  });
});
