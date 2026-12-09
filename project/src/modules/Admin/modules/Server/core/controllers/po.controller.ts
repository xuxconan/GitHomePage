// 采购单命令入口（资源占位壳，架构文档 §3）。create/update/audit/receive/delete/archive 的守卫与副作用
// 已在 engine.service 的 handlers 落地（D2，v1.8 审核流），传输层 default 分支直接路由 engine.dispatch；
// 本文件暂只声明资源名（汇总说明见 ./index.ts）。
export const poController = { resource: "po" } as const;
