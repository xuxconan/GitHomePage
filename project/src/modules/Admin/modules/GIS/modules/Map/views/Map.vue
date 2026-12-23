<script setup lang="ts">
// GIS 物流地图（d9 立项 2026-12-22；G1+G2 底座动线 / G4a 路网最短路 2026-12-23）：Leaflet 底图 + 供应商发货点
// + 采购单动线（shipFrom → FACTORY_ADDRESS，沿真实公路网最短路绕行，roadnet.ts snap + Dijkstra；
//   路网缺失/不可达自动回退直线）+ 虚构物流枢纽点（LOGISTICS_HUBS，用户裁决的"额外地点"）。
// 混合瓦片（用户裁决）：z4~z9 离线瘦包兜底（public/tiles，scripts/gen-gis-tiles.mjs 生成，外源失效只丢细节不白屏）
// + z10~z16 运行时在线 Esri 暗色瓦片（拟真街道级细节）。
// 【换源记录 2026-12-22】原定 Carto dark_all 匿名瓦片已被官方要求 API key（实测全量返回"API KEY REQUIRED"
// 占位图），改用 Esri ArcGIS 免 key 栅格服务：World_Dark_Gray_Base（暗色底图）+ World_Dark_Gray_Reference
//（街道标注层），两层叠加=暗色真实街道地图，贴合系统暗色主题。注意 Esri URL 为 tile/{z}/{y}/{x} 顺序。
// attribution 规范标注（Esri/OSM 版权要求）。G3 交互详情卡 / G4b 在途动画留待后续步骤。
import { onBeforeUnmount, onMounted, ref } from "vue";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";

import { FACTORY_ADDRESS } from "../../../../Server/core";
import GisMapController, { type RouteView } from "../controller";
import { buildRoadGraph, LOGISTICS_HUBS, routePolyline, type RoadGraph } from "../roadnet";

const controller = GisMapController.Inst;

/** 底图 attribution（Esri/OSM 双版权，规范要求） */
const ATTRIBUTION = "Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, &copy; <a href='https://www.openstreetmap.org/copyright' target='_blank'>OpenStreetMap</a> contributors, and the GIS user community";

/** 在线 Esri 服务基址（z10~z16；URL 为 tile/{z}/{y}/{x}，Leaflet 直接按令牌替换） */
const ESRI_BASE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const ESRI_REF_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

/** 离线瘦包覆盖范围 = 供应商 + 工厂 bbox（包外区域 z4~z9 无瓦片，bounds 限制即不请求不露破图） */
const OFFLINE_BOUNDS = L.latLngBounds([28.5, 115.5], [33, 122.8]);

const mapHost = ref<HTMLDivElement | null>(null);
let map: L.Map | null = null;
/** 地图图层组（数据重查后整体重建，避免残留旧点位/旧动线） */
let layerGroup: L.LayerGroup | null = null;
/** 真实公路网（public/gis/roads.json，gen-gis-roads.mjs 产出）：加载失败保持 null → 动线回退直线 */
let roadGraph: RoadGraph | null = null;

/** 装载公路网（失败仅告警——演示环境断网/文件缺失时动线自动退化为直线，不阻断地图） */
async function loadRoadGraph(): Promise<void> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}gis/roads.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    roadGraph = buildRoadGraph((await res.json()) as Parameters<typeof buildRoadGraph>[0]);
  } catch (e) {
    console.warn("[gis] 路网加载失败，动线回退直线", e);
    roadGraph = null;
  }
}

/** 工厂收货点（动线终点，绿色高亮） */
function factoryMarker(): L.CircleMarker {
  return L.circleMarker([FACTORY_ADDRESS.lat, FACTORY_ADDRESS.lng], {
    radius: 9,
    color: "#4dba87",
    weight: 2,
    fillColor: "#4dba87",
    fillOpacity: 0.9,
  }).bindTooltip("庐州工厂 · 原料仓收货点", { direction: "top", offset: [0, -8] });
}

