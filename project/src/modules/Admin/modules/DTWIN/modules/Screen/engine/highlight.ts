// hover 高亮(d8 决议 4):外轮廓发光——背面壳膨胀描边(克隆几何 + BackSide + ShaderMaterial
// 沿法线膨胀),无需后处理管线;轮廓壳挂独立组(__ 前缀,三态应用与 BFS 查找均跳过),
// 每帧同步源对象 matrixWorld(帧钩子)。观感不足时备选升级 OutlinePass+Bloom(接口不变)。
import * as THREE from "three";

import type { FocusEntry } from "./focus";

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
  /** 轮廓壳容器:挂场景根,__ 前缀规避三态/BFS */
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

  /** 高亮名单项:对可见 Mesh 克隆几何生成膨胀壳 */
  show(entry: FocusEntry): void {
    this.hide();
    const box = new THREE.Box3().setFromObject(entry.object);
    const radius = Math.max(0.001, box.getSize(new THREE.Vector3()).length() / 2);
    this.material.uniforms.uOffset.value = radius * 0.025;
    entry.object.traverse((obj) => {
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

  /** 帧钩子:同步轮廓壳世界矩阵(源对象可能随动画/加载变化) */
  sync(): void {
    for (const item of this.items) {
      item.source.updateWorldMatrix(true, false);
      item.shell.matrix.copy(item.source.matrixWorld);
    }
  }
}
