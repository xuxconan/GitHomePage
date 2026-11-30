// 自定义指令（v1.2-r12）：v-perm 按当前登录用户的权限字符串控制元素显隐。
// 工厂注入权限读取器（src 层不依赖 Admin 模块，main.ts 装配时传入 LoginController.Permissions）。
// 规则：权限串含 "*"（超管）或包含指令值 → 保留元素；否则 mounted 时移除。
// 定位：UI 显隐辅助——服务端命令权限校验是最终防线（无权限调用回业务码）。
import type { Directive, DirectiveBinding } from "vue";

export type PermChecker = (permission: string) => boolean;

export function createPermDirective(hasPermission: PermChecker): Directive<HTMLElement, string> {
  function check(el: HTMLElement, binding: DirectiveBinding<string>): void {
    // 未绑定权限串（空值）视为不设限
    if (!binding.value || hasPermission(binding.value)) return;
    el.parentNode?.removeChild(el);
  }
  return {
    mounted: check,
  };
}
