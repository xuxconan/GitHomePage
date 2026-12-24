// 跨标签页写锁适配器（W1，2026-12-24）：Web Locks API 的最小封装——锁的原子性由浏览器保证，
// 同源跨标签页互斥、持有者崩溃/关闭自动释放。手写 storage 锁有"检查/获取两步间"的 TOCTOU 竞态
// （两标签页同一毫秒各自 getItem 都见"无锁"）且无法感知持有者死亡，已评估否决（架构文档 §4.7）。
// 注入面：CoreDeps.locks 可注入 fake（测试验证串行化语义）；navigator.locks 不可用（极旧浏览器/
// 非安全上下文）降级直通 + console.warn——单标签页使用不受影响，多标签页退回 C2 storage 事件兜底语义。

/** 写事务锁名：与数据键同源呼应（同源跨标签页互斥的唯一命名空间） */
export const TRANSACTION_LOCK = "factory-sim:data";

export interface LockAdapter {
  /** 独占写事务：持锁执行 fn（跨标签页串行）；锁不可用时直通执行（降级语义） */
  write<T>(name: string, fn: () => Promise<T> | T): Promise<T>;
}

/** 默认实现：Web Locks API（Chrome/Edge 73+、Firefox 96+、Safari 15.4+）；不可用降级直通 */
export function webLocksAdapter(): LockAdapter {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) {
    console.warn("[core] Web Locks API 不可用，跨标签页写事务降级为无锁（单标签页使用不受影响）");
    return {
      write: async (_name, fn) => await fn(),
    };
  }
  return {
    write: (name, fn) => locks.request(name, { mode: "exclusive" }, async () => await fn()),
  };
}
