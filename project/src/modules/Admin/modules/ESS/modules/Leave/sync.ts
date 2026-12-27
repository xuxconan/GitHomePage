// 请假在岗状态同步调度（D11）：进入 Admin 系统时、请假操作成功后、定时器到点 —— 调 leave.sync：
// 服务端按当前时间把员工在岗状态在 on_duty ↔ leave 间切换（resigned 不动）并返回 nextBoundaryAt；
// 若存在未来边界（已通过但尚未开始的请假单 startAt / 进行中请假的结束 endAt）则 setTimeout 到点
// 再同步并重排（"有请假单但还没到时间就写个定时器"）。登出/会话失效/离开 Admin 壳时 stop 清定时器。
import { SyncLeaveStatus } from "./apis";

const MAX_TIMEOUT = 2_147_483_647; // setTimeout 32 位上限（超长边界分段等待，到点重排）

let timer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

/** 停止调度：清定时器并作废在途调度（晚到响应不得再排定时器） */
export function stopLeaveSync(): void {
  generation += 1;
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** 触发一次同步并按 nextBoundaryAt 重排定时器（幂等；新调度取代旧调度） */
export async function startLeaveSync(): Promise<void> {
  stopLeaveSync();
  const gen = generation;
  try {
    const result = await SyncLeaveStatus();
    if (gen !== generation) return; // 已被停止/新调度取代
    if (result.code !== 0) {
      console.warn(`[leave] 在岗状态同步失败: code=${result.code}`);
      return;
    }
    const next = result.data.nextBoundaryAt;
    if (next === null) return;
    const delay = Math.min(Math.max(0, next - Date.now()), MAX_TIMEOUT);
    timer = setTimeout(() => {
      if (gen !== generation) return;
      timer = null;
      void startLeaveSync();
    }, delay);
  } catch (e) {
    console.warn("[leave] 在岗状态同步异常", e);
  }
}
