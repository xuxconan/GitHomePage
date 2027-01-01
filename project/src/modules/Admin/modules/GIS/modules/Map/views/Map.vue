<script setup lang="ts">
// GIS 物流地图（d9 G2 底座 / G4a 路网最短路 / G4b 运货单动画 2026-12-23）：Leaflet 底图 + 供应商发货点
// + 虚构物流枢纽点 + 运货单动线（路线由服务端 po.audit 时一次成型：公路网最短路或直线×1.2 兜底；
//   进度由服务端模拟时钟推进，本视图每秒重查快照重画——已走过段亮色/未走段暗色 + 货车 marker）
// + PO 待审核计划线（灰虚线直线，审批前无运货单的"计划中"表意）。
// 混合瓦片（用户裁决）：z4~z9 离线瘦包兜底（public/tiles，scripts/gen-gis-tiles.mjs 生成，外源失效只丢细节不白屏）
// + z10~z16 运行时在线 Esri 暗色瓦片（拟真街道级细节，Carto 匿名瓦片已强制 API key 故弃用）。
// attribution 规范标注（Esri/OSM 版权要求）。G3（2026-12-23）：点击运货单动线/货车/计划线弹信息卡——
// 卡片分**运货单部分**（GIS 与运货单强绑定，恒显示）与**采购单部分**（GIS 不与采购单绑定：会话持 po:list
// 才显示数据，否则显示无权限提示语——用户裁决）。
import { onBeforeUnmount, onMounted, ref } from "vue";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";

import { FACTORY_ADDRESS, SHIPMENT_TICK_MS, type PurchaseOrder } from "../../../../Server/core";
import GisMapController, { LOGISTICS_HUBS, type RouteView, type ShipmentView } from "../controller";
import LoginController from "../../../../Login/controller";
import { formatDateTime } from "../../../../../utils/format";

const controller = GisMapController.Inst;

/** 会话是否持有采购单查询权限（G3 信息卡采购单部分分流；超管通配直通） */
function hasPoPerm(): boolean {
  const perms = LoginController.Inst.Permissions;
  return perms.includes("*") || perms.includes("po:list");
}

/** PO 状态 → 中文（信息卡展示用） */
const PO_STATUS_LABEL: Record<string, string> = {
  pending: "待审核",
  approved: "已审核",
  rejected: "未通过",
  completed: "已完成",
  archived: "已归档",
};

// 缩放滑块（d9 用户裁决：放大缩小旁加滑块显示当前层级并支持拖动快速切换）
const ZOOM_MIN = 4;
const ZOOM_MAX = 16;
const zoomLevel = ref(8);
/** 拖动中标记：拖动过程 setZoom 会连发 zoom 事件——拖动期间以滑块值为准，防回写抖动 */
const draggingZoom = ref(false);
function onSliderInput(e: Event): void {
  draggingZoom.value = true;
  const v = Number((e.target as HTMLInputElement).value);
  zoomLevel.value = v;
  map?.setZoom(v);
}
function onSliderChange(): void {
  draggingZoom.value = false;
}

/** 底图 attribution（Esri/OSM 双版权，规范要求） */
const ATTRIBUTION = "Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, &copy; <a href='https://www.openstreetmap.org/copyright' target='_blank'>OpenStreetMap</a> contributors, and the GIS user community";

/** 在线 Esri 服务基址（z10~z16；URL 为 tile/{z}/{y}/{x}，Leaflet 直接按令牌替换） */
const ESRI_BASE_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const ESRI_REF_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";

/** 离线瘦包覆盖范围 = 供应商 + 工厂 bbox（包外区域 z4~z9 无瓦片，bounds 限制即不请求不露破图） */
const OFFLINE_BOUNDS = L.latLngBounds([28.5, 115.5], [33, 122.8]);

/** 运货单状态 → 线色（运输中蓝 / 已到达绿；与图例一致） */
const SHIPMENT_LINE_COLOR: Record<string, string> = { in_transit: "#8aadd0", arrived: "#4dba87" };

const mapHost = ref<HTMLDivElement | null>(null);
let map: L.Map | null = null;
/** 静态图层：工厂/供应商/枢纽点位 + PO 计划线（LoadData 后建一次） */
let staticLayer: L.LayerGroup | null = null;
/** 运货单图层：每秒随进度快照整体重建（折线少、点数中等，重建成本可忽略） */
let shipmentLayer: L.LayerGroup | null = null;
/** 动画节拍器句柄（onBeforeUnmount 清理） */
let tickTimer: number | null = null;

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

