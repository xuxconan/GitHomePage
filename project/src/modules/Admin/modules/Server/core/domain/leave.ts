// 请假域纯函数（D11）：半天格模型——工作日周一~周五（双休跳过），半天格 = 上午 09:00–12:00 / 下午 13:00–17:00；
// 请假单以 startDate + startHalf + days(0.5 步进) 为源，跨周末的占用与活跃判定一律按半天格计算（不依赖单一时间区间）。
// 纯函数零依赖：服务端校验/重叠/状态同步/下一时间边界全部复用本文件。
import type { Employee, LeaveHalf, LeaveRequest } from "./types";

/** 半天文案（展示用） */
export const LEAVE_HALF_TEXT: Readonly<Record<LeaveHalf, string>> = { am: "上午", pm: "下午" };

/** 一个半天占用格（date + 午别 + 本格墙钟区间 [startAt, endAt)） */
export interface LeaveSlot {
  date: string; // yyyy-MM-dd
  half: LeaveHalf;
  startAt: number;
  endAt: number;
}

/** 同一日期内合并后的请假区间（AM+PM 同日 → 09:00–17:00 连续，午休不清状态） */
export interface LeaveDayRange {
  startAt: number;
  endAt: number;
}

/** yyyy-MM-dd → 本地零点 Date；非法格式/不存在日期（如 2026-02-30）返回 null */
export function parseLeaveDate(date: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

/** 工作日判定（周一~周五；周六日双休不可作为请假开始日） */
export function isLeaveWorkday(date: string): boolean {
  const d = parseLeaveDate(date);
  if (!d) return false;
  const wd = d.getDay();
  return wd !== 0 && wd !== 6;
}

function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function nextWorkday(d: Date): Date {
  const next = new Date(d);
  do {
    next.setDate(next.getDate() + 1);
  } while (next.getDay() === 0 || next.getDay() === 6);
  return next;
}

function atHour(d: Date, hour: number): number {
  const x = new Date(d);
  x.setHours(hour, 0, 0, 0);
  return x.getTime();
}

/** 半天格枚举（D11 裁决：09:00–12:00 / 13:00–17:00，跳周末）：从 startDate+startHalf 起连续 n*0.5 天的占用格。
 *  非法日期/非正天数返回空数组（调用方在命令面已做字段校验）。 */
export function leaveSlots(startDate: string, startHalf: LeaveHalf, days: number): LeaveSlot[] {
  const base = parseLeaveDate(startDate);
  const count = Math.round(days * 2);
  if (!base || !Number.isFinite(days) || days <= 0 || count <= 0) return [];
  const slots: LeaveSlot[] = [];
  let day = base;
  let half: LeaveHalf = startHalf;
  for (let i = 0; i < count; i += 1) {
    const date = formatDate(day);
    slots.push(
      half === "am"
        ? { date, half, startAt: atHour(day, 9), endAt: atHour(day, 12) }
        : { date, half, startAt: atHour(day, 13), endAt: atHour(day, 17) },
    );
    if (half === "am") {
      half = "pm";
    } else {
      half = "am";
      day = nextWorkday(day);
    }
  }
  return slots;
}

/** 半天格键集合（"yyyy-MM-dd:am"）——重叠判定用（同键即同半个工作日） */
export function leaveOccupiedKeys(startDate: string, startHalf: LeaveHalf, days: number): string[] {
  return leaveSlots(startDate, startHalf, days).map((s) => `${s.date}:${s.half}`);
}

/** 首半天格起点 / 末半天格终点（派生快照，落库用于展示排序）；无格返回 null */
export function leaveRangeOf(startDate: string, startHalf: LeaveHalf, days: number): { startAt: number; endAt: number } | null {
  const slots = leaveSlots(startDate, startHalf, days);
  if (slots.length === 0) return null;
  return { startAt: slots[0]!.startAt, endAt: slots[slots.length - 1]!.endAt };
}

/** 同日合并的活跃区间：AM+PM 都占 → 09:00–17:00 连续；单半天取本格区间（跨周末自然断段） */
export function leaveDayRanges(startDate: string, startHalf: LeaveHalf, days: number): LeaveDayRange[] {
  const slots = leaveSlots(startDate, startHalf, days);
  const byDate = new Map<string, { am?: LeaveSlot; pm?: LeaveSlot }>();
  for (const s of slots) {
    const entry = byDate.get(s.date) ?? {};
    if (s.half === "am") entry.am = s;
    else entry.pm = s;
    byDate.set(s.date, entry);
  }
  const ranges: LeaveDayRange[] = [];
  for (const entry of byDate.values()) {
    const first = entry.am ?? entry.pm!;
    const last = entry.pm ?? entry.am!;
    ranges.push({ startAt: first.startAt, endAt: last.endAt });
  }
  return ranges;
}

/** 当前时刻是否处于该请假单的活跃段内（now ∈ [startAt, endAt)） */
export function isLeaveActiveAt(req: Pick<LeaveRequest, "startDate" | "startHalf" | "days">, nowMs: number): boolean {
  return leaveDayRanges(req.startDate, req.startHalf, req.days).some((r) => r.startAt <= nowMs && nowMs < r.endAt);
}

/** 全部已通过请假单的下一个状态切换时刻（> now 的最小边界：未到段的 startAt / 活跃段的 endAt）；无则 null。
 *  供客户端定时器调度（"有请假单但还没到时间就写个定时器"）。 */
export function leaveNextBoundary(requests: readonly LeaveRequest[], nowMs: number): number | null {
  let next: number | null = null;
  for (const req of requests) {
    if (req.status !== "approved") continue;
    for (const r of leaveDayRanges(req.startDate, req.startHalf, req.days)) {
      const boundary = r.startAt > nowMs ? r.startAt : r.endAt > nowMs ? r.endAt : null;
      if (boundary !== null && (next === null || boundary < next)) next = boundary;
    }
  }
  return next;
}

/** 下级员工 id 集合（D11 裁决：按 leaderId 链递归全部间接下级；不含本人；带环路防护） */
export function subordinateIdsOf(employees: readonly Employee[], rootId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const e of employees) {
    if (e.leaderId === null) continue;
    children.set(e.leaderId, [...(children.get(e.leaderId) ?? []), e.id]);
  }
  const out = new Set<string>();
  const stack = [...(children.get(rootId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === rootId || out.has(id)) continue; // 环路/重复防护
    out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  return out;
}
