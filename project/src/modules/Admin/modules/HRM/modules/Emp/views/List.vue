<script setup lang="ts">
// 员工档案页（H2，人事 + 更上级 + 超管）：全员主档列表（部门/职位筛选 + 待分配标记）
// + FormDialog 录入（姓名/电话/部门/职位人工填，随机展示字段服务端生成）+ DetailDrawer 完整档案。
// 照片为占位字段（服务端恒空串），页面统一渲染首字头像占位图。
import { computed, onMounted, ref } from "vue";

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
import EmpController, { RANK_TEXT } from "../controller";

import type { Employee } from "../../../../Server/core";

const controller = EmpController.Inst;

const RANK_META: Record<string, BadgeMeta> = {
  管理员: { label: "管理员", type: "danger" },
  主任: { label: "主任", type: "primary" },
  基层: { label: "基层", type: "info" },
  待分配: { label: "待分配", type: "warning" },
};

// 部门树选项（先序遍历）：子部门按深度全角空格缩进 + 树枝符号，体现层级关系（与菜单树展示同思路）
const deptOptions = computed(() => {
  const list = controller.Departments;
  const out: Array<{ label: string; value: string }> = [];
  const walk = (parentId: string | null, depth: number): void => {
    for (const d of list.filter((x) => x.parentId === parentId)) {
      out.push({ label: `${"　".repeat(depth)}${depth > 0 ? "└ " : ""}${d.name}`, value: d.id });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
});

const FILTERS = computed<FilterField[]>(() => [
  { key: "deptFilter", label: "部门", options: [
    { label: "全部", value: "" },
    ...deptOptions.value,
    { label: "待分配", value: "__pending__" },
  ] },
  { key: "rankText", label: "档位", options: [
    { label: "全部", value: "" },
    { label: "管理员", value: "管理员" },
    { label: "主任", value: "主任" },
    { label: "基层", value: "基层" },
    { label: "待分配", value: "待分配" },
  ] },
]);

const COLUMNS: DataTableColumn[] = [
  { key: "name", label: "员工", width: 150 },
  { key: "deptText", label: "部门", width: 110 },
  { key: "positionText", label: "职位", width: 120 },
  { key: "rankText", label: "档位", width: 88 },
  { key: "phone", label: "联系电话", width: 130 },
  { key: "education", label: "学历", width: 80 },
  { key: "salaryText", label: "月薪", width: 100 },
  { key: "certText", label: "证书" },
];

// 展示行：原始快照 + 派生展示字段（呈现层映射）；待分配档案以过滤哨兵值 __pending__ 支持筛选
const tableRows = computed(() =>
  controller.Employees.map((e) => {
    const rankText = e.positionId === "" ? "待分配" : controller.RankTextOf(e.positionId);
    return {
      ...e,
      deptText: controller.DeptNameOf(e.deptId),
      positionText: controller.PositionNameOf(e.positionId),
      rankText,
      deptFilter: e.deptId === "" ? "__pending__" : e.deptId,
      initial: e.name.slice(0, 1),
      genderText: e.gender === "male" ? "男" : "女",
      salaryText: `¥${e.salary.toLocaleString()}`,
      certText: e.certificates.length > 0 ? e.certificates.join("、") : "—",
    };
  }),
);

const stats = computed(() => {
  const rankTexts = controller.Employees.map((e) => controller.RankTextOf(e.positionId));
  return [
    { label: "员工总数", value: controller.Employees.length },
    { label: "管理档", value: rankTexts.filter((r) => r === "管理员").length },
    { label: "主任档", value: rankTexts.filter((r) => r === "主任").length },
    { label: "基层档", value: rankTexts.filter((r) => r === "基层").length },
  ];
});

// 详情抽屉
const current = ref<Employee | null>(null);
const drawerVisible = ref(false);

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as Employee;
  drawerVisible.value = true;
}

/** 录入表单显隐 */
const formVisible = ref(false);

function openForm(): void {
  controller.Name = "";
  controller.Phone = "";
  controller.DeptId = "";
  controller.PositionId = "";
  formVisible.value = true;
}

/** 职位级联：只列所选部门的职位 */
const formPositions = computed(() => controller.PositionsOf(controller.DeptId));

/** 部门切换时复位职位（级联惯例，防脏组合） */
function onFormDeptChange(): void {
  controller.PositionId = "";
}

async function submitCreate(): Promise<void> {
  const error = await controller.Create();
  if (error) showToast(error, "error");
  else {
    showToast("员工已录入", "info");
    formVisible.value = false;
  }
}

onMounted(() => {
  void controller.LoadOverview();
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
      empty-text="暂无员工档案——通过「录入员工」登记，或重新登录生成演示数据"
      @row-click="openDrawer"
    >
      <template #actions>
        <button v-perm="'emp:create'" class="doc-list__new" type="button" @click="openForm">录入员工</button>
      </template>
      <template #cell-name="{ row }">
        <span class="emp__avatar" aria-hidden="true">{{ (row as Employee).name.slice(0, 1) }}</span>
        <span class="emp__name">{{ (row as Employee).name }}</span>
        <span class="emp__no">{{ (row as Employee).employeeNo }}</span>
      </template>
      <template #cell-deptText="{ value }">
        <StatusBadge v-if="value === '待分配'" status="待分配" :map="RANK_META" />
        <span v-else>{{ value }}</span>
      </template>
      <template #cell-rankText="{ value }">
        <StatusBadge :status="String(value)" :map="RANK_META" />
      </template>
    </ListView>

    <FormDialog
      :model-value="formVisible"
      title="录入员工"
      confirm-text="确认录入"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) formVisible = false; }"
      @confirm="submitCreate"
    >
      <div class="emp__form">
        <label class="emp__field">
          <span>姓名 *</span>
          <input v-model="controller.Name" type="text" maxlength="20" placeholder="1~20 字" />
        </label>
        <label class="emp__field">
          <span>联系电话 *</span>
          <input v-model="controller.Phone" type="text" maxlength="11" placeholder="11 位手机号" />
        </label>
        <label class="emp__field">
          <span>部门 *</span>
          <select v-model="controller.DeptId" @change="onFormDeptChange">
            <option value="">请选择部门</option>
            <option v-for="d in deptOptions" :key="d.value" :value="d.value">{{ d.label }}</option>
          </select>
        </label>
        <label class="emp__field">
          <span>职位 *</span>
          <select v-model="controller.PositionId" :disabled="controller.DeptId === ''">
            <option value="">{{ controller.DeptId === "" ? "请先选择部门" : "请选择职位" }}</option>
            <option v-for="p in formPositions" :key="p.id" :value="p.id">{{ p.name }}（{{ RANK_TEXT[p.rank] }}）</option>
          </select>
        </label>
        <label class="emp__field">
          <span>住址 *</span>
          <input v-model="controller.Address" type="text" maxlength="60" placeholder="1~60 字" />
        </label>
        <label class="emp__field">
          <span>年龄 *</span>
          <input v-model="controller.Age" type="number" min="16" max="65" placeholder="16~65" />
        </label>
        <label class="emp__field">
          <span>性别 *</span>
          <select v-model="controller.Gender">
            <option value="">请选择性别</option>
            <option value="male">男</option>
            <option value="female">女</option>
          </select>
        </label>
        <label class="emp__field">
          <span>月薪（元）*</span>
          <input v-model="controller.Salary" type="number" min="1" placeholder="正整数" />
        </label>
        <label class="emp__field">
          <span>学历 *</span>
          <select v-model="controller.Education">
            <option value="">请选择学历</option>
            <option value="专科">专科</option>
            <option value="本科">本科</option>
            <option value="硕士">硕士</option>
          </select>
        </label>
        <label class="emp__field">
          <span>证书</span>
          <input v-model="controller.Certificates" type="text" placeholder="多张用顿号分隔，可不填（最多 5 张）" />
        </label>
        <p class="emp__hint">除证书外均为必填，按实际信息人工填写；随机生成仅用于演示初始数据。</p>
      </div>
    </FormDialog>

    <DetailDrawer v-model="drawerVisible" :title="current ? `员工档案 · ${current.name}` : ''" :width="480">
      <template v-if="current">
        <div class="emp__profile">
          <span class="emp__avatar is-large" aria-hidden="true">{{ current.name.slice(0, 1) }}</span>
          <div>
            <p class="emp__profile-name">{{ current.name }}</p>
            <p class="emp__no">{{ current.employeeNo }}</p>
          </div>
        </div>
        <dl class="emp__meta">
          <div><dt>部门</dt><dd>{{ controller.DeptNameOf(current.deptId) }}</dd></div>
          <div><dt>职位</dt><dd>{{ controller.PositionNameOf(current.positionId) }}</dd></div>
          <div><dt>档位</dt><dd>{{ controller.RankTextOf(current.positionId) }}</dd></div>
          <div><dt>联系电话</dt><dd>{{ current.phone }}</dd></div>
          <div><dt>住址</dt><dd>{{ current.address.text }}</dd></div>
          <div><dt>年龄 / 性别</dt><dd>{{ current.age }} 岁 / {{ current.gender === "male" ? "男" : "女" }}</dd></div>
          <div><dt>学历</dt><dd>{{ current.education }}</dd></div>
          <div><dt>月薪</dt><dd>{{ current.salary > 0 ? `¥${current.salary.toLocaleString()}` : "待定" }}</dd></div>
          <div><dt>证书</dt><dd>{{ current.certificates.length > 0 ? current.certificates.join("、") : "无" }}</dd></div>
          <div><dt>在岗状态</dt><dd>{{ current.workStatus === "on_duty" ? "在岗" : "休息" }}</dd></div>
          <div><dt>建档时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
