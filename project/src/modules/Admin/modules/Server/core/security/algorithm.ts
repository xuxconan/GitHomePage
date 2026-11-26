// 可逆传输加密算法（C9/C10）：信封报文加解密。接口可注入替换——默认 AES-GCM（crypto.subtle，
// 随机 IV 前置于密文），另附 XOR+base64 演示实现作为"算法可替换"的活例与单测夹具。
// 真实强度不构成安全边界（安全边界是命令入口的权限校验，§4.2），文档如实标注。
// 注意：generateKey(random) 的随机源可注入是为测试确定性；运行期默认注入 CSPRNG（见 core/index.ts）。

export interface CryptoKeyMaterial {
  readonly material: string; // base64 编码的原始密钥字节
}

export interface CryptoAlgorithm {
  readonly name: string;
  generateKey(random: () => number): Promise<CryptoKeyMaterial>;
  /** 明文 → 密文（base64）；实现自含 IV/nonce 方案 */
  encrypt(plain: string, key: CryptoKeyMaterial): Promise<string>;
  /** 密文 → 明文；密钥不匹配或密文被篡改时抛错（传输层据此转 401） */
  decrypt(cipher: string, key: CryptoKeyMaterial): Promise<string>;
}

function bytesToB64(bytes: Uint8Array): string {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

function b64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

function randomBytes(n: number, random: () => number): Uint8Array {
  return Uint8Array.from({ length: n }, () => Math.floor(random() * 256));
}

async function importAesKey(material: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", b64ToBytes(material) as BufferSource, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export const aesGcmAlgorithm: CryptoAlgorithm = {
  name: "aes-gcm-256",
  async generateKey(random) {
    return { material: bytesToB64(randomBytes(32, random)) }; // 256 位密钥
  },
  async encrypt(plain, key) {
    const aes = await importAesKey(key.material);
    const iv = crypto.getRandomValues(new Uint8Array(12)); // IV 用运行期 CSPRNG，不参与注入
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      aes,
      new TextEncoder().encode(plain) as BufferSource,
    );
    return `${bytesToB64(iv)}.${bytesToB64(new Uint8Array(cipher))}`;
  },
  async decrypt(cipher, key) {
    const [ivB64, cipherB64] = cipher.split(".");
    if (!ivB64 || !cipherB64) throw new Error("密文格式非法");
    const aes = await importAesKey(key.material);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(ivB64) as BufferSource },
      aes,
      b64ToBytes(cipherB64) as BufferSource,
    );
    return new TextDecoder().decode(plain);
  },
};

/** XOR+base64 演示实现：证明"算法可替换"的活例与单测夹具，不用于真实安全 */
export const xorDemoAlgorithm: CryptoAlgorithm = {
  name: "xor-demo",
  async generateKey(random) {
    return { material: bytesToB64(randomBytes(16, random)) };
  },
  async encrypt(plain, key) {
    const keyBytes = b64ToBytes(key.material);
    const plainBytes = new TextEncoder().encode(plain);
    const out = plainBytes.map((b, i) => b ^ (keyBytes[i % keyBytes.length] ?? 0));
    return bytesToB64(out);
  },
  async decrypt(cipher, key) {
    const keyBytes = b64ToBytes(key.material);
    const cipherBytes = b64ToBytes(cipher);
    const out = cipherBytes.map((b, i) => b ^ (keyBytes[i % keyBytes.length] ?? 0));
    return new TextDecoder().decode(out);
  },
};
