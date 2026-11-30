// Toast 服务（v1.2-r12，用户裁决）：模块级 reactive 栈 + showToast 命令式入口。
// 成功提示跨路由存活（host 挂 App.vue + Teleport body，跳转列表后仍可见）；错误提示就地内联，不走 Toast。
import { reactive } from "vue";

export type ToastType = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

const state = reactive<{ items: ToastItem[] }>({ items: [] });

let seq = 0;

/** 弹一条 Toast：默认成功、2.6s 自动消失；同类多条并存（栈式） */
export function showToast(message: string, type: ToastType = "success", durationMs = 2600): void {
  const id = (seq += 1);
  state.items.push({ id, message, type });
  window.setTimeout(() => dismissToast(id), durationMs);
}

export function dismissToast(id: number): void {
  const index = state.items.findIndex((t) => t.id === id);
  if (index >= 0) state.items.splice(index, 1);
}

/** Toast host 组件读取栈（受控：数据全部来自本服务，host 不持有业务状态） */
export function useToasts(): { items: ToastItem[] } {
  return state;
}
