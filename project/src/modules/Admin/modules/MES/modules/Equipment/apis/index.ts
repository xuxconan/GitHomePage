// 设备域业务 API（MVC apis 层，D5）：eq.maintain/resume + 查询。
// eq.occupy/release 是引擎内部事件（工单 start/report/cancel 同事务触发），不经 dispatch、无用户命令。
import type { Equipment } from "../../../../Server/core";
import { transportStub } from "../../../../../stub";

/** 设备列表（dataScope 过滤在服务端；主数据无 createdBy 不受限，D14） */
export function QueryEquipments() {
  return transportStub.request<Equipment[]>("query.list", { resource: "equipments" });
}

/** 转维护（idle → maintenance；occupied 维护非法，转移表 1002 拦截：须先完成/取消工单） */
export function MaintainEq(id: string) {
  return transportStub.request<{ id: string }>("eq.maintain", { id });
}

/** 恢复（maintenance → idle） */
export function ResumeEq(id: string) {
  return transportStub.request<{ id: string }>("eq.resume", { id });
}
