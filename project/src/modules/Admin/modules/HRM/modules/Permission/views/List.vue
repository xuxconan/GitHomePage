<script setup lang="ts">
// 权限查询页（D7，d7-hrm-pages.md §4.5，只读，仅超管可见）：StatCard + 类别/所属系统两维筛选 + 按系统分段的目录列表。
// 目录是服务端数据（query.list("permissions")，返回顺序即树的先序），本页原样展示、不内置：
// 每个系统一段（段标题 = 系统菜单点），段内逐行列出"名称（编码）"、类别、上级、依赖权限与标记。
// 只读无抽屉操作区——权限目录的变更须改服务端 PERMISSION_CATALOG。
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";

import DataTable from "@/components/DataTable/index.vue";
import type { DataTableColumn } from "@/components/DataTable/index.vue";
import FilterBar from "@/components/FilterBar/index.vue";
import type { FilterField } from "@/components/FilterBar/index.vue";
import StatCard from "@/components/StatCard/index.vue";
import StatusBadge from "@/components/StatusBadge/index.vue";
import type { BadgeMeta } from "@/components/StatusBadge/index.vue";

import PermissionController from "../controller";

const controller = PermissionController.Inst;

// 类别 → 徽标映射（受控组件约定：映射由使用方传入；领域文档 §2.11 三类权限点）
const KIND_META: Record<string, BadgeMeta> = {
  api: { label: "接口操作点", type: "primary" },
  page: { label: "页面访问点", type: "success" },
  menu: { label: "菜单结构点", type: "info" },
};

// 两维筛选（目录是内存数据，筛选即时生效，不走"点筛选才应用"的两层筛选）；
// "所属系统"选项 = 系统菜单点（目录装载后才有）
const filters = computed<FilterField[]>(() => [
  { key: "kind", label: "类别", options: [
    { label: "全部", value: "" },
    { label: "接口操作点", value: "api" },
    { label: "页面访问点", value: "page" },
    { label: "菜单结构点", value: "menu" },
  ] },
  { key: "system", label: "所属系统", options: [
    { label: "全部", value: "" },
    ...controller.Systems().map((s) => ({ label: s.name, value: s.code })),
  ] },
]);

const COLUMNS: DataTableColumn[] = [
  { key: "label", label: "权限点" },
  { key: "kind", label: "类别", width: 104 },
  { key: "parentText", label: "上级", width: 110 },
  { key: "dependsOn", label: "依赖权限" },
  { key: "flagText", label: "标记", width: 120 },
];

/** 筛选变化（FilterBar v-model 整体回传）→ 写入 Model 筛选态 */
function onFilterChange(value: Record<string, string>): void {
  controller.FilterKind = value.kind ?? "";
  controller.FilterSystem = value.system ?? "";
}

// ── 依赖权限高亮（决议 20）：依赖列是超链接样式，点击 → 目标行高亮并滚动到可见；点击页面其它位置取消 ──
const highlighted = ref("");

/** 行 class 注入（DataTable rowClass）：目标行高亮 */
function rowClassOf(row: Record<string, unknown>): string {
  return row["code"] === highlighted.value ? "is-highlighted" : "";
}

/** 点击依赖权限：目标行高亮并滚动到可见（目标可能在另一段）；.stop 防止冒泡到 document 立即清除 */
function jumpTo(code: string): void {
  highlighted.value = code;
  void nextTick(() => {
    document.querySelector(".data-table__row.is-highlighted")?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

function clearHighlight(): void {
  highlighted.value = "";
}

onMounted(() => document.addEventListener("click", clearHighlight));
onUnmounted(() => document.removeEventListener("click", clearHighlight));

// 分段展示数据：原始目录行 + 派生展示字段（呈现层映射，不改业务数据）
const segments = computed(() =>
  controller.Segments().map((seg) => ({
    code: seg.system.code,
    title: `${seg.system.name}（${seg.system.code}）`, // 段标题 = 系统菜单点
    rows: seg.rows.map((p) => ({
      ...p,
      label: `${p.name}（${p.code}）`,
      parentText: p.parent ? controller.NameOf(p.parent) : "—", // 系统菜单点没有上级
      flagText: [p.management ? "管理类" : "", p.superadminOnly ? "超管专属" : ""].filter(Boolean).join("、") || "—",
    })),
  })),
);

const stats = computed(() => [
  { label: "权限点总数", value: controller.Permissions.length },
  { label: "接口操作点", value: controller.Permissions.filter((p) => p.kind === "api").length },
  { label: "页面访问点", value: controller.Permissions.filter((p) => p.kind === "page").length },
  { label: "菜单结构点", value: controller.Permissions.filter((p) => p.kind === "menu").length },
]);

const emptyText = computed(() =>
  controller.Permissions.length === 0 ? "暂无权限目录数据" : "没有符合条件的权限点",
);

onMounted(() => {
  void controller.LoadPermissions();
});
</script>

<template>
  <main class="hrm-perm">
    <div class="doc-list__stats">
      <StatCard v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" />
    </div>
    <p v-if="controller.Error" class="doc-list__error">{{ controller.Error }}</p>

    <FilterBar
      :fields="filters"
      :model-value="{ kind: controller.FilterKind, system: controller.FilterSystem }"
      @update:model-value="onFilterChange"
    />

    <!-- 按系统分段：段标题 = 系统菜单点，段内保持目录先序（业务域、权限点逐行） -->
    <section v-for="seg in segments" :key="seg.code" class="hrm-perm__segment">
      <h3 class="hrm-perm__segment-title">{{ seg.title }}</h3>
      <DataTable
        :columns="COLUMNS"
        :rows="seg.rows"
        row-key="code"
        :loading="controller.Loading"
        empty-text="没有符合条件的权限点"
        :row-class="rowClassOf"
      >
        <template #cell-kind="{ value }">
          <StatusBadge :status="String(value)" :map="KIND_META" />
        </template>
        <!-- 依赖权限列（决议 20）：超链接样式，点击高亮并滚动到目标行 -->
        <template #cell-dependsOn="{ row }">
          <template v-if="(row.dependsOn as string[]).length > 0">
            <template v-for="(d, i) in row.dependsOn as string[]" :key="d">
              <button class="hrm-perm__dep-link" type="button" @click.stop="jumpTo(d)">
                {{ controller.NameOf(d) }}
              </button>
              <span v-if="i < (row.dependsOn as string[]).length - 1" class="hrm-perm__dep-sep">、</span>
            </template>
          </template>
          <template v-else>—</template>
        </template>
      </DataTable>
    </section>
    <p v-if="segments.length === 0" class="hrm-perm__empty">
      {{ controller.Loading ? "正在加载权限目录…" : emptyText }}
    </p>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
