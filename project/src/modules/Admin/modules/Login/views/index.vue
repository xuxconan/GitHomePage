<script setup lang="ts">
// 登录页（架构文档 §6 Phase B，v1.2-r3 交互定稿）：系统入口 + 未登录/会话失效的重定向落点。
// 四要素登录（领域文档 D17 v1.4）：账号+密码+手机号+短信验证码同表单同时验证。
// 交互规则：发送验证码前置手机号格式校验（本地拦截，不发请求）；验证码提示显示在验证码输入框上方；
// 登录失败清空该提示。"使用测试账号"按钮一键预填 admin 凭据（不以明文文字直接展示）。
// 错误提示一律读 error-codes 单文件（C14：服务端只回码，文案在前端）。
// 记住凭据（v1.2-r19）：打开登录页装载本地加密缓存（过期即删不填入）；登录成功按勾选加密存/删；
// autocomplete 关联账号/密码字段供浏览器密码管理器识别（密码不落本地，交给浏览器保存）。
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";

import type { SmsSendData } from "../../../modules/Server/core";

import AdminController, { type BusinessErrorCode } from "../../../controller";
import { showToast } from "../../../components/Toast/toast";
import LoginController from "../controller";

const router = useRouter();

const username = computed({
  get() { return LoginController.Inst.Username; },
  set(val) { LoginController.Inst.Username = val; },
});
const password = computed({
  get() { return LoginController.Inst.Password; },
  set(val) { LoginController.Inst.Password = val; },
});
const phone = computed({
  get() { return LoginController.Inst.Phone; },
  set(val) { LoginController.Inst.Phone = val; },
});
const smsCode = computed({
  get() { return LoginController.Inst.SmsCode; },
  set(val) { LoginController.Inst.SmsCode = val; },
});
const remember = computed({
  get() { return LoginController.Inst.Remember; },
  set(val) { LoginController.Inst.Remember = val; },
});
const countdown = computed(() => LoginController.Inst.SmsCountdown ?? 0);
const countdownText = computed(() => (
  countdown.value > 0 
    ? `${countdown.value}s 后重发` 
    : "发送验证码"
));

const smsHint = ref(false); // 验证码已发送标志：显示提示段（含可点击复制的验证码），登录提交时清空
const sentSmsCode = ref(""); // 本次发送的验证码（hint 内超链接展示，点击复制；与下方输入框绑定 smsCode 区分）
const errorText = ref("");
const busy = ref(false);

onMounted(() => {
  void LoginController.Inst.LoadRemembered(); // 过期/损坏缓存在读时即删（失效数据不自动填入）
});

function showError(message: string): void {
  errorText.value = message;
}

function showCodeError(code: BusinessErrorCode): void {
  showError(AdminController.Inst.ERROR_MESSAGES[code] ?? AdminController.Inst.STATUS_MESSAGES[500] ?? "未知错误");
}

/** 一键预填演示凭据（账号/密码/手机号；验证码需真实走通道获取） */
function fillDemo(): void {
  LoginController.Inst.FillDemoAccount();
}

/** 复制验证码到剪切板（2027-01-01 用户裁决）：hint 中的验证码为超链接，点击即复制并 toast 提示 */
async function copySmsCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(sentSmsCode.value);
    showToast("验证码已复制到剪切板");
  } catch {
    showToast("复制失败，请手动复制", "error");
  }
}

async function sendSms(): Promise<void> {
  if (busy.value || countdown.value > 0) return;
  errorText.value = LoginController.Inst.ValidatePhone();
  if (!!errorText.value) {
    showError(errorText.value);
    return;
  }
  busy.value = true;
  try {
    const result = await LoginController.Inst.SendSmsCode();
    if (result.code === 0) {
      const data = result.data as SmsSendData;
      // 模拟短信通道：服务端直接回显验证码（领域文档 D17）——hint 段渲染超链接，点击复制
      sentSmsCode.value = data.smsCode;
      smsHint.value = true;
      LoginController.Inst.CooldownSms(data.cooldownSeconds);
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
  smsHint.value = false; // 登录失败/提交开始即清掉验证码提示，避免误导下次输入
  try {
    const result = await LoginController.Inst.Login();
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
</script>

<template>
  <main class="login">
    <h1 class="login__title">工厂模拟系统 · 登录</h1>

    <form class="login__form" @submit.prevent="submit">
      <!-- autocomplete 关联（v1.2-r19）：username/current-password 供浏览器密码管理器配对识别；
           手机号框标 tel 防止被误认作用户名字段 -->
      <input v-model="username" class="login__input" type="text" autocomplete="username" placeholder="账号" aria-label="账号" />
      <input v-model="password" class="login__input" type="password" autocomplete="current-password" placeholder="密码" aria-label="密码" />
      <div class="login__sms-row">
        <input v-model="phone" class="login__input" type="tel" autocomplete="tel" placeholder="手机号" aria-label="手机号" />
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
      <p v-if="smsHint" key="sms-hint" class="login__sms-hint">
        验证码已发送（模拟短信，未接入真实通道）：<a
          class="login__sms-code"
          href="#"
          :title="'点击复制验证码'"
          @click.prevent="copySmsCode"
        >{{ sentSmsCode }}</a>，5 分钟内有效
      </p>
      <input v-model="smsCode" class="login__input" type="text" autocomplete="one-time-code" placeholder="短信验证码" aria-label="短信验证码" />

      <label class="login__remember">
        <input v-model="remember" type="checkbox" />
        <span>记住用户名和手机号</span>
      </label>

      <p v-if="errorText" key="login-error" class="login__error">{{ errorText }}</p>

      <!-- 仅走 form submit 通道（浏览器密码保存提示依赖表单提交语义；busy 兜底防重复） -->
      <button type="submit" class="login__submit" :disabled="busy">登 录</button>
    </form>

    <button type="button" class="login__demo" :disabled="busy" @click="fillDemo">使用测试账号</button>
  </main>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
