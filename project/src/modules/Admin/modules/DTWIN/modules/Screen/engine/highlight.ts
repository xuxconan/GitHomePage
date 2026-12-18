// 悬停高亮 v2.2(d8 契约 highlight(NODE, color?)):**OutlinePass 后处理描边**(three 官方
// examples 方案:选中遮罩 + 高斯膨胀 + 深度边缘检测合成)——任意几何形状描边稳定,不像旧
// 背面壳膨胀(模型空间外拓:近粗远细/硬边盒状棱处断裂)与旧 Fresnel 边缘光(硬边几何呈
// 面覆盖而非轮廓);被遮挡轮廓以暗色隐现。Pass 由 bind 创建、controller 装配入 world 后
// 处理链;接口不变(bind/show/hide),实现可再换。
import * as THREE from "three";

import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";

export class Outliner {
  private outlinePass: OutlinePass | null = null;

  /** 装配(world 建立后调用):创建 OutlinePass 并返回,由 controller 挂入 world.composer */
  bind(scene: THREE.Scene, camera: THREE.Camera, size: THREE.Vector2): OutlinePass {
    this.outlinePass = new OutlinePass(size, scene, camera);
    // 参数经官方 demo 对照 + 用户目视调参定值:strength = 描边宽度(3);glow = 边缘发光(1);
    // thickness = 稀释度(越大越透明,并非宽度——实测语义与命名相反,官方 1)
    this.outlinePass.edgeStrength = 3;
    this.outlinePass.edgeGlow = 1;
    this.outlinePass.edgeThickness = 1;
    this.outlinePass.pulsePeriod = 0;
    // 无选中时整条 pass 跳过(省每帧遮罩渲染+边缘检测的开销)
    this.outlinePass.enabled = false;
    return this.outlinePass;
  }

  /** highlight(NODE, color?):选中节点子树描边(OutlinePass 自行遍历子树);color 缺省 = 隐藏高亮 */
  show(node: THREE.Object3D, color?: string): void {
    if (!color || !this.outlinePass) {
      this.hide();
      return;
    }
    const colorObj = new THREE.Color(color);
    this.outlinePass.visibleEdgeColor.copy(colorObj);
    this.outlinePass.hiddenEdgeColor.copy(colorObj).multiplyScalar(0.25); // 被遮挡轮廓:暗色隐现
    this.outlinePass.selectedObjects = [node];
    this.outlinePass.enabled = true;
  }

  hide(): void {
    if (!this.outlinePass) return;
    this.outlinePass.selectedObjects = [];
    this.outlinePass.enabled = false;
  }
}
