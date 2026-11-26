// 生产订单命令入口（骨架）。
// release/cancel 的守卫（active BOM、无活动工单）与【自动】转移接线于引擎行为阶段补全。
export const moController = { resource: "mo" } as const;
