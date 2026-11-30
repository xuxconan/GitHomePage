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
  draft: { label: "草稿", type: "info" },
  confirmed: { label: "已确认", type: "primary" },
  completed: { label: "已完成", type: "success" },
  cancelled: { label: "已取消", type: "danger" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "草稿", value: "draft" },
    { label: "已确认", value: "confirmed" },
    { label: "已完成", value: "completed" },
    { label: "已取消", value: "cancelled" },
  ] },
];

const COLUMNS: DataTableColumn[] = [
  { key: "id", label: "单号", width: 110 },
  { key: "customer", label: "客户" },
  { key: "linesSummary", label: "行项目", width: 220 },
  { key: "status", label: "状态", width: 100 },
  { key: "createdAtText", label: "创建时间", width: 150 },
  { key: "createdBy", label: "创建人", width: 100 },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Orders.map((order) => ({
    ...order,
    linesSummary: order.lines.map((l) => `${l.productCode}×${l.qty}`).join(" + "),
    createdAtText: formatDateTime(order.createdAt),
  })),
);

const stats = computed(() => [
  { label: "单据总数", value: controller.Orders.length },
  { label: "草稿", value: controller.Orders.filter((o) => o.status === "draft").length },
  { label: "已确认未发满", value: controller.Orders.filter((o) => o.status === "confirmed").length },
  { label: "已取消", value: controller.Orders.filter((o) => o.status === "cancelled").length },
]);

// 详情抽屉（选中单据 = 视图态；命令后从重查快照按 id 取最新）
const current = ref<SalesOrder | null>(null);
const drawerVisible = ref(false);

function openDrawer(order: Record<string, unknown>): void {
  current.value = order as unknown as SalesOrder; // 展示行 = 原始快照 + 派生展示字段
  drawerVisible.value = true;
}

/** 命令后同步抽屉内的单据为最新快照 */
function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Orders.find((o) => o.id === current.value!.id) ?? current.value;
}

async function confirmOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Confirm(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("销售单已确认，成品售价已落账");
    syncCurrent();
  }
}

async function cancelOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Cancel(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("销售单已取消", "info");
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
      empty-text="暂无销售单，点击「新建销售单」或重新登录生成演示数据"
      @row-click="openDrawer"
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
          <div><dt>创建</dt><dd>{{ current.createdBy }} · {{ formatDateTime(current.createdAt) }}</dd></div>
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
                  v-if="current.status === 'confirmed' && line.shippedQty < line.qty"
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

        <div class="doc-list__ops">
          <button v-if="current.status === 'draft'" v-perm="'so:confirm'" class="doc-list__op is-primary" type="button" @click="confirmOrder">确认</button>
          <button v-if="current.status === 'draft' || current.status === 'confirmed'" v-perm="'so:cancel'" class="doc-list__op is-danger" type="button" @click="cancelOrder">取消</button>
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
