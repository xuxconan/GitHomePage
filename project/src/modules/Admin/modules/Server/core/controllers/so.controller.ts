// 销售单命令入口（资源占位壳）。create/update/audit/ship/delete/archive 的守卫与副作用已在
// engine.service 的 handlers 落地（D2，v1.8 审核流）；本文件暂只声明资源名（汇总说明见 ./index.ts）。
export const soController = { resource: "so" } as const;
