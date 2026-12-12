// 拾取(d8 §5.1):raycast 命中 mesh 后沿 parent 链找"可关注名单"注册项;
// 只在名单对象上拾取(ghost/hidden 不响应),flyTo 缓动期间由调用方禁用。
import * as THREE from "three";

import type { FocusEntry } from "./focus";

export class Picker {
  private raycaster = new THREE.Raycaster();
  /** 可关注对象 → 名单项(每次可见性应用后由 controller rebuild) */
  private registry = new Map<THREE.Object3D, FocusEntry>();

  rebuild(entries: FocusEntry[]): void {
    this.registry.clear();
    for (const entry of entries) this.registry.set(entry.object, entry);
  }

  /** ndc 坐标拾取:命中物沿 parent 链查注册表;ghost/hidden 不在 roots 中天然不响应 */
  pick(camera: THREE.Camera, ndc: { x: number; y: number }): FocusEntry | null {
    if (this.registry.size === 0) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
    const roots = [...this.registry.keys()];
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        const entry = this.registry.get(cur);
        if (entry) return entry;
        cur = cur.parent;
      }
    }
    return null;
  }
}
