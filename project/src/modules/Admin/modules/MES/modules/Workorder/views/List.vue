<script setup lang="ts">
// 工单列表页（D5）：ListView 三件套 + StatCard + DetailDrawer（取消结清申报 + 材料台账）。
// 数据经 WorkorderController（views → controller → apis → stub → core）；命令成功 Toast + 整体重查；
// 进度推进（领料/开工/报工）在工单执行页操作（wo:execute）。
// 取消 = 结清命令（D26，对齐 SAP TECO）：未开工直接确认（picked 全额退料，D29），加工中弹窗申报合格/报废、未开始部分用料退回（D28）；
// 材料台账 = 流水按 refId 聚合（领料出库/退料入库/成品入库），使用/未使用记录可追溯。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import FormDialog from "@/components/FormDialog/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import { formatDateTime } from "../../../../../utils/format";
import WorkorderController, { ACTIVE_WO_STATUS, type WoMovementLine } from "../controller";

import type { WorkOrder } from "../../../../Server/core";

const router = useRouter();
const controller = WorkorderController.Inst;

// 状态 → 徽标映射（受控组件约定：映射由使用方传入；语义色与主题无关）
const STATUS_META: Record<string, BadgeMeta> = {
  created: { label: "待领料", type: "info" },
  picked: { label: "已领料", type: "primary" },
  in_progress: { label: "加工中", type: "warning" },
  completed: { label: "已完成", type: "success" },
  cancelled: { label: "已取消", type: "danger" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "待领料", value: "created" },
    { label: "已领料", value: "picked" },
    { label: "加工中", value: "in_progress" },
    { label: "已完成", value: "completed" },
    { label: "已取消", value: "cancelled" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 110 },
  { key: "productCode", label: "成品", width: 100 },
  { key: "qty", label: "批量", width: 90, align: "right" },
  { key: "completedQty", label: "合格", width: 90, align: "right" },
  { key: "scrappedQty", label: "报废", width: 80, align: "right" },
  { key: "equipmentText", label: "设备", width: 100 },
  { key: "status", label: "状态", width: 96 },
  { key: "createdByName", label: "创建人", width: 104 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Orders.map((wo) => ({
    ...wo,
    equipmentText: wo.equipmentId ?? "—",
    createdByName: controller.NameOf(wo.createdBy),
    createdAtText: formatDateTime(wo.createdAt),
  })),
);

const stats = computed(() => [
  { label: "工单总数", value: controller.Orders.length },
  { label: "活动工单", value: controller.Orders.filter((w) => ACTIVE_WO_STATUS.includes(w.status)).length },
  { label: "已完成", value: controller.Orders.filter((w) => w.status === "completed").length },
  { label: "已取消", value: controller.Orders.filter((w) => w.status === "cancelled").length },
]);

// 详情抽屉（选中工单 = 视图态；命令后从重查快照按 id 取最新）
const current = ref<WorkOrder | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24 模式）：服务端排序重查（分页跨页顺序正确）；WO 无 approvedAt，仅 createdAt */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  void controller.LoadOrders(sort ? { field: sort.key as "createdAt", order: sort.order } : undefined);
}

function openDrawer(wo: Record<string, unknown>): void {
  current.value = wo as unknown as WorkOrder;
  drawerVisible.value = true;
}

function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Orders.find((w) => w.id === current.value!.id) ?? current.value;
}

/** 材料台账（D26）：流水按 refId 聚合，时间升序 */
const currentMovements = computed<WoMovementLine[]>(() =>
  current.value ? controller.MovementLinesOf(current.value.id) : [],
);

const REF_TYPE_LABEL: Record<string, string> = {
  wo_picking: "领料出库",
  wo_return: "退料入库",
  wo_finished_in: "成品入库",
  init: "期初",
  po_receiving: "采购入库",
  so_shipping: "销售出库",
};

// ── 取消结清申报弹窗（D26）──
const cancelVisible = ref(false);
const cancelQualified = ref(0);
const cancelDefective = ref(0);
const cancelError = ref("");

function openCancel(): void {
  if (!current.value) return;
  cancelQualified.value = 0; // 申报默认 0/0（中断结清：无产出即纯取消）
  cancelDefective.value = 0;
  cancelError.value = "";
  cancelVisible.value = true;
}

