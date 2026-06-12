#!/usr/bin/env bash
#
# merchant-cred.sh — 多商户支付凭证（路线 A：sops）运维工具
#
# 模式 B（最可控）：脚本负责「列举 / 校验 / 加密留痕 / 生成写值模板」，
# 真实密钥值的写入仍由人工在 VPS 执行（脚本只给正确命令 + 兜底校验），
# 杜绝 lessons #276/#277/#278 的字面量陷阱。脚本绝不硬编码、绝不打印密钥值。
#
# 用法：
#   ./scripts/merchant-cred.sh list                 列出 .enc 里已配的所有 credentialRef
#   ./scripts/merchant-cred.sh template <REF>       生成某校区的写值命令模板（在 VPS 粘贴）
#   ./scripts/merchant-cred.sh verify <REF>         三层校验（文件层非字面量 + 运行时长度，不打印值）
#   ./scripts/merchant-cred.sh encrypt              拉 VPS 明文加密成本地 .enc 留痕
#
set -euo pipefail

# ---- 配置（可用环境变量覆盖） ----
SSH_BIN="${SSH_BIN:-/usr/bin/ssh}"              # 避开 zsh 的 ssh 包装
SSH_HOST="${SSH_HOST:-deploy@ems.ben-le.cn}"
SSH_PORT="${SSH_PORT:-22}"
REMOTE_DIR="${REMOTE_DIR:-/opt/ems}"
REMOTE_ENV="${REMOTE_DIR}/.env.production.local"
APP_CONTAINER="${APP_CONTAINER:-app-claude}"
ENC_FILE="${ENC_FILE:-.env.production.local.enc}"
AGE_KEY_FILE="${SOPS_AGE_KEY_FILE:-$HOME/.config/sops/age/keys.txt}"

SSH() { "${SSH_BIN}" -p "${SSH_PORT}" "${SSH_HOST}" "$@"; }
SOPS_DEC() { SOPS_AGE_KEY_FILE="${AGE_KEY_FILE}" sops --input-type dotenv --output-type dotenv -d "$@"; }

die() { echo "❌ $*" >&2; exit 1; }

# 微信/支付宝各自需要的 key 后缀
WECHAT_SUFFIXES=(WECHAT_MCH_ID WECHAT_API_KEY_V3 WECHAT_SERIAL_NO WECHAT_APP_ID WECHAT_PRIVATE_KEY_PATH)
ALIPAY_SUFFIXES=(ALIPAY_APP_ID ALIPAY_PRIVATE_KEY ALIPAY_PUBLIC_KEY)

# 空格分隔的完整 key 名列表（给远端脚本用）
ref_keys() {
  local ref="$1" s
  for s in "${WECHAT_SUFFIXES[@]}" "${ALIPAY_SUFFIXES[@]}"; do printf 'MERCHANT_%s_%s ' "${ref}" "${s}"; done
}

# ============ list ============
cmd_list() {
  command -v sops >/dev/null || die "未安装 sops"
  [ -f "${ENC_FILE}" ] || die "找不到 ${ENC_FILE}"
  echo "📋 已配置的 credentialRef（来自 git 工作区 ${ENC_FILE}）："
  SOPS_DEC "${ENC_FILE}" \
    | grep -oE '^MERCHANT_[A-Z0-9]+_(WECHAT|ALIPAY)_' \
    | sed -E 's/^MERCHANT_([A-Z0-9]+)_(WECHAT|ALIPAY)_$/\1/' \
    | sort -u \
    | sed 's/^/  - /'
}

# ============ template ============
cmd_template() {
  local ref="${1:-}"; [ -n "${ref}" ] || die "用法：merchant-cred.sh template <REF>（大写校区拼音）"
  local lref; lref="$(printf '%s' "${ref}" | tr 'A-Z' 'a-z')"
  cat <<EOF
# === 在 VPS（${SSH_HOST}）上执行，给校区 ${ref} 写真实凭证 ===
# 关键：用 printf '%s' 落值，绝不依赖 heredoc 展开 \${}（lessons #278）。
#
# 1) 微信私钥文件先上传到 VPS ${REMOTE_DIR}/certs/${lref}_apiclient_key.pem
#    （容器内路径 = /app/certs/${lref}_apiclient_key.pem）
#
# 2) SSH 进 VPS 后执行（把 <...> 占位替换为真实值，单引号包裹防 shell 解释）：
cd ${REMOTE_DIR}
{
  printf 'MERCHANT_${ref}_WECHAT_MCH_ID="%s"\n'           '<微信商户号10位>'
  printf 'MERCHANT_${ref}_WECHAT_API_KEY_V3="%s"\n'       '<APIv3密钥32位>'
  printf 'MERCHANT_${ref}_WECHAT_SERIAL_NO="%s"\n'        '<证书序列号40位>'
  printf 'MERCHANT_${ref}_WECHAT_APP_ID="%s"\n'           '<公众号AppID>'
  printf 'MERCHANT_${ref}_WECHAT_PRIVATE_KEY_PATH="%s"\n' '/app/certs/${lref}_apiclient_key.pem'
  printf 'MERCHANT_${ref}_ALIPAY_APP_ID="%s"\n'           '<支付宝AppID>'
  printf 'MERCHANT_${ref}_ALIPAY_PRIVATE_KEY="%s"\n'      '<支付宝应用私钥单行base64>'
  printf 'MERCHANT_${ref}_ALIPAY_PUBLIC_KEY="%s"\n'       '<支付宝公钥单行base64>'
} >> ${REMOTE_ENV}
#
# 3) 回到本地校验：./scripts/merchant-cred.sh verify ${ref}
# 4) 加密留痕：    ./scripts/merchant-cred.sh encrypt
# 5) 部署：        ./deploy.sh prod
EOF
}

