// 拾取 v2(d8 规则 7):raycast 的 intersectObjects 只包含**下一层配置组节点及其子树**(编排层 rebuild 传入);
// 命中物沿父链归属到最近的配置组(matcher.matchHitToGroup,最深匹配),NODE = 命中的具体实例节点。
import * as THREE from "three";

import { matchHitToGroup, type GroupBinding } from "./matcher";

export interface PickHit {
  /** 命中的配置组标识(编排层给的组引用键) */
  id: string;
  /** 命中的具体实例节点(通配多实例时的 NODE) */
  node: THREE.Object3D;
}

export class Picker {
  private raycaster = new THREE.Raycaster();
  private bindings: GroupBinding<THREE.Object3D>[] = [];

  /** 每次焦点层变化后由编排层重建:下层各配置组的节点集合 */
  rebuild(bindings: GroupBinding<THREE.Object3D>[]): void {
    this.bindings = bindings;
  }

  /** ndc 坐标拾取:只在下层配置组子树内检测(当前层节点不参与互动);命中即归属最深配置组 */
  pick(camera: THREE.Camera, ndc: { x: number; y: number }): PickHit | null {
    if (this.bindings.length === 0) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    const roots = this.bindings.flatMap((b) => [...b.nodes]);
    if (roots.length === 0) return null;
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      const matched = matchHitToGroup<THREE.Object3D>(hit.object, this.bindings);
      if (matched) return { id: matched.id, node: matched.node };
    }
    return null;
  }
}
