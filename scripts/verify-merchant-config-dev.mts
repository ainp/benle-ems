/**
 * dev 验证：多商户凭证读取按 credentialRef 隔离（plan_payment_multi_merchant.md §10 步骤3+4）
 *
 * 手法：本地 tsx 直接 import 真实 decryptNotifyResource / verifyNotifySign（dev 不短路的回调真实逻辑），
 *       造两套测试商户凭证（MERCHANT_TESTPY_* / MERCHANT_TESTPY2_*）→ 用 ref A 的密钥加密/签名 →
 *       断言 getConfig(refA) 能解开、getConfig(refB) 解不开 ⇒ 证明 lib 工厂化按 ref 取对了凭证。
 *       纯 crypto + lib，不碰 DB。
 *
 * 跑法：node_modules/.bin/tsx scripts/verify-merchant-config-dev.mts
 */
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { createCipheriv, createSign, generateKeyPairSync, randomBytes } from "node:crypto";

// 1) 注入 dev env —— 必须在 import 任何业务模块之前（@/lib/env 在 import 时强校验）
for (const line of readFileSync(".env.development.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
process.env.CHROMIUM_TOKEN ||= "verify-dummy-token-0123456789";

// 2) 造两套测试商户凭证（在 import lib 前写入 process.env）
const KEY_A = "0123456789abcdef0123456789abcdef"; // 微信 apiKeyV3 = 32 字节（AES-256）
const KEY_B = "fedcba9876543210fedcba9876543210";
const TMP_PEM = `/tmp/verify-merchant-wechat-${Date.now()}.pem`;
writeFileSync(TMP_PEM, generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } }).privateKey);

// 微信全套（A/B 仅 apiKeyV3 不同，privateKey 文件复用——decrypt 不用私钥，getConfig 仅校验文件存在）
for (const [ref, key] of [["TESTPY", KEY_A], ["TESTPY2", KEY_B]] as const) {
  process.env[`MERCHANT_${ref}_WECHAT_MCH_ID`] = "1234567890";
  process.env[`MERCHANT_${ref}_WECHAT_API_KEY_V3`] = key;
  process.env[`MERCHANT_${ref}_WECHAT_SERIAL_NO`] = `SERIAL_${ref}`;
  process.env[`MERCHANT_${ref}_WECHAT_PRIVATE_KEY_PATH`] = TMP_PEM;
  process.env[`MERCHANT_${ref}_WECHAT_APP_ID`] = `wx_${ref}`;
}

// 支付宝两套独立 RSA keypair
const kpA = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const kpB = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
for (const [ref, kp] of [["TESTPY", kpA], ["TESTPY2", kpB]] as const) {
  process.env[`MERCHANT_${ref}_ALIPAY_APP_ID`] = `ali_${ref}`;
  process.env[`MERCHANT_${ref}_ALIPAY_PRIVATE_KEY`] = kp.privateKey;
  process.env[`MERCHANT_${ref}_ALIPAY_PUBLIC_KEY`] = kp.publicKey;
}

const fails: string[] = [];
const ok = (m: string) => console.log(`  ✅ ${m}`);
const bad = (m: string) => { console.log(`  ❌ ${m}`); fails.push(m); };
const assert = (c: boolean, m: string) => (c ? ok(m) : bad(m));

/** 用指定 apiKeyV3 构造微信回调密文 resource（AEAD_AES_256_GCM，对齐 decryptNotifyResource 解法） */
function wechatEncrypt(apiKeyV3: string, obj: object) {
  const nonce = randomBytes(6).toString("hex"); // 12 字节
  const aad = "transaction";
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(apiKeyV3, "utf8"), Buffer.from(nonce, "utf8"));
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const enc = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { algorithm: "AEAD_AES_256_GCM", ciphertext: Buffer.concat([enc, tag]).toString("base64"), associated_data: aad, nonce, original_type: "transaction" };
}

/** 支付宝异步通知签名：剔除 sign/sign_type 后排序签名（对齐 verifyNotifySign 验签规则） */
function alipaySign(privateKeyPem: string, toSign: Record<string, string>) {
  const sortedStr = Object.keys(toSign).filter((k) => toSign[k] !== undefined && toSign[k] !== "").sort().map((k) => `${k}=${toSign[k]}`).join("&");
  return createSign("RSA-SHA256").update(sortedStr, "utf-8").sign(privateKeyPem, "base64");
}

async function main() {
  const { decryptNotifyResource } = await import("@/lib/wechat-pay");
  const { verifyNotifySign } = await import("@/lib/alipay");

  try {
    console.log(`\n=== 微信：getConfig(ref) 按 MERCHANT_{ref}_WECHAT_API_KEY_V3 取对密钥 ===`);
    const notify = { mchid: "1234567890", appid: "wx_TESTPY", out_trade_no: "T_PAY_001", transaction_id: "wx_tid_001", trade_state: "SUCCESS", amount: { total: 10, payer_total: 10, currency: "CNY" } };
    const res = wechatEncrypt(KEY_A, notify); // 用 TESTPY 的 key 加密

    const decrypted = decryptNotifyResource(res as never, "TESTPY");
    assert(decrypted.out_trade_no === "T_PAY_001" && decrypted.amount.total === 10, `TESTPY 密钥解密成功，还原 out_trade_no=${decrypted.out_trade_no} amount=${decrypted.amount.total}`);

    let crossFailed = false;
    try { decryptNotifyResource(res as never, "TESTPY2"); } catch { crossFailed = true; }
    assert(crossFailed, "TESTPY2 错误密钥解密失败（GCM auth tag 不匹配）⇒ 证明 getConfig 按 ref 隔离 apiKeyV3");

    console.log(`\n=== 支付宝：getConfig(ref) 按 MERCHANT_{ref}_ALIPAY_PUBLIC_KEY 取对公钥 ===`);
    const toSign = { app_id: "ali_TESTPY", out_trade_no: "T_PAY_002", trade_status: "TRADE_SUCCESS", total_amount: "0.10" };
    const signed = { ...toSign, sign_type: "RSA2", sign: alipaySign(kpA.privateKey, toSign) }; // 用 TESTPY 私钥签

    assert(verifyNotifySign(signed, "TESTPY") === true, "TESTPY 公钥验签通过");
    assert(verifyNotifySign(signed, "TESTPY2") === false, "TESTPY2 错误公钥验签失败 ⇒ 证明 getConfig 按 ref 隔离 publicKey");

    console.log(`\n=== 配置缺失时报错指向正确 scope（含商户名，便于排查）===`);
    let missingErr = "";
    try { decryptNotifyResource(res as never, "NOTCONFIGURED"); } catch (e) { missingErr = e instanceof Error ? e.message : String(e); }
    assert(missingErr.includes("NOTCONFIGURED") && missingErr.includes("配置不完整"), `未配置商户报错指向具体 ref：「${missingErr}」`);
  } finally {
    try { unlinkSync(TMP_PEM); } catch { /* 忽略 */ }
  }

  console.log(`\n${"=".repeat(48)}`);
  if (fails.length) {
    console.log(`❌ 失败 ${fails.length} 项：`);
    fails.forEach((f) => console.log(`   - ${f}`));
    process.exit(1);
  }
  console.log(`🎉 全部通过（lib 工厂化：getConfig(credentialRef) 按校区拼音 ref 隔离取凭证）`);
}

main().catch((e) => { console.error("脚本异常:", e?.stack || e?.message || e); process.exit(1); });