# ============ verify ============
# 两段拼接：插值段（ENV/KEYS/容器名，本地 printf %q 安全转义）+ 引号 heredoc 逻辑段（延迟到远端展开）。
cmd_verify() {
  local ref="${1:-}"; [ -n "${ref}" ] || die "用法：merchant-cred.sh verify <REF>"
  local keys; keys="$(ref_keys "${ref}")"
  local file_ok=0 rt_ok=0

  echo "🔎 [文件层] VPS ${REMOTE_ENV} 中 MERCHANT_${ref}_* 是否真实值（非空 / 非 \${} 字面量，不打印值）"
  if {
    printf 'ENV=%q\n' "${REMOTE_ENV}"
    printf 'KEYS=%q\n' "${keys}"
    cat <<'REOF'
bad=0
for k in $KEYS; do
  line=$(grep -E "^${k}=" "$ENV" | tail -n1 || true)
  if [ -z "$line" ]; then echo "  ✗ $k 缺失"; bad=1; continue; fi
  val=${line#*=}; val=${val#\"}; val=${val%\"}
  if [ -z "$val" ]; then echo "  ✗ $k 空值"; bad=1; continue; fi
  if printf '%s' "$val" | grep -q '[$][{]'; then
    echo "  ✗ $k 是未展开字面量"; bad=1
  else
    echo "  ✓ $k 长度=${#val}"
  fi
done
exit $bad
REOF
  } | base64 | SSH "base64 -d | bash"; then file_ok=1; echo "  → 文件层通过"; else echo "  → 文件层存在问题"; fi

  echo "🔎 [运行时层] 容器 ${APP_CONTAINER} printenv 长度（非零即注入成功）"
  if {
    printf 'KEYS=%q\n' "${keys}"
    printf 'C=%q\n' "${APP_CONTAINER}"
    cat <<'REOF'
bad=0
for k in $KEYS; do
  v=$(docker exec "$C" printenv "$k" 2>/dev/null || true)
  if [ -z "$v" ]; then echo "  ✗ $k 运行时为空"; bad=1; else echo "  ✓ $k 运行时长度=${#v}"; fi
done
exit $bad
REOF
  } | base64 | SSH "base64 -d | bash"; then rt_ok=1; echo "  → 运行时层通过"; else echo "  → 运行时层存在问题"; fi

  if [ "${file_ok}" -eq 1 ] && [ "${rt_ok}" -eq 1 ]; then
    echo "✅ verify ${ref} 三层校验通过"
  else
    echo "❌ verify ${ref} 未通过"; return 1
  fi
}

# ============ encrypt ============
cmd_encrypt() {
  command -v sops >/dev/null || die "未安装 sops"
  [ -f "${AGE_KEY_FILE}" ] || die "找不到 age 密钥 ${AGE_KEY_FILE}"
  echo "⬇️  从 VPS 拉取明文 ${REMOTE_ENV}（只读方向，绝不反向覆盖 VPS）"
  local tmp; tmp="$(mktemp)"
  trap 'rm -f "${tmp}"' EXIT
  SSH "cat ${REMOTE_ENV}" > "${tmp}"
  [ -s "${tmp}" ] || die "拉取到的明文为空，已中止（保护现有 .enc）"
  echo "🔐 加密 → ${ENC_FILE}"
  SOPS_AGE_KEY_FILE="${AGE_KEY_FILE}" sops --input-type dotenv --output-type dotenv -e "${tmp}" > "${ENC_FILE}"
  echo "✅ 已更新 ${ENC_FILE}（请 git diff 确认后提交留痕）"
}

# ============ dispatch ============
case "${1:-}" in
  list)     shift; cmd_list "$@";;
  template) shift; cmd_template "$@";;
  verify)   shift; cmd_verify "$@";;
  encrypt)  shift; cmd_encrypt "$@";;
  *) cat <<EOF
merchant-cred.sh — 多商户支付凭证运维工具（模式 B）

  list                列出 .enc 里已配的 credentialRef
  template <REF>      生成某校区写值命令模板（VPS 粘贴执行）
  verify <REF>        三层校验（文件层非字面量 + 运行时长度，不打印值）
  encrypt             拉 VPS 明文加密成本地 .enc 留痕

详见 docs/payment-credential-management.md
EOF
    exit 1;;
esac
