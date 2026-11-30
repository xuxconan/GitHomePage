<script setup lang="ts">
// 采购单列表页（D4，v1.2-r12）：ListView 三件套 + StatCard + DetailDrawer 状态推进操作区。
// 数据经 PurchaseController（views → controller → apis → stub → core）；命令成功 Toast + 整体重查；
// 行级收货 = FormDialog 预填剩余量（评审决议①）。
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
import PurchaseController from "../controller";

import type { PurchaseOrder } from "../../../../Server/core";

const router = useRouter();
const controller = PurchaseController.Inst;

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
  { key: "supplier", label: "供应商" },
  { key: "linesSummary", label: "行项目", width: 220 },
  { key: "status", label: "状态", width: 100 },
  { key: "createdAtText", label: "创建时间", width: 150 },
  { key: "createdBy", label: "创建人", width: 100 },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射，不改业务数据）
const tableRows = computed(() =>
  controller.Orders.map((order) => ({
    ...order,
    linesSummary: order.lines.map((l) => `${l.materialCode}×${l.qty}`).join(" + "),
    createdAtText: formatDateTime(order.createdAt),
  })),
);

const stats = computed(() => [
  { label: "单据总数", value: controller.Orders.length },
  { label: "草稿", value: controller.Orders.filter((o) => o.status === "draft").length },
  { label: "已确认未收满", value: controller.Orders.filter((o) => o.status === "confirmed").length },
  { label: "已取消", value: controller.Orders.filter((o) => o.status === "cancelled").length },
]);

// 详情抽屉（选中单据 = 视图态；命令后从重查快照按 id 取最新）
const current = ref<PurchaseOrder | null>(null);
const drawerVisible = ref(false);

function openDrawer(order: Record<string, unknown>): void {
  current.value = order as unknown as PurchaseOrder; // 展示行 = 原始快照 + 派生展示字段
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
    showToast("采购单已确认，成交价已落账");
    syncCurrent();
  }
}

async function cancelOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Cancel(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("采购单已取消（已收货部分不冲回）", "info");
    drawerVisible.value = false;
  }
}

// ── 行级收货弹窗（预填剩余量） ──
const receiveLine = ref<{ materialCode: string; remaining: number } | null>(null);
const receiveQty = ref<number>(0);
const receiveError = ref("");
const receiveBusy = ref(false);

function openReceive(materialCode: string, qty: number, receivedQty: number): void {
  receiveLine.value = { materialCode, remaining: qty - receivedQty };
  receiveQty.value = qty - receivedQty;
  receiveError.value = "";
}

async function submitReceive(): Promise<void> {
  if (!current.value || !receiveLine.value) return;
  if (!(receiveQty.value > 0) || !Number.isInteger(receiveQty.value)) {
    receiveError.value = "收货数量必须为正整数";
    return;
  }
  if (receiveQty.value > receiveLine.value.remaining) {
    receiveError.value = `收货数量不能超过剩余 ${receiveLine.value.remaining}`;
    return;
  }
  receiveBusy.value = true;
  try {
    const error = await controller.Receive(current.value.id, receiveLine.value.materialCode, receiveQty.value);
    if (error) {
      receiveError.value = error;
      return;
    }
    showToast(`已收货 ${receiveLine.value.materialCode}×${receiveQty.value}`);
    receiveLine.value = null;
    syncCurrent();
  } finally {
    receiveBusy.value = false;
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
      empty-text="暂无采购单，点击「新建采购单」或重新登录生成演示数据"
      @row-click="openDrawer"
    >
      <template #actions>
        <button
          v-perm="'po:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'erp-purchase-create' })"
        >
          新建采购单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `采购单 ${current.id}` : ''" :width="520">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>供应商</dt><dd>{{ current.supplier }}</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建</dt><dd>{{ current.createdBy }} · {{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>

        <table class="doc-list__lines">
          <thead>
            <tr><th>物料</th><th>数量</th><th>已收</th><th>成交单价</th><th>操作</th></tr>
          </thead>
          <tbody>
            <tr v-for="line in current.lines" :key="line.materialCode">
              <td>{{ line.materialCode }}</td>
              <td>{{ line.qty }}</td>
              <td>{{ line.receivedQty }}</td>
              <td>{{ line.price > 0 ? line.price : "—" }}</td>
              <td>
                <button
                  v-if="current.status === 'confirmed' && line.receivedQty < line.qty"
                  v-perm="'po:receive'"
                  class="doc-list__line-btn"
                  type="button"
                  @click="openReceive(line.materialCode, line.qty, line.receivedQty)"
                >
                  收货
                </button>
                <span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>

        <div class="doc-list__ops">
          <button v-if="current.status === 'draft'" v-perm="'po:confirm'" class="doc-list__op is-primary" type="button" @click="confirmOrder">确认</button>
          <button v-if="current.status === 'draft' || current.status === 'confirmed'" v-perm="'po:cancel'" class="doc-list__op is-danger" type="button" @click="cancelOrder">取消</button>
        </div>
      </template>
    </DetailDrawer>

    <FormDialog
      :model-value="receiveLine !== null"
      title="采购收货"
      confirm-text="确认收货"
      :busy="receiveBusy"
      @update:model-value="(v: boolean) => { if (!v) receiveLine = null; }"
      @confirm="submitReceive"
    >
      <div v-if="receiveLine" class="doc-list__receive">
        <p class="doc-list__receive-line">物料 <b>{{ receiveLine.materialCode }}</b> · 剩余可收 {{ receiveLine.remaining }}</p>
        <label class="doc-list__receive-field">
          <span>本次收货数量</span>
          <input v-model.number="receiveQty" type="number" min="1" :max="receiveLine.remaining" />
        </label>
        <p v-if="receiveError" class="doc-list__receive-error">{{ receiveError }}</p>
      </div>
    </FormDialog>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
