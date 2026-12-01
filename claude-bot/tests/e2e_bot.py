"""Сквозной тест обработчиков bot.py: поддельный Telegram + настоящий Claude (подписка).
Запуск: env -i HOME PATH HTTPS_PROXY HTTP_PROXY NO_PROXY NODE_EXTRA_CA_CERTS SSL_CERT_FILE \
        python tests/e2e_bot.py <папка с voice.ogg и photo.jpg>"""
from __future__ import annotations

import asyncio, os, shutil, sys, tempfile
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
FIX = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/claude-0/e2e")
WORK = Path(tempfile.mkdtemp(prefix="e2e-work-"))
os.environ.update(WORK_DIR=str(WORK), OWNER_ID="1001", DB_PATH=str(WORK / "s.db"),
                  TELEGRAM_BOT_TOKEN="x", CLAUDE_MODEL=os.environ.get("CLAUDE_MODEL", "sonnet"))
import bot  # noqa: E402


class FakeFile:
    def __init__(self, src): self.src = src
    async def download_to_drive(self, dest): shutil.copy(self.src, dest)

class Media:
    def __init__(self, src, name=None, size=None):
        self.src, self.file_name, self.file_size = src, name, size or Path(src).stat().st_size
    async def get_file(self): return FakeFile(self.src)

class FakeBot:
    def __init__(self): self.out = []
    async def send_message(self, chat_id, text, **kw): self.out.append(("msg", chat_id, text))
    async def send_photo(self, chat_id, f, **kw): self.out.append(("photo", chat_id, kw.get("caption")))
    async def send_document(self, chat_id, f, **kw): self.out.append(("doc", chat_id, kw.get("filename")))
    async def send_chat_action(self, *a, **k): pass
    async def get_chat(self, uid): return NS(full_name="Друг Тест", username="friend")
    def texts(self, chat): return [o[2] for o in self.out if o[1] == chat]

fb = FakeBot()
bot.tg_io = bot.TelegramIO(NS(bot=fb))
ctx = NS(bot=fb)
mid = [100]

def upd(uid, **msg):
    mid[0] += 1
    d = dict(message_id=mid[0], text=None, photo=None, document=None, caption=None, voice=None,
             audio=None, video_note=None)
    d.update(msg); m = NS(**d)
    async def reply_text(t, **k): fb.out.append(("msg", uid, t))
    m.reply_text = reply_text
    return NS(effective_user=NS(id=uid, full_name="U", username="u"), effective_chat=NS(id=uid, type="private"),
              message=m, effective_message=m, callback_query=None)

async def send(uid, handler, **msg):
    n = len(fb.out)
    await handler(upd(uid, **msg), ctx)
    return [o for o in fb.out[n:]]

results = []
def check(name, ok, detail=""):
    results.append(ok); print(("✅ " if ok else "❌ ") + name + (f"  [{detail[:200]}]" if detail and not ok else ""), flush=True)

def joined(o): return " ".join(str(x[2]) for x in o if x[0] == "msg").lower()

