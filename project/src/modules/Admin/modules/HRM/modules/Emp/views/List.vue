<script setup lang="ts">
// 员工档案页（H2；D10 审批流扩展）：全员主档列表（部门/档位/在岗状态筛选 + 待分配标记）
// + FormDialog 录入/编辑（同一表单：编辑时回填档案字段；提交即提案，待审批通过才生效）
// + DetailDrawer 完整档案与操作区。
// D10 审核风格对齐 ERP：待审批条目照常留在列表（姓名格挂 待审批·入职/编辑/辞退 徽标），
// 点击进详情抽屉看审核内容，底部统一 审核通过 / 审核驳回 按钮（emp:audit 持有者）——
// 新建：员工行为空壳，投影已用待审批表提案数据展示；编辑：变更字段高亮（原值 → 新值）；
// 辞退：显示员工表信息。照片为占位字段（服务端恒空串），页面统一渲染首字头像占位图。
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
  超管: { label: "超管", type: "primary" },
  管理员: { label: "管理员", type: "danger" },
  主任: { label: "主任", type: "primary" },
  基层: { label: "基层", type: "info" },
  待分配: { label: "待分配", type: "warning" },
};

/** 在岗状态徽标（D10；D11 修订：rest 退役 → leave 请假，由请假系统自动驱动） */
const WORK_STATUS_META: Record<string, BadgeMeta> = {
  on_duty: { label: "在岗", type: "info" },
  leave: { label: "请假", type: "warning" },
  resigned: { label: "已离职", type: "danger" },
};

const WORK_STATUS_TEXT: Record<string, string> = { on_duty: "在岗", leave: "请假", resigned: "已离职" };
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
    { label: "超管", value: "超管" },
    { label: "管理员", value: "管理员" },
    { label: "主任", value: "主任" },
    { label: "基层", value: "基层" },
    { label: "待分配", value: "待分配" },
  ] },
  { key: "workStatus", label: "在岗状态", options: [
    { label: "全部", value: "" },
    { label: "在岗", value: "on_duty" },
    { label: "请假", value: "leave" },
    { label: "已离职", value: "resigned" },
  ] },
]);

