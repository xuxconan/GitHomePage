<script setup lang="ts">
// 登录页（架构文档 §6 Phase B，v1.2-r3 交互定稿）：系统入口 + 未登录/会话失效的重定向落点。
// 四要素登录（领域文档 D17 v1.4）：账号+密码+手机号+短信验证码同表单同时验证。
// 交互规则：发送验证码前置手机号格式校验（本地拦截，不发请求）；验证码提示显示在验证码输入框上方；
// 登录失败清空该提示。"使用测试账号"按钮一键预填 admin 凭据（不以明文文字直接展示）。
// 错误提示一律读 error-codes 单文件（C14：服务端只回码，文案在前端）。
import { computed, inject, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";

import {
  ERROR_MESSAGES,
  STATUS_MESSAGES,
  type BusinessErrorCode,
} from "../../modules/Server/core/domain/error-codes";
import type { SmsSendData } from "../../modules/Server/core/dtos";
import { TRANSPORT_STUB_KEY, transportStub, type TransportStub } from "../../stub";

const router = useRouter();
// 注入键允许测试/嵌入场景替换单例（默认用全应用单例）
const stub = inject<TransportStub>(TRANSPORT_STUB_KEY, transportStub);

const username = ref("");
const password = ref("");
const phone = ref("");
const smsCode = ref("");
const smsHint = ref(""); // 验证码提示：显示在验证码输入框上方，登录失败时清空
const countdown = ref(0);
const errorText = ref("");
const busy = ref(false);
let timer: number | undefined;

const countdownText = computed(() => (countdown.value > 0 ? `${countdown.value}s 后重发` : "发送验证码"));

const PHONE_PATTERN = /^1[3-9]\d{9}$/;

function showError(message: string): void {
  errorText.value = message;
}

function showCodeError(code: BusinessErrorCode): void {
  showError(ERROR_MESSAGES[code] ?? STATUS_MESSAGES[500] ?? "未知错误");
}

/** 一键预填演示凭据（账号/密码/手机号；验证码需真实走通道获取） */
function fillDemo(): void {
  username.value = "admin";
  password.value = "88888888";
  phone.value = "18500000000";
}

async function sendSms(): Promise<void> {
  if (busy.value || countdown.value > 0) return;
  errorText.value = "";
  // 发送前置校验：手机号本地拦截（不发请求），服务端另有兜底
  if (phone.value.trim() === "") {
    showError("请输入手机号");
    return;
  }
  if (!PHONE_PATTERN.test(phone.value.trim())) {
    showError("请输入正确的手机号");
    return;
  }
  busy.value = true;
  try {
    const result = await stub.smsSend(phone.value.trim());
    if (result.code === 0) {
      const data = result.data as SmsSendData;
      // 模拟短信通道：服务端直接回显验证码（领域文档 D17）
      smsHint.value = `验证码已发送（模拟短信，未接入真实通道）：${data.smsCode}，5 分钟内有效`;
      countdown.value = data.cooldownSeconds;
      timer = window.setInterval(() => {
        countdown.value -= 1;
        if (countdown.value <= 0 && timer !== undefined) window.clearInterval(timer);
      }, 1000);
    } else {
      showCodeError(result.code);
    }
  } catch (e) {
    showError(e instanceof Error ? e.message : "发送失败");
  } finally {
    busy.value = false;
  }
}

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  errorText.value = "";
  smsHint.value = ""; // 登录失败/提交开始即清掉验证码提示，避免误导下次输入
  try {
    const result = await stub.login({
      username: username.value,
      password: password.value,
      phone: phone.value,
      smsCode: smsCode.value,
    });
    if (result.code === 0) {
      router.push("/admin");
    } else {
      showCodeError(result.code);
    }
  } catch (e) {
    showError(e instanceof Error ? e.message : "登录失败");
  } finally {
    busy.value = false;
  }
}

onBeforeUnmount(() => {
  if (timer !== undefined) window.clearInterval(timer);
});
</script>

<template>
  <main class="login">
    <h1 class="login__title">工厂模拟系统 · 登录</h1>

    <form class="login__form" @submit.prevent="submit">
      <input v-model="username" class="login__input" type="text" placeholder="账号" aria-label="账号" />
      <input v-model="password" class="login__input" type="password" placeholder="密码" aria-label="密码" />
      <div class="login__sms-row">
        <input v-model="phone" class="login__input" type="tel" placeholder="手机号" aria-label="手机号" />
        <button
          type="button"
          class="login__send"
          :disabled="busy || countdown > 0"
          @click="sendSms"
        >
          {{ countdownText }}
        </button>
      </div>
      <!-- key 阻断 Vue 相邻 v-if 的元素复用：错误提示不得复用验证码提示的 DOM（否则残留旧文案） -->
      <p v-if="smsHint" key="sms-hint" class="login__sms-hint">{{ smsHint }}</p>
      <input v-model="smsCode" class="login__input" type="text" placeholder="短信验证码" aria-label="短信验证码" />

      <p v-if="errorText" key="login-error" class="login__error">{{ errorText }}</p>

      <button type="submit" class="login__submit" :disabled="busy" @click="submit">登 录</button>
    </form>

    <button type="button" class="login__demo" :disabled="busy" @click="fillDemo">使用测试账号</button>
    <p class="login__hint">验证码为模拟短信通道，发送后回显在验证码框上方</p>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
