#!/usr/bin/env python3
# СТАЦИОНАРНЫЙ Мак (launchd uz.psshop.catalog): обновить каталог сайта из канала 1 раз в день, в 08:00 (Наиль 08.12).
# 08:20 и 08:40 — запасные попытки; если сегодня уже запускали, ничего не делает. Ключей здесь нет: gh на Маке уже вошёл.
import os, subprocess, sys, time
REPO, WF = "naildominant/Ps-shop-test", "update-catalog.yml"
ST = os.path.expanduser("~/Library/Application Support/PSShopSayter/catalog.state")
GH = "/opt/homebrew/bin/gh"

def main():
    last = 0.0
    if os.path.exists(ST): last = float(open(ST).read().split()[-1])
    if time.strftime("%Y%m%d", time.localtime(last)) == time.strftime("%Y%m%d"): return
    r = subprocess.run([GH, "workflow", "run", WF, "-R", REPO, "--ref", "main"], capture_output=True, text=True, timeout=60)
    print(time.strftime("%d.%m %H:%M"), "запустил" if r.returncode == 0 else "не запустил: " + r.stderr.strip()[:150], flush=True)
    if r.returncode: sys.exit(1)
    with open(ST, "w") as f: f.write(f"day {time.time()}")
main()
