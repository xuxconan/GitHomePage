// 悬停高亮 v2(d8 契约 highlight(NODE, color?)):外轮廓发光——背面壳膨胀描边
// (克隆几何 + BackSide + ShaderMaterial 沿法线膨胀,无需后处理管线);颜色可配(不传 = 隐藏高亮);
// 轮廓壳挂独立组(__ 前缀,三态/拾取均不作用),每帧同步源对象 matrixWorld。
// 观感不满意时的备选升级:OutlinePass + Bloom(接口不变,只换实现)。
import * as THREE from "three";

const VERTEX = `
  uniform float uOffset;
  void main() {
    vec3 pos = position + normal * uOffset;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;
const FRAGMENT = `
  uniform vec3 uColor;
  void main() { gl_FragColor = vec4(uColor, 0.95); }
`;

interface OutlineMesh {
  source: THREE.Mesh;
  shell: THREE.Mesh;
}

export class Outliner {
  /** 轮廓壳容器:挂场景根,__ 前缀规避树操作与拾取 */
  readonly group = new THREE.Group();
  private items: OutlineMesh[] = [];
  private material: THREE.ShaderMaterial;

  constructor() {
    this.group.name = "__outline__";
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uColor: { value: new THREE.Color(0x4be1c3) }, uOffset: { value: 0.1 } },
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
    });
  }

  /** highlight(NODE, color?):对节点子树的可见 Mesh 生成膨胀壳;color 缺省 = 隐藏高亮 */
  show(node: THREE.Object3D, color?: string): void {
    if (!color) {
      this.hide();
      return;
    }
    this.hide();
    this.material.uniforms.uColor.value = new THREE.Color(color);
    const box = new THREE.Box3().setFromObject(node);
    const radius = Math.max(0.001, box.getSize(new THREE.Vector3()).length() / 2);
    // 膨胀量:按包围盒半径比例并设下限——小建筑在总览镜头下的边缘露出也要可辨(目视调参项)
    this.material.uniforms.uOffset.value = Math.max(radius * 0.12, 0.7);
    node.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as THREE.Mesh).isMesh || !obj.visible) return;
      const shell = new THREE.Mesh(mesh.geometry, this.material);
      shell.matrixAutoUpdate = false;
      shell.frustumCulled = false;
      shell.renderOrder = 999;
      this.group.add(shell);
      this.items.push({ source: mesh, shell });
    });
    this.sync();
  }

  hide(): void {
    for (const item of this.items) this.group.remove(item.shell);
    this.items = [];
  }

  /** 帧钩子:同步轮廓壳世界矩阵(源对象可能随动画/装载变化) */
  sync(): void {
    for (const item of this.items) {
      item.source.updateWorldMatrix(true, false);
      item.shell.matrix.copy(item.source.matrixWorld);
    }
  }
}
