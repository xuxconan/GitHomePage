// 设备命令入口（资源占位壳）。maintain/resume 的占用互斥由转移表查表把关，已在 engine.service 落地；本文件暂只声明资源名。
export const eqController = { resource: "eq" } as const;
