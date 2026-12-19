// 树操作(d8 契约方法底层实现):hideTree / showTree / translucent(rootName, alpha)。
// 按字面语义执行——translucent 直接把子树全部 Mesh 的不透明度设为 alpha(目标态"设为 1"即恢复不透明)。
// 根参数双态:**名字**(全局 BFS 定位)或**节点对象**(回调保留字 NODE 直接传入的实例)。
import * as THREE from "three";

import { locateByName } from "./scene-locator";

export type SceneNode = THREE.Object3D;
export type SubtreeRoot = string | THREE.Object3D;

/** 名字 → 全局 BFS 定位;对象 → 原样;定位失败 console.error + null */
export function resolveSubtreeRoot(scene: THREE.Scene, root: SubtreeRoot): THREE.Object3D | null {
  if (typeof root !== "string") return root;
  const found = locateByName(scene, root) as THREE.Object3D | null;
  if (!found) console.error(`[DTWIN] 树操作未找到节点: ${root}`);
  return found;
}

/** hideTree/showTree:切换子树可见性(含根) */
export function setSubtreeVisible(scene: THREE.Scene, root: SubtreeRoot, visible: boolean): boolean {
  const rootObj = resolveSubtreeRoot(scene, root);
  if (!rootObj) return false;
  rootObj.traverse((o) => { o.visible = visible; });
  return true;
}

/** translucent:子树全部 Mesh 的不透明度按 alpha 生效(0~1)。
 *  模型自带透明性的材质(编辑器预开 transparent)首次遇到时记录原始形态到 userData;
 *  alpha < 1 → 字面半透明;alpha ≥ 1 → **恢复模型原始透明度**(保留编辑器预设,如 0.3 玻璃),而非字面 1。 */
export function setSubtreeOpacity(scene: THREE.Scene, root: SubtreeRoot, alpha: number): boolean {
  const rootObj = resolveSubtreeRoot(scene, root);
  if (!rootObj) return false;
  rootObj.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      const mat = m as THREE.MeshStandardMaterial & { __modelTransparent?: boolean; __modelOpacity?: number };
      if (mat.__modelTransparent === undefined) {
        mat.__modelTransparent = mat.transparent;
        mat.__modelOpacity = mat.opacity;
      }
      if (alpha < 1) {
        mat.transparent = true;
        mat.opacity = alpha;
      } else {
        mat.transparent = mat.__modelTransparent === true;
        mat.opacity = mat.__modelOpacity ?? 1;
      }
      mat.needsUpdate = true; // 强制刷新(用户裁决):运行时切 transparent/opacity 存在渲染不生效的情况
    }
  });
  return true;
}

/** 全局定位节点(名字 → 对象;BFS 首个命中) */
export function locate(scene: THREE.Scene, name: string): THREE.Object3D | null {
  return locateByName(scene, name) as THREE.Object3D | null;
}
