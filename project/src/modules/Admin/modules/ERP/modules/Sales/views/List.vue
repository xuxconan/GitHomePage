<script setup lang="ts">
// 销售单列表页（D4，v1.2-r12）：ListView 三件套 + StatCard + DetailDrawer 状态推进操作区。
// 数据经 SalesController（views → controller → apis → stub → core）；命令成功 Toast + 整体重查；
// 行级发货 = FormDialog 预填剩余量（评审决议①）。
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
import SalesController from "../controller";

import type { SalesOrder } from "../../../../Server/core";

const router = useRouter();
const controller = SalesController.Inst;

// 状态 → 徽标映射（受控组件约定：映射由使用方传入；语义色与主题无关）
const STATUS_META: Record<string, BadgeMeta> = {
  pending: { label: "待审核", type: "info" },
  approved: { label: "已审核", type: "primary" },
  rejected: { label: "未通过", type: "danger" },
  completed: { label: "已完成", type: "success" },
  archived: { label: "已归档", type: "info" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "待审核", value: "pending" },
    { label: "已审核", value: "approved" },
    { label: "未通过", value: "rejected" },
    { label: "已完成", value: "completed" },
    { label: "已归档", value: "archived" },
  ] },
  { key: "archivedText", label: "归档", options: [
    { label: "未归档", value: "未归档" },
    { label: "已归档", value: "已归档" },
    { label: "全部", value: "" },
  ] },
];

// 归档筛选默认"未归档"（D22）
const FILTER_INITIAL = { archivedText: "未归档" };

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 110 },
  { key: "customer", label: "客户" },
  { key: "linesSummary", label: "行项目", width: 220 },
  { key: "status", label: "状态", width: 96 },
  { key: "createdByName", label: "创建人", width: 104 },
  { key: "reviewedByName", label: "审核人", width: 104 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
  { key: "approvedAtText", label: "审核通过时间", width: 150, sortable: true, sortField: "approvedAt" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Orders.map((order) => ({
    ...order,
    linesSummary: order.lines.map((l) => `${l.productCode}×${l.qty}`).join(" + "),
    createdByName: controller.NameOf(order.createdBy),
    reviewedByName: controller.NameOf(order.reviewedBy),
    archivedText: order.status === "archived" ? "已归档" : "未归档",
    approvedAtText: order.approvedAt ? formatDateTime(order.approvedAt) : "—",
    createdAtText: formatDateTime(order.createdAt),
  })),
);

const stats = computed(() => [
  { label: "单据总数", value: controller.Orders.length },
  { label: "待审核", value: controller.Orders.filter((o) => o.status === "pending").length },
  { label: "未通过", value: controller.Orders.filter((o) => o.status === "rejected").length },
  { label: "已审核未发满", value: controller.Orders.filter((o) => o.status === "approved").length },
]);

// 详情抽屉（选中单据 = 视图态；命令后从重查快照按 id 取最新）
const current = ref<SalesOrder | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24）：服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  // DataTableSort.key = 服务端排序字段（列定义 sortField 已映射），null = 取消排序
  void controller.LoadOrders(sort ? { field: sort.key as "createdAt" | "approvedAt", order: sort.order } : undefined);
}

function openDrawer(order: Record<string, unknown>): void {
  current.value = order as unknown as SalesOrder; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

/** 命令后同步抽屉内的单据为最新快照 */
function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Orders.find((o) => o.id === current.value!.id) ?? current.value;
}

/** 审核（D20） */
async function auditOrder(pass: boolean): Promise<void> {
  if (!current.value) return;
  const error = await controller.Audit(current.value.id, pass);
  if (error) showToast(error, "error");
  else {
    showToast(pass ? "审核通过，成品售价已落账" : "已驳回，单据转入未通过");
    syncCurrent();
  }
}

/** 编辑（D21）：跳新建页编辑模式 */
function editOrder(): void {
  if (!current.value) return;
  drawerVisible.value = false;
  void router.push({ name: "erp-sales-create", query: { id: current.value.id } });
}

/** 删除（D22） */
async function deleteOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Delete(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("销售单已删除", "info");
    drawerVisible.value = false;
  }
}

/** 归档（D22） */
async function archiveOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Archive(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("销售单已归档", "info");
    drawerVisible.value = false;
  }
}

