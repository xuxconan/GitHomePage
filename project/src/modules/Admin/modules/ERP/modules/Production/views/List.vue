<script setup lang="ts">
// 生产订单列表页（D4，v1.2-r12）：下达/取消推进（需 active BOM，服务端守卫）；
// in_production/completed 由 MES 工单推进（D5），本页只读展示。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import DetailDrawer from "@/components/DetailDrawer/index.vue";
import ListView from "@/components/ListView/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";

import { showToast } from "../../../../../components/Toast/toast";
import { formatDateTime } from "../../../../../utils/format";
import ProductionController from "../controller";

import type { ProductionOrder } from "../../../../Server/core";

const router = useRouter();
const controller = ProductionController.Inst;

const STATUS_META: Record<string, BadgeMeta> = {
  pending: { label: "待审核", type: "info" },
  approved: { label: "已审核", type: "primary" },
  rejected: { label: "未通过", type: "danger" },
  released: { label: "已下达", type: "primary" },
  in_production: { label: "生产中", type: "warning" },
  completed: { label: "已完成", type: "success" },
  cancelled: { label: "已取消", type: "danger" },
  archived: { label: "已归档", type: "info" },
};

const FILTERS: FilterField[] = [
  { key: "status", label: "状态", options: [
    { label: "全部", value: "" },
    { label: "待审核", value: "pending" },
    { label: "已审核", value: "approved" },
    { label: "未通过", value: "rejected" },
    { label: "已下达", value: "released" },
    { label: "生产中", value: "in_production" },
    { label: "已完成", value: "completed" },
    { label: "已取消", value: "cancelled" },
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
  { key: "productCode", label: "成品", width: 100 },
  { key: "qty", label: "数量", width: 90, align: "right" },
  { key: "completedQty", label: "已完成", width: 90, align: "right" },
  { key: "scrappedQty", label: "报废", width: 80, align: "right" },
  { key: "status", label: "状态", width: 96 },
  { key: "createdByName", label: "创建人", width: 104 },
  { key: "reviewedByName", label: "审核人", width: 104 },
  { key: "createdAtText", label: "创建时间", width: 150, sortable: true, sortField: "createdAt" },
  { key: "approvedAtText", label: "审核通过时间", width: 150, sortable: true, sortField: "approvedAt" },
];

const tableRows = computed(() =>
  controller.Orders.map((order) => ({
    ...order,
    createdByName: controller.NameOf(order.createdBy),
    reviewedByName: controller.NameOf(order.reviewedBy),
    archivedText: order.status === "archived" ? "已归档" : "未归档",
    approvedAtText: order.approvedAt ? formatDateTime(order.approvedAt) : "—",
    createdAtText: formatDateTime(order.createdAt),
  })),
);

const stats = computed(() => [
  { label: "单据总数", value: controller.Orders.filter((o) => o.status !== "archived").length },
  { label: "待审核", value: controller.Orders.filter((o) => o.status === "pending").length },
  { label: "生产中", value: controller.Orders.filter((o) => o.status === "in_production").length },
  { label: "已完成", value: controller.Orders.filter((o) => o.status === "completed").length },
  { label: "累计报废", value: controller.Orders.reduce((sum, o) => sum + o.scrappedQty, 0) },
]);

// 详情抽屉（选中单据 = 视图态）
const current = ref<ProductionOrder | null>(null);
const drawerVisible = ref(false);

/** 排序变化（D24）：服务端排序重查（分页跨页顺序正确） */
function onSortChange(sort: { key: string; order: "asc" | "desc" } | null): void {
  // DataTableSort.key = 服务端排序字段（列定义 sortField 已映射），null = 取消排序
  void controller.LoadOrders(sort ? { field: sort.key as "createdAt" | "approvedAt", order: sort.order } : undefined);
}

function openDrawer(order: Record<string, unknown>): void {
  current.value = order as unknown as ProductionOrder;
  drawerVisible.value = true;
}

function syncCurrent(): void {
  if (!current.value) return;
  current.value = controller.Orders.find((o) => o.id === current.value!.id) ?? current.value;
}

async function releaseOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Release(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已下达，工单已按 BOM 拆分");
    syncCurrent();
  }
}

async function cancelOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Cancel(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已取消", "info");
    drawerVisible.value = false;
  }
}