/** 供应商发货点（弱化圆点 + 名称标签） */
function supplierMarkers(): L.CircleMarker[] {
  return controller.SupplierPoints().map(({ name, address }) =>
    L.circleMarker([address.lat, address.lng], {
      radius: 5,
      color: "#e6edf3",
      weight: 1.5,
      fillColor: "#9aa7b4",
      fillOpacity: 0.85,
    }).bindTooltip(name, { direction: "top", offset: [0, -6] }),
  );
}

/** 虚构物流枢纽（菱形小标 + 名称）：仅展示性点位，snap 位置即真实干线走廊 */
function hubMarkers(): L.Marker[] {
  const icon = L.divIcon({
    className: "gis-map__hub",
    html: "<span class='gis-map__hub-diamond'></span>",
    iconSize: [10, 10],
    iconAnchor: [5, 5],
  });
  return LOGISTICS_HUBS.map((hub) => L.marker([hub.lat, hub.lng], { icon }).bindTooltip(hub.name, { direction: "top", offset: [0, -6] }));
}

/** 采购单动线（shipFrom → 工厂，状态着色）：路网可用走最短路折线（含两端接驳段），否则直线 */
function routeLines(): L.Polyline[] {
  return controller.Routes().map((route: RouteView) => {
    const viaRoad =
      roadGraph !== null
        ? routePolyline(roadGraph, [route.from[0], route.from[1]], [route.to[0], route.to[1]])
        : null;
    const points = viaRoad ? viaRoad.points : [route.from, route.to];
    const label = viaRoad
      ? `${route.id} · ${route.supplier}（${route.meta.label} · 路网 ${viaRoad.roadKm.toFixed(0)}km）`
      : `${route.id} · ${route.supplier}（${route.meta.label}）`;
    return L.polyline(points as [number, number][], {
      color: route.meta.color,
      weight: 2.5,
      opacity: 0.9,
      dashArray: route.meta.dashArray,
    }).bindTooltip(label, { direction: "top", sticky: true });
  });
}

/** 全量重画点位与动线 */
function render(): void {
  if (!map) return;
  layerGroup?.remove();
  layerGroup = L.layerGroup([factoryMarker(), ...supplierMarkers(), ...hubMarkers(), ...routeLines()]).addTo(map);
}

onMounted(async () => {
  if (!mapHost.value) return;
  const base = import.meta.env.BASE_URL;
  // 离线兜底层：z4~z9 本地瘦包（base 底图 + reference 标注，与在线层同源同风格）
  const offlineBase = L.tileLayer(`${base}tiles/dark_base/{z}/{x}/{y}.png`, {
    minZoom: 4,
    maxZoom: 9,
    attribution: ATTRIBUTION,
    bounds: OFFLINE_BOUNDS,
  });
  const offlineRef = L.tileLayer(`${base}tiles/dark_ref/{z}/{x}/{y}.png`, {
    minZoom: 4,
    maxZoom: 9,
    bounds: OFFLINE_BOUNDS,
  });
  // 在线层：z10~z16 Esri 暗色瓦片（拟真街道级细节；base + reference 两层叠加）
  const onlineBase = L.tileLayer(ESRI_BASE_URL, { minZoom: 10, maxZoom: 16, attribution: ATTRIBUTION });
  const onlineRef = L.tileLayer(ESRI_REF_URL, { minZoom: 10, maxZoom: 16 });
  map = L.map(mapHost.value, { layers: [offlineBase, offlineRef, onlineBase, onlineRef], zoomControl: true, maxZoom: 16, minZoom: 4 });
  map.setView([30.75, 119.15], 8); // 初始视野：江浙沪+合肥全覆盖（z8 让离线包 bbox 边界彻底推出视口，不见瓦片硬边）

  await controller.LoadData();
  await loadRoadGraph(); // 路网就位后再渲染：动线直接走最短路形态（失败已内部兜底为直线）
  render();
});

onBeforeUnmount(() => {
  map?.remove(); // Leaflet 实例销毁（清事件与 rAF，防切换路由残留）
  map = null;
  layerGroup = null;
});
</script>

