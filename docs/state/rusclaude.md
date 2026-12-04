# РУС КЛОД — память чата (Telegram-бот Claude на подписке владельца)

Чат «РУС КЛОД #N»: делает и сопровождает Telegram-бота @RusCloudebot, который даёт Claude Code через Telegram (для владельца и его друга).
Код: ветка `claude/claude-subscription-session-rotation-jtgglo`, папка `claude-bot/` (README там). В main не мерджено.

## Что сделано (01.12)
- bot.py (python-telegram-bot) + app/: engine.py (очередь под lock, ротация сессий, лимиты), claude_runner.py (Agent SDK, setting_sources=["project"], контекст = input+cache_read+cache_creation последнего AssistantMessage), store.py (sessions.db), envguard.py (удаляет ANTHROPIC_API_KEY/AUTH_TOKEN, проверка `claude auth status`), voice.py (faster-whisper локально, свой PyAV-декодер — встроенный ломается на PyAV>=15), guests.py (друзья), tgformat.py (премиум-эмодзи из designer/*.json, откат на обычные).
- Ротация по CONTEXT_ROTATE_AT=160000: handoff_N.md (≥500 зн., 1 повтор) + MEMORY.md → архив jsonl в archive/ + index.md → новая сессия → переключение атомарно. Команды /rotate /context /memory /sessions /retry /guests.
- Гости: друг шлёт /start → владельцу кнопка «Разрешить»; своя папка ~/claude-guests/<id>, Bash выключен, deny Read/Edit/Write на папки бота/владельца/~/.claude/~/.ssh. Проверено живьём.
- Фото/файлы → WORK_DIR/inbox/, Claude читает Read (проверено живьём). Неизвестный тип → ответ «не понимаю».
- Тесты: tests/test_rotation.py (5 ok), tests/live_rotation.py (8/8 с настоящим Claude, порог 5000).
- install.sh: одна команда, без root (node в ~/.local, venv без ensurepip через get-pip, cron @reboot + run.sh цикл перезапуска), владелец по /start, `claude auth login --claudeai`. Команда: `bash <(curl -fsSL https://raw.githubusercontent.com/naildominant/Ps-shop-test/<sha>/claude-bot/install.sh) <TOKEN>`; повторный запуск = обновление (.env и логин сохраняются).

## Сервер
- 157.90.237.64 (Hetzner, Ubuntu), пользователь teambot (sudo нет, ключ ED25519 из Termius владельца). Там уже был Claude Code 2.1.333 в ~/.local/bin.
- Бот: ~/claude-bot (лог ~/claude-bot/bot.log), WORK_DIR ~/claude-work, владелец id 5562428297, бот @RusCloudebot. Токен бота — только в .env на сервере (в GitHub НЕ хранить).
- Текст работает (проверено владельцем 03:08). Голос: фикс в 07a1729/0c8a852 — владелец ещё не подтвердил. Фото — фикс 0c8a852, не подтверждён.

## Решения владельца
- 01.12: только подписка, никакого API; одно действие или один вопрос за сообщение (owner-rules #25); бот для друга, лимиты с подписки владельца — ок.
- 01.12: «он должен быть точно таким же, как ты… все запросы, файлы, фото, голосовое, текст» — полный тест бота поручен чату.

## Ограничения среды чата
- Отсюда закрыт api.telegram.org и huggingface (модель whisper не скачать) — Telegram/голос до конца проверяются только на сервере.
- bypassPermissions под root запрещён → бот под root сам переходит в acceptEdits.
- Нет премиум-кодов для ♻️ и ⏳ (вопрос владельцу открыт).

## Добавлено 01.12 (вечер): сквозной тест бота
- claude-bot/tests/e2e_bot.py: настоящие обработчики bot.py + поддельный Telegram + настоящий Claude. 24/24: текст, память, фото, документ, голос (декодер ogg/opus; whisper-модель отсюда не скачать), Bash, outbox (файл+фото), все команды, /rotate с сохранением памяти, чужой→запрос владельцу, гость (читает только свою папку, Bash выключен, файлы владельца закрыты).
- Багов не найдено. Слабое место: под root режим acceptEdits (на сервере под teambot — bypassPermissions).
- Отличия от чата владельца: нет коннекторов Google/GitHub/Gmail/Calendar, нет скиллов проекта (только WORK_DIR/.claude/skills), нет send_message/подчатов; WebFetch зависит от сервера.
- Где живут сессии бота: сервер владельца, пользователь teambot: ~/.claude/projects (jsonl), ~/claude-work, архив ~/claude-work/archive; в приложении Claude не видны; расходуют подписку владельца.

- 01.12 вечер: предупреждение о расходе лимита (50/80/90%, раз на уровень в окне; доля из RateLimitEvent.raw.unifiedWindows, проверено живьём). Коммит 5ee94d2. Ждёт установки на сервер (команда обновления без ключа).

- 04.12: /admin (=/guests): список пользователей, кнопки «Отключить» каждому и «Отключить ВСЕХ» (владелец-only), отключённому приходит сообщение. Коммит e174290. Чат переименован в «Клод ТГ бот» по просьбе владельца. Жена добавляется как гость (/start → «Разрешить»).