/** 审核（D20） */
async function auditOrder(pass: boolean): Promise<void> {
  if (!current.value) return;
  const error = await controller.Audit(current.value.id, pass);
  if (error) showToast(error, "error");
  else {
    showToast(pass ? "审核通过，可下达拆分工单" : "已驳回，单据转入未通过");
    syncCurrent();
  }
}

/** 编辑（D21）：跳新建页编辑模式 */
function editOrder(): void {
  if (!current.value) return;
  drawerVisible.value = false;
  void router.push({ name: "erp-production-create", query: { id: current.value.id } });
}

/** 删除（D22：pending/rejected 专用） */
async function deleteOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Delete(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已删除", "info");
    drawerVisible.value = false;
  }
}

/** 归档（D22：approved/completed） */
async function archiveOrder(): Promise<void> {
  if (!current.value) return;
  const error = await controller.Archive(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("生产订单已归档", "info");
    drawerVisible.value = false;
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
      empty-text="暂无生产订单，点击「新建生产订单」或重新登录生成演示数据"
      @row-click="openDrawer"
      @sort-change="onSortChange"
    >
      <template #actions>
        <button
          v-perm="'mo:create'"
          class="doc-list__new"
          type="button"
          @click="router.push({ name: 'erp-production-create' })"
        >
          新建生产订单
        </button>
      </template>
      <template #cell-status="{ value }">
        <StatusBadge :status="String(value)" :map="STATUS_META" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `生产订单 ${current.id}` : ''" :width="460">
      <template v-if="current">
        <dl class="doc-list__meta">
          <div><dt>成品</dt><dd>{{ current.productCode }}</dd></div>
          <div><dt>数量</dt><dd>{{ current.qty }}（已完成 {{ current.completedQty }} / 报废 {{ current.scrappedQty }}）</dd></div>
          <div><dt>状态</dt><dd>{{ STATUS_META[current.status]?.label ?? current.status }}</dd></div>
          <div><dt>创建人</dt><dd>{{ controller.NameOf(current.createdBy) }} · {{ formatDateTime(current.createdAt) }}</dd></div>
          <div><dt>审核人</dt><dd>{{ controller.NameOf(current.reviewedBy) }}</dd></div>
        </dl>
        <p class="doc-list__hint">进度推进（领料/开工/报工）在 MES 工单执行页操作</p>

        <div class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <!-- 待审核：审核通过/驳回 + 编辑/删除/取消（D19~D22；取消入口 v1.2-r20 补——转移表允许 pending→cancelled） -->
          <template v-if="current.status === 'pending'">
            <button v-perm="'mo:audit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="auditOrder(true)">审核通过</button>
            <button v-perm="'mo:audit'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="auditOrder(false)">审核驳回</button>
            <button v-perm="'mo:edit'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="editOrder">编辑</button>
            <button v-perm="'mo:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="deleteOrder">删除</button>
            <button v-perm="'mo:cancel'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="cancelOrder">取消</button>
          </template>
          <!-- 未通过：编辑/删除 -->
          <template v-else-if="current.status === 'rejected'">
            <button v-perm="'mo:edit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="editOrder">编辑</button>
            <button v-perm="'mo:delete'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="deleteOrder">删除</button>
          </template>
          <!-- 已审核：下达 + 归档 -->
          <template v-else-if="current.status === 'approved'">
            <button v-perm="'mo:release'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="releaseOrder">下达</button>
            <button v-perm="'mo:archive'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="archiveOrder">归档</button>
          </template>
          <!-- 已下达/生产中：取消 -->
          <template v-else-if="current.status === 'released' || current.status === 'in_production'">
            <button v-perm="'mo:cancel'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="cancelOrder">取消</button>
          </template>
          <!-- 已完成：归档 -->
          <template v-else-if="current.status === 'completed'">
            <button v-perm="'mo:archive'" class="doc-list__op" type="button" :disabled="controller.Acting" @click="archiveOrder">归档</button>
          </template>
        </div>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