<template>
  <main class="gis-map">
    <div ref="mapHost" class="gis-map__host"></div>
    <p v-if="controller.Error" class="gis-map__error">{{ controller.Error }}</p>
    <p v-if="controller.Loading" class="gis-map__loading">数据装载中…</p>
    <!-- 图例（状态着色说明，G2） -->
    <div class="gis-map__legend">
      <p class="gis-map__legend-title">物流动线</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-pending"></span>待审核（计划）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-approved"></span>已审核（在途）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-completed"></span>已完成（收满）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-dot"></span>供应商发货点</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-dot is-factory"></span>工厂收货点</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-hub"></span>物流枢纽（虚构）</p>
    </div>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

/* 单页系统全幅地图：占满面包屑导航以下的可视区 */
.gis-map {
  position: relative;
  height: calc(100vh - var(--navbar-h, 48px));
  width: 100%;
  overflow: hidden;
}

.gis-map__host {
  position: absolute;
  inset: 0;
  z-index: 0;
}

/* 无瓦片区域（离线包 bbox 外）融入暗色主题，替代 Leaflet 默认浅灰底 */
.gis-map :deep(.leaflet-container) {
  background: var(--color-bg);
}

/* Leaflet 暗色融合：控件与弹层贴合主题变量 */
.gis-map :deep(.leaflet-control-attribution) {
  background: rgba(15, 20, 25, 0.75);
  color: var(--color-text-dim);
  font-size: 11px;

  a {
    color: var(--color-text-dim);
  }
}

.gis-map :deep(.leaflet-bar a) {
  background: var(--color-bg-soft);
  color: var(--color-text);
  border-color: var(--color-border);

  &:hover {
    background: var(--color-card-hover);
  }
}

/* 图例卡片（右上角悬浮） */
.gis-map__legend {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 1000; // 压过 Leaflet 控件层
  padding: 10px 14px;
  background: var(--color-bg-soft);
  border: 1px solid var(--color-border);
  border-radius: 6px;
  font-size: 12px;
  color: var(--color-text);
  pointer-events: none;
}

.gis-map__legend-title {
  margin: 0 0 6px;
  font-weight: 600;
}

.gis-map__legend-item {
  margin: 4px 0 0;
  color: var(--color-text-dim);
  display: flex;
  align-items: center;
  gap: 8px;
}

.gis-map__legend-line {
  display: inline-block;
  width: 22px;
  height: 0;
  border-top: 2px solid;

  &.is-pending {
    border-color: #9aa7b4;
    border-top-style: dashed;
  }

  &.is-approved {
    border-color: #8aadd0;
  }

  &.is-completed {
    border-color: #4dba87;
  }
}

.gis-map__legend-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #9aa7b4;

  &.is-factory {
    width: 10px;
    height: 10px;
    background: #4dba87;
  }
}

.gis-map__legend-hub {
  display: inline-block;
  width: 7px;
  height: 7px;
  background: var(--color-accent-strong, #8aadd0);
  transform: rotate(45deg);
}

/* 虚构物流枢纽（divIcon 菱形，主题蓝）：Leaflet 动态注入的 DOM 不带 scoped 属性，必须经 :deep 穿透 */
.gis-map :deep(.gis-map__hub) {
  background: transparent;
  border: none;
}

.gis-map :deep(.gis-map__hub-diamond) {
  display: block;
  width: 10px;
  height: 10px;
  background: var(--color-accent-strong, #8aadd0);
  border: 1px solid rgba(255, 255, 255, 0.55);
  transform: rotate(45deg);
  box-shadow: 0 0 6px rgba(138, 173, 208, 0.65);
}

/* 查询错误/装载提示（浮层，不挤地图布局） */
.gis-map__error,
.gis-map__loading {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 1000;
  margin: 0;
  padding: 6px 14px;
  border-radius: 6px;
  background: var(--color-bg-soft);
  border: 1px solid var(--color-border);
  font-size: 13px;
}

.gis-map__error {
  color: #e5534b;
}

.gis-map__loading {
  color: var(--color-text-dim);
}
</style>
