#!/usr/bin/env bash
# Установка Claude-бота одной командой (Ubuntu/Debian). Повторный запуск безопасен.
#   bash <(curl -fsSL https://raw.githubusercontent.com/naildominant/Ps-shop-test/<ветка>/claude-bot/install.sh) <TELEGRAM_BOT_TOKEN>
set -euo pipefail

TOKEN="${1:-${BOT_TOKEN:-}}"
BRANCH="${BRANCH:-claude/claude-subscription-session-rotation-jtgglo}"
REPO="naildominant/Ps-shop-test"
U=claudebot
HOME_U=/home/$U
APP=$HOME_U/claude-bot
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mОшибка: %s\033[0m\n' "$*"; exit 1; }

[ -n "$TOKEN" ] || die "не передан ключ бота: добавьте его в конец команды"
[ "$(id -u)" = 0 ] || exec sudo -E bash "$0" "$@"
command -v apt-get >/dev/null || die "нужен Ubuntu или Debian"

say "1/6 Ставлю программы (пара минут)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates git python3 python3-venv python3-pip ffmpeg >/dev/null
NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || echo 0)
if [ "${NODE_MAJOR:-0}" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
npm install -g --silent @anthropic-ai/claude-code >/dev/null

say "2/6 Пользователь $U (бот работает не от root)"
id $U >/dev/null 2>&1 || useradd -m -s /bin/bash $U

say "3/6 Скачиваю бота"
TMP=$(mktemp -d)
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP"
mkdir -p "$APP"
cp -r "$TMP"/*/claude-bot/. "$APP"/
rm -rf "$TMP"
sudo -u $U python3 -m venv "$APP/.venv"
sudo -u $U "$APP/.venv/bin/pip" install -q --upgrade pip
sudo -u $U "$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"

say "4/6 Проверяю ключ бота"
API="https://api.telegram.org/bot$TOKEN"
ME=$(curl -fsS "$API/getMe" || true)
NAME=$(printf '%s' "$ME" | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"]["username"])' 2>/dev/null) \
  || die "Telegram не принял ключ бота"
echo "Бот: @$NAME"

OWNER=$(grep -s '^OWNER_ID=' "$APP/.env" | cut -d= -f2 || true)
if [ -z "$OWNER" ]; then
  systemctl stop claude-bot 2>/dev/null || true
  curl -fsS "$API/deleteWebhook?drop_pending_updates=true" >/dev/null
  printf '\n\033[1;33m>>> Откройте в Telegram @%s и отправьте ему /start\033[0m\n' "$NAME"
  for _ in $(seq 1 120); do
    OWNER=$(curl -fsS "$API/getUpdates?timeout=5" | python3 -c '
import sys,json
r=json.load(sys.stdin).get("result",[])
m=[u["message"] for u in r if "message" in u and u["message"].get("text","").startswith("/start")]
print(m[-1]["from"]["id"] if m else "")' 2>/dev/null || true)
    [ -n "$OWNER" ] && break
  done
  [ -n "$OWNER" ] || die "не дождался /start. Запустите команду ещё раз"
  curl -fsS "$API/getUpdates?offset=-1" >/dev/null || true
  curl -fsS "$API/sendMessage" --data-urlencode "chat_id=$OWNER" \
    --data-urlencode "text=✅ Вы владелец этого бота. Осталось войти в Claude на сервере." >/dev/null
fi
echo "Владелец: $OWNER"

umask 077
cat > "$APP/.env" <<EOF
TELEGRAM_BOT_TOKEN=$TOKEN
OWNER_ID=$OWNER
WORK_DIR=$HOME_U/claude-work
CONTEXT_ROTATE_AT=160000
CLAUDE_MODEL=
PERMISSION_MODE=bypassPermissions
WHISPER_MODEL=small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE=int8
LIMIT_RETRY_MINUTES=30
TZ=Asia/Tashkent
EOF
chown -R $U:$U "$APP"
umask 022

say "5/6 Вход в Claude по подписке"
if sudo -u $U -H claude auth status 2>/dev/null | grep -q '"loggedIn": true'; then
  echo "Уже выполнен."
else
  printf '\033[1;33m>>> Сейчас появится ссылка: откройте её, войдите в Claude, скопируйте код и вставьте сюда.\033[0m\n'
  sudo -u $U -H claude auth login --claudeai </dev/tty
fi

say "6/6 Запускаю бота и включаю автозапуск"
cp "$APP/claude-bot.service" /etc/systemd/system/claude-bot.service
systemctl daemon-reload
systemctl enable --now claude-bot >/dev/null 2>&1
systemctl restart claude-bot
sleep 5
systemctl is-active --quiet claude-bot && say "ГОТОВО. Напишите боту @$NAME любое сообщение." \
  || { journalctl -u claude-bot -n 30 --no-pager; die "бот не запустился (лог выше)"; }
