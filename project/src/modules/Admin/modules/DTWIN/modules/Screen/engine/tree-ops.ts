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
 *  模型原始 opacity 由 loader 记录于材质 userData(__modelOpacity,强制 transparent 前落账;
 *  首遇无记录时兜底记当前值)。分流:
 *  alpha < 1 → 字面半透明:transparent=true + **depthWrite=false**(bug2 根因修复,3D 惯例做法)——
 *  全部材质同处透明队列,若透明面仍写深度,先画的面把后画的物体整体深度剔除(排序随视角翻转 →
 *  "实心楼/透视到 indoor 底下"类症状),关闭后谁也剔不掉谁,统一按中心距离从远到近排序混合;
 *  alpha ≥ 1 → 按原始 opacity 分流恢复:原 opacity < 1 为编辑器预设真透明(如 0.3 玻璃)——保留
 *  transparent=true + depthWrite=false(排序混合且不剔别人);原 opacity ≥ 1 为原始不透明——
 *  transparent=**false** + depthWrite=true **回不透明队列**(从前到后先画+写深度,半透明物体在后被
 *  正确剔除、在前正确混合,标准管线)。**回队列是关键**:transparent=true 且 α=1 的"恢复态"仍留在
 *  透明队列按中心距离排序,落在半透明物体之后(更近)时用不透明像素整片覆盖先画者——Indoor/聚焦
 *  设备排序翻转即产生"底座/整台设备/大片材料消失、面板只剩实体背景处"类症状。 */
export function setSubtreeOpacity(scene: THREE.Scene, root: SubtreeRoot, alpha: number): boolean {
  const rootObj = resolveSubtreeRoot(scene, root);
  if (!rootObj) return false;
  rootObj.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!(mesh as THREE.Mesh).isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      const mat = m as THREE.MeshStandardMaterial & { userData: Record<string, unknown> };
      if (mat.userData.__modelOpacity === undefined) mat.userData.__modelOpacity = mat.opacity;
      const modelOpacity = mat.userData.__modelOpacity as number;
      if (alpha < 1) {
        mat.transparent = true;
        mat.opacity = alpha;
        mat.depthWrite = false; // 透明面不写深度:按排序混合,无互相剔除(半透明观感随角度稳定的根)
      } else if (modelOpacity < 1) {
        mat.transparent = true; // 编辑器预设真透明(如 0.3 玻璃):保留透明队列排序混合
        mat.opacity = modelOpacity;
        mat.depthWrite = false;
      } else {
        mat.transparent = false; // 原始不透明:回不透明队列(标准管线,见函数头注释)
        mat.opacity = modelOpacity;
        mat.depthWrite = true;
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