// ── 行级发货弹窗（预填剩余量） ──
const shipLine = ref<{ productCode: string; remaining: number } | null>(null);
const shipQty = ref<number>(0);
const shipError = ref("");
const shipBusy = ref(false);

function openShip(productCode: string, qty: number, shippedQty: number): void {
  shipLine.value = { productCode, remaining: qty - shippedQty };
  shipQty.value = qty - shippedQty;
  shipError.value = "";
}

async function submitShip(): Promise<void> {
  if (!current.value || !shipLine.value) return;
  if (!(shipQty.value > 0) || !Number.isInteger(shipQty.value)) {
    shipError.value = "发货数量必须为正整数";
    return;
  }
  if (shipQty.value > shipLine.value.remaining) {
    shipError.value = `发货数量不能超过剩余 ${shipLine.value.remaining}`;
    return;
  }
  shipBusy.value = true;
  try {
    const error = await controller.Ship(current.value.id, shipLine.value.productCode, shipQty.value);
    if (error) {
      shipError.value = error;
      return;
    }
    showToast(`已发货 ${shipLine.value.productCode}×${shipQty.value}`);
    shipLine.value = null;
    syncCurrent();
  } finally {
    shipBusy.value = false;
  }
}

onMounted(() => {
  void controller.LoadOrders();
  void controller.LoadUsers();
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
      :filter-initial="FILTER_INITIAL"
      :loading="controller.Loading"
      empty-text="暂无销售单，点击「新建销售单」或重新登录生成演示数据"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'so:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'erp-sales-create' })"
        >
          新建销售单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `销售单 ${current.id}` : ''" :width="520">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>客户</dt><dd>{{ current.customer }}</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建人</dt><dd>{{ controller.NameOf(current.createdBy) }} · {{ formatDateTime(current.createdAt) }}</dd></div>
          <div><dt>审核人</dt><dd>{{ controller.NameOf(current.reviewedBy) }}</dd></div>
        </dl>

        <table class="doc-list__lines">
          <thead>
            <tr><th>成品</th><th>数量</th><th>已发</th><th>售价</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="line in current.lines" :key="line.productCode">
              <td>{{ line.productCode }}</td>
              <td>{{ line.qty }}</td>
              <td>{{ line.shippedQty }}</td>
              <td>{{ line.price > 0 ? line.price : "—" }}</td>
              <td>
                <button
                  v-if="current.status === 'approved' && line.shippedQty < line.qty"
                  v-perm="'so:ship'"
                  class="doc-list__line-btn"
                  type="button"
                  @click="openShip(line.productCode, line.qty, line.shippedQty)"
                >
                  发货
                </button>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>

        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <!-- 待审核：审核通过/驳回 + 编辑/删除（D19~D22） -->
          <template v-if="current.status === 'pending'">
            <button v-perm="'so:audit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="auditOrder(true)">审核通过</button>
            <button v-perm="'so:audit'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="auditOrder(false)">审核驳回</button>
            <button v-perm="'so:edit'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="editOrder">编辑</button>
            <button v-perm="'so:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="deleteOrder">删除</button>
          </template>
          <!-- 未通过：编辑/删除 -->
          <template v-else-if="current.status === 'rejected'">
            <button v-perm="'so:edit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="editOrder">编辑</button>
            <button v-perm="'so:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="deleteOrder">删除</button>
          </template>
          <!-- 已审核/已完成：归档 -->
          <template v-else-if="current.status === 'approved' || current.status === 'completed'">
            <button v-perm="'so:archive'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="archiveOrder">归档</button>
          </template>
        </div>
      </template>
    </DetailDrawer>

    <FormDialog
      :model-value="shipLine !== null"
      title="销售发货"
      confirm-text="确认发货"
      :busy="shipBusy"
      @update:model-value="(v: boolean) => { if (!v) shipLine = null; }"
      @confirm="submitShip"
    >
      <div v-if="shipLine" class="doc-list__receive">
        <p class="doc-list__receive-line">成品 <b>{{ shipLine.productCode }}</b> · 剩余可发 {{ shipLine.remaining }}</p>
        <label class="doc-list__receive-field">
          <span>本次发货数量</span>
          <input v-model.number="shipQty" type="number" min="1" :max="shipLine.remaining" />
        </label>
        <p v-if="shipError" class="doc-list__receive-error">{{ shipError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
