<script setup lang="ts">
// 通知中心页（S4）：self-scope 通知列表——未读高亮 + 状态筛选 + 已读自助命令（标已读/全部已读）
// + 详情抽屉（关联单据按权限显隐跳转）。通知数据服务端恒按收件人过滤；列表量小客户端筛足够。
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
import NotifController, { NOTIF_KIND_META, REF_ROUTES } from "../controller";

import type { Notification } from "../../../../Server/core";

const router = useRouter();
const controller = NotifController.Inst;

const FILTERS: FilterField[] = [
  { key: "readText", label: "状态", options: [
    { label: "未读", value: "未读" },
    { label: "已读", value: "已读" },
    { label: "全部", value: "" },
  ] },
  { key: "kindLabel", label: "类别", options: [
    { label: "全部", value: "" },
    { label: "审批", value: "审批" },
    { label: "状态", value: "状态" },
    { label: "账户", value: "账户" },
  ] },
];

const FILTER_INITIAL: Record<string, string> = { readText: "未读" }; // 默认只看未读（通知中心直觉）

// 列宽（2026-12-31）：钉宽在窄屏过约束时会连同钉宽列一起被压向 min-content（时间列与
// 状态列一样宽的根因）——改为固定格式列标 minWidth 下限，内容列自适应
const COLUMNS: DataTableColumn[] = [
  { key: "readText", label: "状态" }, // 徽标不可折，自适应即自然宽
  { key: "kindLabel", label: "类别", minWidth: 80 },
  // 长文本列同样标下限：四列 min 总和超出窄屏容器时表格横向滚动兜底，
  // 内容列保持 160px 折 2~3 行可读，而不是被压成一字一行竖排
  { key: "title", label: "通知内容", minWidth: 160 },
  { key: "createdAtText", label: "时间", minWidth: 140 },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射）；readText/kindLabel 为筛选键（ListView 精确匹配）
const tableRows = computed(() =>
  controller.Notifications.map((n) => ({
    ...n,
    readText: n.read ? "已读" : "未读",
    kindLabel: controller.KindLabelOf(n.kind),
    createdAtText: formatDateTime(n.createdAt),
  })),
);

const stats = computed(() => [
  { label: "未读通知", value: controller.Notifications.filter((n) => !n.read).length },
  { label: "全部通知", value: controller.Notifications.length },
  { label: "审批结果", value: controller.Notifications.filter((n) => n.kind === "audit").length },
  { label: "状态变更", value: controller.Notifications.filter((n) => n.kind === "state").length },
]);

// 详情抽屉
const current = ref<Notification | null>(null);
const drawerVisible = ref(false);

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as Notification;
  drawerVisible.value = true;
}

/** 抽屉打开即计已读（通知中心直觉：看了就算读过）——失败静默（不弹错打扰阅读） */
function autoMarkRead(notification: Notification): void {
  if (notification.read) return;
  void controller.MarkRead(notification.id).then((error) => {
    if (error) return;
    const latest = controller.Notifications.find((n) => n.id === notification.id);
    if (latest) current.value = latest; // 重查后同步抽屉内行（pull 快照）
  });
}

async function markRead(): Promise<void> {
  if (!current.value) return;
  const error = await controller.MarkRead(current.value.id);
  if (error) showToast(error, "error");
  else {
    showToast("已标记为已读", "info");
    const latest = controller.Notifications.find((n) => n.id === current.value!.id);
    if (latest) current.value = latest;
  }
}

async function markAllRead(): Promise<void> {
  const error = await controller.MarkAllRead();
  if (error) showToast(error, "error");
  else showToast("全部通知已标为已读", "info");
}

/** 关联对象跳转（REF_ROUTES 映射 + v-perm 显隐；无 refType 的通知不显示） */
const refTarget = computed(() => (current.value?.refType ? REF_ROUTES[current.value.refType] : undefined));

onMounted(() => {
  void controller.LoadNotifications();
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
      empty-text="暂无通知——审批结果与状态变更会自动送达这里"
      @row-click="(row) => { openDrawer(row); autoMarkRead(row as unknown as Notification); }"
    >
      <template #actions>
        <button
          class="doc-list__new"
          type="button"
          :disabled="controller.Acting || controller.Notifications.every((n) => n.read)"
          @click="markAllRead"
        >全部已读</button>
      </template>
      <template #cell-readText="{ row }">
        <span class="notif__read" :class="{ 'is-unread': !(row as Notification).read }">{{ (row as Notification).read ? "已读" : "未读" }}</span>
      </template>
      <template #cell-kindLabel="{ value }">
        <StatusBadge :status="String(value)" :map="NOTIF_KIND_META as Record<string, BadgeMeta>" />
      </template>
    </ListView>

    <DetailDrawer v-model="drawerVisible" :title="current ? `通知 ${current.id}` : ''" :width="460">
      <template v-if="current">
        <dl class="notif__meta">
          <div><dt>通知内容</dt><dd :class="{ 'is-unread': !current.read }">{{ current.title }}</dd></div>
          <div><dt>类别</dt><dd>{{ controller.KindLabelOf(current.kind) }}</dd></div>
          <div><dt>时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
          <div><dt>关联对象</dt><dd>{{ current.refType ? `${current.refType} · ${current.refId}` : "—" }}</dd></div>
        </dl>
        <div class="notif__ops">
          <button
            v-if="!current.read"
            class="notif__op is-primary"
            type="button"
            :disabled="controller.Acting"
            @click="markRead"
          >标为已读</button>
          <button
            v-if="refTarget"
            v-perm="refTarget.perm"
            class="notif__op"
            type="button"
            @click="router.push({ name: refTarget.route })"
          >{{ refTarget.label }}</button>
        </div>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
