// 生产订单命令入口（资源占位壳）。
// release/cancel 的守卫（active BOM、无活动工单）与【自动】转移已在 engine.service 落地；本文件暂只声明资源名。
export const moController = { resource: "mo" } as const;
