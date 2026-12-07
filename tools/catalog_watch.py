#!/usr/bin/env python3
# СТАЦИОНАРНЫЙ Мак, каждые 10 минут (launchd uz.psshop.catalog): новое в канале @psshopgo → обновить каталог сайта.
# Запускает update-catalog.yml, если изменились последние посты или прошлый запуск был больше 50 минут назад (старые посты, цены).
# Ключей здесь нет: gh на Маке уже вошёл.
import hashlib, os, re, subprocess, sys, time, urllib.request
REPO, WF = "naildominant/Ps-shop-test", "update-catalog.yml"
ST = os.path.expanduser("~/Library/Application Support/PSShopSayter/catalog.state")
GH = "/opt/homebrew/bin/gh"

def digest():
    r = urllib.request.Request("https://t.me/s/psshopgo", headers={"User-Agent": "Mozilla/5.0 (compatible; psshop-catalog/1.0)"})
    h = urllib.request.urlopen(r, timeout=30).read().decode("utf-8", "replace")
    part = re.findall(r'data-post="(psshopgo/\d+)"|<div class="tgme_widget_message_text[^>]*>(.*?)</div>', h, re.S)   # без просмотров и реакций
    if len(part) < 5: raise RuntimeError("канал не прочитался")
    return hashlib.sha256(re.sub(r"<[^>]+>", "", repr(part)).encode()).hexdigest()

def main():
    old, last = "", 0.0
    if os.path.exists(ST): old, last = (open(ST).read().split() + ["0", "0"])[:2]; last = float(last)
    try: d = digest()
    except Exception as e: print(time.strftime("%d.%m %H:%M"), "канал:", type(e).__name__, flush=True); d = old or "-"
    if d == old and time.time() - last < 3000: return
    r = subprocess.run([GH, "run", "list", "-R", REPO, "-w", WF, "-L", "5", "--json", "status", "-q", '[.[]|select(.status!="completed")]|length'], capture_output=True, text=True, timeout=60)
    if r.returncode == 0 and r.stdout.strip() != "0": return          # уже идёт: вернёмся через 10 минут
    r = subprocess.run([GH, "workflow", "run", WF, "-R", REPO, "--ref", "main"], capture_output=True, text=True, timeout=60)
    print(time.strftime("%d.%m %H:%M"), "запустил" if r.returncode == 0 else "не запустил: " + r.stderr.strip()[:150], "(новое в канале)" if d != old else "(раз в час)", flush=True)
    if r.returncode == 0:
        with open(ST, "w") as f: f.write(f"{d} {time.time()}")
    else: sys.exit(1)
main()
