// 消息通知业务 API（MVC apis 层，S4）：query.list（notifications，self-scope 服务端过滤）
// + notif.markRead / notif.markAllRead（免权限点自助命令，self-scope 恒按会话身份收窄）。
import type { Notification } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 我的通知列表（createdAt 倒序；服务端恒按收件人=当前会话过滤） */
export function QueryNotifications() {
  return transportStub.request<Notification[]>("query.list", { resource: "notifications", sort: { field: "createdAt", order: "desc" } });
}

/** 标记已读（self-scope；他人通知视同不存在 NOT_FOUND） */
export function MarkNotificationRead(id: string) {
  return transportStub.request<{ id: string }>("notif.markRead", { id });
}

/** 全部已读（self-scope；返回本条命令翻转的条数） */
export function MarkAllNotificationsRead() {
  return transportStub.request<{ count: number }>("notif.markAllRead");
}
