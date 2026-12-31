<script setup lang="ts">
// 个人工作台页（S4，全员）：问候区 + 三统计卡 + 待我审核（按会话审核权限显隐分段）+ 我发起的单据摘要
// + 快捷入口。零命令面——"待我审核"语义 = pending 快照 + 权限显隐（数据权限由服务端天然过滤）；
// 待办段点击跳对应列表页操作（列表页已有完整审核流）。
import { computed, onMounted } from "vue";
import { useRouter } from "vue-router";

import DataTable, { type DataTableColumn } from "@/components/DataTable/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import { formatDateTime } from "../../../../../utils/format";
import { CurrentUser } from "../../../../Login/apis";
import LoginController from "../../../../Login/controller";
import WorkbenchController, { deriveMine, deriveStats, deriveTodo } from "../controller";

const router = useRouter();
const controller = WorkbenchController.Inst;

const KIND_LABEL: Record<string, string> = { po: "采购单", so: "销售单", mo: "生产订单", wo: "工单" };

// MO 八态徽标（视图局部映射，对齐 ERP Production List 先例；PO/SO 五态共用共享字典）
const MO_STATUS_META: Record<string, BadgeMeta> = {
  ...({ pending: { label: "待审核", type: "info" }, approved: { label: "已审核", type: "primary" }, rejected: { label: "未通过", type: "danger" }, completed: { label: "已完成", type: "success" }, archived: { label: "已归档", type: "info" } } as Record<string, BadgeMeta>),
  released: { label: "已下达", type: "primary" },
  in_production: { label: "生产中", type: "warning" },
  cancelled: { label: "已取消", type: "danger" },
};

/** 会话权限判断（通配 + 明细；Login model 响应式 Permissions） */
const permissions = computed(() => LoginController.Inst.Permissions);
const hasPerm = (perm: string): boolean => permissions.value.includes("*") || permissions.value.includes(perm);

const displayName = computed(() => LoginController.Inst.DisplayName || "同学");
const todayText = computed(() => {
  const d = new Date();
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
});

const stats = computed(() => {
  const s = deriveStats(controller.snapshot(), currentUserId(), Date.now());
  return [
    { label: "未读通知", value: s.unread },
    { label: "待我审核", value: s.todo },
    { label: "近 30 天我发起", value: s.mine },
  ];
});

/** 当前用户 id：CurrentUser() 读会话存储的完整 SessionUser（含 id；非响应式——但本页派生 computed
 *  以 reactive 快照为依赖，装载/清理链触发重算时读到的都是当次会话， NavBar 的昵称残留问题在此不成立） */
const currentUserId = (): string => CurrentUser()?.id ?? "";

// 列宽（2026-12-30）：类别/单号/创建时间为固定格式内容，标 minWidth 下限（不折行，超宽横向滚动）；
// 状态徽标列内容不可折，交由自适应按内容分配
const TODO_COLUMNS: DataTableColumn[] = [
  { key: "kindLabel", label: "类别", minWidth: 80 },
  { key: "id", label: "单号", minWidth: 100 },
  { key: "creatorName", label: "创建人", minWidth: 100 },
  { key: "createdAtText", label: "创建时间", minWidth: 140 },
];

const MINE_COLUMNS: DataTableColumn[] = [
  { key: "kindLabel", label: "类别", minWidth: 80 },
  { key: "id", label: "单号", minWidth: 100 },
  { key: "status", label: "状态" },
  { key: "createdAtText", label: "创建时间", minWidth: 140 },
];

// 待办行（仅持审核权限的类别进入分段；无任一审核权限则整段隐藏）
const todoRows = computed(() => {
  const rows = deriveTodo(controller.snapshot());
  return rows
    .filter((r) => hasPerm(`${r.kind === "po" ? "po" : r.kind === "so" ? "so" : "mo"}:audit`))
    .map((r) => ({ ...r, kindLabel: KIND_LABEL[r.kind] ?? r.kind, createdAtText: formatDateTime(r.createdAt) }));
});

