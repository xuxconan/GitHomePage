<script setup lang="ts">
// FormDialog —— 通用表单对话框（受控组件）：显隐由 modelValue 驱动，确认/取消只 emit 不自行关闭，
// 提交状态（busy）由使用方控制；表单内容经默认插槽注入，本组件不含任何业务表单。
const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    title: string;
    width?: number | string;
    confirmText?: string;
    cancelText?: string;
    /** 确认按钮进行中（使用方在异步提交期间置 true） */
    busy?: boolean;
    /** 点击遮罩是否触发关闭 */
    closeOnMask?: boolean;
  }>(),
  { width: 480, confirmText: "确定", cancelText: "取消", busy: false, closeOnMask: true },
);

const emit = defineEmits<{
  (e: "update:modelValue", value: boolean): void;
  (e: "confirm"): void;
}>();

function close(): void {
  emit("update:modelValue", false);
}

function onMask(): void {
  if (props.closeOnMask && !props.busy) close();
}

function onConfirm(): void {
  if (!props.busy) emit("confirm");
}
</script>

<template>
  <Teleport to="body">
    <Transition name="fdialog">
      <div v-if="modelValue" class="form-dialog__mask" @click.self="onMask">
        <section class="form-dialog" :style="{ width: typeof width === 'number' ? `${width}px` : width }">
          <header class="form-dialog__header">
            <h3 class="form-dialog__title">{{ title }}</h3>
            <button type="button" class="form-dialog__close" aria-label="关闭" :disabled="busy" @click="close">×</button>
          </header>
          <div class="form-dialog__body">
            <slot />
          </div>
          <footer class="form-dialog__footer">
            <button type="button" class="form-dialog__btn" :disabled="busy" @click="close">{{ cancelText }}</button>
            <button type="button" class="form-dialog__btn form-dialog__btn--primary" :disabled="busy" @click="onConfirm">
              {{ busy ? "…" : confirmText }}
            </button>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style lang="scss" scoped>
@import url("./styles/index@default.scss");
</style>