/** 虚构物流枢纽（菱形小标 + 名称）：仅展示性点位，坐标即真实干线走廊 */
function hubMarkers(): L.Marker[] {
  const icon = L.divIcon({
    className: "gis-map__hub",
    html: "<span class='gis-map__hub-diamond'></span>",
    iconSize: [10, 10],
    iconAnchor: [5, 5],
  });
  return LOGISTICS_HUBS.map((hub) => L.marker([hub.lat, hub.lng], { icon }).bindTooltip(hub.name, { direction: "top", offset: [0, -6] }));
}

/** PO 待审核计划线（灰虚线直线） */
function planLines(): L.Polyline[] {
  return controller.Routes().map((route: RouteView) =>
    L.polyline([route.from, route.to] as [number, number][], {
      color: route.meta.color,
      weight: 2,
      opacity: 0.8,
      dashArray: route.meta.dashArray,
    })
      .bindTooltip(`${route.id} · ${route.supplier}（${route.meta.label}）`, { direction: "top", sticky: true })
      .on("click", (e: L.LeafletMouseEvent) => openPlanCard(route, e.latlng)),
  );
}

/** 货车 marker（emoji 卡车，路线着色描边） */
function truckMarker(at: readonly [number, number], color: string, tooltip: string): L.Marker {
  const icon = L.divIcon({
    className: "gis-map__truck",
    html: `<span class='gis-map__truck-body' style='border-color:${color}'>🚚</span>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  return L.marker(at as [number, number], { icon, zIndexOffset: 500 }).bindTooltip(tooltip, { direction: "top", offset: [0, -14] });
}

// ── G3 信息卡（点击弹卡）：运货单部分恒显示（GIS 强绑定）；采购单部分按会话 po:list 分流 ──

/** 信息卡采购单分区：无权限 → 提示语（用户裁决）；有权限但查无（own 数据范围过滤/竞态）→ 数据不可见提示 */
function poSectionHtml(po: PurchaseOrder | null): string {
  if (!hasPoPerm()) {
    return "<p class='gis-map__card-denied'>暂无采购单查看权限</p>";
  }
  if (!po) {
    return "<p class='gis-map__card-denied'>采购单数据不可见（可能不在你的数据范围内）</p>";
  }
  const lines = po.lines.map((l) => `${l.materialCode}×${l.qty}`).join(" + ");
  const received = po.lines.reduce((sum, l) => sum + l.receivedQty, 0);
  const total = po.lines.reduce((sum, l) => sum + l.qty, 0);
  return [
    `<dl class='gis-map__card-dl'>`,
    `<div><dt>供应商</dt><dd>${po.supplier}</dd></div>`,
    `<div><dt>行项目</dt><dd>${lines}</dd></div>`,
    `<div><dt>状态</dt><dd>${PO_STATUS_LABEL[po.status] ?? po.status}</dd></div>`,
    `<div><dt>收货进度</dt><dd>${received} / ${total} 件</dd></div>`,
    `</dl>`,
  ].join("");
}

/** 打开信息卡（运货单部分 + 采购单部分） */
function openShipmentCard(view: ShipmentView, latlng: L.LatLng): void {
  const po = hasPoPerm() ? controller.orderById(view.poId) : null;
  const html = [
    `<p class='gis-map__card-title'>🚚 运货单 ${view.id}</p>`,
    `<p class='gis-map__card-line'>${view.statusLabel} · ${view.progressKm.toFixed(1)} / ${view.totalKm.toFixed(1)} km（${Math.round(view.ratio * 100)}%）</p>`,
    `<p class='gis-map__card-line'>发运 ${formatDateTime(view.departedAt)} · 推进 ${formatDateTime(view.updatedAt)}</p>`,
    `<div class='gis-map__card-section'><p class='gis-map__card-section-title'>采购单 ${view.poId}</p>${poSectionHtml(po)}</div>`,
  ].join("");
  // maxWidth 收窄（原 340）：窄屏信息卡超宽被裁（2026-12-31 用户报）
  L.popup({ className: "gis-map__popup", maxWidth: 260 }).setLatLng(latlng).setContent(html).openOn(map!);
}

/** 计划线信息卡（pending PO 专卡：只有采购单部分） */
function openPlanCard(route: RouteView, latlng: L.LatLng): void {
  const po = hasPoPerm() ? controller.orderById(route.id) : null;
  const html = [
    `<p class='gis-map__card-title'>📋 采购单 ${route.id}（计划线）</p>`,
    poSectionHtml(po),
  ].join("");
  L.popup({ className: "gis-map__popup", maxWidth: 260 }).setLatLng(latlng).setContent(html).openOn(map!);
}

/** 运货单图层整体重画（每秒随进度快照）：未走段暗色 + 已走过段亮色 + 货车 */
function renderShipments(): void {
  if (!map) return;
  shipmentLayer?.remove();
  const layers: L.Layer[] = [];
  for (const view of controller.ShipmentViews() as ShipmentView[]) {
    const color = SHIPMENT_LINE_COLOR[view.status] ?? "#8aadd0";
    const tooltip = `${view.id} · ${view.supplier}（${view.statusLabel} · ${view.progressKm.toFixed(0)}/${view.totalKm.toFixed(0)}km）`;
    const onCard = (e: L.LeafletMouseEvent) => openShipmentCard(view, e.latlng);
    // 未走过段：同色低透明度（线在但未"点亮"）
    layers.push(
      L.polyline(view.pendingPoints as [number, number][], { color, weight: 2.5, opacity: 0.3 })
        .bindTooltip(tooltip, { direction: "top", sticky: true })
        .on("click", onCard),
    );
    // 已走过段：同色高亮
    if (view.passedPoints.length >= 2) {
      layers.push(
        L.polyline(view.passedPoints as [number, number][], { color, weight: 3, opacity: 0.95 })
          .bindTooltip(tooltip, { direction: "top", sticky: true })
          .on("click", onCard),
      );
    }
    // 货车：in_transit 移动中 / arrived 停在终点（运货单 completed 后视图派生已排除，自然消失）
    if (view.truckAt) {
      layers.push(truckMarker(view.truckAt, color, tooltip).on("click", onCard));
    }
  }
  shipmentLayer = L.layerGroup(layers).addTo(map);
}

/** 静态图层整体重画：点位 + 枢纽 + PO 计划线（LoadData 后一次） */
function renderStatic(): void {
  if (!map) return;
  staticLayer?.remove();
  staticLayer = L.layerGroup([factoryMarker(), ...supplierMarkers(), ...hubMarkers(), ...planLines()]).addTo(map);
}

/** 动画节拍：重查运货单快照（服务端模拟时钟已推进）→ 重画运货单图层。
 *  in-flight 守卫（A4）：传输层往返 200~1500ms（5% 尖峰）> 1s 节拍时两拍并发重叠，旧拍晚到会把
 *  过期快照回写 Shipments（货车/进度线偶发倒退一拍）——上一拍未返回则跳过本拍，快照永不回退。 */
let ticking = false;
async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await controller.LoadShipments();
    renderShipments();
  } finally {
    ticking = false;
  }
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
  map = L.map(mapHost.value, { layers: [offlineBase, offlineRef, onlineBase, onlineRef], zoomControl: true, maxZoom: ZOOM_MAX, minZoom: ZOOM_MIN });
  map.setView([30.75, 119.15], 8); // 初始视野：江浙沪+合肥全覆盖（z8 让离线包 bbox 边界彻底推出视口，不见瓦片硬边）
  zoomLevel.value = map.getZoom();
  // 缩放联动滑块：拖动中以滑块值为准（setZoom 动画结束的 zoomend 不回写中间值）；
  // 一旦 zoomend 的值与滑块一致（动画 settle）即解除拖动标记——按钮/滚轮缩放照常同步
  map.on("zoomend", () => {
    const z = map?.getZoom();
    if (!draggingZoom.value || z === zoomLevel.value) {
      draggingZoom.value = false;
      zoomLevel.value = z ?? zoomLevel.value;
    }
  });

  await controller.LoadData();
  renderStatic();
  await tick();
  // 动画节拍：与服务端 SHIPMENT_TICK_MS 同频（每秒重查快照，服务端每秒推进 10 模拟秒）
  tickTimer = window.setInterval(() => {
    void tick();
  }, SHIPMENT_TICK_MS);
});

onBeforeUnmount(() => {
  if (tickTimer !== null) window.clearInterval(tickTimer); // 停动画节拍（数据推进在服务端，与视图无关）
  map?.remove(); // Leaflet 实例销毁（清事件与 rAF，防切换路由残留）
  map = null;
  staticLayer = null;
  shipmentLayer = null;
});
</script>

<template>
  <main class="gis-map">
    <div ref="mapHost" class="gis-map__host"></div>
    <!-- 缩放滑块（放大缩小按钮下方）：显示当前层级 + 拖动快速切换 -->
    <div class="gis-map__zoom-slider">
      <span class="gis-map__zoom-value">z{{ zoomLevel }}</span>
      <input
        class="gis-map__zoom-range"
        type="range"
        :min="ZOOM_MIN"
        :max="ZOOM_MAX"
        step="1"
        :value="zoomLevel"
        aria-label="缩放层级"
        @input="onSliderInput"
        @change="onSliderChange"
      />
    </div>
    <p v-if="controller.Error" class="gis-map__error">{{ controller.Error }}</p>
    <p v-if="controller.Loading" class="gis-map__loading">数据装载中…</p>
    <!-- 图例（状态着色说明） -->
    <div class="gis-map__legend">
      <p class="gis-map__legend-title">物流动线</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-pending"></span>待审核（计划线）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-in-transit"></span>运输中（已走亮/未走暗）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-line is-arrived"></span>已到达（停等收货）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-truck">🚚</span>货车（实时位置）</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-dot"></span>供应商发货点</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-dot is-factory"></span>工厂收货点</p>
      <p class="gis-map__legend-item"><span class="gis-map__legend-hub"></span>物流枢纽（虚构）</p>
    </div>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

/* 单页系统全幅地图：占满可视区。双页布局的 chrome 层（navbar 48 + 壳页 padding 48 + 模块内容 padding 40）
 * 由 --chrome-h（96px，壳页预留变量）统一兜住——修复进子路由后地图超高出现页面滚动条的问题 */
.gis-map {
  position: relative;
  height: calc(100vh - var(--navbar-h, 48px) - var(--chrome-h, 96px));
  width: 100%;
  overflow: hidden;
}

.gis-map__host {
  position: absolute;
  inset: 0;
  z-index: 0;
}

/* 缩放滑块（放大缩小按钮下方，风格与 Leaflet 控件一致） */
.gis-map__zoom-slider {
  position: absolute;
  left: 12px;
  top: 96px; // Leaflet zoom 控件（两枚按钮）下方
  z-index: 1000;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px 8px;
  background: var(--color-bg-soft);
  border: 1px solid var(--color-border);
  border-radius: 6px;
}

.gis-map__zoom-value {
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text);
  min-width: 28px;
  text-align: center;
}

/* 垂直滑杆：writing-mode 纵排（Chromium 现行标准写法），rtl 让上端 = 大层级 */
.gis-map__zoom-range {
  writing-mode: vertical-lr;
  direction: rtl;
  width: 4px;
  height: 140px;
  margin: 0;
  accent-color: var(--color-accent, #4dba87);
  cursor: pointer;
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

/* G3 信息卡（点击弹卡）：暗色面板贴合主题 */
.gis-map :deep(.gis-map__popup .leaflet-popup-content-wrapper) {
  background: var(--color-bg-soft);
  color: var(--color-text);
  border: 1px solid var(--color-border);
  border-radius: 8px;
  box-shadow: var(--shadow-accent, 0 8px 24px rgba(0, 0, 0, 0.35));
}

.gis-map :deep(.gis-map__popup .leaflet-popup-tip) {
  background: var(--color-bg-soft);
  border: 1px solid var(--color-border);
}

.gis-map :deep(.gis-map__popup .leaflet-popup-content) {
  margin: 12px 14px;
  font-size: 12px;
  line-height: 1.6;
}

.gis-map :deep(.gis-map__popup a.leaflet-popup-close-button) {
  color: var(--color-text-dim);
}

.gis-map :deep(.gis-map__card-title) {
  margin: 0 0 6px;
  font-size: 13px;
  font-weight: 600;
}

.gis-map :deep(.gis-map__card-line) {
  margin: 2px 0;
  color: var(--color-text);
}

.gis-map :deep(.gis-map__card-section) {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
}

.gis-map :deep(.gis-map__card-section-title) {
  margin: 0 0 4px;
  font-weight: 600;
  color: var(--color-text);
}

.gis-map :deep(.gis-map__card-dl) {
  margin: 0;
}

.gis-map :deep(.gis-map__card-dl div) {
  display: flex;
  gap: 10px;
}

.gis-map :deep(.gis-map__card-dl dt) {
  color: var(--color-text-dim);
  flex-shrink: 0;
}

.gis-map :deep(.gis-map__card-dl dd) {
  margin: 0;
  color: var(--color-text);
}

.gis-map :deep(.gis-map__card-denied) {
  margin: 4px 0 0;
  color: #e5534b;
  font-size: 12px;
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

/* 移动档（≤768px，2026-12-31 用户报）：图例挪到缩放控件右侧并收窄——
   原贴右上会覆盖放大缩小控件；桌面贴右上不变 */
@media (max-width: 768px) {
  .gis-map__legend {
    left: 52px; // Leaflet zoom 控件（左上）右侧
    right: auto;
    max-width: 46vw;
    padding: 8px 10px;
    font-size: 11px;
    line-height: 1.5;
  }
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

  &.is-in-transit {
    border-color: #8aadd0;
  }

  &.is-arrived {
    border-color: #4dba87;
  }
}

.gis-map__legend-truck {
  font-size: 13px;
  line-height: 1;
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

/* 货车 marker（divIcon emoji，动态注入 DOM 需 :deep 穿透） */
.gis-map :deep(.gis-map__truck) {
  background: transparent;
  border: none;
  font-size: 15px;
  line-height: 26px;
  text-align: center;
  filter: drop-shadow(0 0 4px rgba(15, 20, 25, 0.9));
}

.gis-map :deep(.gis-map__truck-body) {
  display: block;
  width: 24px;
  height: 24px;
  border: 1.5px solid;
  border-radius: 6px;
  background: rgba(15, 20, 25, 0.72);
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