// 列宽不钉死（2026-12-30）：列宽交原生自适应按内容分配——超多列总宽超出容器时由
// 冻结首列 + 容器横向滚动兜底，不再挤压换行（此前工号/证书列被压成一字一行）
const COLUMNS: DataTableColumn[] = [
  { key: "name", label: "员工", width: 150 }, // 首列冻结列：定宽保证头像+姓名+工号的行内布局稳定
  { key: "deptText", label: "部门" },
  { key: "positionText", label: "职位" },
  { key: "rankText", label: "档位" },
  { key: "statusText", label: "状态" },
  { key: "annualText", label: "年假" }, // D11：剩余年假（天）
  { key: "phone", label: "联系电话", minWidth: 120 },
  { key: "education", label: "学历" },
  { key: "salaryText", label: "月薪" },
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
      annualText: `${e.annualLeaveDays} 天`, // D11：剩余年假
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
    { label: "超管档", value: rankTexts.filter((r) => r === "超管").length },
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

/** 待审批类型文案（徽标/提示用）：入职 / 编辑 / 辞退 */
function pendingText(e: EmployeeRow): string {
  if (e.pendingOp === "create") return "入职";
  if (e.pendingOp === "dismiss") return "辞退";
  return "编辑";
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

/** 直属领导候选（D12 修订）：选部门后才有候选；本部门或直属上级部门 rank>=2 在职有账户员工；排除本人及下级 */
const leaderOptions = computed(() =>
  controller.LeaderCandidatesOf(controller.DeptId, controller.EditId)
    .map((e) => ({ label: `${e.name}（${e.employeeNo}）`, value: e.id })),
);

/** 部门切换时复位职位与直属领导（级联惯例，防脏组合） */
function onFormDeptChange(): void {
  controller.PositionId = "";
  controller.LeaderId = "";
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

// ── 详情抽屉审核内容（D10） ──
/** 当前详情行对应的待审批单（审批人视角才有快照——emp:audit 才装载 controller.Audits） */
const pendingAudit = computed<EmployeeAudit | null>(() =>
  current.value ? controller.Audits.find((a) => a.employeeId === current.value!.id) ?? null : null,
);

interface DetailField {
  key: string;
  label: string;
  value: string;
  before: string;
  changed: boolean;
}

/** 展示值采集（员工行与编辑提案同构，便于逐字段 diff；D11：含直属领导，在岗状态只读） */
function detailValuesOf(src: {
  pinyin?: string;
  deptId: string;
  positionId: string;
  phone: string;
  address: { text: string };
  age: number;
  gender: string;
  education: string;
  salary: number;
  certificates: string[];
  leaderId?: string | null;
  workStatus?: string;
  annualLeaveDays?: number;
}): Record<string, string> {
  const leader = src.leaderId ? controller.Employees.find((e) => e.id === src.leaderId)?.name ?? src.leaderId : "未设置";
  return {
    pinyin: src.pinyin ?? "—",
    dept: controller.DeptNameOf(src.deptId),
    position: controller.PositionNameOf(src.positionId),
    rank: controller.RankTextOf(src.positionId),
    phone: src.phone,
    address: src.address.text,
    age: `${src.age} 岁`,
    gender: GENDER_TEXT[src.gender] ?? src.gender,
    education: src.education,
    salary: src.salary > 0 ? `¥${src.salary.toLocaleString()}` : "待定",
    certificates: src.certificates.length > 0 ? src.certificates.join("、") : "无",
    leader,
    ...(src.workStatus !== undefined ? { workStatus: WORK_STATUS_TEXT[src.workStatus] ?? src.workStatus } : {}),
    ...(src.annualLeaveDays !== undefined ? { annual: `${src.annualLeaveDays} 天` } : {}),
  };
}

const DETAIL_FIELDS: Array<{ key: string; label: string }> = [
  { key: "dept", label: "部门" },
  { key: "position", label: "职位" },
  { key: "rank", label: "档位" },
  { key: "phone", label: "联系电话" },
  { key: "address", label: "住址" },
  { key: "age", label: "年龄" },
  { key: "gender", label: "性别" },
  { key: "education", label: "学历" },
  { key: "salary", label: "月薪" },
  { key: "certificates", label: "证书" },
  { key: "pinyin", label: "姓名拼音" },
  { key: "leader", label: "直属领导" },
  { key: "workStatus", label: "在岗状态" },
  { key: "annual", label: "年假" },
];

/** 详情展示字段：
 *  - 待审批编辑（审批人持提案快照）：展示提案值，变更字段高亮（原值 → 新值）；
 *  - 待审批入职：员工表为空壳行，查询投影已用待审批表提案数据覆盖（直接展示即"显示待审核表的数据"）；
 *  - 待审批辞退 / 普通 / 已离职：展示员工表信息（无 diff） */
const detailFields = computed<DetailField[]>(() => {
  const e = current.value;
  if (!e) return [];
  const draft = e.pendingOp === "update" ? pendingAudit.value?.data ?? null : null;
  const cur = detailValuesOf(e);
  const next = draft ? { ...cur, ...detailValuesOf(draft) } : cur; // 在岗状态/年假只读——沿用员工行
  return DETAIL_FIELDS.map(({ key, label }) => ({
    key,
    label,
    value: next[key] ?? "—",
    before: cur[key] ?? "—",
    // 在岗状态与年假不在编辑提案内（不参与 diff 高亮）
    changed: draft !== null && key !== "workStatus" && key !== "annual" && (next[key] ?? "—") !== (cur[key] ?? "—"),
  }));
});

/** 审核裁决（emp.audit，emp:audit 持有者）：通过即应用/归档/入职，驳回即还原/真删；裁决后收起抽屉 */
async function audit(employeeId: string, pass: boolean): Promise<void> {
  const error = await controller.Audit(employeeId, pass);
  if (error) {
    showToast(error, "error");
    return;
  }
  showToast(pass ? "已通过审批" : "已驳回审批", "info");
  drawerVisible.value = false; // 裁决后员工行/审批队列已变——收起旧快照抽屉（重查已由 controller 完成）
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
      frozen-first-column
      empty-text="暂无员工档案——通过「录入员工」登记，或重新登录生成演示数据"
      @row-click="openDrawer"
    >
      <template #actions>
        <button v-perm="'emp:create'" class="doc-list__new" type="button" @click="openForm">录入员工</button>
      </template>
      <template #cell-name="{ row }">
        <span class="emp__avatar" aria-hidden="true">{{ ((row as EmployeeRow).name || "?").slice(0, 1) }}</span>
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
          <span>姓名拼音 *</span>
          <input v-model="controller.Pinyin" type="text" maxlength="16" placeholder="小写字母，如 zhangsan" />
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
          <span>直属领导</span>
          <select v-model="controller.LeaderId" :disabled="controller.DeptId === ''">
            <option value="">{{ controller.DeptId === "" ? "请先选择部门" : "请选择直属领导" }}</option>
            <option v-for="o in leaderOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
          </select>
        </label>
        <label class="emp__field">
          <span>证书</span>
          <input v-model="controller.Certificates" type="text" placeholder="多张用顿号分隔，可不填（最多 5 张）" />
        </label>
        <p v-if="isEdit" class="emp__hint">在岗状态由请假系统自动维护，不可手动修改；提交后进入待审批：审批通过才应用编辑，驳回则保持原档案。直属领导除厂长级外必选，须先选部门（候选=本部门或直属上级部门的非基层职位员工，且不能选自己的下级）。</p>
        <p v-else class="emp__hint">除证书外均为必填（厂长级可暂不设置直属领导）；直属领导须先选部门，候选=本部门或直属上级部门的非基层职位员工。提交后进入待审批，审批通过才正式入职。</p>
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
          <span class="emp__avatar is-large" aria-hidden="true">{{ (current.name || "?").slice(0, 1) }}</span>
          <div>
            <p class="emp__profile-name">
              {{ current.name }}
              <span v-if="current.pendingOp" class="emp__pending">待审批·{{ pendingText(current) }}</span>
            </p>
            <p class="emp__no">{{ current.employeeNo }}</p>
          </div>
        </div>
        <p v-if="current.pendingOp" class="emp__pending-tip">
          <template v-if="current.pendingOp === 'create'">入职待审批：以下为待审批表提案数据，审批通过后正式入职，驳回则删除。</template>
          <template v-else-if="current.pendingOp === 'update'">编辑待审批：<span class="emp__new">高亮</span>为变更字段（原值 → 新值），审批通过后才应用。</template>
          <template v-else>辞退待审批：以下为员工当前档案信息，审批通过后状态置为已离职并归档。</template>
        </p>
        <dl class="emp__meta">
          <div v-for="f in detailFields" :key="f.key">
            <dt>{{ f.label }}</dt>
            <dd :class="{ 'is-changed': f.changed }">
              <template v-if="f.changed">
                <span class="emp__old">{{ f.before }}</span>
                <span class="emp__arrow">→</span>
                <span class="emp__new">{{ f.value }}</span>
              </template>
              <template v-else>{{ f.value }}</template>
            </dd>
          </div>
          <div><dt>建档时间</dt><dd>{{ formatDateTime(current.createdAt) }}</dd></div>
        </dl>
        <!-- 待审批：审核通过/审核驳回（emp:audit 持有者；风格对齐 ERP——抽屉底部审批按钮） -->
        <div v-if="current.pendingOp && controller.CanAudit()" class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <button v-perm="'emp:audit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="audit(current.id, true)">审核通过</button>
          <button v-perm="'emp:audit'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="audit(current.id, false)">审核驳回</button>
        </div>
        <p v-else-if="current.pendingOp" class="doc-list__hint">
          该员工有待审批的{{ pendingText(current) }}变动，请等待审批人处理。
        </p>
        <div v-else-if="canModify(current)" class="doc-list__ops" :class="{ 'is-acting': controller.Acting }">
          <button v-perm="'emp:edit'" class="doc-list__op is-primary" type="button" :disabled="controller.Acting" @click="openEdit">编辑</button>
          <button v-perm="'emp:dismiss'" class="doc-list__op is-danger" type="button" :disabled="controller.Acting" @click="askDismiss">辞退</button>
        </div>
      </template>
    </DetailDrawer>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
