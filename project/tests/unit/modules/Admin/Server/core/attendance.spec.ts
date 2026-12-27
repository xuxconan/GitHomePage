// 考勤演示数据生成（D10，2026-12-27）：确定性生成（注入固定 random）、
// 工作日窗口（跳过双休、不含今天）、异常分布抽样、ensure 三态、登录接线冒烟。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildSeedDb } from "@/modules/Admin/modules/Server/core/data/seed";
import { ERROR_CODE } from "@/modules/Admin/modules/Server/core/domain/error-codes";
import type { FactoryDb } from "@/modules/Admin/modules/Server/core/domain/types";
import { createAttendanceService } from "@/modules/Admin/modules/Server/core/services/attendance.service";
import { call, createTestCore, loginAdmin, loginAs, SEED_ACCOUNTS, seqRandom } from "./harness";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

/** 固定"现在"= 2026-12-30（周三）10:00 本地时间：上一个完整工作日为 12-29（周二），窗口内含双休跳过 */
const NOW = new Date(2026, 11, 30, 10, 0, 0).getTime();

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 固定时钟 + 独立种子的服务与种子库（生成走 realNow，与注入时钟解耦，此处直接给固定值） */
function makeFixture(seed = 42) {
  const db = buildSeedDb();
  const persist = vi.fn<() => void>();
  const service = createAttendanceService({
    getDb: () => db,
    realNow: () => NOW,
    random: seqRandom(seed),
    persistGenerated: persist,
  });
  return { db, service, persist };
}

describe("考勤生成（D10）", () => {
  it("确定性：同种子两次独立生成逐条一致（含 id/时刻）", () => {
    const a = makeFixture(42);
    a.service.ensureAttendance();
    const b = makeFixture(42);
    b.service.ensureAttendance();
    expect(a.db.attendances).toEqual(b.db.attendances);
  });

  it("窗口：全部打卡落在最近 10 个完整工作日——无周末、无今天及以后；最新一天为昨天（周二）", () => {
    const { db, service } = makeFixture();
    service.ensureAttendance();
    expect(db.attendances.length).toBeGreaterThan(0);
    const todayStart = startOfDay(NOW);
    const days = new Set<number>();
    for (const a of db.attendances) {
      const dayStart = startOfDay(a.at);
      expect(dayStart).toBeLessThan(todayStart); // 不含今天（杜绝"未来的下班卡"）
      const weekday = new Date(a.at).getDay();
      expect(weekday === 0 || weekday === 6).toBe(false); // 双休跳过
      days.add(dayStart);
    }
    expect(days.size).toBe(10); // 至少一周的量：10 个完整工作日
    expect(Math.max(...days)).toBe(todayStart - DAY); // 最新 = 昨天（NOW 周三 → 周二 12-29）
  });

  it("结构：每员工每工作日至多 4 条（两卡 + 两条误刷）；时刻均落 08:00~18:00", () => {
    const { db, service } = makeFixture();
    service.ensureAttendance();
    const groups = new Map<string, number[]>();
    for (const a of db.attendances) {
      const key = `${a.employeeId}@${startOfDay(a.at)}`;
      groups.set(key, [...(groups.get(key) ?? []), a.at]);
      expect(a.employeeNo).toMatch(/^EMP/); // 快照三要素齐备
      expect(a.name.length).toBeGreaterThan(0);
      const t = a.at - startOfDay(a.at);
      expect(t).toBeGreaterThanOrEqual(8 * HOUR);
      expect(t).toBeLessThan(18 * HOUR);
    }
    for (const times of groups.values()) expect(times.length).toBeLessThanOrEqual(4);
  });

  it("异常分布：迟到/早退/漏卡/误刷各有命中；9~17 点间记录即误刷（不影响首末取值的口径留待状态页派生）", () => {
    const { db, service } = makeFixture();
    service.ensureAttendance();
    const strays = db.attendances.filter((a) => {
      const t = a.at - startOfDay(a.at);
      return t > 9 * HOUR && t < 17 * HOUR;
    });
    expect(strays.length).toBeGreaterThan(0); // 误刷脸
    const lates = db.attendances.filter((a) => {
      const t = a.at - startOfDay(a.at);
      return t >= 9 * HOUR + MIN && t <= 9 * HOUR + 50 * MIN;
    });
    expect(lates.length).toBeGreaterThan(0); // 迟到
    const earlies = db.attendances.filter((a) => {
      const t = a.at - startOfDay(a.at);
      return t >= 16 * HOUR && t < 17 * HOUR;
    });
    expect(earlies.length).toBeGreaterThan(0); // 早退
    // 漏卡：存在"非误刷卡不足两条"的员工日（单卡 = 漏打卡；零卡 = 旷工）
    const perDay = new Map<string, number[]>();
    for (const a of db.attendances) {
      const key = `${a.employeeId}@${startOfDay(a.at)}`;
      perDay.set(key, [...(perDay.get(key) ?? []), a.at]);
    }
    const missed = [...perDay.values()].filter((times) => {
      const cards = times.filter((t) => {
        const h = (t - startOfDay(t)) / HOUR;
        return h <= 9 || h >= 16; // 上/下班卡窗口（粗分：含迟到 9:01~9:50 与早退 16 点档）
      });
      return cards.length < 2;
    });
    expect(missed.length).toBeGreaterThan(0); // 漏打卡/旷工
  });

  it("发号：id 自 seq.att 连续递增；重生成不复用 id（发号器只进不退）", () => {
    const { db, service } = makeFixture();
    service.ensureAttendance();
    const firstCount = db.attendances.length;
    expect(db.seq.att).toBe(firstCount);
    expect(db.attendances[0]!.id).toBe("ATT-0001");
    // ② 跨工作日重生成：id 续号不回退
    const later = createAttendanceService({
      getDb: () => db,
      realNow: () => NOW + 7 * DAY, // 下下周三：窗口整体滚动，旧数据全部过旧
      random: seqRandom(42),
      persistGenerated: () => {},
    });
    later.ensureAttendance();
    expect(db.attendances.length).toBe(firstCount);
    expect(db.attendances[0]!.id).toBe(`ATT-${String(firstCount + 1).padStart(4, "0")}`);
    expect(db.seq.att).toBe(firstCount * 2);
  });
});

