// three.js 在线编辑器场景提取脚本:官方编辑器 File > Save 保存的是整个工程
// { metadata, project, camera, scene: <Scene.toJSON()>, ... }——无法按节点导出。
// 本脚本对 scene.object 的**首层节点**逐个做"子图手术":按 uuid 收集该节点子树引用的
// geometry/material/texture/image,构造独立的标准 ObjectLoader JSON(引擎 loader 可直接实例化)。
// 纯 JSON 处理零运行时依赖(node 下贴图解码缺 DOM 也不受影响,data URL 原样搬运)。
// 用法:node scripts/extract-editor-scene.mjs <project.json> <输出目录>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [, , srcArg, outArg] = process.argv;
if (!srcArg || !outArg) {
  console.error("用法: node scripts/extract-editor-scene.mjs <project.json> <输出目录>");
  process.exit(1);
}

const project = JSON.parse(readFileSync(resolve(srcArg), "utf8"));
const sceneJson = project.scene;
if (!sceneJson?.object) {
  console.error("该文件不是 three.js 编辑器 Save 格式(缺少 scene.object)");
  process.exit(1);
}

// uuid 索引(geometries/materials/textures/images 可能混有 id 之外的字段,一律按 uuid)
const indexOf = (list) => {
  const map = new Map();
  for (const item of list ?? []) if (item?.uuid) map.set(item.uuid, item);
  return map;
};
const geometries = indexOf(sceneJson.geometries);
const materials = indexOf(sceneJson.materials);
const textures = indexOf(sceneJson.textures);
const images = indexOf(sceneJson.images);

function walkObject(node, visit) {
  visit(node);
  for (const child of node.children ?? []) walkObject(child, visit);
}

/** 提取一个首层节点 → 独立 ObjectLoader JSON(每节点独立收集依赖,互不串台) */
function extractNode(node) {
  const picked = { geometries: new Set(), materials: new Set(), textures: new Set(), images: new Set() };

  /** 材质 JSON 里引用贴图 uuid 的字段值都是裸 uuid 字符串——值命中 texture 索引即视为引用 */
  const pickMaterial = (uuid) => {
    if (!uuid || picked.materials.has(uuid)) return;
    const mat = materials.get(uuid);
    if (!mat) return;
    picked.materials.add(uuid);
    for (const value of Object.values(mat)) {
      if (typeof value === "string" && textures.has(value)) {
        pickTexture(value);
      } else if (Array.isArray(value)) {
        for (const v of value) if (typeof v === "string" && textures.has(v)) pickTexture(v);
      }
    }
  };
  const pickTexture = (uuid) => {
    if (!uuid || picked.textures.has(uuid)) return;
    const tex = textures.get(uuid);
    if (!tex) return;
    picked.textures.add(uuid);
    if (tex.image && images.has(tex.image)) picked.images.add(tex.image);
  };

  walkObject(node, (o) => {
    if (o.geometry) picked.geometries.add(o.geometry);
    if (typeof o.material === "string") pickMaterial(o.material);
    else if (Array.isArray(o.material)) o.material.forEach(pickMaterial);
  });
  return {
    metadata: { ...(sceneJson.metadata ?? {}), type: "Object", generator: "extract-editor-scene.mjs" },
    geometries: [...picked.geometries].map((u) => geometries.get(u)),
    materials: [...picked.materials].map((u) => materials.get(u)),
    textures: [...picked.textures].map((u) => textures.get(u)),
    images: [...picked.images].map((u) => images.get(u)),
    object: node,
  };
}

mkdirSync(resolve(outArg), { recursive: true });

const safeName = (name, fallback) => (name || "").trim().replace(/[^\w-]+/g, "_") || fallback;

let index = 0;
const outputs = [];
for (const node of sceneJson.object.children ?? []) {
  index += 1;
  const name = safeName(node.name, `Node_${index}`);
  // 节点级制作时常把整组 visible 关掉(如制作中的 Equipment):prefab 根强制可见,子级保持原状
  const rootJson = { ...node, visible: true };
  const json = extractNode(rootJson);
  const file = resolve(outArg, `${name}.json`);
  writeFileSync(file, JSON.stringify(json, null, 1), "utf8");
  let meshes = 0;
  walkObject(node, (o) => { if (o.type === "Mesh") meshes += 1; });
  const kb = (readFileSync(file).length / 1024).toFixed(1);
  const texInfo = json.textures.length > 0 ? ` 贴图=${json.textures.length}` : "";
  outputs.push(name);
  console.log(`${name}.json  <- ${node.type} "${node.name}"  meshes=${meshes}${texInfo}  ${kb}KB`);
}
console.log(`完成:${index} 个首层节点已导出到 ${resolve(outArg)}`);
console.log(`节点清单: ${outputs.join(", ")}`);
