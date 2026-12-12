<script setup lang="ts">
// 修改密码页（D41，d7 决议 23）：居中卡片风格同登录页——原密码 / 新密码 / 确认新密码。
// client 预检（controller.ValidateForm）→ 服务端校验为最终防线（原密码 8024 / 策略 8011）；
// 成功后服务端已吊销该账户全部会话：Toast 提示并经 Logout 编排清本地会话（触发清理链）回登录页。
import { onMounted } from "vue";
import { useRouter } from "vue-router";

import { showToast } from "../../../components/Toast/toast";
import LoginController from "../../../modules/Login/controller";
import PasswordController from "../controller";

const router = useRouter();
const controller = PasswordController.Inst;

async function submit(): Promise<void> {
  const error = await controller.Submit();
  if (error) {
    controller.Error = error;
    return;
  }
  showToast("密码已修改，请重新登录");
  await LoginController.Inst.Logout(); // 服务端会话已吊销；本地清会话 + 清理链 + 移除动态路由
  await router.push("/admin/login");
}

onMounted(() => {
  controller.ResetForm();
});
</script>

<template>
  <main class="password">
    <section class="password__card">
      <h2 class="password__title">修改密码</h2>
      <p class="password__hint">修改成功后需重新登录</p>

      <p v-if="controller.Error" class="password__error">{{ controller.Error }}</p>

      <label class="password__field">
        <span class="password__label">原密码</span>
        <input
          v-model="controller.OldPassword"
          class="password__input"
          type="password"
          autocomplete="current-password"
          aria-label="原密码"
        />
      </label>
      <label class="password__field">
        <span class="password__label">新密码</span>
        <input
          v-model="controller.NewPassword"
          class="password__input"
          type="password"
          autocomplete="new-password"
          placeholder="6~32 位，不含空白字符"
          aria-label="新密码"
        />
      </label>
      <label class="password__field">
        <span class="password__label">确认新密码</span>
        <input
          v-model="controller.ConfirmPassword"
          class="password__input"
          type="password"
          autocomplete="new-password"
          aria-label="确认新密码"
        />
      </label>

      <button class="password__submit" type="button" :disabled="controller.Submitting" @click="submit">
        {{ controller.Submitting ? "提交中…" : "确认修改" }}
      </button>
    </section>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
