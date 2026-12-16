#!/usr/bin/env python3
"""Берёт у PlayStation актуальные списки игр подписок PS Plus и EA Play.

    python3 scripts/sub_games.py   -> data/sub_games.json

Откуда (всё официальное, без входа):
  - PS Plus: playstation.com/bin/imagic/gameslist (этим же адресом пользуется страница
    playstation.com/ps-plus/games): игры месяца и классика Deluxe;
  - каталог Extra: полка PS Store. Список на playstation.com отстаёт: 16.12 в нём ещё не было игр от 15.12 (Astro Bot);
  - пробные версии Deluxe: список на самой странице playstation.com/<регион>/ps-plus/games;
  - EA Play: полка PS Store «Explore The Play List» с пометкой EA Play «Included».
    Полный набор полка показывает только в регионе США, в остальных 11 игр.
Если какой-то список не пришёл или подозрительно короткий, остаётся его прежняя версия.
"""
import datetime
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'sub_games.json')
REGION = 'en-tr'  # регион, где верхний тариф называется Deluxe
EXTRA_SHELF = '3a7006fe-e26f-49fe-87e5-4473d7ed0fb2'
EA_SHELF = '1cad34fb-2a12-4091-863c-9e0829e5c878'
GRID_HASH = '4ce7d410a4db2c8b635a48c1dcec375906ff63b19dadd87e073f8fd0c0481d35'
UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36'
MIN = {'monthly': 2, 'catalog': 250, 'classics': 80, 'trials': 50, 'ea': 30}


def get(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'en', **(headers or {})})
    return urllib.request.urlopen(req, timeout=60).read().decode('utf-8')


def clean(t):
    t = re.sub(r'[™®©]', '', html.unescape(t))
    for _ in range(3):  # хвосты магазина: «Standard Edition», «PS4 & PS5», «(PlayStation®5)»
        t = re.sub(r'[\s:\-–|,]*\(?\b(?:PS4|PS5|PlayStation ?[45])(?:\s*(?:&|and|/|,)\s*(?:PS4|PS5|PlayStation ?[45]))*\)?\s*$', '', t)
        t = re.sub(r'\s*(?:\[PS4 & PS5\]|PS[45] Version|PS4 \+ PS5 Free Upgrade)\s*$', '', t)
        t = re.sub(r'[\s:\-–]*\b(?:Standard|Cross-Gen) Edition\s*$', '', t)
    return re.sub(r'\s+', ' ', t).strip()


def pack(rows):
    """[(название, картинка, приставки)] -> без повторов (версии PS4 и PS5 склеиваются)."""
    out = {}
    for name, img, dev in rows:
        name = clean(name)
        k = re.sub(r'[\W_]+', '', name.lower())
        if not k:
            continue
        it = out.setdefault(k, {'t': name, 'i': img or '', 'p': []})
        it['i'] = it['i'] or img or ''
        it['p'] = sorted({*it['p'], *(d for d in dev if d in ('PS4', 'PS5'))})
    return list(out.values())


def plus(kind):
    d = json.loads(get(f'https://www.playstation.com/bin/imagic/gameslist?locale={REGION}&categoryList={kind}'))
    return pack((g['name'], g.get('imageUrl'), g.get('device') or []) for part in d for g in part['games'])


def trials():
    page = get(f'https://www.playstation.com/{REGION}/ps-plus/games/')
    return pack((t, '', []) for t in re.findall(r'<a href="[^"]*/concept/\d+"[^>]*module-name="PS Plus Games List"[^>]*data-dtm-label="([^"]+)"', page))


def shelf(cat, region):
    """Все товары полки PS Store, в порядке магазина (новые первыми)."""
    rows, off = [], 0
    while True:
        q = urllib.parse.urlencode({
            'operationName': 'categoryGridRetrieve',
            'variables': json.dumps({'id': cat, 'pageArgs': {'size': 100, 'offset': off}, 'sortBy': None, 'filterBy': [], 'facetOptions': []}),
            'extensions': json.dumps({'persistedQuery': {'version': 1, 'sha256Hash': GRID_HASH}})})
        g = json.loads(get('https://web.np.playstation.com/api/graphql/v1/op?' + q,
                           {'content-type': 'application/json', 'x-psn-store-locale-override': region}))['data']['categoryGridRetrieve']
        rows += g['products'] or []
        off += 100
        if g['pageInfo']['isLast'] or off > 1500:
            return rows


def row(p):
    art = {m['role']: m['url'] for m in p.get('media') or [] if m.get('type') == 'IMAGE'}
    return p['name'], art.get('MASTER') or art.get('GAMEHUB_COVER_ART'), p.get('platforms') or []


def catalog():
    return pack(row(p) for p in shelf(EXTRA_SHELF, REGION) if 'ADD' not in (p.get('storeDisplayClassification') or ''))


def ea():
    rows = []
    for p in shelf(EA_SHELF, 'en-us'):
        pr = p.get('price') or {}
        # На полке лежат и бесплатные для всех игры (Apex, Sims 4), и пробные: их не показываем, по подписке только платные.
        if not str(pr.get('basePrice')).startswith('$'):
            continue
        # «Save 10%» значит только скидку, но у игры бывает другая версия, которая входит: смотрим её страницу.
        if not (pr.get('isFree') or pr.get('upsellText') == 'Included') and \
                'UPSELL_EA_ACCESS_FREE' not in get('https://store.playstation.com/en-us/product/' + p['id']):
            continue
        rows.append(row(p))
    return pack(rows)


def main():
    old = json.load(open(OUT, encoding='utf-8')) if os.path.exists(OUT) else {}
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5))).strftime('%Y-%m-%d')
    data, bad = {}, []
    for key, fn in (('monthly', lambda: plus('plus-monthly-games-list')), ('catalog', catalog),
                    ('classics', lambda: plus('plus-classics-list')), ('trials', trials), ('ea', ea)):
        try:
            games = fn()
            if len(games) < MIN[key]:
                raise ValueError(f'пришло всего {len(games)}')
            data[key] = {'at': today, 'games': games}
            print(f'{key}: {len(games)}')
        except Exception as e:
            bad.append(key)
            print(f'{key}: не обновлён ({e!r})')
            if key in old:
                data[key] = old[key]
    # игра уже в каталоге целиком: в пробных её не повторяем
    full = {g['t'].lower().replace('’', "'") for k in ('catalog', 'classics') for g in data.get(k, {}).get('games', [])}
    if 'trials' in data:
        data['trials']['games'] = [g for g in data['trials']['games'] if g['t'].lower().replace('’', "'") not in full]
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=0)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
