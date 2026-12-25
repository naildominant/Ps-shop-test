#!/usr/bin/env python3
# №231: раз в час отдаёт боту Постика номера (id) клиентов из переписки, чтобы автобан их не трогал. Живёт на стационарном
# (launchd uz.nail.modclients). Ключ: файл modkey рядом с базой переписки. Тексты и имена никуда не уходят.
import json, os, re, sqlite3, urllib.request
D = os.path.expanduser("~/Library/Application Support/TgAvtopilot")
ids = set()
db = sqlite3.connect(f"file:{D}/msgs.db?mode=ro".replace(" ", "%20"), uri=True)
ids.update(r[0] for r in db.execute("SELECT DISTINCT chat FROM m WHERE chat > 0"))
try:
    for line in open(f"{D}/journal.jsonl", encoding="utf-8"):
        ids.update(int(x) for x in re.findall(r"\(id (\d{5,15})\)", line))
except FileNotFoundError: pass
q = urllib.request.Request("https://psshop.psshop.workers.dev/tgpost/mod/clients", json.dumps({"ids": sorted(ids)}).encode(),
    {"Content-Type": "application/json", "X-Mod-Key": open(f"{D}/modkey").read().strip(), "User-Agent": "psshop-mod"})
print("клиентов в списке:", json.load(urllib.request.urlopen(q, timeout=60))["total"])