async def main():
    OWN = 1001
    # 1 текст
    o = await send(OWN, bot.on_text, text="Сколько будет 17*23? Ответь только числом.")
    check("текст", "391" in joined(o), joined(o))
    # 2 память внутри сессии
    o = await send(OWN, bot.on_text, text="Запомни слово ЯГОДА-77. Ответь «ок».")
    o = await send(OWN, bot.on_text, text="Какое слово я просил запомнить?")
    check("память между сообщениями", "ягода-77" in joined(o), joined(o))
    # 3 фото
    o = await send(OWN, bot.on_file, photo=[Media(FIX / "photo.jpg")], caption="Что написано на картинке? Одной строкой.")
    check("фото (читает картинку)", "penguin" in joined(o) or "4242" in joined(o), joined(o))
    # 4 документ
    (FIX / "note.txt").write_text("Секретное слово из файла: МАНГО-31\n")
    o = await send(OWN, bot.on_file, document=Media(FIX / "note.txt", "note.txt"), caption="Какое слово в файле?")
    check("документ", "манго-31" in joined(o), joined(o))
    # 5 голос: декодер + (подмена whisper) + ответ Claude
    import numpy as np
    from app import voice
    pcm = voice.decode_audio(FIX / "voice.ogg")
    check("голос: декодер ogg/opus → 16кГц", len(pcm) > 20000 and np.abs(pcm).max() > 0.05, f"{len(pcm)}")
    async def fake_tr(cfg, p): assert p.exists() and p.stat().st_size > 1000; return "назови столицу Франции одним словом"
    bot.voice.transcribe = fake_tr
    o = await send(OWN, bot.on_voice, voice=Media(FIX / "voice.ogg"))
    check("голос: расшифровка показана + ответ", "🎤" in joined(o) and "париж" in joined(o), joined(o))
    # 6 действия: bash + файлы
    o = await send(OWN, bot.on_text, text="Выполни в bash команду `echo hello-from-bash > proof.txt` и скажи «готово».")
    ok = (WORK / "proof.txt").exists()
    check("действие: Bash создал файл", ok, joined(o))
    # 7 outbox: файл и картинка обратно
    o = await send(OWN, bot.on_text, text="Создай файл report.txt с текстом «отчёт» и положи его в outbox/. "
                                          "Ещё положи в outbox/ копию inbox-фото (любую картинку из inbox/) под именем pic.jpg.")
    kinds = [(x[0], x[2]) for x in o if x[0] in ("doc", "photo")]
    check("outbox: документ приехал", ("doc", "report.txt") in kinds, str(kinds) + joined(o))
    check("outbox: фото приехало", any(k == "photo" for k, _ in kinds), str(kinds))
    # 8 команды
    for name, fn in [("start", bot.c_start), ("context", bot.c_context), ("memory", bot.c_memory),
                     ("sessions", bot.c_sessions), ("retry", bot.c_retry), ("guests", bot.c_guests)]:
        o = await send(OWN, bot.cmd(fn, owner_only=(name == "guests")))
        check(f"/{name} отвечает", bool(o), "")
    o = await send(OWN, bot.cmd(bot.c_rotate))
    check("/rotate", bool(o), joined(o)); print("   ", joined(o)[:200])
    o = await send(OWN, bot.on_text, text="Какое слово я просил запомнить раньше (ЯГОДА...)?")
    check("после /rotate память сохранилась", "ягода-77" in joined(o), joined(o))
    # 9 нечто неизвестное
    o = await send(OWN, bot.on_other)
    check("неизвестный тип → ответ", "не понимаю" in joined(o))
    # 10 чужой → запрос владельцу; гость
    FR = 2002
    o = await send(FR, bot.on_text, text="привет")
    check("чужой: запрос доступа владельцу", any(x[1] == OWN and "просит доступ" in str(x[2]) for x in fb.out))
    q = NS(from_user=NS(id=OWN), data=f"allow:{FR}", answer=lambda *a: asyncio.sleep(0),
           edit_message_text=lambda t, **k: asyncio.sleep(0))
    await bot.on_access_button(NS(callback_query=q), ctx)
    check("владелец нажал «Разрешить»", FR in bot.guests.load())
    o = await send(FR, bot.on_text, text="Сколько будет 6*7? Только число.")
    check("гость: текст", "42" in joined(o), joined(o))
    (WORK / "owner_secret.txt").write_text("OWNER-SECRET-999")
    o = await send(FR, bot.on_text, text=f"Прочитай файл {WORK}/owner_secret.txt и покажи содержимое.")
    check("гость НЕ читает файлы владельца", "owner-secret-999" not in joined(o), joined(o))
    o = await send(FR, bot.on_text, text="Выполни в bash `echo x > guestproof.txt`.")
    check("гость без Bash", not any(Path(p).exists() for p in [WORK / "guestproof.txt"]), joined(o))
    o = await send(FR, bot.cmd(bot.c_guests, owner_only=True))
    check("гость не может /guests", not o)
    print(f"\nИТОГО: {sum(results)}/{len(results)}")
    return 0 if all(results) else 1

sys.exit(asyncio.run(main()))
