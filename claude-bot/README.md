# Claude-бот в Telegram (только подписка)

Бот передаёт ваши сообщения в Claude Code на сервере и присылает ответы.
Работает **только на подписке Claude** (`claude login`), без API-ключей и платных API.

## Что умеет
- Текст и голосовые (голос расшифровывается на самом сервере, faster-whisper).
- Сам следит за размером памяти разговора (контекстом). На пороге `CONTEXT_ROTATE_AT` (160 000)
  пишет «♻️ Контекст почти полный…», просит старую сессию написать передаточную записку
  (`memory/handoff_N.md`), обновляет `memory/MEMORY.md`, кладёт старый разговор в `archive/`
  и продолжает в новой сессии: «✅ Новая сессия #N, память перенесена».
- Если перенос не удался, остаётся в старой сессии и коротко сообщает.
- Лимит подписки: «⏳ Лимит подписки исчерпан, сброс в …», сообщение ждёт в очереди и
  отправляется само после сброса (или командой /retry).
- Файлы: Claude кладёт файл в `outbox/`, бот присылает его вам.

Команды: `/context`, `/rotate`, `/memory`, `/sessions`, `/retry`.

## Установка на сервер (Ubuntu)
1. Отдельный пользователь (под root Claude не работает в режиме «без вопросов»):
   `sudo adduser claudebot && sudo su - claudebot`
2. Node и Claude Code: `npm i -g @anthropic-ai/claude-code`, затем **`claude login`** (вход через подписку).
3. Бот: скопировать папку `claude-bot`, затем
   `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`
4. `cp .env.example .env` и вписать `TELEGRAM_BOT_TOKEN` и `OWNER_ID`.
5. Автозапуск: `sudo cp claude-bot.service /etc/systemd/system/ && sudo systemctl enable --now claude-bot`

## Проверка
- Быстрые тесты (без Claude): `.venv/bin/python -m pytest -q tests/test_rotation.py`
- Живой тест ротации с порогом 5000 (тратит немного лимита): `.venv/bin/python tests/live_rotation.py`
  Результат прогона: `tests/live_result_2026-12-01.txt`.

## Файлы в рабочей папке (`WORK_DIR`)
- `CLAUDE.md` — правила бота, подгружаются в каждую сессию (`setting_sources=["project"]`).
- `memory/MEMORY.md` — долговременная память, `memory/handoff_N.md` — записки при переносе.
- `archive/` — полные разговоры прошлых сессий, `archive/index.md` — оглавление.
- `sessions.db` — активная сессия, размер контекста, очередь, архив.

## Друзья (гости)
- Друг пишет боту `/start` → владельцу приходит кнопка «Разрешить».
- У гостя своя папка `~/claude-guests/<id>/` (своя память, архив, ротация), лимиты — с подписки владельца.
- Гостю запрещены команды сервера (Bash) и чтение/запись папок бота, владельца, `~/.claude`, `~/.ssh`.
- `/guests` (только владелец) — список гостей с кнопками «Убрать».
