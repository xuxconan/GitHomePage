<script setup lang="ts">
// 登录页（架构文档 §6 Phase B）：系统入口 + 未登录/会话失效的重定向落点（越权测试返回页）。
// 双通道：账密 / 手机验证码。验证码为模拟短信通道——服务端直接回显，界面醒目标注"模拟发送"（D17）。
// 错误提示一律读 error-codes 单文件（C14：服务端只回码，文案在前端）。
import { computed, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";

import {
  ERROR_MESSAGES,
  STATUS_MESSAGES,
  type BusinessErrorCode,
} from "../../modules/Server/core/domain/error-codes";
import type { SmsSendData } from "../../modules/Server/core/dtos";
import { transportStub } from "../../stub";

type Channel = "password" | "sms";

const router = useRouter();
const channel = ref<Channel>("password");
const username = ref("admin"); // 演示账号预填，方便评审直接进入
const password = ref("");
const phone = ref("18500000000");
const smsCode = ref("");
const smsBanner = ref("");
const countdown = ref(0);
const errorText = ref("");
const busy = ref(false);
let timer: number | undefined;

const countdownText = computed(() => (countdown.value > 0 ? `${countdown.value}s 后重发` : "发送验证码"));

function showError(message: string): void {
  errorText.value = message;
}

function showCodeError(code: BusinessErrorCode): void {
  showError(ERROR_MESSAGES[code] ?? STATUS_MESSAGES[500] ?? "未知错误");
}

async function sendSms(): Promise<void> {
  if (busy.value || countdown.value > 0) return;
  busy.value = true;
  errorText.value = "";
  smsBanner.value = "";
  try {
    const result = await transportStub.smsSend(phone.value);
    if (result.code === 0) {
      const data = result.data as SmsSendData;
      smsBanner.value = `模拟发送（未接入真实短信）：验证码 ${data.smsCode}，${data.cooldownSeconds} 秒内有效`;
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
  try {
    const result =
      channel.value === "password"
        ? await transportStub.login(username.value, password.value)
        : await transportStub.loginBySms(phone.value, smsCode.value);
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
    <div class="login__tabs" role="tablist">
      <button
        type="button"
        class="login__tab"
        :class="{ 'login__tab--active': channel === 'password' }"
        @click="channel = 'password'"
      >
        账密登录
      </button>
      <button
        type="button"
        class="login__tab"
        :class="{ 'login__tab--active': channel === 'sms' }"
        @click="channel = 'sms'"
      >
        验证码登录
      </button>
    </div>

    <form class="login__form" @submit.prevent="submit">
      <template v-if="channel === 'password'">
        <input v-model="username" class="login__input" type="text" placeholder="用户名" aria-label="用户名" />
        <input v-model="password" class="login__input" type="password" placeholder="密码" aria-label="密码" />
      </template>
      <template v-else>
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
        <input v-model="smsCode" class="login__input" type="text" placeholder="短信验证码" aria-label="短信验证码" />
      </template>

      <p v-if="smsBanner" class="login__banner">{{ smsBanner }}</p>
      <p v-if="errorText" class="login__error">{{ errorText }}</p>

      <button type="submit" class="login__submit" :disabled="busy" @click="submit">登 录</button>
    </form>

    <p class="login__hint">演示账号：admin / 88888888（超级管理员）；验证码通道为模拟发送</p>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
