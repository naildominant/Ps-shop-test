# Бот «Бриф на разработку бота»

Telegram-бот на aiogram 3, который проводит клиента по анкете (ТЗ на разработку бота) и
присылает готовое ТЗ администратору: текстом, файлом Word и всеми приложенными файлами.
Заявки также выгружаются в Google Таблицу.

## Что внутри

| Файл | Назначение |
|---|---|
| `bot.py` | запуск: бот, роутеры, планировщик, логи |
| `config.py` | настройки из `.env` |
| `questions.py` | **все вопросы и ветки** — правьте здесь |
| `survey.py` | порядок вопросов, «Назад», правка, прогресс |
| `db.py`, `fsm_storage.py` | SQLite: клиенты, анкеты, ответы, файлы, состояние |
| `handlers/client.py` | анкета клиента |
| `handlers/admin.py` | `/admin` |
| `keyboards.py` | клавиатуры |
| `notify.py`, `report.py` | уведомления админу, сборка ТЗ |
| `docx_export.py` | Word-файл |
| `sheets.py` | Google Таблица |
| `voice.py` | расшифровка голосовых (Whisper) |
| `scheduler.py` | напоминания о брошенных анкетах |

### Как добавить вопрос или ветку
- Вопрос: допишите `Question(...)` в нужный блок `questions.py` (`CONTACTS`, `GENERAL`,
  `FINAL` или в `questions` нужной ветки). Нумерация «Вопрос N из M» пересчитается сама.
- Ветка: допишите `Branch(...)` в `BRANCHES`. Кнопка в вопросе «Какой бот вам нужен?»
  появится автоматически.
- `id` вопроса — короткий, латиницей, уникальный. Варианты ответа лучше держать короткими
  (до ~25 символов), чтобы кнопки помещались на экране телефона.

## Запуск на Ubuntu VPS

```bash
# 1. Python и пользователь
sudo apt update && sudo apt install -y python3 python3-venv git
sudo useradd -r -m -d /opt/tz-bot -s /usr/sbin/nologin tzbot

# 2. Код (скопируйте папку tz-bot в /opt/tz-bot, например через git clone или scp)
sudo -u tzbot -s
cd /opt/tz-bot
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# 3. Настройки
cp .env.example .env
nano .env          # BOT_TOKEN, ADMIN_IDS и остальное
exit

# 4. Служба systemd
sudo cp /opt/tz-bot/tz-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tz-bot
sudo systemctl status tz-bot
journalctl -u tz-bot -f        # логи (также в /opt/tz-bot/logs/bot.log)
```

Нужен Python 3.11 или новее (`python3 --version`). В Ubuntu 22.04 и новее он уже есть.

Обновление: заменить файлы, затем `sudo systemctl restart tz-bot`. База `data/bot.db`
и прогресс клиентов сохраняются.

### Google Таблица
1. В Google Cloud Console создайте проект, включите **Google Sheets API** и
   **Google Drive API**.
2. Создайте сервисный аккаунт, скачайте JSON-ключ, положите его в
   `/opt/tz-bot/google-credentials.json`.
3. Создайте таблицу и откройте к ней доступ «Редактор» для e-mail сервисного аккаунта
   (поле `client_email` в JSON).
4. В `.env` укажите `GOOGLE_SHEET_ID` — часть ссылки между `/d/` и `/edit`.

Бот пишет на первый лист: одна строка на заявку, при смене статуса строка обновляется.
Кнопка «Синхронизировать всё» в `/admin` перезаписывает лист целиком.

### Голосовые
Укажите `OPENAI_API_KEY`. Без ключа голосовые сохраняются файлом, а в ТЗ пишется
«голосовое сообщение (не расшифровано)».

## Проверка кода

```bash
pip install -r requirements-dev.txt
ruff check .
pytest
```
