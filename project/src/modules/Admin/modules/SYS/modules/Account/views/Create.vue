<script setup lang="ts">
// 账户新建/编辑页（D7，d7-hrm-pages.md §4.2）：账号 / 姓名 / 手机号 / 初始密码（仅新建）/ 角色复选框。
// 编辑模式（D21 同例）：路由带 ?id=<账户 id> 时回填，账号只读（创建后不可修改，D33），提交走 user.update；
// 账户表单不提供改密——改密统一走列表页的"重置密码"。
// client 预检（controller.ValidateForm）→ 服务端校验为最终防线（8006/8007/8008/8010/8011）。
import { computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import { CurrentUser } from "../../../../Login/apis";
import AccountController from "../controller";

const router = useRouter();
const route = useRoute();
const controller = AccountController.Inst;

/** 编辑账户 id（query.id）——响应式（A12）：同路由仅 query 变化时组件复用、不重跑 setup，watch 重装载 */
const editId = computed(() => (typeof route.query.id === "string" && route.query.id ? route.query.id : null));
const isEdit = computed(() => editId.value !== null);

/** 编辑目标 = 当前登录者（A11）：user.update 保存即吊销该账户全部会话——改自己即提交后被登出，提交前提示 */
const selfEditing = computed(() => editId.value !== null && editId.value === CurrentUser()?.id);

/** D12 修订：超管角色不可新建/转授（复选框不提供）；编辑现有超管账户时只读展示且不可移除 */
const assignableRoles = computed(() => controller.Roles.filter((r) => r.id !== "role-superadmin"));
const hasLockedSuperRole = computed(() => isEdit.value && controller.RoleIds.includes("role-superadmin"));

async function loadForm(): Promise<void> {
  controller.ResetForm();
  // 可选角色（复选框选项）与账户列表（编辑回填的数据源）一次并行拉取
  const tasks: Promise<void>[] = [controller.LoadRoles()];
  const id = editId.value;
  if (id === null) tasks.push(controller.LoadPendingLinks()); // D12：新建页关联员工待办下拉
  if (id !== null) {
    // 编辑模式：先拉列表再按 id 回填（账户快照来自 query.list，服务端只返回可管理对象）
    tasks.push(controller.LoadAccounts().then(() => {
      if (!controller.FillFrom(id)) {
        controller.CreateError = `未找到账户 ${id}（可能已被删除或不在你的管理范围内）`;
      }
    }));
  }
  await Promise.all(tasks);
}

async function submit(): Promise<void> {
  const name = controller.Username.trim();
  const result = await controller.Submit(editId.value);
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(selfEditing.value
    ? `账户 ${name} 已更新，当前会话已失效，请重新登录`
    : isEdit.value
      ? `账户 ${name} 已更新`
      : `账户 ${name} 创建成功`);
  await router.push({ name: "sys-account-list" });
}

onMounted(loadForm);
watch(editId, (id, prev) => {
  if (id !== prev) void loadForm(); // A12：query 变化重装载（组件复用不重跑 setup，修复旧单残留）
});
</script>

<template>
  <main class="doc-create">
    <header class="doc-create__head">
      <h2 class="doc-create__title">{{ isEdit ? "编辑账户" : "新建账户" }}</h2>
      <button class="doc-create__back" type="button" @click="router.back()">返回列表</button>
    </header>

    <p v-if="controller.CreateError" class="doc-create__error">{{ controller.CreateError }}</p>

    <section class="doc-create__card">
      <label class="doc-create__field">
        <span class="doc-create__label">账号</span>
        <input
          v-model="controller.Username"
          class="doc-create__input"
          :class="{ 'is-readonly': isEdit }"
          type="text"
          :readonly="isEdit"
          placeholder="3~20 位字母、数字或下划线"
          aria-label="账号"
        />
      </label>

      <label class="doc-create__field">
        <span class="doc-create__label">姓名</span>
        <input
          v-model="controller.DisplayName"
          class="doc-create__input"
          type="text"
          :readonly="(isEdit && controller.LinkedProfile) || (!isEdit && controller.LinkedEmployeeId !== '')"
          placeholder="姓名（必填）"
          aria-label="姓名"
        />
      </label>

      <label class="doc-create__field">
        <span class="doc-create__label">手机号</span>
        <input
          v-model="controller.Phone"
          class="doc-create__input"
          type="tel"
          :readonly="(isEdit && controller.LinkedProfile) || (!isEdit && controller.LinkedEmployeeId !== '')"
          placeholder="短信登录标识，未删除账户内唯一"
          aria-label="手机号"
        />
      </label>

      <!-- 关联员工（D12）：仅新建；下拉来自发给当前领导的待关联员工待办，选中自动回填姓名/手机号 -->
      <label v-if="!isEdit" class="doc-create__field">
        <span class="doc-create__label">关联员工</span>
        <select
          class="doc-create__input"
          :value="controller.LinkedEmployeeId"
          aria-label="关联员工"
          @change="controller.SelectPendingEmployee(($event.target as HTMLSelectElement).value)"
        >
          <option value="">不关联</option>
          <option v-for="p in controller.PendingLinks" :key="p.id" :value="p.employeeId">
            {{ p.employeeName }}（{{ p.employeeNo }} · {{ p.positionName }}）
          </option>
        </select>
      </label>
      <p v-if="!isEdit && controller.PendingLinks.length > 0" class="doc-create__hint">
        待关联员工来自发给您的通知待办；关联成功后该待办移除，并回写员工档案的账户关联。姓名与手机号以员工档案为准，不可在此修改。
      </p>
      <p v-if="isEdit && controller.LinkedProfile" class="doc-create__hint">
        该账户已关联员工档案：姓名与手机号以员工档案为准，请到 HRM 员工档案中修改；账号、密码与角色可在此维护。
      </p>

      <!-- 初始密码仅新建：编辑模式不提供改密（改密走列表页"重置密码"） -->
      <label v-if="!isEdit" class="doc-create__field">
        <span class="doc-create__label">初始密码</span>
        <input
          v-model="controller.Password"
          class="doc-create__input"
          type="password"
          autocomplete="new-password"
          placeholder="6~32 位，不含空白字符"
          aria-label="初始密码"
        />
      </label>

      <!-- 角色：复选框列表，选项 = 操作者可管理的角色（服务端已过滤），可多选 -->
      <div class="doc-create__lines">
        <p class="doc-create__label">角色（可多选）</p>
        <label v-if="hasLockedSuperRole" class="sys-account__role is-locked">
          <input type="checkbox" checked disabled aria-label="超级管理员（不可变更）" />
          <span>超级管理员</span>
          <span class="sys-account__role-meta">超管角色不可变更</span>
        </label>
        <label v-for="role in assignableRoles" :key="role.id" class="sys-account__role">
          <input
            type="checkbox"
            :checked="controller.RoleIds.includes(role.id)"
            @change="controller.ToggleRole(role.id, ($event.target as HTMLInputElement).checked)"
          />
          <span>{{ role.name }}</span>
          <span class="sys-account__role-meta">{{ controller.LevelTextOf(role.level) }}</span>
        </label>
        <p class="doc-create__lines-hint">
          {{ assignableRoles.length === 0 && !hasLockedSuperRole ? "当前没有可分配的角色" : "只能分配你可管理的角色；账户的权限与层级取自所挂角色；超管角色不可新建或转授" }}
        </p>
      </div>

      <!-- 编辑目标 = 当前登录者（A11）：保存即吊销自己全部会话（= 登出），提交前提示（对齐 Role 页 selfHeld 惯例） -->
      <p v-if="selfEditing" class="sys-account__notice">
        你正在编辑自己：保存后当前会话将被登出，需重新登录。
      </p>

      <footer class="doc-create__footer">
        <button class="doc-create__submit" type="button" :disabled="controller.Submitting" @click="submit">
          {{ controller.Submitting ? "提交中…" : isEdit ? "提交修改" : "创建账户" }}
        </button>
      </footer>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
