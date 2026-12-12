// 关注梯度核心(d8 §5):名单解析(BFS + 缺省位姿推导)与三态可见性(active/ghost/hidden)。
// 纯逻辑 + 集合计算可单测;THREE 对象仅做几何/遍历操作,不依赖渲染循环。
import * as THREE from "three";

import { locateByName } from "./scene-locator";
import type { CameraPose } from "./camera-rig";
import type { TwinNodeConfig } from "./types";

/** 一条可关注名单项:BFS 命中的场景对象 + 归一化配置 + 推导后的相机位姿 */
export interface FocusEntry {
  config: TwinNodeConfig;
  object: THREE.Object3D;
  pose: CameraPose;
}

/** 关注栈的一帧:root 帧 object = 引擎 scene(查找范围 = 整个场景) */
export interface StackFrame {
  config: TwinNodeConfig;
  object: THREE.Object3D;
  pose: CameraPose;
  entries: FocusEntry[];
}

export interface VisibilitySets {
  normal: Set<THREE.Object3D>;
  ghost: Set<THREE.Object3D>;
  hidden: Set<THREE.Object3D>;
}

const AUTO_DIR = new THREE.Vector3(1, 0.75, 1).normalize();
const GHOST_OPACITY = 0.18;

/** 缺省位姿推导(d8 §3.2):focus 缺省 → 包围盒中心;position 缺省 → 中心沿对角方向按半径退距;
 *  distance/angle 缺省 → 继承父位姿。配置坐标为节点自身局部系——模型挪位时配置零改动(配置驱动),
 *  经自身 localToWorld 换算世界坐标。 */
export function derivePose(config: TwinNodeConfig, parentPose: CameraPose, object: THREE.Object3D): CameraPose {
  object.updateWorldMatrix(true, true); // 包围盒与局部坐标换算都要求全链矩阵最新
  const box = new THREE.Box3().setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(0.001, box.getSize(new THREE.Vector3()).length() / 2);

  const target = config.focus
    ? object.localToWorld(new THREE.Vector3(config.focus.x, config.focus.y, config.focus.z))
    : center;
  const position = config.camera?.position
    ? object.localToWorld(new THREE.Vector3(config.camera.position.x, config.camera.position.y, config.camera.position.z))
    : center.clone().add(AUTO_DIR.clone().multiplyScalar(radius * 2.2));
  const distance = config.camera?.distance ?? parentPose.distance ?? { min: radius * 0.6, max: radius * 8 };
  const angle = config.camera?.angle ?? parentPose.angle;
  return { target, position, distance, angle };
}

/**
 * 名单解析(d8 §3.3,决议 3):配置 children → 在 parent.object 子树中 BFS 逐名查找(首个命中即用),
 * 未命中 console.error + 该项失效;每项推导位姿。extraChildren 为运行期动态名单(设备/材料,§6)。
 */
export function resolveEntries(
  parent: { config: TwinNodeConfig; object: THREE.Object3D; pose: CameraPose },
  dynamicChildren?: TwinNodeConfig[],
): FocusEntry[] {
  const entries: FocusEntry[] = [];
  const names = new Set<string>();
  const collect = (list?: TwinNodeConfig[]): void => {
    for (const child of list ?? []) {
      if (!child.name || names.has(child.name)) continue;
      names.add(child.name);
      const object = locateByName(parent.object, child.name);
      if (!object) {
        console.error(`[DTWIN] 未找到节点: ${child.name}(该关注项已失效)`);
        continue;
      }
      entries.push({ config: child, object: object as THREE.Object3D, pose: derivePose(child, parent.pose, object as THREE.Object3D) });
    }
  };
  collect(parent.config.children);
  collect(dynamicChildren);
  return entries;
}

/** 汇集对象及其子树(可选排除某子树) */
function addSubtree(root: THREE.Object3D, set: Set<THREE.Object3D>, exclude?: THREE.Object3D): void {
  root.traverse((o) => {
    if (exclude && o === exclude) return;
    set.add(o);
  });
}

/**
 * 三态可见性(d8 §5.2,字面语义):进入 X 后——
 * - normal:X 的下级模型(栈顶展开集)及其子树 + 容器链
 * - hidden:下下级内容(展开集各自的下一级名单命中)及其子树;优先级最高
 * - ghost:其余一切(被注视的 X 自身壳、兄弟分支、道路等)——已进入内部(stack>1)时全场兜底;
 *   root 态不兜底(厂区装饰保持正常)
 * 背景(__ 前缀)不被三态应用处理——引擎背景永不透明化。
 */
export function computeVisibility(stack: StackFrame[]): VisibilitySets {
  const normal = new Set<THREE.Object3D>();
  const ghost = new Set<THREE.Object3D>();
  const hidden = new Set<THREE.Object3D>();
  if (stack.length === 0) return { normal, ghost, hidden };

  const top = stack[stack.length - 1]!;

  // hidden:栈顶各展开项的下一级名单命中(下下级)及其子树
  for (const entry of top.entries) {
    for (const child of entry.config.children ?? []) {
      if (!child.name) continue;
      const hit = locateByName(entry.object, child.name);
      if (hit) addSubtree(hit as THREE.Object3D, hidden);
    }
  }

  // normal:栈顶展开集整子树(下级模型)+ 容器链(链上跳过关注栈对象——被下钻者由兜底 ghost 负责)
  for (const entry of top.entries) addSubtree(entry.object, normal);
  const focusObjects = new Set(stack.map((f) => f.object));
  let cur: THREE.Object3D | null = top.object.parent;
  while (cur) {
    if (!focusObjects.has(cur)) normal.add(cur);
    cur = cur.parent;
  }

  // 全场兜底 ghost(已进入内部时):注视对象自身壳、兄弟分支、道路等"其他模型都半透明化"
  if (stack.length > 1) addSubtree(sceneRootOf(top.object), ghost);

  // 覆盖规则:hidden > normal > ghost
  for (const h of hidden) {
    normal.delete(h);
    ghost.delete(h);
  }
  for (const n of normal) ghost.delete(n);
  return { normal, ghost, hidden };
}

/** 向上找场景根(Object3D 无 getSceneRoot,沿 parent 链到顶) */
function sceneRootOf(object: THREE.Object3D): THREE.Object3D {
  let cur = object;
  while (cur.parent) cur = cur.parent;
  return cur;
}

/** 三态应用:遍历场景,按集合设置 visible 与材质透明度;__ 前缀背景与光源等非 Mesh 跳过。
 *  原始透明度记入 material.userData.__baseOpacity(首次记录),ghost = min(原始, 0.18)。 */
export function applyVisibility(scene: THREE.Scene, sets: VisibilitySets): void {
  scene.traverse((obj) => {
    if (obj.name.startsWith("__")) return; // 引擎背景
    const mesh = obj as THREE.Mesh;
    const inGhost = sets.ghost.has(obj);
    const inHidden = sets.hidden.has(obj);
    obj.visible = !inHidden;
    if (!(mesh as THREE.Mesh).isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const mat = m as THREE.MeshStandardMaterial & { __baseOpacity?: number };
      if (!mat) continue;
      if (mat.__baseOpacity === undefined) mat.__baseOpacity = mat.opacity;
      mat.transparent = true;
      if (inHidden) continue;
      mat.opacity = inGhost ? Math.min(mat.__baseOpacity, GHOST_OPACITY) : mat.__baseOpacity;
    }
  });
}
