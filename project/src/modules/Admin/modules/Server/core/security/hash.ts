// 不可逆散列算法（C13/D15）：凭据只落摘要、只比对、从不还原——
// 接口上没有 decrypt 方法，即类型层面表达"不可逆"。与可逆 CryptoAlgorithm 分属两个接口两份文件，
// 即使可逆算法被破译也不泄露密码。默认实现 SHA-256（crypto.subtle），演示级无盐；
// 生产应加盐慢哈希（bcrypt/argon2），属真实后端职责。

export interface HashAlgorithm {
  readonly name: string;
  /** 输入原文，输出 hex 摘要。结果只用于比对，不可逆推原文。 */
  digest(input: string): Promise<string>;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const sha256Hash: HashAlgorithm = {
  name: "sha256",
  async digest(input: string): Promise<string> {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return toHex(digest);
  },
};
