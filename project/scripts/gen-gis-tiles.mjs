// GIS 离线瓦片瘦包生成器（d9 G1，2026-12-22）：下载 Esri World Dark Gray Canvas z4~z9 瓦片到 project/public/tiles/。
// 用途 = 在线瓦片的兜底层（外源失效/无网时 z4~z9 仍有同风格底图，地图不白屏）；
// 在线层 z10~z16 运行时直连 Esri，不入包（避免上万小文件进 git）。
// 首选源 Carto dark_all 匿名瓦片已被官方要求 API key（2026-12-22 实测全量返回"API KEY REQUIRED"占位图），
// 改用 Esri ArcGIS 免 key 栅格服务：暗色真实街道 + 标注层，贴合系统暗色主题。
// 范围 = 供应商 + 工厂覆盖的 bbox（合肥~上海/宁波一带含余量）；礼貌抓取：串行 + 250ms 间隔 + UA 标识 + 幂等跳过。
// 版权：Tiles © Esri — Source: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community
//（Map.vue attribution 同步标注），仅作个人演示用途。
import { existsSync, mkdirSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_ROOT = join(ROOT, "public", "tiles");
/** 两层服务：base 暗色底图 + reference 街道标注（Esri y/x 顺序，与 XYZ 常规相反） */
const SERVICES = [
  { dir: "dark_base", url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}` },
  { dir: "dark_ref", url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}` },
];

/** 覆盖 bbox：庐州(合肥 117.28) ~ 上海(121.5) ~ 宁波(121.6)，含少量余量 */
const BBOX = { minLon: 115.5, maxLon: 122.8, minLat: 28.5, maxLat: 33.0 };
const ZOOMS = [4, 5, 6, 7, 8, 9];
const DELAY_MS = 250;
const UA = "GitHomePage-demo/1.0 (personal portfolio demo; contact: repo owner)";

/** 经纬度 → Web Mercator 瓦片号（含 bbox 四角展开的整数范围） */
function tileRange(z) {
  const n = 2 ** z;
  const clampLat = (lat) => Math.max(Math.min(lat, 85.05112878), -85.05112878);
  const xOf = (lon) => Math.floor(((lon + 180) / 360) * n);
  const yOf = (lat) => {
    const rad = (clampLat(lat) * Math.PI) / 180;
    return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  };
  return {
    xMin: Math.min(xOf(BBOX.minLon), xOf(BBOX.maxLon)),
    xMax: Math.max(xOf(BBOX.minLon), xOf(BBOX.maxLon)),
    yMin: Math.min(yOf(BBOX.maxLat), yOf(BBOX.minLat)),
    yMax: Math.max(yOf(BBOX.maxLat), yOf(BBOX.minLat)),
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const plan = [];
  for (const z of ZOOMS) {
    const { xMin, xMax, yMin, yMax } = tileRange(z);
    for (let x = xMin; x <= xMax; x += 1) {
      for (let y = yMin; y <= yMax; y += 1) plan.push({ z, x, y });
    }
  }
  console.log(`[gen-gis-tiles] 计划 ${plan.length} 张 × ${SERVICES.length} 层（z${ZOOMS.join("~z")}，bbox ${JSON.stringify(BBOX)}）→ ${OUT_ROOT}`);

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;
  let done = 0;
  for (const service of SERVICES) {
    const outDir = join(OUT_ROOT, service.dir);
    for (const { z, x, y } of plan) {
      const file = join(outDir, String(z), String(x), `${y}.png`);
      done += 1;
      if (existsSync(file)) {
        skipped += 1;
        continue;
      }
      try {
        const res = await fetch(service.url(z, x, y), { headers: { "User-Agent": UA } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        mkdirSync(dirname(file), { recursive: true });
        await writeFile(file, buf);
        downloaded += 1;
      } catch (e) {
        failed += 1;
        console.warn(`[gen-gis-tiles] 失败 ${service.dir} z${z}/${x}/${y}: ${e.message}`);
      }
      if (done % 40 === 0) console.log(`[gen-gis-tiles] 进度 ${done}/${plan.length * SERVICES.length}（新下 ${downloaded} / 已有 ${skipped} / 失败 ${failed}）`);
      await sleep(DELAY_MS);
    }
  }
  console.log(`[gen-gis-tiles] 完成：新下 ${downloaded} / 已有 ${skipped} / 失败 ${failed}`);
  if (failed > 0) process.exitCode = 1; // 失败可重跑（幂等），但退出码提示人工复查
}

main();