describe("ensure 三态（D10）", () => {
  let db: FactoryDb;
  let persist: ReturnType<typeof makeFixture>["persist"];
  let service: ReturnType<typeof createAttendanceService>;

  beforeEach(() => {
    const f = makeFixture();
    db = f.db;
    persist = f.persist;
    service = f.service;
  });

  it("① 空集合 → 生成并落盘；③ 新鲜 → 跳过（不重生成不再落盘）", () => {
    expect(db.attendances).toHaveLength(0);
    service.ensureAttendance();
    expect(db.attendances.length).toBeGreaterThan(0);
    expect(persist).toHaveBeenCalledTimes(1);
    const snapshot = db.attendances;
    service.ensureAttendance(); // 同一时刻再 ensure：最新记录 ≥ 最近完整工作日 00:00 → 跳过
    expect(db.attendances).toBe(snapshot);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("② 过期（最新记录早于最近完整工作日）→ 整表重生成并落盘", () => {
    service.ensureAttendance();
    expect(persist).toHaveBeenCalledTimes(1);
    const stale = makeFixture();
    stale.service.ensureAttendance();
    // 把"现在"推到下个工作日（周四），旧数据（截至周三 12-29... 此处固定 NOW 为周三，推 1 天到周四）即过旧
    const later = createAttendanceService({
      getDb: () => stale.db,
      realNow: () => NOW + DAY, // 周四
      random: seqRandom(42),
      persistGenerated: stale.persist,
    });
    later.ensureAttendance();
    expect(stale.persist).toHaveBeenCalledTimes(2);
    expect(stale.db.attendances.length).toBeGreaterThan(0);
  });

  it("生成失败不阻断（random 抛错被吞掉，仅 console.error）", () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const breaking = createAttendanceService({
      getDb: () => db,
      realNow: () => NOW,
      random: () => {
        throw new Error("boom");
      },
      persistGenerated: persist,
    });
    expect(() => breaking.ensureAttendance()).not.toThrow();
    expect(persist).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe("登录接线 + 查询资源（D10 冒烟）", () => {
  it("登录触发 ensure：attendances 资源（att:list 把守）可查且 at 倒序；人事专员无权", async () => {
    const h = createTestCore();
    await loginAdmin(h.core);
    const r = await call(h.core, "query.list", { resource: "attendances", sort: { field: "at", order: "desc" } });
    expect(r.body?.code).toBe(0);
    const rows = r.body?.data as Array<{ at: number }>;
    expect(rows.length).toBeGreaterThan(0);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.at).toBeGreaterThanOrEqual(rows[i]!.at); // 最新在前
    }
    await loginAs(h.core, SEED_ACCOUNTS.hrAssistant); // 人事专员（仅 ESS，H1 准入）：查询被拒
    const denied = await call(h.core, "query.list", { resource: "attendances" });
    expect(denied.body?.code).toBe(ERROR_CODE.FORBIDDEN);
  });
});
