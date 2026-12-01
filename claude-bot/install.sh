#!/usr/bin/env bash
# Установка Claude-бота одной командой. Права администратора НЕ нужны:
# всё ставится в домашнюю папку текущего пользователя. Повторный запуск безопасен.
#   bash <(curl -fsSL https://raw.githubusercontent.com/naildominant/Ps-shop-test/<ветка>/claude-bot/install.sh) <TELEGRAM_BOT_TOKEN>
set -euo pipefail

TOKEN="${1:-${BOT_TOKEN:-}}"
# Обновление: ключ берём из уже установленного бота, вводить его заново не нужно
[ -n "$TOKEN" ] || TOKEN=$(grep -s '^TELEGRAM_BOT_TOKEN=' "$HOME/claude-bot/.env" | cut -d= -f2- || true)
BRANCH="${BRANCH:-claude/claude-subscription-session-rotation-jtgglo}"
REPO="naildominant/Ps-shop-test"
APP="$HOME/claude-bot"
LOCAL="$HOME/.local"
NODE_VER="v22.12.0"
say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mОшибка: %s\033[0m\n' "$*"; exit 1; }
trap 'printf "\n\033[1;31mОшибка на строке %s (команда: %s). Пришлите скриншот.\033[0m\n" "$LINENO" "$BASH_COMMAND"' ERR
stop_bot() { pkill -f "$APP/run.sh" 2>/dev/null || true; pkill -f "$APP/.venv/bin/python bot.py" 2>/dev/null || true; }

[ -n "$TOKEN" ] || die "не передан ключ бота (первая установка): добавьте его в конец команды"
[ "$(id -u)" != 0 ] || die "запустите от обычного пользователя, не root"
mkdir -p "$LOCAL/bin"
export PATH="$LOCAL/bin:$LOCAL/node/bin:$PATH"
grep -qs 'claude-bot PATH' "$HOME/.bashrc" || \
  echo 'export PATH="$HOME/.local/bin:$HOME/.local/node/bin:$PATH"  # claude-bot PATH' >> "$HOME/.bashrc"

say "1/6 Node.js и Claude Code (пара минут)"
NODE_MAJOR=$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || true)
case "$NODE_MAJOR" in ''|*[!0-9]*) NODE_MAJOR=0 ;; esac
echo "Node сейчас: ${NODE_MAJOR}"
if [ "${NODE_MAJOR:-0}" -lt 18 ]; then
  case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) die "неизвестный процессор $(uname -m)" ;; esac
  rm -rf "$LOCAL/node" && mkdir -p "$LOCAL/node"
  curl -fsSL "https://nodejs.org/dist/$NODE_VER/node-$NODE_VER-linux-$ARCH.tar.gz" | tar -xz -C "$LOCAL/node" --strip-components=1
fi
if claude --version >/dev/null 2>&1; then
  echo "Claude Code уже установлен: $(claude --version)"
else
  npm config set prefix "$LOCAL" >/dev/null
  npm install -g --no-fund --no-audit --loglevel=error @anthropic-ai/claude-code
  claude --version
fi

say "2/6 Python"
python3 -c 'import venv' 2>/dev/null || die "на сервере нет python3"
python3 -c 'import ensurepip' 2>/dev/null || NO_ENSUREPIP=1

say "3/6 Скачиваю бота"
TMP=$(mktemp -d)
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP"
mkdir -p "$APP"
cp -r "$TMP"/*/claude-bot/. "$APP"/
rm -rf "$TMP"
if [ ! -x "$APP/.venv/bin/pip" ]; then
  rm -rf "$APP/.venv"
  if [ -n "${NO_ENSUREPIP:-}" ]; then   # Ubuntu без пакета python3-venv
    python3 -m venv --without-pip "$APP/.venv"
    curl -fsSL https://bootstrap.pypa.io/get-pip.py -o "$APP/get-pip.py"
    "$APP/.venv/bin/python" "$APP/get-pip.py" -q && rm -f "$APP/get-pip.py"
  else
    python3 -m venv "$APP/.venv"
  fi
fi
"$APP/.venv/bin/pip" install -q --upgrade pip
"$APP/.venv/bin/pip" install -q -r "$APP/requirements.txt"

say "4/6 Ключ бота и владелец"
API="https://api.telegram.org/bot$TOKEN"
NAME=$(curl -fsS "$API/getMe" 2>/dev/null | python3 -c 'import sys,json;print(json.load(sys.stdin)["result"]["username"])' 2>/dev/null) \
  || die "Telegram не принял ключ бота"
echo "Бот: @$NAME"
OWNER=$(grep -s '^OWNER_ID=' "$APP/.env" | cut -d= -f2 || true)
if [ -z "$OWNER" ]; then
  stop_bot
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
  LAST=$(curl -fsS "$API/getUpdates" | python3 -c 'import sys,json;r=json.load(sys.stdin)["result"];print(r[-1]["update_id"]+1 if r else 0)')
  curl -fsS "$API/getUpdates?offset=$LAST" >/dev/null || true
  curl -fsS "$API/sendMessage" --data-urlencode "chat_id=$OWNER" \
    --data-urlencode "text=✅ Вы владелец этого бота. Осталось войти в Claude на сервере." >/dev/null
fi
echo "Владелец: $OWNER"
umask 077
cat > "$APP/.env" <<EOF
TELEGRAM_BOT_TOKEN=$TOKEN
OWNER_ID=$OWNER
WORK_DIR=$HOME/claude-work
CONTEXT_ROTATE_AT=160000
CLAUDE_MODEL=
PERMISSION_MODE=bypassPermissions
WHISPER_MODEL=small
WHISPER_DEVICE=cpu
WHISPER_COMPUTE=int8
LIMIT_RETRY_MINUTES=30
TZ=Asia/Tashkent
EOF
umask 022

say "5/6 Вход в Claude по подписке"
if claude auth status 2>/dev/null | grep -q '"loggedIn": true'; then
  echo "Уже выполнен."
else
  printf '\033[1;33m>>> Сейчас появится ссылка: откройте её, войдите в Claude, скопируйте код и вставьте сюда.\033[0m\n'
  claude auth login --claudeai </dev/tty
fi

say "6/6 Запуск и автозапуск"
cat > "$APP/run.sh" <<EOF
#!/usr/bin/env bash
# Держит бота запущенным: перезапуск при падении. Запускается cron'ом при старте сервера.
export PATH="$LOCAL/bin:$LOCAL/node/bin:\$PATH"
unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN
cd "$APP"
while true; do
  "$APP/.venv/bin/python" bot.py >> "$APP/bot.log" 2>&1
  echo "\$(date) бот остановился, перезапуск через 10 с" >> "$APP/bot.log"
  sleep 10
done
EOF
chmod +x "$APP/run.sh"
( crontab -l 2>/dev/null | grep -v 'claude-bot/run.sh'; echo "@reboot $APP/run.sh" ) | crontab - \
  || echo "Внимание: cron недоступен, после перезагрузки сервера бот сам не запустится"
stop_bot
nohup "$APP/run.sh" >/dev/null 2>&1 &
sleep 8
if pgrep -f "$APP/.venv/bin/python bot.py" >/dev/null; then
  say "ГОТОВО. Напишите боту @$NAME любое сообщение."
else
  tail -30 "$APP/bot.log"; die "бот не запустился (лог выше)"
fi
