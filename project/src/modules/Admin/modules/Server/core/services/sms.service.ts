// 短信验证码服务（领域文档 §2.12/D17 v1.5）：基于内存 KV 的全语义——
// TTL 5 分钟、一次性、最多 5 次尝试失败作废、同手机号 60 秒冷却（全部服务端强制）。
// 验证码绑定发送会话 uuid：生成码时一并生成随机 uuid 回显，登录须回传匹配 uuid，
// 否则判验证码错误——验证码只能在发起发送的页面上使用，防截获验证码后在他人页面登录。
// 验证码服务端生成后经响应 data 直接回显（模拟短信通道），客户端界面必须标注"模拟发送"。
import { ERROR_CODE, fail } from "../domain/error-codes";
import type { SmsSendData } from "../dtos";
import type { FactoryDb, User } from "../domain/types";
import type { MemoryKv } from "./kv.service";

const CODE_TTL_MS = 5 * 60_000;
const COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;

interface SmsCodeRecord {
  smsCode: string;
  uuid: string; // 绑定发起发送的页面会话（D17 v1.5）
  attempts: number;
  consumed: boolean;
}

/** 由注入随机源构造 uuid v4 形态字符串（确定性可测，运行期默认随机源为 CSPRNG） */
function makeUuid(random: () => number): string {
  const hex = "0123456789abcdef";
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(random() * 16);
    if (ch === "y") return (8 + (r % 4)).toString(16);
    return hex[r] ?? "0";
  });
}

export function createSmsService(kv: MemoryKv, random: () => number, now: () => number) {
  function send(db: FactoryDb, phone: string): SmsSendData {
    if (!db.users.some((u) => !u.deleted && u.phone === phone)) { // 软删除账户等同未绑定（D33）
      fail(ERROR_CODE.PHONE_NOT_BOUND, `phone not bound: ${phone}`);
    }
    const cooldownExpiresAt = kv.get(`sms:cooldown:${phone}`) as number | undefined;
    if (cooldownExpiresAt !== undefined) {
      // 冷却期内重发被拒：data 携带剩余冷却秒数（v2.8/D42，向上取整）——客户端据此恢复倒计时
      fail(ERROR_CODE.SMS_COOLDOWN, `cooldown: ${phone}`, undefined, {
        cooldownSeconds: Math.max(1, Math.ceil((cooldownExpiresAt - now()) / 1000)),
      });
    }
    const smsCode = Array.from({ length: 6 }, () => String(Math.floor(random() * 10))).join("");
    const uuid = makeUuid(random);
    kv.set(`sms:code:${phone}`, { smsCode, uuid, attempts: 0, consumed: false }, CODE_TTL_MS);
    kv.set(`sms:cooldown:${phone}`, now() + COOLDOWN_MS, COOLDOWN_MS); // 存到期时间戳（D42）：剩余秒数由此推算
    return { smsCode, uuid, expiresAt: now() + CODE_TTL_MS, cooldownSeconds: 60, simulated: true };
  }

  /**
   * 验证码校验（由四要素 auth.login 在账密结算**之前**调用，保证"两类皆错优先提示验证码错误"）：
   * uuid 匹配 → 存在/未过期/未消费 → 码匹配。任一不通过计一次尝试（5 次作废）并短路 9002。
   * 校验通过**不消费**——消费由 consume() 在登录结算成功后执行（登录信息错误不消耗验证码，D17 v1.5）。
   */
  function checkCode(db: FactoryDb, phone: string, smsCode: string, uuid: string): User {
    const record = kv.get(`sms:code:${phone}`) as SmsCodeRecord | undefined;
    if (!record || record.consumed) {
      fail(ERROR_CODE.SMS_INVALID, "code missing, expired or consumed");
    }
    const reject = (): never => {
      record.attempts += 1;
      if (record.attempts >= MAX_ATTEMPTS) kv.delete(`sms:code:${phone}`);
      fail(ERROR_CODE.SMS_INVALID, "uuid/code mismatch");
    };
    if (record.uuid !== uuid) return reject(); // 非发起发送的页面 / uuid 丢失
    if (record.smsCode !== smsCode) return reject();
    const user = db.users.find((u) => !u.deleted && u.phone === phone);
    if (!user) fail(ERROR_CODE.PHONE_NOT_BOUND, `phone not bound: ${phone}`); // 理论不可达：send 已校验绑定
    return user;
  }

  /** 消费验证码（一次性）：仅在登录结算成功后由 auth.controller 调用 */
  function consume(phone: string): void {
    const record = kv.get(`sms:code:${phone}`) as SmsCodeRecord | undefined;
    if (record) record.consumed = true;
  }

  return { send, checkCode, consume };
}