// 我发起的行（dataScope=own 用户天然只见自己；all 用户再按 createdBy 收窄为"我的"）
const mineRows = computed(() =>
  deriveMine(controller.snapshot(), currentUserId(), Date.now()).map((r) => ({
    ...r,
    kindLabel: KIND_LABEL[r.kind] ?? r.kind,
    createdAtText: formatDateTime(r.createdAt),
  })),
);

const TODO_ROUTE: Record<string, string> = { po: "erp-purchase-list", so: "erp-sales-list", mo: "erp-production-list" };
const MINE_ROUTE: Record<string, string> = { ...TODO_ROUTE, wo: "mes-workorder-list" };

function goTodo(row: Record<string, unknown>): void {
  void router.push({ name: TODO_ROUTE[String(row.kind)] ?? "ess-workbench" });
}

function goMine(row: Record<string, unknown>): void {
  void router.push({ name: MINE_ROUTE[String(row.kind)] ?? "ess-workbench" });
}

/** 快捷入口（按权限过滤；审核入口 = 各单据列表页） */
const quickLinks = computed(() => {
  const links: Array<{ label: string; route: string; perm: string }> = [
    { label: "通知中心", route: "ess-notif-center", perm: "notif:view" },
    { label: "采购审批", route: "erp-purchase-list", perm: "po:audit" },
    { label: "销售审批", route: "erp-sales-list", perm: "so:audit" },
    { label: "生产审批", route: "erp-production-list", perm: "mo:audit" },
    { label: "采购发起", route: "erp-purchase-create", perm: "po:create" },
    { label: "销售发起", route: "erp-sales-create", perm: "so:create" },
    { label: "生产发起", route: "erp-production-create", perm: "mo:create" },
    { label: "工单执行", route: "mes-workorder-execute", perm: "wo:execute" },
  ];
  return links.filter((l) => hasPerm(l.perm));
});

onMounted(() => {
  void controller.LoadOverview();
});
</script>

<template>
  <main class="doc-list">
    <section class="wb__greet">
      <div>
        <h2 class="wb__hello">你好，{{ displayName }}</h2>
        <p class="wb__date">{{ todayText }} · 祝工作顺利</p>
      </div>
      <div class="wb__quick">
        <button
          v-for="link in quickLinks"
          :key="link.route + link.label"
          class="wb__quick-btn"
          type="button"
          @click="router.push({ name: link.route })"
        >{{ link.label }}</button>
        <span v-if="quickLinks.length === 0" class="wb__date">暂无可用入口</span>
      </div>
    </section>

    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>

    <section v-if="hasPerm('po:audit') || hasPerm('so:audit') || hasPerm('mo:audit')" class="wb__card">
      <header class="wb__card-header">
        <h3 class="wb__card-title">待我审核</h3>
        <span class="wb__card-sub">{{ todoRows.length }} 单待处理</span>
      </header>
      <DataTable
        :columns="TODO_COLUMNS"
        :rows="todoRows"
        row-key="id"
        :loading="controller.Loading"
        empty-text="暂无待审单据"
        @row-click="goTodo"
      >
        <template #cell-kindLabel="{ value }">{{ value }}</template>
      </DataTable>
    </section>

    <section class="wb__card">
      <header class="wb__card-header">
        <h3 class="wb__card-title">近 30 天我发起的单据</h3>
        <span class="wb__card-sub">最近 {{ mineRows.length }} 条</span>
      </header>
      <DataTable
        :columns="MINE_COLUMNS"
        :rows="mineRows"
        row-key="id"
        :loading="controller.Loading"
        empty-text="近 30 天没有由你发起的单据"
        @row-click="goMine"
      >
        <template #cell-status="{ value }">
          <StatusBadge :status="String(value)" :map="MO_STATUS_META" />
        </template>
      </DataTable>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
