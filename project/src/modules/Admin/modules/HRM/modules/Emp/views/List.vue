<script setup lang="ts">
// 员工档案页（H2；D10 审批流扩展）：全员主档列表（部门/档位/在岗状态筛选 + 待分配标记）
// + FormDialog 录入/编辑（同一表单：编辑时回填并含在岗状态；提交即提案，待审批通过才生效）
// + DetailDrawer 完整档案与编辑/辞退入口 + 待审批面板（emp:audit 持有者：通过/驳回）。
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

import type { EmployeeAudit } from "../../../../Server/core";
import type { EmployeeRow } from "../apis";

const controller = EmpController.Inst;

const RANK_META: Record<string, BadgeMeta> = {
  管理员: { label: "管理员", type: "danger" },
  主任: { label: "主任", type: "primary" },
  基层: { label: "基层", type: "info" },
  待分配: { label: "待分配", type: "warning" },
};

/** 在岗状态徽标（D10：resigned = 辞退审批通过后的归档态） */
const WORK_STATUS_META: Record<string, BadgeMeta> = {
  on_duty: { label: "在岗", type: "info" },
  rest: { label: "休息", type: "warning" },
  resigned: { label: "已离职", type: "danger" },
};

const WORK_STATUS_TEXT: Record<string, string> = { on_duty: "在岗", rest: "休息", resigned: "已离职" };
const GENDER_TEXT: Record<string, string> = { male: "男", female: "女" };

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
  { key: "workStatus", label: "在岗状态", options: [
    { label: "全部", value: "" },
    { label: "在岗", value: "on_duty" },
    { label: "休息", value: "rest" },
    { label: "已离职", value: "resigned" },
  ] },
]);

