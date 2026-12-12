// 演示 prefab 生成脚本（d8 步骤②）：用 three 在 node 下构建简单几何组合，
// 经 Object3D.toJSON() 产出 ObjectLoader 可解析的 JSON 到
// src/modules/Admin/modules/DTWIN/modules/Screen/assets/prefabs/。
// 模型与代码解耦：这些文件就是"美术资产"，后续替换为真 glb 时配置与引擎代码零改动。
// 运行：node scripts/gen-twin-prefabs.mjs
import * as THREE from "three";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/modules/Admin/modules/DTWIN/modules/Screen/assets/prefabs",
);

/** 标准盒网格（MeshStandardMaterial，世界灯光照明） */
function box(name, [w, h, d], color, opts = {}) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({
      color,
      transparent: opts.opacity !== undefined,
      opacity: opts.opacity ?? 1,
      roughness: 0.6,
      metalness: 0.15,
      emissive: opts.emissive ?? 0x000000,
    }),
  );
  mesh.name = name;
  if (opts.position) mesh.position.set(...opts.position);
  return mesh;
}

/** 建筑外壳：半透明体块 + 底部描边板（总览时"建筑"的可读轮廓）。
 *  注意：只用 ObjectLoader 白名单内的几何（Mesh + Box/Cylinder/Plane 等）——
 *  EdgesGeometry/LineSegments 无 fromJSON，反序列化会抛 TypeError。 */
function shell(name, [w, h, d], position) {
  const group = new THREE.Group();
  group.name = name;
  const body = box(`${name}_Body`, [w, h, d], 0x7fb2d9, { opacity: 0.15, position: [0, h / 2, 0] });
  group.add(body);
  const skirt = box(`${name}_Skirt`, [w + 0.6, 0.18, d + 0.6], 0x2c4a63, { position: [0, 0.09, 0] });
  group.add(skirt);
  group.position.set(...position);
  return group;
}

/** 楼层：薄楼板 + 板上两间车间（矮隔间半透明体块）。车间 Group 是设备的挂载点（loadEquipments 动态加载）。 */
function floor(name, position, workshopNames, workshopColors) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(...position);
  group.add(box(`${name}_Slab`, [20, 0.4, 14], 0x3a4a5a, { position: [0, 0.2, 0] }));
  workshopNames.forEach((wsName, i) => {
    const workshop = new THREE.Group();
    workshop.name = wsName;
    workshop.position.set(i === 0 ? -5 : 5, 0.4, 0);
    workshop.add(box(`${wsName}_Cabin`, [8, 2.6, 6], workshopColors[i % workshopColors.length], { opacity: 0.3, position: [0, 1.3, 0] }));
    group.add(workshop);
  });
  return group;
}

/** 建筑：外壳 + 两层楼层（楼层/车间随园区一次性加载，无需 init_func） */
function building(name, position) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(...position);
  group.add(shell(`${name}_Shell`, [24, 8, 16], [0, 0, 0]));
  group.add(floor(`${name}_F1`, [0, 0.2, 0], [`${name}_WS_1`, `${name}_WS_2`], [0x46c78c, 0xe0a458]));
  group.add(floor(`${name}_F2`, [0, 4.2, 0], [`${name}_WS_3`, `${name}_WS_4`], [0x5aa2e0, 0xb07fe0]));
  return group;
}

/** 园区 prefab：三栋建筑（内部楼层/车间齐全）。背景地面/灯光由引擎提供，不入 prefab。 */
function buildFactory() {
  const root = new THREE.Group();
  root.name = "Factory";
  root.add(building("Building_A", [-35, 0, -10]));
  root.add(building("Building_B", [0, 0, -10]));
  root.add(building("Building_C", [35, 0, -10]));
  // 园区装饰：道路轴线（地面上的亮线条，非关注对象——不在配置名单，三态规则下作 ghost）
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(150, 3),
    new THREE.MeshStandardMaterial({ color: 0x2f3f4f, roughness: 0.9 }),
  );
  road.name = "Factory_Road";
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.02, 6);
  root.add(road);
  return root;
}

/** 设备 prefab（通用机床，d8 步骤⑤由 loadEquipments 按服务端数据实例化 3 台）：
 *  底座 + 主轴 + 传送带（name 含 "belt"，步骤⑤ animator 按约定查找驱动履带方块循环）。 */
function buildEquipment() {
  const root = new THREE.Group();
  root.name = "Equipment";
  root.add(box("EQ_Base", [1.6, 0.5, 1.2], 0x4a5a6a, { position: [0, 0.25, 0] }));
  root.add(box("EQ_Column", [0.6, 1.2, 0.6], 0x5a6a7a, { position: [-0.4, 1.0, 0] }));
  const spindle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.9, 16),
    new THREE.MeshStandardMaterial({ color: 0x8a9aaa, roughness: 0.4, metalness: 0.5 }),
  );
  spindle.name = "EQ_Spindle";
  spindle.position.set(-0.4, 1.9, 0);
  root.add(spindle);
  root.add(box("EQ_belt", [3.2, 0.16, 0.7], 0x33414f, { position: [1.2, 0.42, 0] }));
  return root;
}

/** 材料 prefab（原料箱：小方块组，d8 步骤⑤由 loadMaterials 按服务端物料实例化） */
function buildMaterial() {
  const root = new THREE.Group();
  root.name = "Material";
  root.add(box("MAT_Box", [0.55, 0.55, 0.55], 0xc9a84c, { position: [0, 0.28, 0] }));
  root.add(box("MAT_Lid", [0.62, 0.12, 0.62], 0xa8883a, { position: [0, 0.6, 0] }));
  return root;
}

mkdirSync(OUT_DIR, { recursive: true });
const prefabs = [
  ["factory.json", buildFactory()],
  ["equipment.json", buildEquipment()],
  ["material.json", buildMaterial()],
];
for (const [file, object] of prefabs) {
  // 关键:node 下没有渲染循环,updateMatrixWorld 不会自动执行——Object3D.matrix 保持单位阵,
  // 而 toJSON 序列化的是 matrix(非 position),不刷新会把所有变换序列化成原点
  object.updateMatrixWorld(true);
  writeFileSync(resolve(OUT_DIR, file), JSON.stringify(object.toJSON(), null, 1), "utf8");
  console.log(`prefab 已生成: ${file}`);
}
