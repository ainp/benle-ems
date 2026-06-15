#!/usr/bin/env bash
#
# gen-secrets.sh —— EMS「可自动生成」敏感密钥一键生成 / 轮换
#
# 只处理这 6 个能用 openssl 自动生成的密钥（第三方密钥不在此列，沿用现有）：
#   POSTGRES_PASSWORD  EMS_APP_DB_PASSWORD  REDIS_PASSWORD
#   AUTH_SECRET        MEILI_MASTER_KEY     CHROMIUM_TOKEN
#
# 全部生成为 URL-safe（仅 A-Za-z0-9 / hex）字符。原因——
#   docker-compose.prod.yml 把 PG/Redis 密码「裸插」进连接串（无 URL 编码）：
#     DATABASE_URL=postgresql://ems_app:${EMS_APP_DB_PASSWORD}@postgres-claude:5432/...
#     DIRECT_URL  =postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres-claude:5432/...
#     REDIS_URL   =redis://:${REDIS_PASSWORD}@redis-claude:6379
#   base64 产出的 '/' '+' '=' 会破坏 URL，单引号 SQL 里 ALTER ROLE 也易踩 → 故全程规避。
#   （根目录 .env.production 模板写的 "openssl rand -base64 32" 对 DB 密码其实是潜在 bug。）
#
# 用法：
#   ./gen-secrets.sh --merge <旧.env.production.local>   # ★推荐：仅轮换 6 个密钥，第三方原样保留 → <旧>.new
#   ./gen-secrets.sh                                      # 用模版生成全新 → ./.env.production.local.new（第三方留占位手动补）
#   ./gen-secrets.sh --print                              # 只把 6 个新密钥打印到终端（自行粘贴）
# 选项：
#   --template <f>   模版路径（默认同目录 env.production.local.template）
#   --out <f>        输出路径（merge 默认 <src>.new；template 默认 ./.env.production.local.new）
#
# 安全：输出文件 chmod 600；输出名 .env.production.local.new 被 .gitignore 命中（绝不进 Git）。
#       打印的新密钥务必立刻存入 Google 密码管理器（终端 scrollback 也算泄漏面）。
#
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

ROTATE_KEYS=(POSTGRES_PASSWORD EMS_APP_DB_PASSWORD REDIS_PASSWORD AUTH_SECRET MEILI_MASTER_KEY CHROMIUM_TOKEN)

# --- 生成器（URL / SQL / shell 全安全）---
gen_alnum() {                       # $1=长度，A-Za-z0-9
  local n="${1:-40}" raw
  raw="$(openssl rand -base64 $(( n * 2 )) | tr -dc 'A-Za-z0-9')"
  printf '%s' "${raw:0:n}"
}
gen_hex() { openssl rand -hex "${1:-32}"; }   # 0-9a-f

gen_for_key() {
  case "$1" in
    POSTGRES_PASSWORD|EMS_APP_DB_PASSWORD|MEILI_MASTER_KEY) gen_alnum 40 ;;
    REDIS_PASSWORD) gen_alnum 32 ;;
    AUTH_SECRET)    gen_alnum 48 ;;   # ≈285 bit，强于 base64-32 的 256 bit
    CHROMIUM_TOKEN) gen_hex 32 ;;
    *) return 1 ;;
  esac
}

is_rotate_key() {
  local k
  for k in "${ROTATE_KEYS[@]}"; do [ "$1" = "$k" ] && return 0; done
  return 1
}

# 把输入流里命中的 6 个 KEY 行替换成新值，其余行（注释 / 第三方 / 占位）原样透传
rotate_stream() {                   # $1=infile
  local line key
  while IFS= read -r line || [ -n "$line" ]; do
    key="${line%%=*}"
    if [ "$key" != "$line" ] && is_rotate_key "$key"; then
      printf '%s="%s"\n' "$key" "$(gen_for_key "$key")"
    else
      printf '%s\n' "$line"
    fi
  done < "$1"
}

MODE="template"; SRC=""; TEMPLATE="$SCRIPT_DIR/env.production.local.template"; OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --merge)    MODE="merge"; SRC="${2:?--merge 需要旧 .env.production.local 路径}"; shift 2 ;;
    --print)    MODE="print"; shift ;;
    --template) TEMPLATE="${2:?--template 需要路径}"; shift 2 ;;
    --out)      OUT="${2:?--out 需要路径}"; shift 2 ;;
    -h|--help)  sed -n '2,33p' "$0"; exit 0 ;;
    *) echo "未知参数：$1（用 -h 看帮助）" >&2; exit 2 ;;
  esac
done

command -v openssl >/dev/null 2>&1 || { echo "❌ 需要 openssl" >&2; exit 1; }

case "$MODE" in
  print)
    echo "# === 新生成的 6 个可自动密钥（请立刻存入 Google 密码管理器）==="
    for k in "${ROTATE_KEYS[@]}"; do printf '%s="%s"\n' "$k" "$(gen_for_key "$k")"; done
    ;;
  merge)
    [ -f "$SRC" ] || { echo "❌ 源文件不存在：$SRC" >&2; exit 1; }
    OUT="${OUT:-$SRC.new}"
    rotate_stream "$SRC" > "$OUT"
    chmod 600 "$OUT"
    echo "✅ 已轮换 6 个密钥，第三方密钥原样保留 → $OUT （chmod 600）"
    echo "   核对差异： diff <(grep -vE '^#|^$' \"$SRC\") <(grep -vE '^#|^$' \"$OUT\")"
    echo "   确认无误： mv \"$OUT\" \"$SRC\""
    ;;
  template)
    [ -f "$TEMPLATE" ] || { echo "❌ 模版不存在：$TEMPLATE" >&2; exit 1; }
    OUT="${OUT:-./.env.production.local.new}"
    rotate_stream "$TEMPLATE" > "$OUT"
    chmod 600 "$OUT"
    echo "✅ 已用模版生成（auto 密钥已填）→ $OUT （chmod 600）"
    echo "   仍需手动补第三方 <沿用现有>：从 './deploy.sh prod decrypt' 还原的旧 .env.production.local 复制"
    ;;
esac