/** 确认取消结清：client 预检（controller.ValidateCancel）→ wo.cancel；成功后 Toast 按取消前状态给出口径并同步抽屉快照 */
async function submitCancel(): Promise<void> {
  if (!current.value) return;
  const invalid = controller.ValidateCancel(current.value, cancelQualified.value, cancelDefective.value);
  if (invalid) {
    cancelError.value = invalid;
    return;
  }
  const status = current.value.status; // 取消前状态（重查后 current 已流转终态）
  const error = await controller.Cancel(current.value.id, cancelQualified.value, cancelDefective.value);
  if (error) {
    cancelError.value = error;
    return;
  }
  // Toast 口径：created 未领料无料可退；picked 纯取消全额退料；加工中按是否申报产出区分
  const produced = cancelQualified.value > 0 || cancelDefective.value > 0;
  const message = status === "created"
    ? "工单已取消"
    : produced
      ? "工单已取消结清：产出已入库、报废已落账、未开始用料已退回"
      : "工单已取消，已领物料已全额退回";
  showToast(message, "info");
  cancelVisible.value = false;
  syncCurrent();
}

onMounted(() => {
  void controller.LoadOrders();
  void controller.LoadRefs();
});
</script>

<template>
  <main class="doc-list">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>
    <ListView
      :columns="COLUMNS"
      :rows="tableRows"
      row-key="id"
      :filters="FILTERS"
      :loading="controller.Loading"
      empty-text="暂无工单，点击「新建工单」开工生产（须先有已下达的生产订单）"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'wo:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'mes-workorder-create' })"
        >
          新建工单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `工单 ${current.id}` : ''" :width="500">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>成品</dt><dd>{{ current.productCode }} × {{ current.qty }}</dd></div>
          <div><dt>所属生产订单</dt><dd>{{ current.productionOrderId }}</dd></div>
          <div><dt>BOM 快照</dt><dd>{{ current.bomId }}（创建时锁定，领料校验只用它）</dd></div>
          <div><dt>合格 / 报废</dt><dd>{{ current.completedQty }} / {{ current.scrappedQty }}</dd></div>
          <div><dt>占用设备</dt><dd>{{ current.equipmentId ?? "—" }}</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建人</dt><dd>{{ controller.NameOf(current.createdBy) }} · {{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>

        <p class="doc-list__label">材料台账（领料 / 退料 / 成品入库，按流水追溯）</p>
        <table v-if="currentMovements.length > 0" class="doc-list__lines">
          <thead>
            <tr><th>时间</th><th>物料</th><th>数量</th><th>方向</th><th>类型</th></tr>
          </thead>
          <tbody>
            <tr v-for="(line, i) in currentMovements" :key="i">
              <td>{{ formatDateTime(line.at) }}</td>
              <td>{{ line.materialCode }}</td>
              <td>{{ line.qty }}</td>
              <td>{{ line.direction === "in" ? "入库" : "出库" }}</td>
              <td>{{ REF_TYPE_LABEL[line.refType] ?? line.refType }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="doc-list__hint">暂无相关流水</p>
        <p class="doc-list__hint">进度推进（领料/开工/报工）在「工单执行」页操作</p>

        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <!-- 活动工单可取消结清（D26/D28：申报产出 + 未开始部分用料退库 + 释放设备）；completed/cancelled 为终态（I12）无操作 -->
          <template v-if="ACTIVE_WO_STATUS.includes(current.status)">
            <button v-perm="'wo:cancel'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="openCancel">取消工单</button>
          </template>
        </div>
      </template>
    </DetailDrawer>

    <!-- 取消（D26/D29）：未开工（created/picked）= 确认式纯取消（picked 全额退料）；加工中 = 申报结清 -->
    <FormDialog
      v-model="cancelVisible"
      :title="current ? `取消工单 ${current.id}` : ''"
      :confirm-text="current?.status === 'in_progress' ? '确认取消结清' : '确认取消'"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) cancelError = ''; }"
      @confirm="submitCancel"
    >
      <div v-if="current" class="doc-list__receive">
        <p v-if="current.status === 'created'" class="doc-list__hint">未投产工单：无产出、无领料占用，确认后直接取消。</p>
        <p v-else-if="current.status === 'picked'" class="doc-list__hint">已领料未开工：无产出，确认后已领物料全额退回（未开工就是全部未开始）。</p>
        <template v-else>
          <p class="doc-list__hint">
            中断结清：合格数成品入库、报废数落账（不入库）；已完成 + 报废不可超过批量 {{ current.qty }}（刚好做完可满额补报，此时无料可退）；
            未开始部分（批量 − 合格 − 报废）的用料自动退回，已完成部分用料视为已消耗。
          </p>
          <label class="doc-list__receive-field">
            <span>合格数（入库）</span>
            <input v-model.number="cancelQualified" type="number" min="0" :max="current.qty" step="1" />
          </label>
          <label class="doc-list__receive-field">
            <span>报废数（落账）</span>
            <input v-model.number="cancelDefective" type="number" min="0" :max="current.qty" step="1" />
          </label>
        </template>
        <p v-if="cancelError" class="doc-list__receive-error">{{ cancelError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");

// 抽屉内小节标题（本页私有扩展；page.scss 暂无通用小节标题类）
.doc-list__label {
  margin: 16px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-dim);
}
</style>
