// 错误码体系烟测（C14/架构文档 §4.7）：0 成功、错误自 1001 连续无重号、提示词全覆盖。
import { describe, expect, it } from "vitest";

import { ERROR_CODE, ERROR_MESSAGES, STATUS_MESSAGES } from "@/modules/Admin/modules/Server/core/domain/error-codes";

describe("error-codes 错误码体系", () => {
  it("0 = 业务成功；错误码自 1001 起连续无重号", () => {
    const codes = Object.values(ERROR_CODE);
    expect(codes).toContain(0);
    const errors = codes.filter((c) => c !== 0).sort((a, b) => a - b);
    expect(errors[0]).toBe(1001);
    expect(new Set(errors).size).toBe(errors.length);
    for (let i = 1; i < errors.length; i += 1) {
      expect(errors[i]).toBe((errors[i - 1] ?? 0) + 1);
    }
  });

  it("每个码都有非空提示词（含成功码与 status 层文案）", () => {
    for (const code of Object.values(ERROR_CODE)) {
      expect(ERROR_MESSAGES[code]?.length ?? 0).toBeGreaterThan(0);
    }
    expect(STATUS_MESSAGES[401]?.length ?? 0).toBeGreaterThan(0);
    expect(STATUS_MESSAGES[500]?.length ?? 0).toBeGreaterThan(0);
  });

  it("关键语义抽查（冻结文档 §3.8/C14 口径）", () => {
    expect(ERROR_CODE.OK).toBe(0);
    expect(ERROR_CODE.FORBIDDEN).toBe(1001);
    expect(ERROR_CODE.INVALID_TRANSITION).toBe(1002);
    expect(ERROR_CODE.GUARD_FAILED).toBe(1003);
    expect(ERROR_CODE.VALIDATION).toBe(1005);
    expect(ERROR_CODE.SMS_COOLDOWN).toBe(1006);
    expect(ERROR_CODE.SMS_INVALID).toBe(1007);
    expect(ERROR_CODE.INVALID_KEY).toBe(1008);
    expect(ERROR_CODE.AUTH_FAILED).toBe(1009);
  });
});
