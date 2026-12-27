// 请假在岗状态同步调度（D11-S4）：startLeaveSync 按 nextBoundaryAt 排 setTimeout，到点重新同步重排；
// nextBoundaryAt 为 null 不再排；stopLeaveSync 清定时器并作废在途调度；失败仅 warn。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/modules/Admin/modules/ESS/modules/Leave/apis", () => ({
  QueryLeaveProfile: vi.fn(),
  QueryLeaveRequests: vi.fn(),
  ApplyLeave: vi.fn(),
  AuditLeave: vi.fn(),
  SyncLeaveStatus: vi.fn(),
}));

import * as apis from "@/modules/Admin/modules/ESS/modules/Leave/apis";
import { startLeaveSync, stopLeaveSync } from "@/modules/Admin/modules/ESS/modules/Leave/sync";

const ok = (changed: number, nextBoundaryAt: number | null) =>
  ({ code: 0 as const, data: { changed, nextBoundaryAt } });

describe("请假在岗状态同步调度（D11）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 28, 10, 0, 0)); // 周一 10:00
    vi.clearAllMocks();
  });
  afterEach(() => {
    stopLeaveSync();
    vi.useRealTimers();
  });

  it("按 nextBoundaryAt 排定时器，到点重新同步并重排；null 后不再排", async () => {
    vi.mocked(apis.SyncLeaveStatus)
      .mockResolvedValueOnce(ok(1, Date.now() + 5000))
      .mockResolvedValueOnce(ok(1, Date.now() + 60_000))
      .mockResolvedValueOnce(ok(0, null));
    await startLeaveSync();
    expect(vi.mocked(apis.SyncLeaveStatus)).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(5000); // 到点 → 第二次同步，排下一个边界
    expect(vi.mocked(apis.SyncLeaveStatus)).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(60_000); // 到点 → 第三次同步，next=null 不再排
    expect(vi.mocked(apis.SyncLeaveStatus)).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stopLeaveSync 清定时器；在途响晚到不再排定时器", async () => {
    let resolve!: (v: { code: 0; data: { changed: number; nextBoundaryAt: number | null } }) => void;
    vi.mocked(apis.SyncLeaveStatus).mockImplementationOnce(
      () => new Promise((r) => { resolve = r as never; }),
    );
    const pending = startLeaveSync();
    stopLeaveSync();
    resolve(ok(0, Date.now() + 1000));
    await pending;
    expect(vi.getTimerCount()).toBe(0);

    // 已排定时器被 stop 清掉
    vi.mocked(apis.SyncLeaveStatus).mockResolvedValueOnce(ok(0, Date.now() + 1000));
    await startLeaveSync();
    expect(vi.getTimerCount()).toBe(1);
    stopLeaveSync();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("同步失败：仅 console.warn 不排定时器", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(apis.SyncLeaveStatus).mockResolvedValueOnce({ code: 1001 });
    await startLeaveSync();
    expect(vi.getTimerCount()).toBe(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