const COLUMNS: DataTableColumn[] = [
  { key: "name", label: "员工", width: 150 },
  { key: "deptText", label: "部门", width: 110 },
  { key: "positionText", label: "职位", width: 120 },
  { key: "rankText", label: "档位", width: 88 },
  { key: "statusText", label: "状态", width: 88 },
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
      statusText: e.workStatus,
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
const current = ref<EmployeeRow | null>(null);
const drawerVisible = ref(false);

function openDrawer(row: Record<string, unknown>): void {
  current.value = row as unknown as EmployeeRow;
  drawerVisible.value = true;
}

/** 可发起编辑/辞退：无待审批事项且未离职（已离职档案只读——决议 #4） */
function canModify(e: EmployeeRow): boolean {
  return !e.pendingOp && e.workStatus !== "resigned";
}

/** 待审批状态文案（徽标/提示用） */
function pendingText(e: EmployeeRow): string {
  return e.pendingOp === "dismiss" ? "辞退" : "编辑";
}

// ── 录入/编辑表单（同一 FormDialog：editId 非空 = 编辑模式） ──
const formVisible = ref(false);
const isEdit = computed(() => controller.EditId !== "");

function openForm(): void {
  controller.OpenCreate();
  formVisible.value = true;
}

function openEdit(): void {
  if (!current.value) return;
  controller.OpenEdit(current.value);
  formVisible.value = true;
}

/** 职位级联：只列所选部门的职位 */
const formPositions = computed(() => controller.PositionsOf(controller.DeptId));

/** 部门切换时复位职位（级联惯例，防脏组合） */
function onFormDeptChange(): void {
  controller.PositionId = "";
}

async function submitForm(): Promise<void> {
  const editing = isEdit.value;
  const error = editing ? await controller.Update() : await controller.Create();
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast(editing ? "已提交编辑审批，待审核" : "已提交入职审批，待审核", "info");
  formVisible.value = false;
  drawerVisible.value = false;
}

// ── 辞退确认（D10：提交辞退提案，待审批通过才置已离职归档） ──
const dismissTarget = ref<EmployeeRow | null>(null);

function askDismiss(): void {
  if (!current.value) return;
  dismissTarget.value = current.value;
}

async function submitDismiss(): Promise<void> {
  if (!dismissTarget.value) return;
  const error = await controller.Dismiss(dismissTarget.value.id);
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast("已提交辞退审批，待审核", "info");
  dismissTarget.value = null;
  drawerVisible.value = false;
}

// ── 待审批面板（emp:audit 持有者：通过/驳回；职责分离决议 #2） ──
const AUDIT_OP_LABEL: Record<string, string> = { create: "入职审批", update: "编辑审批", dismiss: "辞退审批" };

interface AuditRow {
  id: string;
  employeeId: string;
  opLabel: string;
  name: string;
  employeeNo: string;
  summary: string[];
}

/** 审批队列展示行：create 展示完整提案（员工行被服务端隐藏，取提案字段）；
 *  update 与原值逐字段对比出变更行；dismiss 展示当前状态 → 已离职 */
const auditRows = computed<AuditRow[]>(() =>
  controller.Audits.map((a: EmployeeAudit) => {
    const emp = controller.Employees.find((e) => e.id === a.employeeId);
    const d = a.data;
    const base: AuditRow = {
      id: a.id,
      employeeId: a.employeeId,
      opLabel: AUDIT_OP_LABEL[a.op] ?? a.op,
      name: d?.name ?? emp?.name ?? "—",
      employeeNo: emp?.employeeNo ?? a.employeeId, // 待审批入职行不在列表：以员工 id 标识（新员工）
      summary: [],
    };
    if (a.op === "dismiss") {
      base.summary = [`当前状态：${WORK_STATUS_TEXT[emp?.workStatus ?? ""] ?? "—"} → 已离职（审批通过后归档）`];
      return base;
    }
    if (!d) return base;
    if (a.op === "create") {
      base.summary = [
        `部门/职位：${controller.DeptNameOf(d.deptId)} / ${controller.PositionNameOf(d.positionId)}`,
        `电话：${d.phone} · 年龄：${d.age} · 性别：${GENDER_TEXT[d.gender] ?? d.gender}`,
        `住址：${d.address.text}`,
        `学历：${d.education} · 月薪：¥${d.salary.toLocaleString()}`,
        `证书：${d.certificates.length > 0 ? d.certificates.join("、") : "无"} · 入职状态：在岗`,
      ];
      return base;
    }
    // update：与原值逐字段对比
    const diff: string[] = [];
    const push = (label: string, before: string, after: string): void => {
      if (before !== after) diff.push(`${label}：${before} → ${after}`);
    };
    if (emp) {
      push("姓名", emp.name, d.name);
      push("电话", emp.phone, d.phone);
      push("部门", controller.DeptNameOf(emp.deptId), controller.DeptNameOf(d.deptId));
      push("职位", controller.PositionNameOf(emp.positionId), controller.PositionNameOf(d.positionId));
      push("住址", emp.address.text, d.address.text);
      push("年龄", String(emp.age), String(d.age));
      push("性别", GENDER_TEXT[emp.gender] ?? emp.gender, GENDER_TEXT[d.gender] ?? d.gender);
      push("月薪", `¥${emp.salary.toLocaleString()}`, `¥${d.salary.toLocaleString()}`);
      push("学历", emp.education, d.education);
      push("证书", emp.certificates.length ? emp.certificates.join("、") : "无", d.certificates.length ? d.certificates.join("、") : "无");
      push("在岗状态", WORK_STATUS_TEXT[emp.workStatus] ?? emp.workStatus, WORK_STATUS_TEXT[d.workStatus] ?? d.workStatus);
    }
    base.summary = diff.length > 0 ? diff : ["（无字段变化）"];
    return base;
  }),
);

async function audit(employeeId: string, pass: boolean): Promise<void> {
  const error = await controller.Audit(employeeId, pass);
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast(pass ? "已通过审批" : "已驳回审批", "info");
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

    <section v-if="controller.CanAudit() && auditRows.length > 0" class="emp__audits">
      <h3 class="emp__audits-title">待审批人事变动（{{ auditRows.length }}）</h3>
      <ul class="emp__audits-list">
        <li v-for="a in auditRows" :key="a.id" class="emp__audit">
          <div class="emp__audit-head">
            <span class="emp__audit-op">{{ a.opLabel }}</span>
            <span class="emp__name">{{ a.name }}</span>
            <span class="emp__no">{{ a.employeeNo }}</span>
          </div>
          <ul class="emp__audit-diff">
            <li v-for="line in a.summary" :key="line">{{ line }}</li>
          </ul>
          <div class="emp__audit-ops">
            <button class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="audit(a.employeeId, true)">通过</button>
            <button class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="audit(a.employeeId, false)">驳回</button>
          </div>
        </li>
      </ul>
    </section>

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
        <span class="emp__avatar" aria-hidden="true">{{ (row as EmployeeRow).name.slice(0, 1) }}</span>
        <span class="emp__name">{{ (row as EmployeeRow).name }}</span>
        <span class="emp__no">{{ (row as EmployeeRow).employeeNo }}</span>
        <span v-if="(row as EmployeeRow).pendingOp" class="emp__pending">
          待审批·{{ pendingText(row as EmployeeRow) }}
        </span>
      </template>
      <template #cell-deptText="{ value }">
        <StatusBadge v-if="value === '待分配'" status="待分配" :map="RANK_META" />
        <span v-else>{{ value }}</span>
      </template>
      <template #cell-rankText="{ value }">
        <StatusBadge :status="String(value)" :map="RANK_META" />
      </template>
      <template #cell-statusText="{ value }">
        <StatusBadge :status="String(value)" :map="WORK_STATUS_META" />
      </template>
    </ListView>

    <FormDialog
      :model-value="formVisible"
      :title="isEdit ? '编辑员工' : '录入员工'"
      :confirm-text="isEdit ? '提交审批' : '确认录入'"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) formVisible = false; }"
      @confirm="submitForm"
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
        <label v-if="isEdit" class="emp__field">
          <span>在岗状态 *</span>
          <select v-model="controller.WorkStatus">
            <option value="on_duty">在岗</option>
            <option value="rest">休息</option>
          </select>
        </label>
        <label class="emp__field">
          <span>证书</span>
          <input v-model="controller.Certificates" type="text" placeholder="多张用顿号分隔，可不填（最多 5 张）" />
        </label>
        <p v-if="isEdit" class="emp__hint">提交后进入待审批：审批通过才应用编辑，驳回则保持原档案；审批期间列表仍显示编辑前信息。</p>
        <p v-else class="emp__hint">除证书外均为必填，按实际信息人工填写；提交后进入待审批，审批通过才正式入职。</p>
      </div>
    </FormDialog>

    <FormDialog
      :model-value="dismissTarget !== null"
      title="辞退员工"
      confirm-text="确认辞退"
      :busy="controller.Acting"
      @update:model-value="(v: boolean) => { if (!v) dismissTarget = null; }"
      @confirm="submitDismiss"
    >
      <div v-if="dismissTarget" class="emp__form">
        <p class="emp__hint">
          确认对 <b>{{ dismissTarget.name }}</b>（{{ dismissTarget.employeeNo }}）发起辞退审批？
        </p>
        <p class="emp__hint">提交后进入待审批：审批期间员工仍在职；审批通过后状态置为已离职并归档（假删除），驳回则保持在职。</p>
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
          <div><dt>在岗状态</dt><dd>{{ WORK_STATUS_TEXT[current.workStatus] ?? current.workStatus }}</dd></div>
          <div><dt>建档时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>
        <div v-if="canModify(current)" class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <button v-perm="'emp:edit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="openEdit">编辑</button>
          <button v-perm="'emp:dismiss'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="askDismiss">辞退</button>
        </div>
        <p v-else-if="current.pendingOp" class="doc-list__hint">
          该员工有待审批的{{ pendingText(current) }}变动，审批完成后方可再次操作。
        </p>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
