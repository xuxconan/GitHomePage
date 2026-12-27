// 考勤演示数据生成器（D10，2026-12-27，仅展示数据）：ensure 三态语义（同 demo.service C1 先例）——
//   ① 无考勤 → 生成；② 最新记录早于最近一个完整工作日（跨入新工作日）→ 清空重生成；③ 新鲜 → 跳过。
// 锚定真实时钟 realNow（同 demo deps 的 G4b 口径——虚拟时钟只属于 demo 单据生成，考勤按墙钟日历滚动）；
// 随机异常走注入 random 获得确定性：工作日旧→新、员工按主档顺序、每员工每天按
// 上班缺失→迟到→上班时刻→下班缺失→早退→下班时刻→误刷→二次误刷→两条误刷时刻 的固定顺序抽取。
// 仅展示数据：直写集合，不经命令总线/审计勾点（同 demo——月度重生成不灌合成日志）。
import type { Attendance, Employee, FactoryDb } from "../domain/types";

/** 异常概率（每员工每工作日独立抽取）：迟到/早退/漏卡/误刷的演示密度（可调常量） */
const P_MISS_IN = 0.07; // 上班卡缺失（漏打卡）
const P_LATE = 0.08; // 迟到（上班卡改落 09:01~09:50）
const P_MISS_OUT = 0.07; // 下班卡缺失（漏打卡）
const P_EARLY = 0.08; // 早退（下班卡改落 16:00~16:59）
const P_STRAY = 0.12; // 误刷脸（9~17 点间多 1 条）
const P_STRAY_SECOND = 0.3; // 误刷脸第 2 条（命中误刷后再抽）

/** 生成窗口：最近 10 个完整工作日（跳过周六日，双休；≥ 用户要求的一周量） */
const WORKDAY_COUNT = 10;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function createAttendanceService(deps: {
  getDb: () => FactoryDb;
  /** 未被虚拟时钟覆盖的真实注入时钟（G4b 口径）：考勤按墙钟日历生成与判鲜 */
  realNow: () => number;
  random: () => number;
  /** 生成成功立即落盘（W1 连带，同 demo.persistGenerated） */
  persistGenerated: () => void;
}) {
  /** 当天 00:00（本地时区） */
  function startOfDay(t: number): number {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  /** 双休（周日 0 / 周六 6） */
  function isWeekend(t: number): boolean {
    const day = new Date(t).getDay();
    return day === 0 || day === 6;
  }

  /** 最近一个完整工作日的 00:00：从昨天起回退跳过周末——今天不算（当天可能尚未打满两卡，杜绝"未来的下班卡"） */
  function lastCompletedWorkdayStart(nowMs: number): number {
    let t = startOfDay(nowMs) - DAY;
    while (isWeekend(t)) t -= DAY;
    return t;
  }

  /** 生成窗口内各工作日的 00:00（旧→新）：自最近完整工作日起再往前收满 WORKDAY_COUNT 个 */
  function workdayStarts(nowMs: number): number[] {
    const days: number[] = [];
    let t = lastCompletedWorkdayStart(nowMs);
    while (days.length < WORKDAY_COUNT) {
      if (!isWeekend(t)) days.push(t);
      t -= DAY;
    }
    return days.reverse();
  }

  /** 生成：每员工每工作日基础两卡（上班 08:20~08:59 / 下班 17:00~17:59）+ 四类随机异常 */
  function generate(nowMs: number): void {
    const db = deps.getDb();
    const row = (e: Employee, at: number): Attendance => {
      db.seq.att += 1; // 发号器只进不退（重建跨月也不复用 id，eviction 同纪律）
      return {
        id: `ATT-${String(db.seq.att).padStart(4, "0")}`,
        employeeId: e.id,
        employeeNo: e.employeeNo, // 快照三要素（用户口径）；姓名后续被编辑不影响历史记录可读人
        name: e.name,
        at,
      };
    };
    const rows: Attendance[] = [];
    for (const day of workdayStarts(nowMs)) {
      for (const e of db.employees) {
        // 每员工每天固定顺序抽取（测试注入固定 random 序列即可整体复现）
        const rInMiss = deps.random();
        const rLate = deps.random();
        const rInAt = deps.random();
        const rOutMiss = deps.random();
        const rEarly = deps.random();
        const rOutAt = deps.random();
        const rStray = deps.random();
        const rStray2 = deps.random();
        const rStrayAt = deps.random();
        const rStrayAt2 = deps.random();
        // 上班卡：缺失 7% → 迟到 8%（09:01~09:50）→ 正常（08:20~08:59）
        if (rInMiss >= P_MISS_IN) {
          const at = rLate < P_LATE
            ? day + 9 * HOUR + MIN + rInAt * 49 * MIN
            : day + 8 * HOUR + 20 * MIN + rInAt * 39 * MIN;
          rows.push(row(e, at));
        }
        // 下班卡：缺失 7% → 早退 8%（16:00~16:59）→ 正常（17:00~17:59）
        if (rOutMiss >= P_MISS_OUT) {
          const at = rEarly < P_EARLY
            ? day + 16 * HOUR + rOutAt * 59 * MIN
            : day + 17 * HOUR + rOutAt * 59 * MIN;
          rows.push(row(e, at));
        }
        // 误刷脸：12% 概率 1 条（30% 概率再叠 1 条），时间均布 09:30~16:30
        if (rStray < P_STRAY) {
          rows.push(row(e, day + 9 * HOUR + 30 * MIN + rStrayAt * 7 * HOUR));
          if (rStray2 < P_STRAY_SECOND) {
            rows.push(row(e, day + 9 * HOUR + 30 * MIN + rStrayAt2 * 7 * HOUR));
          }
        }
      }
    }
    db.attendances = rows; // 整表替换（②清空重生成语义；①为空集合同样走这里）
  }

  /** 登录成功后调用（auth.controller，demo ensure 之后）：三态检查 + 按需生成/重生成。
   *  排在 demo ensure 之后有语义：demo 分支②就地重建种子会把 attendances 清空，
   *  后跑的考勤 ensure 恰好补生成；考勤自身只整表替换本集合，无 A14 幽灵账户问题。 */
  function ensureAttendance(): void {
    try {
      const db = deps.getDb();
      const nowMs = deps.realNow();
      const freshFrom = lastCompletedWorkdayStart(nowMs); // 数据须覆盖到最近一个完整工作日
      const latest = db.attendances.reduce((max, a) => Math.max(max, a.at), 0);
      if (db.attendances.length > 0 && latest >= freshFrom) return; // ③ 新鲜：跳过
      generate(nowMs);
      deps.persistGenerated(); // 生成成功立即落盘（W1 连带）
    } catch (e) {
      console.error("[attendance] 考勤演示数据生成失败（登录不受影响）", e);
    }
  }

  return { ensureAttendance };
}
