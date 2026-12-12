<script setup lang="ts">
// 账户新建/编辑页（D7，d7-hrm-pages.md §4.2）：账号 / 姓名 / 手机号 / 初始密码（仅新建）/ 角色复选框。
// 编辑模式（D21 同例）：路由带 ?id=<账户 id> 时回填，账号只读（创建后不可修改，D33），提交走 user.update；
// 账户表单不提供改密——改密统一走列表页的"重置密码"。
// client 预检（controller.ValidateForm）→ 服务端校验为最终防线（8006/8007/8008/8010/8011）。
import { onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";

import { showToast } from "../../../../../components/Toast/toast";
import AccountController from "../controller";

const router = useRouter();
const route = useRoute();
const controller = AccountController.Inst;

/** 编辑账户 id（query.id）：非空 = 编辑模式 */
const editId = typeof route.query.id === "string" && route.query.id ? route.query.id : null;
const isEdit = editId !== null;

async function submit(): Promise<void> {
  const name = controller.Username.trim();
  const result = await controller.Submit(editId);
  if ("error" in result) {
    controller.CreateError = result.error;
    return;
  }
  showToast(isEdit ? `账户 ${name} 已更新` : `账户 ${name} 创建成功`);
  await router.push({ name: "hrm-account-list" });
}

onMounted(async () => {
  controller.ResetForm();
  // 可选角色（复选框选项）与账户列表（编辑回填的数据源）一次并行拉取
  const tasks: Promise<void>[] = [controller.LoadRoles()];
  if (isEdit) {
    // 编辑模式：先拉列表再按 id 回填（账户快照来自 query.list，服务端只返回可管理对象）
    tasks.push(controller.LoadAccounts().then(() => {
      if (!controller.FillFrom(editId!)) {
        controller.CreateError = `未找到账户 ${editId}（可能已被删除或不在你的管理范围内）`;
      }
    }));
  }
  await Promise.all(tasks);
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
          placeholder="短信登录标识，未删除账户内唯一"
          aria-label="手机号"
        />
      </label>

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
        <label v-for="role in controller.Roles" :key="role.id" class="hrm-account__role">
          <input
            type="checkbox"
            :checked="controller.RoleIds.includes(role.id)"
            @change="controller.ToggleRole(role.id, ($event.target as HTMLInputElement).checked)"
          />
          <span>{{ role.name }}</span>
          <span class="hrm-account__role-meta">{{ controller.LevelTextOf(role.level) }}</span>
        </label>
        <p class="doc-create__lines-hint">
          {{ controller.Roles.length === 0 ? "当前没有可分配的角色" : "只能分配你可管理的角色；账户的权限与层级取自所挂角色" }}
        </p>
      </div>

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
