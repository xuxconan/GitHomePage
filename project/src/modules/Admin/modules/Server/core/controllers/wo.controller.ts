// 工单命令入口（资源占位壳）。
// create 的配额/BOM 快照守卫、pick/start/report/cancel 的库存与设备联动已在 engine.service 落地；本文件暂只声明资源名。
export const woController = { resource: "wo" } as const;
