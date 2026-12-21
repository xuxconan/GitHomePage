// prefab 装载(d8 §7):按扩展名分发——.glb/.gltf → GLTFLoader,其余 → ObjectLoader(three JSON);
// vite ?url import 取资产 URL;模板缓存 + 实例化(clone)——设备等同一 prefab 多实例,
// 且各实例材质必须独立(步骤⑤按设备状态换色/换动画),instantiate 对每个 Mesh 克隆材质。
import * as THREE from "three";
import { ObjectLoader } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const prefabModules = import.meta.glob("../assets/prefabs/*", { query: "?url", import: "default", eager: true }) as Record<string, string>;

/** 文件名 → 资产 URL(如 "factory.json");找不到 throw(配置/代码引用了不存在的资产) */
export function prefabUrl(file: string): string {
  const key = Object.keys(prefabModules).find((k) => k.endsWith(`/${file}`));
  if (!key) throw new Error(`prefab 资产不存在: ${file}`);
  return prefabModules[key]!;
}

const templates = new Map<string, Promise<THREE.Object3D>>();

/** 装载模板(幂等缓存) */
function loadTemplate(file: string): Promise<THREE.Object3D> {
  const cached = templates.get(file);
  if (cached) return cached;
  const url = prefabUrl(file);
  const task = /\.glb$|\.gltf$/i.test(file)
    ? new GLTFLoader().loadAsync(url).then((gltf) => gltf.scene)
    : new ObjectLoader().loadAsync(url);
  templates.set(file, task);
  // 装载时强制开启所有材质的 transparent(用户裁决):编辑器导出的材质默认未勾选透明,
  // 运行时从 false 切 true 的半透明切换存在渲染不生效的问题——创建即透明则切换可靠;
  // opacity 保持原值(1),不影响常态不透明观感。
  // 强制前把编辑器原始 opacity 记入 userData(Material.clone 深拷贝 userData,跨实例克隆存活)——
  // 恢复不透明时据此分流:原 opacity<1 保留透明预设(如 0.3 玻璃),≥1 回不透明队列(setSubtreeOpacity)
  task.then((template) => {
    template.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as THREE.Mesh).isMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        const mat = m as THREE.Material & { userData: Record<string, unknown> };
        mat.userData.__modelOpacity = mat.opacity;
        mat.transparent = true;
      }
    });
  });
  return task;
}

/**
 * 实例化:模板 clone(true) + 每个 Mesh 独立材质(共享模板材质会导致换色串台)。
 * 调用方负责命名实例根节点(如设备实例名 = 数据 id "EQ-001")并挂到实例容器。
 */
export async function instantiatePrefab(file: string): Promise<THREE.Object3D> {
  const template = await loadTemplate(file);
  const instance = template.clone(true);
  instance.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map((m) => m.clone());
    } else if (mesh.isMesh) {
      mesh.material = (mesh.material as THREE.Material).clone();
    }
  });
  return instance;
}
