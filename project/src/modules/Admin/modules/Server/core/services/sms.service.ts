// 短信验证码服务（领域文档 §2.12/D17）：基于内存 KV 的全语义——
// TTL 5 分钟、一次性、最多 5 次尝试失败作废、同手机号 60 秒冷却（全部服务端强制）。
// 验证码服务端生成后经响应 data 直接回显（模拟短信通道，无真实运营商），
// 客户端界面必须标注"模拟发送"。真实系统对未注册手机号应静默成功防枚举——demo 为直观改为明确报错。
import { ERROR_CODE, fail } from "../domain/error-codes";
import type { SmsSendData } from "../dtos";
import type { FactoryDb, User } from "../domain/types";
import type { MemoryKv } from "./kv.service";

const CODE_TTL_MS = 5 * 60_000;
const COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;

interface SmsCodeRecord {
  smsCode: string;
  attempts: number;
  consumed: boolean;
}

export function createSmsService(kv: MemoryKv, random: () => number, now: () => number) {
  function send(db: FactoryDb, phone: string): SmsSendData {
    if (!db.users.some((u) => u.phone === phone)) {
      fail(ERROR_CODE.VALIDATION, `手机号未绑定账户：${phone}`);
    }
    if (kv.get(`sms:cooldown:${phone}`) !== undefined) {
      fail(ERROR_CODE.SMS_COOLDOWN, "验证码发送冷却中，请稍后再试");
    }
    const smsCode = Array.from({ length: 6 }, () => String(Math.floor(random() * 10))).join("");
    kv.set(`sms:code:${phone}`, { smsCode, attempts: 0, consumed: false }, CODE_TTL_MS);
    kv.set(`sms:cooldown:${phone}`, true, COOLDOWN_MS);
    return { smsCode, expiresAt: now() + CODE_TTL_MS, cooldownSeconds: 60, simulated: true };
  }

  /** 校验通过返回对应用户（供登录建会话）；失败短路 SMS_INVALID，5 次尝试后作废验证码 */
  function verify(db: FactoryDb, phone: string, smsCode: string): User {
    const record = kv.get(`sms:code:${phone}`) as SmsCodeRecord | undefined;
    if (!record || record.consumed) {
      fail(ERROR_CODE.SMS_INVALID, "验证码无效或已过期");
    }
    if (record.smsCode !== smsCode) {
      record.attempts += 1;
      if (record.attempts >= MAX_ATTEMPTS) kv.delete(`sms:code:${phone}`); // 尝试超限作废
      fail(ERROR_CODE.SMS_INVALID, "验证码错误");
    }
    record.consumed = true; // 一次性消费
    const user = db.users.find((u) => u.phone === phone);
    if (!user) fail(ERROR_CODE.VALIDATION, "手机号未绑定账户"); // 理论不可达：send 已校验过绑定
    return user;
  }

  return { send, verify };
}
