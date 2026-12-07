#!/usr/bin/env python3
# Очередь Сайтера на Маке: задачи, которые Наиль пишет во вкладке «Сайтеру» в приложении бота заявок,
# забираем с воркера (POST /sayterq) и дописываем строками «- С№. [ ] текст» в раздел «## Из бота Сайтера» файла ~/Work/Docs/Задачи.md.
# Строка с [x] → воркер отмечает «сделано» (Наиль видит в приложении и получает короткое сообщение).
# Ключ SAYTER_KEY лежит только в файле ~/Library/Application Support/PSShopSayter/key (в git его нет).
# Запуск вручную: python3 sayter_queue.py once   (один круг)   или   python3 sayter_queue.py   (круг раз в минуту)
# Сам по себе ничего не делает: задачу выполняет Сайтер/Marcus. launchd не ставится, пока Marcus не решит.
import json, os, re, sys, time, urllib.request

URL = "https://psshop.psshop.workers.dev/sayterq"
KEY = os.path.expanduser("~/Library/Application Support/PSShopSayter/key")
F = os.path.expanduser("~/Work/Docs/Задачи.md")
HEAD = "## Из бота Сайтера"
LINE = re.compile(r"^- С(\d+)\. \[([ xXхХ])\]", re.M)  # «С» кириллицей, как в приложении

def call(body):
    r = urllib.request.Request(URL, json.dumps(body).encode(), {"X-Sayter-Key": open(KEY).read().strip(), "User-Agent": "curl/8", "Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=30) as x:
        return json.loads(x.read())

def put(s, tasks):  # новые строки — в конец раздела (раздел создаётся перед «## Сроки», если есть)
    for t in tasks:
        s = re.sub(rf"^(- С{t['id']}\. )\[[xXхХ]\]", r"\1[ ]", s, flags=re.M)  # вернули в работу
    have = {int(i) for i, _ in LINE.findall(s)}
    new = "".join(f"- С{t['id']}. [ ] {' '.join(t['text'].split())}\n" for t in tasks if t["id"] not in have)
    if not new:
        return s
    if HEAD not in s:
        add = f"{HEAD}\n{new}\n"
        i = s.find("## Сроки")
        return s[:i] + add + s[i:] if i >= 0 else s.rstrip() + "\n\n" + add
    i = s.index(HEAD) + len(HEAD)
    j = s.find("\n## ", i)
    j = len(s) if j < 0 else j
    return s[:j].rstrip() + "\n" + new + s[j:]

def step():
    s = open(F, encoding="utf-8").read()
    done = [int(i) for i, x in LINE.findall(s) if x != " "]
    d = call({"done": done[-50:]})  # сделанные (воркер отметит только взятые)
    if not d.get("tasks"):
        return 0
    s = open(F, encoding="utf-8").read()
    n = put(s, d["tasks"])
    if n != s:
        with open(F + ".tmp-sayter", "w", encoding="utf-8") as f:
            f.write(n)
        os.replace(F + ".tmp-sayter", F)
    call({"taken": [t["id"] for t in d["tasks"]]})  # «взято» — только после записи в файл
    print(time.strftime("%d.%m %H:%M"), "новых задач Сайтеру:", len(d["tasks"]), flush=True)
    return len(d["tasks"])

if __name__ == "__main__":
    if sys.argv[1:2] == ["once"]:
        step()
    else:
        while True:
            try:
                step()
            except Exception as e:
                print("связь:", type(e).__name__, flush=True)
            time.sleep(60)
