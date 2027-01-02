#!/usr/bin/env python3
"""Собирает статический сайт PS SHOP в папку dist/.

    python3 scripts/build.py

Берёт data/games.json (его обновляет scripts/catalog.py) и src/static/*.
Настройки через переменные окружения:
    SITE_URL   адрес сайта для ссылок и превью (по умолчанию https://psshop.uz)
    ORDER_API  адрес Cloudflare Worker (заявки в бота и счётчики корзины); пусто — заявка только через Telegram
    HITS_URL   адрес счётчиков корзины (ORDER_API + /hits) для полки «Хиты»
"""
import datetime as dt
import html
import json
import os
import re
import shutil
import urllib.parse
import urllib.request

import i18n_uz

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
SITE_URL = os.environ.get('SITE_URL', 'https://psshop.uz').rstrip('/')
ORDER_API = os.environ.get('ORDER_API') or 'https://psshop.psshop.workers.dev'
BASE = os.environ.get('BASE_PATH', '').rstrip('/')  # '' для psshop.uz, '/Ps-shop-test' для naildominant.github.io
TZ = dt.timezone(dt.timedelta(hours=5))  # Ташкент
TODAY = dt.datetime.now(TZ).date()
GTA_RELEASE = '2026-11-19T00:00:00+05:00'

CONTACTS = {
    'manager': 'https://t.me/Gaynullin_Nail',
    'channel': 'https://t.me/psshopgo',
    'channel_site': 'https://t.me/+rNkD8pOCzKg5YWQy',  # ссылка-приглашение для сайта (счёт подписчиков с сайта); sameAs и ссылки на посты остаются на постоянном адресе
    'reviews': 'https://t.me/xpsshopotziv',
    'community': 'https://t.me/psshopchatgo',
    'rent': 'https://t.me/psshop_arenda',
    'instagram': 'https://www.instagram.com/psshop.uz/',
    'olx': 'https://m.olx.uz/list/user/6lj3A/',
}
LANG_RU = {'voice': 'Русская озвучка', 'subs': 'Русские субтитры', 'en': 'Английский язык', '': 'Уточните у менеджера'}

E = html.escape


def money(n):
    return f'{n:,}'.replace(',', ' ')


def parse_date(s):
    if not s:
        return None
    try:
        if re.match(r'\d\d\.\d\d\.\d{4}$', s):
            d, m, y = map(int, s.split('.'))
            return dt.date(y, m, d)
        return dt.date.fromisoformat(s[:10])
    except ValueError:
        return None


# ---------- данные ----------
def cart_hits():
    """Какие игры чаще кладут в корзину (счётчики Cloudflare Worker, адрес в HITS_URL)."""
    url = os.environ.get('HITS_URL')
    if not url:
        return set()
    try:
        import urllib.request
        counts = json.loads(urllib.request.urlopen(url, timeout=20).read())
    except Exception as e:
        print('Счётчики корзины недоступны:', e)
        return set()
    top = sorted(((n, gid) for gid, n in counts.items() if n >= 3), reverse=True)[:20]
    return {gid for _, gid in top}


def load_deal():
    """Игра дня (ПОСТИК, задача №36): data/deal.json пишет ПОСТИК после опроса в канале.
    Действует до until (03:00 ночи Ташкент, Наиль 16.12), потом обычная цена. Сайт пересобирается в 03:01 (СТАЦИОНАРНЫЙ, launchd)."""
    path = os.path.join(ROOT, 'data', 'deal.json')
    if not os.path.exists(path):
        return None
    try:
        d = json.load(open(path, encoding='utf-8'))
        return d if dt.datetime.now(TZ) < dt.datetime.fromisoformat(d['until']) else None
    except (ValueError, KeyError):
        return None


DEAL = load_deal()


def load_promos():
    path = os.path.join(ROOT, 'data', 'promos.json')
    promos = json.load(open(path, encoding='utf-8')) if os.path.exists(path) else []
    if DEAL:
        promos.insert(0, {'post': DEAL['post'], 'date': DEAL['date'], 'until': DEAL['until'][:10], 'title': f'Игра дня: −{DEAL["pct"]}% до {DEAL["until"][11:16]}',
                          'items': [{'id': DEAL['id'], 'old': old, 'new': new, 'plat': k if k in ('PS4', 'PS5') else None}
                                    for k, (old, new) in DEAL['prices'].items()][:1]})
    # Акции с точными ценами по каждой платформе и изданию (data/promos_manual.json): главнее того, что разобрано из поста канала
    mpath = os.path.join(ROOT, 'data', 'promos_manual.json')
    for m in json.load(open(mpath, encoding='utf-8')) if os.path.exists(mpath) else []:
        if dt.datetime.now(TZ) < dt.datetime.fromisoformat(m['from']):
            continue
        same = [p for p in promos if p['date'] >= m['date'] and m['title'].upper() in p['title'].upper()]
        m['post'] = m['post'] or (same[-1]['post'] if same else '')
        promos = [m] + [p for p in promos if p not in same]
    for p in promos:
        p['until_d'] = dt.date.fromisoformat(p['until'])
        p['active'] = p['until_d'] >= TODAY
    return promos


PLUS_SKIP = {'RESIDENT EVIL 2', 'RATCHET & CLANK'}  # в «классике» лежат старые версии, а у нас новые


def plus_key(title):
    t = re.sub(r'\([^)]*\)|\[[^\]]*\]', '', title.lower().replace('™', '').replace('®', '').replace('’', "'")).strip()
    t = re.sub(r'\b(standard|standart|deluxe|ultimate|gold|complete|definitive|premium|cross[- ]gen)( edition| bundle)?\s*$', '', t)
    return re.sub(r'[^a-zа-я0-9]+', '', t)


def plus_marks(games, path=None):
    """Пометка «+» на карточке: в каких тарифах PS Plus есть игра (официальные списки PlayStation, data/sub_games.json)."""
    data = json.load(open(path or os.path.join(ROOT, 'data', 'sub_games.json'), encoding='utf-8'))
    tiers = {'monthly': 'Essential, Extra, Deluxe', 'catalog': 'Extra, Deluxe', 'classics': 'Deluxe'}
    index = {}
    for k in ('classics', 'catalog', 'monthly'):  # месячные перекрывают каталог: тарифов больше
        for x in data.get(k, {}).get('games', []):
            index[plus_key(x['t'])] = (k, set(x['p']))
    for g in games:
        k, plats = index.get(plus_key(g['title']), (None, set()))
        if k and plats & set(g['plats']) and not g.get('pre') and g['title'].upper() not in PLUS_SKIP:
            g['plus'] = tiers[k]


def plus_badge(g):
    if not g.get('plus'):
        return ''
    return f'<span class="card-plus" tabindex="0" data-tip="PS Plus: {g["plus"]}" aria-label="PS Plus: {g["plus"]}"></span>'


def load():
    games = json.load(open(os.path.join(ROOT, 'data', 'games.json'), encoding='utf-8'))
    for g in games:
        g['title'] = g['title'].upper()  # на сайте все названия ЗАГЛАВНЫМИ (в канале регистр разный)
    active = {}
    for p in load_promos():
        if p['active']:
            for it in p['items']:
                active.setdefault(it['id'], (it, p))
    popular = cart_hits()
    rel_file = os.path.join(ROOT, 'data', 'releases.json')
    releases = json.load(open(rel_file, encoding='utf-8')) if os.path.exists(rel_file) else {}
    out = []
    for g in games:
        if g.get('editions'):
            opts = [{'key': e['name'], 'label': e['name'], 'price': e['price'], 'plat': 'PS5'} for e in g['editions']]
        else:
            opts = [{'key': p, 'label': p, 'price': g[p.lower()], 'plat': p} for p in ('PS4', 'PS5') if g.get(p.lower())]
        if not opts:
            continue
        rel = parse_date(releases.get(g['id'])) or parse_date(g.get('release_post'))
        promo = active.get(g['id'])
        if promo:  # действующая акция: новая цена, старая зачёркнута
            it, p = promo
            for o in opts:
                if it.get('prices'):  # точные цены: только если обычная цена с тех пор не менялась
                    old, new = it['prices'].get(o['key'], (0, 0))
                    if o['price'] == old:
                        o['old'], o['price'] = old, new
                    continue
                if (not it['plat'] or it['plat'] == o['plat']) and o['price'] > it['new']:
                    o['old'] = o['price']
                    o['price'] = it['new'] if (it['plat'] or len(opts) == 1 or o['price'] == it['old']) else max(it['new'], round(o['price'] * it['new'] / it['old'], -3))
            g['promo_until'] = p['until_d'] if any(o.get('old') for o in opts) else None
        if DEAL and DEAL['id'] == g['id']:  # Игра дня: точные цены из поста, как в канале
            for o in opts:
                if o['key'] in DEAL['prices']:
                    o['old'], o['price'] = DEAL['prices'][o['key']]
            g['promo_until'], g['deal'] = TODAY, True
        g['opts'] = opts
        g['min'] = min(o['price'] for o in opts)
        g['plats'] = sorted({o['plat'] for o in opts})
        g['rel'] = rel
        g['pre'] = bool(g.get('preorder')) and (rel is None or rel > TODAY)
        g['new'] = bool(rel and TODAY - dt.timedelta(days=365) <= rel <= TODAY)
        g['vr'] = 'vr' in g.get('notes', [])
        g['hit'] = bool(g.get('hit')) or g['id'] in popular  # топ-50 из канала + чаще всего кладут в корзину
        pl = (g.get('players') or '').strip()
        if pl.upper() == 'ОДИН ИГРОК':
            pl = '1'
        g['players'] = pl if re.match(r'^\d', pl) else None  # «УТОЧНЯЕТСЯ», случайный текст из поста -> по умолчанию
        g['coop'] = bool(g.get('players') and re.search(r'[–-]\s*\d', g['players']))
        out.append(g)
    plus_marks(out)
    return out


def best_opt(g):
    best = g['opts'][0]
    for o in g['opts']:
        if o['price'] <= best['price']:
            best = o
    return best


# издание по умолчанию (решение владельца 23.11: GTA VI — сразу Ultimate)
DEFAULT_ED = {'grand-theft-auto-vi': 'ultimate'}


def default_opt(g):
    want = DEFAULT_ED.get(g['id'])
    return next((o for o in g['opts'] if o['key'].lower() == want), None) or best_opt(g)


# ---------- иконки ----------
IC = {
    'search': '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    'cart': '<path d="M3 4h2l2.2 10.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L20.5 8H6.2"/><circle cx="10" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
    'plus': '<path d="M12 5v14M5 12h14"/>',
    'check': '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    'close': '<path d="M6 6l12 12M18 6 6 18"/>',
    'remote': '<path d="M5 12.5a10 10 0 0 1 14 0M8 15.5a5.5 5.5 0 0 1 8 0"/><circle cx="12" cy="19" r="1.2"/><path d="M2 9.5a14.5 14.5 0 0 1 20 0"/>',
    'shield': '<path d="M12 3 5 6v5.5c0 4.3 3 8 7 9.5 4-1.5 7-5.2 7-9.5V6z"/><path d="m9 12 2.2 2.2L15.5 10"/>',
    'chat': '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z"/>',
    'pad': '<path d="M7.5 7h9a5 5 0 0 1 4.9 6l-.8 3.9a2.2 2.2 0 0 1-3.8 1L15 15.8H9l-1.8 2.1a2.2 2.2 0 0 1-3.8-1L2.6 13a5 5 0 0 1 4.9-6z"/><path d="M8 10v3M6.5 11.5h3"/><circle cx="15.5" cy="11" r=".6"/><circle cx="17.5" cy="12.5" r=".6"/>',
    'play': '<circle cx="12" cy="12" r="9"/><path d="m10 8.8 5 3.2-5 3.2z"/>',
    'tg': '<path d="M21 4 3 11l6.5 2.2L18 7l-6.5 7.8L17 20z"/>',
    'phone': '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    'crown': '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z"/><path d="M5 21h14"/>',
    'arrow': '<path d="M5 12h14M13 6l6 6-6 6"/>',
    'gift': '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5V20h14v-7.5M12 8.5V20M12 8.5c-1.5-3.5-6-4-6-1.2 0 1.2 1.6 1.2 6 1.2zm0 0c1.5-3.5 6-4 6-1.2 0 1.2-1.6 1.2-6 1.2z"/>',
    'sale': '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.4 1.4 0 0 1 0 2l-7.1 7.1a1.4 1.4 0 0 1-2 0z"/><circle cx="8.5" cy="8.5" r="1.6"/>',
    'grid': '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
}


def icon(name, cls=''):
    return f'<svg viewBox="0 0 24 24" aria-hidden="true"{f" class={cls!r}" if cls else ""}>{IC[name]}</svg>'


# ---------- разметка ----------
NAV = [('catalog', '/#katalog', 'Каталог'), ('promos', '/promos/', 'Акции'), ('subs', '/subscriptions/', 'Подписки'), ('rent', '/rent/', 'Аренда PS5'), ('install', '/install/', 'Установка'), ('reviews', '/reviews/', 'Отзывы'), ('prime', '/prime/', 'Консоли и аксессуары'), ('about', '/about/', 'О нас')]


RENT_ACTIVE = json.load(open(os.path.join(ROOT, 'data', 'services.json'), encoding='utf-8'))['rent'].get('active', True)  # выключатель аренды PS5: data/services.json -> rent.active
PROMO_ACTIVE = any(p['active'] for p in load_promos())  # нет действующих акций — ссылку «Акции» в меню не показываем


# Telegram-мини-приложение: признак «открыто из Telegram» (initData лежит только в адресе первой страницы, дальше берём из sessionStorage).
# Обычным посетителям ничего не грузится: скрипт telegram-web-app.js подключается только если initData есть.
TG_BOOT = ("<script>(function(){try{var h=location.hash,k='ps.tg',d=null,s=sessionStorage;"
           "if(h.indexOf('tgWebAppData=')>-1){d=new URLSearchParams(h.slice(1)).get('tgWebAppData');"
           "if(d&&/(^|&)hash=[0-9a-f]{64}(&|$)/.test(d)&&/(^|&)auth_date=\\d+/.test(d))s.setItem(k,d);else d=null}else d=s.getItem(k);"
           "if(!d)return;window.PS_TG=d;document.documentElement.className+=' in-tg';"
           "var u=JSON.parse(new URLSearchParams(d).get('user')||'{}'),c=String(u.language_code||'').slice(0,2);"
           "if(!localStorage.getItem('ps.lang2')&&(c==='ru'||c==='uz'))localStorage.setItem('ps.lang2',JSON.stringify(c));"
           "var e=document.createElement('script');e.src='https://telegram.org/js/telegram-web-app.js';"
           "e.onload=function(){document.dispatchEvent(new Event('ps-tg'))};document.head.appendChild(e)}catch(x){}})()</script>")


def layout(*, title, desc, body, path, page='', og_image=None, og_type='website', extra_head='', lcp=None):
    og = og_image or f'{SITE_URL}/static/img/og-default.jpg'
    nav = ''.join(f'<a href="{href}"{" aria-current=\"page\"" if key == page else ""}{" class=\"nav-prime\"" if key == "prime" else " class=\"nav-sale\"" if key == "promos" else ""}>{icon("crown") if key == "prime" else icon("sale") if key == "promos" else ""}{label}</a>' for key, href, label in NAV if (key != 'promos' or PROMO_ACTIVE or page == 'promos') and (key != 'rent' or RENT_ACTIVE))
    return f'''<!doctype html>
<html lang="ru" translate="no">
<head>
<meta charset="utf-8">
<meta name="google" content="notranslate">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
{TG_BOOT}
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{SITE_URL}{path}">
<link rel="alternate" hreflang="uz" href="{SITE_URL}{path}">
<link rel="alternate" hreflang="ru" href="{SITE_URL}/ru{path}">
<link rel="alternate" hreflang="x-default" href="{SITE_URL}{path}">
<script>try{{var l=JSON.parse(localStorage.getItem('ps.lang2')),r=location.pathname.indexOf('/ru/')===0;if(l==='ru'&&!r)location.replace('/ru'+location.pathname+location.search);else if(l==='uz'&&r)location.replace(location.pathname.slice(3)+location.search)}}catch(e){{}}</script>
<meta name="theme-color" content="#07061a">
<meta property="og:type" content="{og_type}">
<meta property="og:site_name" content="PS SHOP">
<meta property="og:locale" content="ru_RU">
<meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}">
<meta property="og:url" content="{SITE_URL}{path}">
<meta property="og:image" content="{og}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/static/img/favicon-32.png" type="image/png" sizes="32x32">
<link rel="icon" href="/static/img/favicon-120.png" type="image/png" sizes="120x120">
<link rel="icon" href="/static/img/icon-192.png" type="image/png" sizes="192x192">
<link rel="manifest" href="/static/manifest.json">
<link rel="apple-touch-icon" href="/static/img/apple-touch-icon.png">
<link rel="preload" as="font" type="font/woff2" href="/static/fonts/manrope-latin.woff2" crossorigin>
<link rel="preload" as="font" type="font/woff2" href="/static/fonts/unbounded-latin.woff2" crossorigin>
<link rel="stylesheet" href="/static/fonts/fonts.css?v={VERSION}">
<link rel="stylesheet" href="/static/styles.css?v={VERSION}">
{f'<link rel="preload" as="image" href="{lcp}" fetchpriority="high">' if lcp else ''}
{extra_head}</head>
<body data-page="{page}">
<a class="sr" href="#main">К содержимому</a>
<header class="top">
  <div class="wrap top-in">
    <a class="brand" href="/" aria-label="PS SHOP — на главную"><img src="/static/img/mark-96.webp" width="40" height="40" alt=""><b>PS SHOP</b></a>
    <nav class="nav" aria-label="Разделы">{nav}</nav>
    <div class="top-tools">
      <form class="search" id="search" action="/catalog/" role="search">
        {icon('search')}<input id="search-q" name="q" type="search" placeholder="Найти игру" autocomplete="off" aria-label="Найти игру">
      </form>
      <a class="prime-pill" href="/prime/" aria-label="Консоли и аксессуары">{icon('crown')}<span>Консоли и аксессуары</span></a>
      <a class="icon-btn lang-btn" id="lang-btn" href="{path}" data-alt="{path}" hreflang="uz" aria-label="O‘zbekcha">UZ</a>
      <button class="icon-btn search-open" id="search-open" aria-label="Поиск" aria-expanded="false">{icon('search')}</button>
      <button class="icon-btn" id="cart-open" aria-label="Корзина">{icon('cart')}<span class="cart-count" id="cart-count" hidden>0</span></button>
    </div>
  </div>
</header>
<main id="main">
{body}
</main>
{footer()}
{cart_drawer()}
{prime_mgr_fab() if page == 'prime' else ''}{chat_widget()}
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script>window.PS={{base:{json.dumps(BASE)},api:{json.dumps(ORDER_API.rstrip('/'))},manager:{json.dumps(CONTACTS["manager"])},bot:"https://t.me/psshop_zayavki_bot",rent:{json.dumps(RENT_ACTIVE)}}};</script>
<script src="/static/app.js?v={VERSION}" defer></script>
</body>
</html>
'''


def footer():
    c = CONTACTS
    return f'''<footer class="foot">
  <div class="wrap foot-in">
    <div>
      <a class="brand" href="/"><img src="/static/img/mark-96.webp" width="40" height="40" alt="" loading="lazy"><b>PS SHOP</b></a>
      <p>Цифровые игры и подписки для PlayStation 4 и PlayStation 5 в Ташкенте. Работаем более 3 лет. На связи 24/7.</p>
    </div>
    <div>
      <h3>Магазин</h3>
      <ul>
        <li><a href="/catalog/">Каталог игр</a></li>
        <li><a href="/subscriptions/">Подписки PS Plus и EA Play</a></li>
{'        <li><a href="/rent/">Аренда PS5</a></li>' + chr(10) if RENT_ACTIVE else ''}        <li><a href="/prime/">Консоли и аксессуары</a></li>
        <li><a href="/install/">Как происходит установка</a></li>
        <li><a href="/reviews/">Отзывы</a></li>
        <li><a href="/about/">О нас</a></li>
      </ul>
    </div>
    <div>
      <h3>Связь</h3>
      <ul>
        <li><a href="{c['manager']}" target="_blank" rel="noopener">По всем вопросам</a></li>
        <li><a href="{c['channel_site']}" target="_blank" rel="noopener">Telegram-канал</a></li>
        <li><a href="{c['reviews']}" target="_blank" rel="noopener">Отзывы</a></li>
        <li><a href="{c['community']}" target="_blank" rel="noopener">Сообщество игроков</a></li>
        <li><a href="{c['instagram']}" target="_blank" rel="noopener">Instagram</a></li>
        <li><a href="{c['olx']}" target="_blank" rel="noopener">OLX</a></li>
      </ul>
    </div>
  </div>
  <div class="wrap foot-note">PS SHOP — независимый магазин. PlayStation, PS4 и PS5 — товарные знаки их владельцев. <a href="/privacy/">Персональные данные и cookie</a></div>
</footer>'''


def prime_mgr_fab():
    """Жёлтая кнопка «Связаться с менеджером» над «Помощником» на страницах Prime: меню Telegram / Позвонить (app.js #mgr-fab)."""
    pr = load_prime()
    m = pr['manager']
    tg = prime_tg(pr, 'Здравствуйте! Хочу купить приставку или аксессуар из PS Shop Prime.')
    return f'''<div class="mgr" id="mgr">
  <div class="mgr-menu glass" id="mgr-menu" hidden>
    <a href="{tg}" target="_blank" rel="noopener" data-track="prime_mgr_tg">{icon('tg')}Telegram</a>
    <a href="tel:{m['phone']}" data-track="prime_mgr_call">{icon('phone')}Позвонить</a>
  </div>
  <button type="button" class="mgr-fab" id="mgr-fab" aria-expanded="false" aria-controls="mgr-menu">{icon('chat')}<span class="mgr-long">Связаться с менеджером</span><span class="mgr-short">Менеджер</span></button>
</div>
'''


def chat_widget():
    return f'''<button class="chat-fab" id="chat-fab" aria-label="Открыть чат-помощник" aria-expanded="false">{icon('chat')}<span>Помощник</span></button>
<section class="chat" id="chat" aria-label="Чат-помощник PS SHOP" hidden>
  <header class="chat-head">
    <img src="/static/img/mark-96.webp" width="36" height="36" alt="">
    <div><b>Помощник PS SHOP</b><span><i></i>На связи 24/7</span></div>
    <button class="icon-btn" id="chat-close" aria-label="Закрыть чат">{icon('close')}</button>
  </header>
  <div class="chat-log" id="chat-log" aria-live="polite"></div>
  <div class="chat-chips" id="chat-chips"></div>
  <form class="chat-form" id="chat-form">
    <label class="sr" for="chat-input">Сообщение</label>
    <input id="chat-input" autocomplete="off" placeholder="Название игры или вопрос">
    <button class="btn btn-main chat-send" aria-label="Отправить">{icon('arrow')}</button>
  </form>
</section>'''


def cart_drawer():
    return f'''<div class="scrim" id="scrim" hidden></div>
<aside class="drawer" id="cart" aria-label="Корзина" aria-hidden="true" inert>
  <div class="drawer-head"><h2>Корзина</h2><button class="icon-btn" data-close-cart aria-label="Закрыть">{icon('close')}</button></div>
  <div class="drawer-body" id="cart-body"></div>
</aside>'''


def price_html(g, from_=True):
    frm = '<span class="from">от</span>' if from_ and len(g['opts']) > 1 and len({o['price'] for o in g['opts']}) > 1 else ''
    o = best_opt(g)
    old = f'<s>{money(o["old"])}</s>' if o.get('old') else ''
    return f'<div class="price{" is-sale" if old else ""}">{frm}{old}{money(g["min"])}<small>сум</small></div>'


def tags(g, limit=2):
    t = []
    if g['pre']:
        t.append('<span class="tag tag-pre">Предзаказ</span>')
    if g.get('hit'):
        t.append('<span class="tag tag-hit">Хит</span>')
    if g['new'] and not g['pre']:
        t.append('<span class="tag tag-new">Новинка</span>')
    if g.get('promo_until'):
        t.insert(0, '<span class="tag tag-sale">Акция</span>')
    return ''.join(t[:limit])


def card(g, lazy=True):
    o = default_opt(g)
    return f'''<article class="card">
  <div class="card-media">
    <a class="card-img" href="/game/{g['id']}/"><img src="/static/covers/sm/{g['id']}.webp" alt="{E(g['title'])}" width="300" height="400"{' loading="lazy"' if lazy else ''} decoding="async"></a>
    <div class="card-tags">{tags(g)}</div>{plus_badge(g)}
    <button class="card-add" data-add="{g['id']}" data-opt="{E(o['key'])}" aria-label="В корзину: {E(g['title'])}">{icon('plus')}</button>
  </div>
  <div class="card-body">
    <span class="card-meta">{' / '.join(g['plats'])}</span>
    <a class="card-title" href="/game/{g['id']}/">{E(g['title'])}</a>
    {price_html(g)}
  </div>
</article>'''


def shelf(title, items, href=None, eager=0):
    if not items:
        return ''
    more = f'<a href="{href}">Смотреть все</a>' if href else ''
    items = items[:20]  # на главной полка до 20 игр, остальные — «Смотреть все» (быстрее грузится)
    cards = ''.join(card(g, lazy=i >= eager) for i, g in enumerate(items))
    return f'''<section class="sec wrap"><div class="sec-head"><h2>{title}</h2>{more}</div><div class="shelf">{cards}</div></section>'''


GAMEPAD_SVG = '''<svg viewBox="0 0 320 200" class="pad-svg" role="presentation">
<defs>
  <linearGradient id="pg-body" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d06bff"/><stop offset=".5" stop-color="#6a55ff"/><stop offset="1" stop-color="#2bc8ff"/></linearGradient>
  <linearGradient id="pg-shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity=".06"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="pg-pad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a1f6e"/><stop offset="1" stop-color="#121040"/></linearGradient>
  <radialGradient id="pg-stick" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#3a3190"/><stop offset="1" stop-color="#0d0b2c"/></radialGradient>
</defs>
<path d="M60 40C80 22 120 26 160 26S240 22 260 40C282 58 300 110 306 150C312 186 290 198 268 184C250 172 236 148 222 136H98C84 148 70 172 52 184C30 198 8 186 14 150C20 110 38 58 60 40Z" fill="url(#pg-body)"/>
<path d="M60 40C80 22 120 26 160 26S240 22 260 40C282 58 300 110 306 150C312 186 290 198 268 184C250 172 236 148 222 136H98C84 148 70 172 52 184C30 198 8 186 14 150C20 110 38 58 60 40Z" fill="url(#pg-shine)" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/>
<rect x="116" y="34" width="88" height="54" rx="12" fill="url(#pg-pad)" stroke="#9fe6ff" stroke-opacity=".55" stroke-width="1.5"/>
<path d="M124 36h72" stroke="#7ee0ff" stroke-width="3" stroke-linecap="round" opacity=".9"/>
<g fill="#120f3a" opacity=".85"><rect x="70" y="72" width="26" height="10" rx="3"/><rect x="78" y="64" width="10" height="26" rx="3"/></g>
<g fill="#120f3a" opacity=".85"><circle cx="242" cy="62" r="7"/><circle cx="242" cy="94" r="7"/><circle cx="226" cy="78" r="7"/><circle cx="258" cy="78" r="7"/></g>
<g><circle cx="124" cy="114" r="18" fill="url(#pg-stick)"/><circle cx="124" cy="114" r="11" fill="none" stroke="#9fe6ff" stroke-opacity=".5"/>
<circle cx="196" cy="114" r="18" fill="url(#pg-stick)"/><circle cx="196" cy="114" r="11" fill="none" stroke="#9fe6ff" stroke-opacity=".5"/></g>
<circle cx="160" cy="112" r="4" fill="#9fe6ff" opacity=".8"/>
</svg>'''


MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря']


def load_reviews():
    path = os.path.join(ROOT, 'data', 'reviews.json')
    return json.load(open(path, encoding='utf-8')) if os.path.exists(path) else []


def review_card(r, clamp=True, lang='ru'):
    d = parse_date(r['date'])
    when = d.strftime('%d.%m.%Y') if d else ''
    uz = lang == 'uz'
    text = E(r.get('text_uz') if uz and r.get('text_uz') else r['text']).replace('\n', '<br>')
    tag = r.get('tag_uz') if uz and r.get('tag_uz') else r['tag']
    label = 'Telegram’dagi sharh' if uz else 'Отзыв в Telegram'
    return f'''<article class="rev glass" data-rid="{r['id']}">
  <p class="rev-text{' is-clamp' if clamp else ''}">{text}</p>
  <footer><span class="rev-ava">{E(r['name'][:1].upper())}</span><span><b>{E(r['name'])}</b><small>{E(tag)} · {when}</small></span>
  <a class="rev-src" href="{CONTACTS['reviews']}/{r['id']}" target="_blank" rel="noopener" aria-label="{label}">{icon('tg')}</a></footer>
</article>'''


def reviews_block(reviews):
    if not reviews:
        return ''
    return f'''<section class="sec wrap"><div class="sec-head"><h2>Отзывы</h2><a href="/reviews/">Все отзывы</a></div>
<div class="shelf revs">{''.join(review_card(r) for r in reviews[:6])}</div></section>'''


def page_reviews(reviews):
    body = f'''<div class="wrap">
  <div class="page-head lg"><h1>Отзывы</h1><p>Что пишут наши клиенты. Ещё сотни отзывов — в нашей группе в Telegram.</p></div>
  <div class="rev-grid">{''.join(review_card(r, clamp=False) for r in reviews)}</div>
  <div class="rent-cta"><a class="btn btn-main" href="{CONTACTS['reviews']}" target="_blank" rel="noopener">{icon('tg')}Все отзывы в Telegram</a></div>
</div>'''
    return layout(title='Отзывы клиентов — PS SHOP', path='/reviews/', page='reviews',
                  desc='Отзывы клиентов PS SHOP о покупке игр и подписок для PS4 и PS5 в Ташкенте.', body=body)


PLUS_ICON = '''<svg class="plus-ic" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="pl-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset=".55" stop-color="#ffc21a"/><stop offset="1" stop-color="#f29d00"/></linearGradient></defs><path d="M18 4h12v14h14v12H30v14H18V30H4V18h14z" fill="url(#pl-g)"/><path d="M18 4h12v14h14v4H18z" fill="#fff" opacity=".28"/></svg>'''


EXTRA_SERVICES = [
    ('Чистка консоли', 'Почистим вашу PS4 или PS5. Стоимость и сроки подскажем в Telegram.',
     'Здравствуйте! Хочу почистить консоль.'),
    ('Аксессуары', 'Поможем подобрать аксессуары для PlayStation. Наличие и цены — в Telegram.',
     'Здравствуйте! Интересуют аксессуары для PlayStation.'),
]


def extra_services_block():
    cards = ''.join(f'''<article class="xs glass"><h3>{E(t)}</h3><p>{E(d)}</p>
  <a class="btn btn-sm" href="{CONTACTS['manager']}?text={urllib.parse.quote(q)}" target="_blank" rel="noopener">{icon('tg')}Узнать цену</a></article>'''
                    for t, d, q in EXTRA_SERVICES)
    return f'''<section class="sec wrap"><div class="sec-head"><h2>Доп. услуги</h2></div><div class="xs-grid">{cards}</div></section>'''


def page_konkurs():
    # Новогодний конкурс: своя страница только на русском (правила Наиля), без перевода и переключения языка
    cfg = json.dumps({'base': BASE, 'api': ORDER_API.rstrip('/')})
    prizes = [('DualSense фиолетовый', 'главный приз. Доставка по Ташкенту бесплатно, в регионы за счёт победителя'),
              ('GTA 6 Ultimate', 'выдаём пользователя с игрой'),
              ('PS Plus Deluxe', 'подписка на 1 месяц'),
              ('Игра Mafia 2', 'выдаём пользователя с игрой'),
              ('Ваучер 50%', 'на одну игру, до 300 000 сум, действует месяц')]
    prize_html = ''.join(f'<li{" class=\"main\"" if not i else ""}><b>{i + 1}</b><div><h3>{E(t)}</h3><p>{E(d)}</p></div></li>' for i, (t, d) in enumerate(prizes))
    rules = [('Даты', ['Старт 31 декабря в 12:00. Время везде по Ташкенту.', 'Участие и приглашения принимаем до 5 января, 20:50.', 'Колесо 5 января в 21:00. Призы выдаём до 8 января.']),
             ('Условия', ['Подписаться на канал @psshopgo.', 'Войти на этой странице через Telegram и получить номер участника.', 'Подписаться на Instagram @psshop.uz (PS SHOP и PS SHOP Prime в одном профиле) и написать здесь свой ник.', 'Вступить в группу @psshopprime и пригласить в неё минимум 10 человек по личной ссылке.']),
             ('Кто участвует', ['Не участвуют команда PS SHOP, админы, близкие и партнёры.', 'Условия Instagram проверяем у победителей.']),
             ('Кого считаем приглашённым', ['Не бот, раньше в группе не был и остался в ней до колеса.', 'Считаются вступившие по вашей личной ссылке и те, кого вы добавили сами.', 'Подозрительные вступления проверяем вручную.']),
             ('Победители', ['Победителей пять. Если условия выполнят меньше пяти человек, свободные призы получат подписчики канала, пригласившие больше всех (хотя бы одного друга). При равенстве выше тот, кто зарегистрировался раньше.', 'Если победитель не отвечает 48 часов или нарушил условия, приз получает запасной. Запасных колесо выбирает сразу.', 'Если выигранная игра у вас уже куплена, обменяем её на другую такой же цены или дешевле.', 'Остальные призы не меняем, деньгами не выдаём.', 'Всем остальным участникам скидка 10% на одну игру, действует до 12 января.']),
             ('Согласие', ['Участвуя, вы соглашаетесь, что на странице конкурса и в посте о победителях будут видны ваше имя и аватарка из Telegram и номер участника. Телефон и @username не показываем.'])]
    rules_html = ''.join(f'<h3>{E(h)}</h3><ul>' + ''.join(f'<li>{E(x)}</li>' for x in xs) + '</ul>' for h, xs in rules)
    title = 'Новогодний конкурс PS SHOP: DualSense, GTA 6 и ещё 3 приза'
    desc = 'Пять призов от PS SHOP. Колесо фортуны 5 января в 21:00 по Ташкенту.'
    return f'''<!doctype html>
<html lang="ru" translate="no">
<head>
<meta charset="utf-8">
<meta name="google" content="notranslate">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
{TG_BOOT}
<title>{E(title)}</title>
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{SITE_URL}/konkurs/">
<meta name="theme-color" content="#07061a">
<meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}">
<meta property="og:url" content="{SITE_URL}/konkurs/">
<meta property="og:image" content="{SITE_URL}/static/img/og-default.jpg">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="stylesheet" href="/static/fonts/fonts.css?v={VERSION}">
<link rel="stylesheet" href="/static/konkurs.css?v={VERSION}">
</head>
<body>
<header class="k-top"><a href="/"><img src="/static/img/mark-96.webp" width="36" height="36" alt=""><b>PS SHOP</b></a><a href="#rules">Правила</a></header>
<main>
<section class="hero">
  <p class="eyebrow">Новый год 2027</p>
  <h1>Разыгрываем <span>5 призов</span></h1>
  <p class="lead">Главный приз: фиолетовый DualSense. Колесо крутится 5 января в 21:00 по Ташкенту.</p>
  <div class="count" id="count" hidden><p id="count-label"></p><div id="count-digits"></div></div>
</section>
<section id="show" hidden aria-live="polite"></section>
<section id="me" class="card"><p class="muted">Загружаем…</p></section>
<section id="wheel-box" class="card">
  <h2>Колесо фортуны</h2>
  <p class="muted" id="wheel-note"></p>
  <div class="wheel"><canvas id="wheel" width="800" height="800" aria-label="Колесо с участниками"></canvas><i class="pin"></i></div>
  <div id="winners"></div>
  <details id="fair" hidden><summary>Проверить честность</summary><div id="fair-body"></div></details>
</section>
<section class="card"><h2>Призы</h2><ol class="prizes">{prize_html}</ol></section>
<section class="card"><h2>Как мы не можем подкрутить</h2>
  <p>5 января в 20:50 список участников фиксируется, и на этой странице появляется его отпечаток (SHA-256). Случайное число берётся из открытого источника drand уже после этого, в 21:00. Его не знает никто заранее, и мы тоже. Победителей можно пересчитать самому: кнопка «Проверить честность» под колесом.</p>
</section>
<section class="card rules" id="rules"><h2>Правила</h2>{rules_html}</section>
</main>
<footer><a href="/">psshop.uz</a> · <a href="/ru/privacy/">Персональные данные</a></footer>
<script>window.NG={cfg};</script>
<script src="/static/konkurs.js?v={VERSION}" defer></script>
</body>
</html>
'''


def page_privacy():
    paras = [p for p in i18n_uz.PRIVACY]
    body = '<div class="wrap about"><div class="page-head lg"><h1>Персональные данные и cookie</h1></div><div class="about-text glass">' + ''.join(f'<h2>{E(h)}</h2><p>{E(t)}</p>' for h, t in paras) + '</div></div>'
    return layout(title='Персональные данные и cookie | PS SHOP', desc='Какие данные сохраняет psshop.uz и зачем.', body=body, path='/privacy/', page='privacy')


def page_admin():
    ver = dt.datetime.now().strftime('%Y%m%d%H%M')
    cfg = json.dumps({'base': BASE, 'api': ORDER_API.rstrip('/')})
    return ('<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="robots" content="noindex, nofollow"><title>PS SHOP — админка</title>'
            f'<link rel="icon" href="{BASE}/favicon.ico"><link rel="stylesheet" href="{BASE}/static/admin.css?v={ver}"></head>'
            f'<body class="guest"><div id="app"></div><script>window.PS={cfg}</script><script src="{BASE}/static/admin.js?v={ver}"></script></body></html>')


def page_about():
    body = f'''<div class="wrap about">
  <div class="page-head lg"><h1>О нас</h1></div>
  <div class="about-text glass">
    <p>Привет! Мы — PS SHOP, и мы такое же сообщество игроков, как и вы. Всё началось с простой мысли: в Ташкенте купить игру для PlayStation должно быть так же легко, как включить консоль. Без поездок по городу, переплат и сомнений, заработает ли.</p>
    <p>Мы работаем уже более 3 лет. За это время через нас прошли сотни игр и подписок, и за каждой стоит конкретный человек: кто-то собирал друзей на вечер FC, кто-то покупал первую игру ребёнку, кто-то наконец добрался до игры, о которой давно мечтал. Для нас нет «маленьких» заказов — мы ценим каждого клиента и помним, что вы выбрали нас.</p>
    <p>Мы на связи 24/7 и не пропадаем после оплаты: поможем с установкой, подскажем, решим любой вопрос. А если у вас есть идея, как сделать PS SHOP лучше, — пишите, мы всегда открыты к предложениям.</p>
    <p>Спасибо, что вы с нами. Увидимся в игре!</p>
  </div>
  <section class="sec team"><div class="sec-head"><h2>Наша команда</h2></div><div class="team-grid">{''.join(
        f'<article class="team-card glass"><span class="team-ava">{n[:1]}</span><b>{n}</b><small>{r}</small></article>'
        for n, r in (('Наиль', 'Основатель'), ('Руслан', 'Направление Prime'), ('Макс', 'Техподдержка')))}</div></section>
  <div class="rent-cta"><a class="btn btn-main" href="{CONTACTS['manager']}" target="_blank" rel="noopener">{icon('tg')}Написать нам</a>
    <a class="link-quiet" href="{CONTACTS['community']}" target="_blank" rel="noopener">Сообщество игроков в Telegram</a></div>
</div>'''
    return layout(title='О нас — PS SHOP', path='/about/', page='about',
                  desc='PS SHOP — сообщество игроков из Ташкента. Цифровые игры и подписки для PS4 и PS5, работаем более 3 лет.', body=body)


def promo_showcase(p, by_id, sv):
    """Большая акция с разделами (promos_manual.json, "page"): на разделы #novinki, #top20, #podpiski ведут кнопки под постом канала."""
    until = p['until_d'].strftime('%d.%m')

    def grid(sec):
        out = ''
        for i, it in enumerate(x for x in p['items'] if x['sec'] == sec):
            g = by_id.get(it['id'])
            off = max((round((1 - o['price'] / o['old']) * 100) for o in g['opts'] if o.get('old')), default=0) if g else 0
            if off:
                out += f'<div class="ny-item">{card(g, lazy=not (sec == "new" and i < 4))}<span class="ny-off">−{off}%</span></div>'
        return out
    subs = ''
    for s in sv['psplus'] + [sv['eaplay']]:
        for m, old in s.get('old', {}).items():
            plus = s['id'].startswith('ps-plus')
            subs += f'''<article class="ny-sub glass"><span class="sub-kind">{'PS Plus' if plus else 'EA'}</span><h3>{E(s['name'])}</h3><p>{months(m)}</p>
  <div class="ny-price"><s>{money(old)}</s><b class="grad-text">{money(s['prices'][m])}</b><small>сум</small></div>
  <button class="btn btn-main" data-add="{s['id']}" data-opt="{months(m)}" data-label="В корзину">В корзину</button></article>'''
    secs = [('novinki', 'Новинки 2026', 'с шикарной скидкой', 'до −15%', f'<div class="ny-grid">{grid("new")}</div>'),
            ('top20', 'Топ 20 игр', 'на супер скидке', 'до −20%', f'<div class="ny-grid">{grid("top")}</div>'),
            ('podpiski', 'Подписки', 'PS Plus и EA Play на 12 месяцев', 'до −20%', f'<div class="ny-subs">{subs}</div>')]
    nav = ''.join(f'<a href="#{a}"><b>{t}</b><span>{o}</span></a>' for a, t, _, o, _ in secs)
    flakes = ''.join(f'<i style="left:{(k * 37) % 100}%;--d:{7 + k % 6}s;--w:-{(k * 1.7) % 11:.1f}s;--s:{3 + k % 4}px"></i>' for k in range(22))
    body = ''.join(f'''<section class="ny-sec" id="{a}"><header><h2>{t}</h2><p>{s}</p><span class="ny-pill">{o}</span></header>{c}</section>''' for a, t, s, o, c in secs)
    art = ''.join(f'<img src="/static/covers/{x["id"]}.webp" alt="" width="300" height="400">' for x in p['items'][:3] if x['id'] in by_id)
    link = f'<a class="link-quiet" href="{CONTACTS["channel"]}/{p["post"]}" target="_blank" rel="noopener">{icon("tg")}Пост в канале</a>' if p.get('post') else ''
    return f'''<section class="ny-hero"><div class="ny-snow" aria-hidden="true">{flakes}</div><span class="tag tag-sale">Действует до {until}</span>
  <h1>Новогодние <span class="grad-text">скидки</span></h1><p>Новинки, топовые игры и подписки по праздничным ценам.</p>{link}<div class="ny-art" aria-hidden="true">{art}</div></section>
<nav class="ny-nav" aria-label="Разделы акции">{nav}</nav>{body}<script>(function(){{var e=/^#(novinki|top20|podpiski)$/.test(location.hash)&&document.getElementById(location.hash.slice(1)),stop=0;if(!e)return;function go(){{if(!stop)e.scrollIntoView({{behavior:'instant',block:'start'}})}}['wheel','touchstart','keydown','pointerdown'].forEach(function(n){{addEventListener(n,function(){{stop=1}},{{passive:true,once:true}})}});go();addEventListener('load',go);setTimeout(go,400);setTimeout(go,1200)}})()</script>'''


def page_promos(games, sv):
    by_id = {g['id']: g for g in games}
    blocks = big = ''
    for p in load_promos()[:8]:
        if p['active'] and p.get('page') and not big:
            big = promo_showcase(p, by_id, sv)
            continue
        status = (f'<span class="tag tag-sale">Действует до {p["until_d"].strftime("%d.%m")}</span>' if p['active']
                  else '<span class="tag">Акция завершилась</span>')
        rows = ''
        for it in p['items']:
            g = by_id.get(it['id'])
            if not g:
                continue
            now = '' if p['active'] else f'<span class="muted">сейчас {money(g["min"])} сум</span>'
            rows += f'''<a class="pr-row" href="/game/{g['id']}/"><img src="/static/covers/sm/{g['id']}.webp" alt="" width="44" height="58" loading="lazy">
  <b>{E(g['title'])}</b><span class="pr-prices{'' if p['active'] else ' is-over'}"><s>{money(it['old'])}</s> {money(it['new'])} сум</span>{now}</a>'''
        if not rows:
            continue
        blocks += f'''<section class="promo-post glass{' is-over' if not p['active'] else ''}">
  <header><div><h2>{E(p['title'])}</h2><span class="muted">{dt.date.fromisoformat(p['date']).strftime('%d.%m.%Y')}</span></div>{status}</header>
  <div class="pr-list">{rows}</div>
  <a class="link-quiet" href="{CONTACTS['channel']}/{p['post']}" target="_blank" rel="noopener">{icon('tg')}Пост в канале</a>
</section>'''
    if not blocks and not big:
        blocks = '<div class="empty glass"><h3>Сейчас акций нет</h3><p>Следите за каналом: скидки появляются там первыми.</p></div>'
    body = f'''<div class="wrap">
  {big}<div class="page-head lg">{'<h2>Другие акции</h2>' if big else '<h1>Акции</h1>'}<p>Скидки из нашего Telegram-канала. Когда акция заканчивается, снова действует обычная цена.</p></div>
  <div class="promo-posts">{blocks}</div>
</div>'''
    return layout(title='Акции и скидки на игры PS4 и PS5 — PS SHOP', path='/promos/', page='promos',
                  desc='Скидки и акции на игры для PlayStation 4 и 5 в PS SHOP.', body=body)


# ---------- страницы ----------
def key_games(games):
    """Три обложки в шапке каталога."""
    return ([g for g in games if g['id'] == 'grand-theft-auto-vi'] + [g for g in games if g.get('hit') and g['id'] != 'grand-theft-auto-vi'])[:3]


def home_catalog(games):
    """Общий каталог внизу главной (Наиль 02.01, голосом): кнопка «Каталог» ведёт сюда."""
    return f'''<section class="sec wrap" id="katalog"><div class="page-head cat-hero"><div><h2>Каталог игр</h2><p>Все игры из нашего канала с актуальными ценами для PS4 и PS5.</p></div>
  <div class="cat-fan" aria-hidden="true">{''.join(f'<img src="/static/covers/sm/{g["id"]}.webp" alt="" width="150" height="200" loading="lazy">' for g in key_games(games))}</div></div>
{deal2_strip('#katalog-list')}
<div class="grid" id="katalog-list">{''.join(card(g) for g in games[:30])}</div>
<div class="kat-more"><a class="btn btn-main" href="/catalog/"><span>Весь каталог</span>&nbsp;· {len(games)}</a></div></section>'''


def page_home(games):
    rent_day = next(x['price'] for x in load_services()['rent']['rental'] if x['days'] == 1)
    gta = next((g for g in games if g['id'] == 'grand-theft-auto-vi'), None)
    hits = [g for g in games if g.get('hit') and not g['pre']]
    pre = [g for g in games if g['pre']]
    new = sorted([g for g in games if g['new']], key=lambda g: g['rel'], reverse=True)
    coop = [g for g in games if g['coop'] and (g.get('hit') or g['new'])] or [g for g in games if g['coop']]
    cheap = sorted([g for g in games if g['min'] <= 200000], key=lambda g: g['min'])
    vr = [g for g in games if g['vr']]
    hero = ''
    # на главной показываем Ultimate-издание GTA VI (если его нет, самое дорогое)
    ult = max(gta.get('editions') or [{'name': 'Standard', 'price': gta['min']}], key=lambda e: (e['name'].lower() == 'ultimate', e['price'])) if gta else None
    if gta:
        o = best_opt(gta)
        ult = {**ult, 'price': next((x['price'] for x in gta['opts'] if x['key'] == ult['name']), ult['price'])}  # с учётом действующей акции
        hero_top = ('        <div class="hero-tags"><span class="tag tag-pre">Предзаказ</span><span class="tag">PS5</span><span class="tag">Выход 19 ноября</span></div>\n        <h2>GTA VI</h2>\n        <p class="hero-sub">Джейсон, Люсия и Вайс-Сити. Оформите заранее, и в день релиза игра уже будет на вашей консоли.</p>\n        <div class="timer" id="timer" data-to="{GTA_RELEASE}" role="timer" aria-label="До выхода GTA 6">\n          <div class="timer-cell glass"><b data-u="d">--</b><span>дней</span></div>\n          <div class="timer-cell glass"><b data-u="h">--</b><span>часов</span></div>\n          <div class="timer-cell glass"><b data-u="m">--</b><span>минут</span></div>\n          <div class="timer-cell glass"><b data-u="s">--</b><span>секунд</span></div>\n        </div>\n        <p class="timer-done" id="timer-done" hidden>GTA 6 уже вышла</p>\n' if gta['pre'] else '        <div class="hero-tags"><span class="tag tag-hit">Уже вышла</span><span class="tag">PS5</span><span class="tag tag-sale">Количество ограничено</span></div>\n        <h2>GTA VI</h2>\n        <p class="hero-sub">Джейсон, Люсия и Вайс-Сити. GTA 6 уже вышла. Количество ограничено, успейте оформить.</p>\n').replace('{GTA_RELEASE}', GTA_RELEASE)
        hero_note = '        <p class="hero-note">Наши клиенты заходят в игру 18 ноября в 23:30.</p>\n' if gta['pre'] else ''
        hero = f'''<section class="wrap">
  <h1 class="home-h1">Игры для PS4 и PS5 в Ташкенте</h1>
  <div class="hero" id="gta">
    <div class="hero-bg" style="background-image:url('/static/covers/{gta['id']}.webp')"></div>
    <div class="hero-in">
      <div>
{hero_top}        <div class="hero-buy">
          <button class="btn btn-main" type="button" data-order="{gta['id']}" data-opt="{ult['name']}">Оформить</button>
          <div class="hero-price"><small>{ult['name']} Edition</small><span class="num">{money(ult['price'])}</span> <small style="display:inline">сум</small></div>
        </div>
{hero_note}      </div>
      <div class="hero-art">
        <a class="hero-cover" href="/game/{gta['id']}/"><img src="/static/covers/{gta['id']}.webp" alt="GTA VI" width="330" height="440" fetchpriority="high"></a>
        <div class="pad-hint" id="pad-hint" aria-hidden="true"><span>жмяк!</span>
          <svg viewBox="0 0 80 70"><path d="M8 8c22-4 44 6 52 24 4 9 4 18 1 26"/><path d="M50 50l11 10 9-13"/></svg></div>
        <button class="pad" id="pad" type="button" aria-label="Подбросить геймпад"><span class="pad-fly"><span class="pad-tilt">{GAMEPAD_SVG}</span></span></button>
      </div>
    </div>
  </div>
</section>'''
    # Главная 02.01.2027 по рисунку Наиля: баннер GTA 6, 4 раздела + Prime, отзывы, Акции / Хиты / Новинки, подписка.
    if gta:
        # действует скидка на Ultimate: на баннере старая цена зачёркнута, новая и срок (Наиль 02.01)
        uo = next((x for x in gta['opts'] if x['key'] == ult['name']), {})
        hx_sale, hx_price = '', f'<span class="num">{money(gta["min"])}</span> <small>сум</small>'
        if uo.get('old') and gta.get('promo_until'):
            end = gta['promo_until']
            hx_sale = f'      <p class="hx-sale"><b>Скидка −{money(uo["old"] - uo["price"])} сум</b> <span>на Ultimate до {end.day} {MONTHS[end.month - 1]}</span></p>\n'
            hx_price = f'<s>{money(uo["old"])}</s> <span class="num">{money(uo["price"])}</span> <small>сум</small>'
        hero = f'''<section class="wrap hx-wrap">
  <div class="hx" id="gta">
    <div class="hx-art">
      <picture class="hx-bg"><source media="(min-width:720px)" srcset="/static/img/home/gta6-2560.avif"><img src="/static/img/home/gta6-1200.avif" alt="" width="1600" height="900" fetchpriority="high"></picture>
      <picture class="hx-fg"><source media="(min-width:720px)" srcset="/static/img/home/gta6-cut-2560.avif"><img src="/static/img/home/gta6-cut-1200.avif" alt="" width="1600" height="900"></picture>
    </div>
    <div class="hx-in">
      <img class="hx-logo" src="/static/img/home/gta6-logo.webp" alt="GTA VI" width="200" height="155">
      <h1 class="hx-h">Установим любую игру на твой PlayStation</h1>
      <p class="hx-sub">GTA VI уже вышла. Подключим дистанционно, консоль никуда везти не нужно. Гарантия и поддержка 24/7.</p>
{hx_sale}      <div class="hx-buy">
        <button class="btn btn-main" type="button" data-order="{gta['id']}" data-opt="{ult['name']}">Оформить GTA VI</button>
        <a class="btn btn-ghost" href="/game/{gta['id']}/">{hx_price}</a>
      </div>
    </div>
  </div>
</section>'''
    pr = load_prime()
    by = {i['id']: i for i in pr['items']}
    ps5 = min(by[k]['from'] for k in ('ps5-slim-digital', 'ps5-slim-disc'))
    tiles = [('/#katalog', 'grid', 'Каталог игр', f'{len(games)} игр для PS4 и PS5'), ('/subscriptions/', 'plus', 'Подписки', 'PS Plus и EA Play'),
             ('/promos/' if PROMO_ACTIVE else '/catalog/', 'sale', 'Акции', 'Скидки на игры'), ('/konkurs/', 'gift', 'Конкурс', 'Розыгрыши призов')]
    hub = f'''<section class="wrap hub">
  <nav class="hub-links" aria-label="Разделы">{''.join(f'<a class="hub-tile glass hub-{i}" href="{h}">{'<em class="hub-off">%</em>' if i == "sale" else ""}<span class="hub-ic">{icon(i)}</span><b>{t}</b><small>{d}</small></a>' for h, i, t, d in tiles)}</nav>
  <a class="hub-prime" href="/prime/">
    <div class="hub-prime-txt"><span class="prime-kicker">{icon('crown')}PS SHOP PRIME</span>
      <h2>Игровые консоли и всё к ним</h2>
      <p>PS5 от ${ps5}, DualSense от ${by['dualsense']['from']}. Оригинал, доставка по Ташкенту бесплатно.</p>
      <span class="btn btn-gold">Смотреть</span></div>
    <img class="hub-pad" src="/static/prime/dualsense-white.webp?v={VERSION}" width="960" height="720" alt="DualSense" loading="lazy">
  </a>
</section>'''
    revs = load_reviews()
    rev_sec = f'''<section class="sec wrap"><div class="sec-head"><h2>Отзывы</h2><a href="/reviews/">Все отзывы</a></div>
<div class="shelf revs revs-wall">{''.join(review_card(r) for r in revs)}</div></section>''' if revs else ''
    fan = ''.join(f'<img src="/static/covers/sm/{g["id"]}.webp" width="300" height="400" alt="" loading="lazy" decoding="async">' for g in (hits + new)[:7])  # веер обложек вместо джойстика
    plus = f'''<section class="sec wrap">
  <a class="subx" href="/subscriptions/">
    <div class="subx-txt"><span class="subx-ic">{PLUS_ICON}</span>
      <h2>Подписки PS Plus</h2>
      <p>Сотни игр по подписке, онлайн с друзьями и облачные сохранения. Есть Extra, Deluxe и EA Play.</p>
      <div class="subx-price"><span class="num">269&nbsp;000</span> <small>сум / месяц</small></div>
      <span class="btn btn-main">Выбрать подписку</span></div>
    <div class="subx-art fan" aria-hidden="true">{fan}</div>
  </a>
</section>'''
    sale = [g for g in games if g.get('promo_until')]
    body = hero + hub + rev_sec + shelf('Акции', sale, '/promos/' if PROMO_ACTIVE else '/catalog/', eager=3) + shelf('Хиты', hits, '/catalog/?f=hit') \
        + shelf('Новинки', new, '/catalog/?f=new') + plus + shelf('Предзаказы', [g for g in pre if g['id'] != 'grand-theft-auto-vi'], '/catalog/?f=pre') \
        + home_catalog(games)
    # JSON-LD главной: только то, что уже есть на сайте (название, адрес, логотип, ссылки на Telegram, город Ташкент)
    ld = [{'@context': 'https://schema.org', '@type': 'Organization', 'name': 'PS SHOP', 'url': f'{SITE_URL}/', 'logo': f'{SITE_URL}/static/img/icon-512.png',
           'description': 'Цифровые игры и подписки для PS4 и PS5, аренда PS5 в Ташкенте' if RENT_ACTIVE else 'Цифровые игры и подписки для PS4 и PS5 в Ташкенте',
           'areaServed': {'@type': 'City', 'name': 'Ташкент'}, 'sameAs': [CONTACTS['channel'], CONTACTS['community'], CONTACTS['instagram']]},
          {'@context': 'https://schema.org', '@type': 'WebSite', 'name': 'PS SHOP', 'url': f'{SITE_URL}/', 'inLanguage': ['uz', 'ru']}]
    head = ''.join(f'<script type="application/ld+json">{json.dumps(x, ensure_ascii=False)}</script>\n' for x in ld)
    return layout(title='PS SHOP — игры для PS4 и PS5 в Ташкенте', path='/', page='home', lcp='/static/img/home/gta6-1200.avif' if gta else None,
                  desc=f'{len(games)} цифровых игр для PlayStation 4 и 5, {'подписки PS Plus и аренда PS5' if RENT_ACTIVE else 'подписки PS Plus и EA Play'}. Подключим дистанционно, гарантия, на связи 24/7.',
                  body=body, extra_head=head)


NG_END = '2027-01-05T21:30:00+05:00'


def konkurs_banner():
    """Баннер новогоднего конкурса на главной (Наиль 1.01, №258). После колеса пропадает сам: и при сборке, и в браузере."""
    if dt.datetime.now(TZ) >= dt.datetime.fromisoformat(NG_END):
        return ''
    return f'''<section class="wrap ng-wrap" id="ng-banner" aria-label="Новогодний конкурс">
  <div class="ng-banner">
    <div><p class="ng-eyebrow">Новый год 2027</p><h2>Сейчас идёт конкурс</h2><p class="ng-sub">Разыгрываем 5 призов: фиолетовый DualSense, GTA 6 Ultimate, PS Plus Deluxe и другие. Колесо 5 января в 21:00.</p></div>
    <a class="btn btn-main ng-btn" href="/konkurs/">Участвовать</a>
  </div>
</section>
<script>if(Date.now()>=Date.parse('{NG_END}'))document.getElementById('ng-banner').remove()</script>
'''


def deal2_strip(href='/catalog/'):
    """Строка «скидка от 2 игр» с кнопкой в каталог (Наиль, задача №225). Размер скидки считаем в переписке."""
    return f'''<div class="deal2"><span class="deal2-ic">{icon('pad')}</span><b class="deal2-tx">От 2 игр делаем скидку</b><a class="btn btn-main deal2-btn" href="{href}">Оформить заказ</a></div>'''


CAT_GENRES = [('action', 'Экшен'), ('adventure', 'Приключения'), ('shooter', 'Шутеры'), ('rpg', 'RPG'), ('horror', 'Хорроры'), ('sport', 'Спорт'),
          ('race', 'Гонки'), ('fight', 'Файтинги'), ('kids', 'Детские и семейные'), ('sim', 'Стратегии и симуляторы')]  # состав: data/genres.json


def game_genres():
    path = os.path.join(ROOT, 'data', 'genres.json')
    out = {}
    for genre, ids in (json.load(open(path, encoding='utf-8')) if os.path.exists(path) else {}).items():
        for i in ids:
            out.setdefault(i, []).append('g-' + genre)
    return out


def page_catalog(games):
    chips = [('', 'Все'), ('ps5', 'PS5'), ('ps4', 'PS4'), ('pre', 'Предзаказ'), ('hit', 'Хиты'), ('voice', 'Русская озвучка'),
             ('ru', 'На русском'), ('coop', 'Для компании'), ('vr', 'VR'), ('new', 'Новинки')]
    if not any(g['pre'] for g in games):  # предзаказов нет — фильтр не показываем
        chips = [c for c in chips if c[0] != 'pre']
    chip = lambda k, l: f'<button class="chip" data-f="{k}" aria-pressed="{"true" if not k else "false"}">{l}</button>'
    chip_html = (f'<details class="fltr"><summary class="chip">{icon("grid")}<span>Фильтр</span></summary><div class="fltr-pop glass">{"".join(chip(k, l) for k, l in chips if k)}</div></details>'
                 + chip('', 'Все') + ''.join(chip('g-' + k, l) for k, l in CAT_GENRES))
    first = ''.join(card(g, lazy=i >= 6) for i, g in enumerate(games[:24]))
    fan = key_games(games)
    body = f'''<div class="wrap">
  <div class="page-head cat-hero"><div><h1>Каталог игр</h1><p>Все игры из нашего канала с актуальными ценами для PS4 и PS5.</p></div>
    <div class="cat-fan" aria-hidden="true">{''.join(f'<img src="/static/covers/sm/{g["id"]}.webp" alt="" width="150" height="200">' for g in fan)}</div></div>
  {deal2_strip('#list')}
  <div class="toolbar" id="list">
    <div class="chips" id="chips" role="group" aria-label="Фильтры">{chip_html}</div>
    <label class="sr" for="sort">Сортировка</label>
    <select class="select" id="sort"><option value="new">Сначала новые</option><option value="price">Сначала дешевле</option><option value="price-desc">Сначала дороже</option><option value="az">По алфавиту</option></select>
  </div>
  <p class="found" id="found">{len(games)} игр</p>
  <div class="grid" id="grid">{first}</div>
  <div class="empty glass" id="empty" hidden>
    <h3>Не нашли нужную игру?</h3>
    <p>Напишите нам, найдём за 10 минут.</p>
    <a class="btn btn-main" id="empty-tg" href="{CONTACTS['manager']}" target="_blank" rel="noopener">{icon('tg')}Написать в Telegram</a>
  </div>
  <div class="more"><button class="btn" id="more" hidden>Показать ещё</button></div>
</div>'''
    return layout(title='Каталог игр для PS4 и PS5 — PS SHOP', path='/catalog/', page='catalog',
                  desc=f'{len(games)} игр для PlayStation 4 и 5 с ценами в сумах. Поиск, фильтры, предзаказы и хиты.', body=body)


SERIES_STOP = {'the', 'of', 'a', 'and', 'edition', 'deluxe', 'standard', 'ultimate', 'gold', 'remastered', 'remake', 'bundle',
               'collection', 'trilogy', 'game', 'year', 'vr', 'vr2', 'ps4', 'ps5', 'marvel', 'marvels', 'lego', 'ea', 'sports', 'disney'}
GENRES = [  # грубые жанры по названию — для подбора похожих
    ('football', r'\bFC \d|FIFA|NHL|NBA|MADDEN|UFC|WWE|UNDISPUTED|COLLEGE FOOTBALL|TENNIS'),
    ('racing', r'NEED FOR SPEED|GRAN TURISMO|F1 |FORZA|CREW|WRC|DIRT|NASCAR|MOTOGP|ASSETTO|HOT WHEELS|WRECKFEST|CARX|RACER|RACING|CRASH'),
    ('shooter', r'CALL OF DUTY|BATTLEFIELD|DOOM|FAR CRY|METRO|SNIPER|HALO|BORDERLANDS|CRYSIS|WOLFENSTEIN|SERIOUS SAM|PAINKILLER|ARC RAIDERS|HUNT|PAVLOV|HELL LET LOOSE|ATOMIC HEART|STALKER'),
    ('horror', r'RESIDENT EVIL|SILENT HILL|DEAD SPACE|OUTLAST|LITTLE NIGHTMARES|POPPY|HALLOWEEN|ALAN WAKE|REANIMAL|DIRECTIVE|SINKING CITY|FORT SOLIS|DAYS GONE|DYING LIGHT|DAY Z|FOREST'),
    ('fighting', r'MORTAL KOMBAT|TEKKEN|INJUSTICE|NARUTO|TOKON|INVINCIBLE VS|SIFU'),
    ('soulslike', r'ELDEN|DARK SOULS|BLOODBORNE|SEKIRO|DEMON|LIES OF P|NIOH|MORTAL SHELL|WUKONG|PHANTOM BLADE|RONIN|ONIMUSHA|NINJA GAIDEN'),
    ('kids', r'MINECRAFT|LEGO|SACKBOY|ASTRO|CRASH|RAYMAN|SMURFS|ТАЧКИ|WALL-E|MONOPOLY|PLANTS|SONIC|OVERCOOKED|MOVING OUT|CUPHEAD|UNRAVEL|IT TAKES TWO|SPLIT FICTION|PETS'),
    ('openworld', r'GTA|GRAND THEFT|RED DEAD|CYBERPUNK|ASSASSIN|GHOST OF|HORIZON|SPIDER|WITCHER|ВЕДЬМАК|SKYRIM|FALLOUT|HOGWARTS|MAFIA|WATCH DOGS|KINGDOM COME|STARFIELD|AVATAR|INDIANA|WOLVERINE|GOD OF WAR|UNCHARTED|LAST OF US|DEATH STRANDING|TOMB RAIDER'),
]


def series_key(title):
    words = [w for w in re.findall(r'[a-zа-я]+', title.lower()) if w not in SERIES_STOP and len(w) > 1]
    return ' '.join(words[:2])


def genre_of(title):
    return {name for name, rx in GENRES if re.search(rx, title.upper())}


def similar_games(g, games, n=12):
    """Похожие: сначала та же серия, потом тот же жанр, потом те же признаки (VR, для компании), ближе по цене."""
    key, gen = series_key(g['title']), genre_of(g['title'])
    scored = []
    for x in games:
        if x['id'] == g['id']:
            continue
        sc = 0
        if key and series_key(x['title']) == key:
            sc += 100
        sc += 30 * len(gen & genre_of(x['title']))
        if g['vr'] and x['vr']:
            sc += 25
        if g['coop'] and x['coop']:
            sc += 8
        if set(g['plats']) & set(x['plats']):
            sc += 3
        if x.get('hit'):
            sc += 4
        sc -= abs(x['min'] - g['min']) / 100000
        if sc > 5:
            scored.append((sc, x))
    scored.sort(key=lambda t: -t[0])
    out = [x for _, x in scored[:n]]
    if len(out) < 6:  # мало похожих — добираем хитами
        out += [x for x in games if x.get('hit') and x['id'] != g['id'] and x not in out][:n - len(out)]
    return out


def page_game(g, games):
    o = default_opt(g)
    opts = ''.join(f'<button class="opt" role="radio" aria-checked="{"true" if x is o else "false"}" data-key="{E(x["key"])}" data-price="{x["price"]}" data-old="{x.get("old", "")}"><b>{E(x["label"])}</b><span>{f"<s>{money(x['old'])}</s> " if x.get("old") else ""}{money(x["price"])} сум</span></button>' for x in g['opts'])
    facts = [('Язык', LANG_RU.get(g.get('lang', ''), '')), ('Издание', ' / '.join(e['name'] for e in g['editions']) if g.get('editions') else (g.get('edition') or 'Standard')),
             ('Игроков', g.get('players') or '1'), ('Дата выхода' if g['rel'] else 'Платформа', g['rel'].strftime('%d.%m.%Y') if g['rel'] else ' / '.join(g['plats']))]
    notes = []
    if 'psplus' in g.get('notes', []):
        notes.append('Для этой игры нужна подписка PS Plus.')
    if g['vr']:
        notes.append('Для игры нужен шлем PS VR / PS VR2.')
    same = similar_games(g, games)
    yt = re.search(r'(?:v=|youtu\.be/|shorts/)([\w-]{11})', g.get('gameplay') or '')
    gameplay = f'<a class="link-quiet" href="{E(g["gameplay"])}" target="_blank" rel="noopener" data-track="gameplay">{icon("play")}Геймплей</a>' if g.get('gameplay') and not yt else ''
    trailer = f'''<a class="game-trailer" href="{E(g["gameplay"])}" target="_blank" rel="noopener" data-track="gameplay">
        <img src="https://i.ytimg.com/vi/{yt.group(1)}/hqdefault.jpg" alt="" width="480" height="360" loading="lazy">
        <span class="gt-play">{icon("play")}</span><b>Смотреть геймплей</b></a>''' if yt else ''
    body = f'''<div class="game">
  <div class="game-bg" style="background-image:url('/static/covers/{g['id']}.webp')"></div>
  <div class="wrap game-in">
    <div class="game-cover"><img src="/static/covers/{g['id']}.webp" alt="{E(g['title'])}" width="380" height="507" fetchpriority="high"></div>
    <div>
      <nav class="crumbs" aria-label="Навигация"><a href="/">Главная</a><span>/</span><a href="/catalog/">Каталог</a></nav>
      <div class="hero-tags">{tags(g, 3)}<span class="tag">{' / '.join(g['plats'])}</span></div>
      <h1>{E(g['title'])}</h1>
      <div class="opts" role="radiogroup" aria-label="{'Издание' if g.get('editions') else 'Платформа'}">{opts}</div>
      <div class="buy glass" data-game="{g['id']}">
        <div class="buy-price" id="buy-price">{f'<s>{money(o["old"])}</s>' if o.get('old') else ''}<span class="grad-text">{money(o['price'])}</span><small>сум</small></div>
        {f'<p class="sale-note">Игра дня: −{DEAL["pct"]}%, только до {DEAL["until"][11:16]}</p>' if g.get('deal') else f'<p class="sale-note">Акция до {g["promo_until"].strftime("%d.%m")}</p>' if g.get('promo_until') else ''}
        <p class="buy-deal"><b>От 2 игр делаем скидку</b> <a href="/catalog/">Выбрать ещё игру</a></p>
        <p class="buy-note">{'Предзаказ: игра станет доступна в день выхода.' if g['pre'] else 'Цифровая версия. Подключим дистанционно.'}</p>
        <div class="buy-actions">
          <button class="btn btn-main" data-order="{g['id']}" data-opt="{E(o['key'])}">Оформить</button>
          <button class="btn" data-add="{g['id']}" data-opt="{E(o['key'])}" data-label="В корзину">В корзину</button>
        </div>
      </div>
      <div class="facts">{''.join(f'<div class="fact"><span>{k}</span><b>{E(v)}</b></div>' for k, v in facts)}</div>
      {''.join(f'<p class="note">{n}</p>' for n in notes)}
      {trailer}
      <div class="game-links">{gameplay}<a class="link-quiet" href="{CONTACTS['channel']}/{g['post']}" target="_blank" rel="noopener">{icon('tg')}Пост в канале</a></div>
    </div>
  </div>
</div>
{shelf('Похожие игры', same)}'''
    plat = ' и '.join(g['plats'])
    desc = f'{g["title"]} для {plat}: {"от " if len(g["opts"]) > 1 else ""}{money(g["min"])} сум. {LANG_RU.get(g.get("lang", ""), "")}. Подключим дистанционно, гарантия, на связи 24/7.'
    ld = {'@context': 'https://schema.org', '@type': 'Product', 'name': g['title'], 'image': f'{SITE_URL}/static/covers/{g["id"]}.webp',
          'offers': {'@type': 'AggregateOffer', 'priceCurrency': 'UZS', 'lowPrice': g['min'], 'highPrice': max(x['price'] for x in g['opts']),
                     'availability': 'https://schema.org/PreOrder' if g['pre'] else 'https://schema.org/InStock'}}
    head = f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>\n'
    ttl = f'{g["title"]} — {money(g["min"])} сум для {plat} | PS SHOP'
    if len(ttl) > 65:  # длинное название: убираем «для PS4 и PS5», чтобы заголовок не обрезался в поиске
        ttl = f'{g["title"]} — {money(g["min"])} сум | PS SHOP'
        if len(ttl) > 70:
            ttl = f'{g["title"]} — {money(g["min"])} сум'
    return layout(title=ttl, desc=desc, path=f'/game/{g["id"]}/',
                  page='game', og_image=f'{SITE_URL}/static/covers/{g["id"]}.webp', og_type='product', body=body, extra_head=head,
                  lcp=f'/static/covers/{g["id"]}.webp')


def load_services():
    sv = json.load(open(os.path.join(ROOT, 'data', 'services.json'), encoding='utf-8'))
    for m in load_promos():  # действующая акция на подписки (data/promos_manual.json, "subs"): цена меняется, только если обычная прежняя
        if m['active'] and m.get('subs'):
            for p in sv['psplus'] + [sv['eaplay']]:
                for term, (old, new) in m['subs'].get(p['id'], {}).items():
                    if p['prices'].get(term) == old:
                        p.setdefault('old', {})[term] = old
                        p['prices'][term] = new
    return sv


def months(n):
    n = int(n)
    return f'{n} месяц' if n == 1 else f'{n} месяца' if n in (2, 3, 4) else f'{n} месяцев'


def days_word(n):
    return 'сутки' if n == 1 else 'суток'


SUB_LISTS = {  # какие списки из data/sub_games.json показывает окно каждой подписки
    'ps-plus-essential': ['monthly'],
    'ps-plus-extra': ['monthly', 'catalog'],
    'ps-plus-deluxe': ['monthly', 'catalog', 'classics', 'trials'],
    'ea-play': ['ea'],
}


def sub_games_json():
    """Списки игр подписок для окна на /subscriptions/ (data/sub_games.json, обновляет scripts/sub_games.py)."""
    data = json.load(open(os.path.join(ROOT, 'data', 'sub_games.json'), encoding='utf-8'))
    pre = 'https://image.api.playstation.com/'
    return {k: {'at': v['at'], 'games': [[g['t'], g['i'].removeprefix(pre) if g['i'].startswith(pre) else '', ' '.join(g['p'])] for g in v['games']]}
            for k, v in data.items()}


def plus_compare(sv):
    """Сравнение Essential, Extra и Deluxe. Состав тарифов: playstation.com/en-tr/ps-plus (сверено 16.12.2026), число игр из data/sub_games.json."""
    n = {k: len(v['games']) for k, v in sub_games_json().items()}
    year = [p['prices']['12'] for p in sv['psplus']]
    names = ['Essential', 'Extra', 'Deluxe']
    yes = f'<span class="cmp-yes" role="img" aria-label="Есть">{icon("check")}</span>'
    no = '<span class="cmp-no" role="img" aria-label="Нет">×</span>'
    total = [n['monthly'], n['monthly'] + n['catalog'], n['monthly'] + n['catalog'] + n['classics']]
    rows = [
        ('Всего игр сейчас', [f'<b>{x}</b>' for x in total]),
        ('Игра онлайн с друзьями', [yes] * 3),
        ('Новые игры каждый месяц', [yes] * 3),
        ('Сохранения в облаке', [yes] * 3),
        ('Скидки для подписчиков в PS Store', [yes] * 3),
        ('Каталог игр PS4 и PS5', [no, n['catalog'], n['catalog']]),
        ('Игры Ubisoft: Assassin’s Creed, Far Cry', [no, yes, yes]),
        ('Классика прошлых PlayStation', [no, no, n['classics']]),
        ('Пробные версии игр до покупки', [no, no, n['trials']]),
        ('Цена за 12 месяцев, сум', [f'<b class="cmp-price">{money(x)}</b>' for x in year]),
    ]
    who = [
        ('Essential', 'Для игры онлайн', 'Если играете с друзьями в FC, UFC или GTA Online, а игры покупаете сами.', 'Самая доступная'),
        ('Extra', 'Чем лучше Essential', f'Добавляется каталог: {n["catalog"]} игр, отдельно покупать их не нужно.', f'Дороже Essential на {money(year[1] - year[0])} сум в год'),
        ('Deluxe', 'Чем лучше Extra', f'Добавляются классика ({n["classics"]} игр) и пробные версии ({n["trials"]}): новинку можно попробовать до покупки.', f'Дороже Extra на {money(year[2] - year[1])} сум в год'),
    ]
    return f'''<section class="sec" id="compare"><div class="sec-head"><h2>Какую PS Plus выбрать</h2></div>
    <div class="cmp-who">{''.join(f'<article class="glass"><h3>{a}</h3><b>{b}</b><p>{E(c)}</p><small>{d}</small></article>' for a, b, c, d in who)}</div>
    <div class="cmp glass"><table aria-label="Сравнение PS Plus Essential, Extra и Deluxe">
      <thead><tr><td></td>{''.join(f'<th scope="col">{x}</th>' for x in names)}</tr></thead>
      <tbody>{''.join(f'<tr><th scope="row">{E(a)}</th>{"".join(f"<td>{x}</td>" for x in c)}</tr>' for a, c in rows)}</tbody></table></div>
  </section>'''


def page_subs(sv):
    def plan(p, kind):
        rows = ''
        for m, price in p['prices'].items():
            best = m == '12'
            rows += f'''<div class="sub-row{' is-best' if best else ''}">
  <div><b>{months(m)}</b>{'<span class="best-pill">Выгоднее всего</span>' if best else ''}</div>
  <div class="sub-price num">{f'<s>{money(p["old"][m])}</s> ' if p.get('old', {}).get(m) else ''}{money(price)}<small>сум</small></div>
  <button class="btn btn-sm{' btn-main' if best else ''}" data-add="{p['id']}" data-opt="{months(m)}" data-label="В корзину">В корзину</button>
</div>'''
        about = f'<p>{E(p["about"])}</p>' if p.get('about') else ''
        return f'''<article class="sub glass">
  <header><span class="sub-kind">{kind}</span><h3>{E(p['name'])}</h3>{about}</header>
  <button class="btn sub-list" type="button" data-lists="{' '.join(SUB_LISTS[p['id']])}" data-name="{E(('PS Plus ' if kind == 'PS Plus' else '') + p['name'])}" aria-haspopup="dialog">Посмотреть список игр {E(p['name'].split(' (')[0])}</button>
  <div class="sub-rows">{rows}</div>
</article>'''
    ea = sv['eaplay']
    body = f'''<div class="wrap">
  <div class="page-head lg subs-head"><h1>Подписки</h1><p>PS Plus для PS4 и PS5 и EA Play. Подписка на 12 месяцев выходит выгоднее всего: один раз оформили и играете весь год.</p>
    <img class="hero-a" src="/static/img/home/hero-kratos.avif" width="474" height="560" alt="" loading="lazy"><img class="hero-b" src="/static/img/home/hero-spider.avif" width="560" height="470" alt="" loading="lazy"></div>
  <section class="sec"><div class="sec-head"><h2 class="with-plus">PS Plus{PLUS_ICON}</h2></div><div class="subs">{''.join(plan(p, 'PS Plus') for p in sv['psplus'])}</div></section>
  {plus_compare(sv)}
  <section class="sec"><div class="sec-head"><h2>EA Play</h2></div>
    <div class="subs subs-ea">{plan(ea, 'EA Play')}
    </div>
  </section>
  <p class="sec hint">Подписки оформляются так же, как игры: добавьте в корзину и отправьте заявку. Подключим дистанционно.</p>
</div>
<dialog class="sg" id="sub-games" aria-labelledby="sg-title">
  <div class="sg-head"><div><h2 id="sg-title"></h2><p id="sg-meta"></p></div><button class="icon-btn" type="button" data-sg-close aria-label="Закрыть">{icon('close')}</button></div>
  <div class="sg-tools"><input id="sg-q" type="search" placeholder="Найти игру" aria-label="Найти игру" autocomplete="off"><div class="sg-tabs" id="sg-tabs"></div></div>
  <div class="sg-body" id="sg-body" tabindex="-1"></div>
</dialog>'''
    return layout(title='Подписки PS Plus и EA Play в Ташкенте — PS SHOP', path='/subscriptions/', page='subs',
                  desc='PS Plus Essential, Extra и Deluxe (Premium) на 1, 3 и 12 месяцев, EA Play. Цены в сумах, подключим дистанционно.', body=body)


def page_rent_closed():
    # аренда выключена: старые ссылки открываются, но ничего не предлагаем; из поиска страницу убираем
    body = '''<div class="wrap"><div class="empty glass" style="margin-top:60px"><h1 style="font-size:26px">В аренду сейчас нет</h1><p>Зато есть игры и подписки для PS4 и PS5.</p>
<a class="btn btn-main" href="/catalog/">Открыть каталог</a></div></div>'''
    return layout(title='В аренду сейчас нет — PS SHOP', path='/rent/', page='rent', desc='В аренду сейчас нет. Смотрите каталог игр PS SHOP.',
                  body=body, extra_head='<meta name="robots" content="noindex, follow">\n')


def page_rent(sv):
    if not RENT_ACTIVE:
        return page_rent_closed()
    r = sv['rent']

    def table(rows, title):
        base = rows[0]['price']
        out = ''
        for x in rows:
            save = base * x['days'] - x['price']
            right = '' if x['days'] == 1 else f'''<div class="rent-save"><span class="save-pill">Экономия {money(save)} сум</span><span class="muted num">{money(x['price'] // x['days'])} сум/сутки</span></div>'''
            out += f'''<div class="rent-row glass"><div class="rent-days"><b class="grad-text">{x['days']}</b><span>{days_word(x['days'])}</span></div>
  <div class="rent-price num">{money(x['price'])}<small>сум</small></div>{right}</div>'''
        return f'<section class="sec"><div class="sec-head"><h2>{title}</h2></div><div class="rent-list">{out}</div></section>'
    tg = f'{CONTACTS["manager"]}?text=' + urllib.parse.quote('Здравствуйте! Хочу арендовать PS5.')
    body = f'''<div class="wrap">
  <div class="page-head lg"><h1>Аренда PS5</h1><p>Привезём PlayStation 5, установим и настроим у вас дома. Отлично для вечера с друзьями или турнира в FC.</p></div>
  <div class="rent-cta"><a class="btn btn-main" href="{tg}" target="_blank" rel="noopener">{icon('tg')}Забронировать в Telegram</a>
    <a class="link-quiet" href="{CONTACTS['rent']}" target="_blank" rel="noopener">Группа аренды @psshop_arenda</a></div>
  <ul class="incl">{''.join(f'<li class="glass">{icon("check")}<span>{E(x)}</span></li>' for x in r['includes'])}</ul>
  {table(r['rental'], 'Прокат')}
  {table(r['extension'], 'Продление')}
  <section class="sec"><div class="sec-head"><h2>Бронирование</h2></div>
    <div class="book glass"><p>Чтобы забронировать консоль, внесите предоплату</p><div class="big-num grad-text num">{money(r['booking'])}<small>сум</small></div></div>
    <ol class="steps">
      <li class="glass"><b>1</b><span>Вы вносите предоплату {money(r['booking'])} сум</span></li>
      <li class="glass"><b>2</b><span>Мы бронируем консоль за вами</span></li>
      <li class="glass"><b>3</b><span>Готовим консоль для вас</span></li>
    </ol>
  </section>
  <div class="sec rent-cta"><a class="btn btn-main" href="{tg}" target="_blank" rel="noopener">{icon('tg')}Забронировать в Telegram</a></div>
</div>
{extra_services_block()}'''
    day1 = next(x['price'] for x in r['rental'] if x['days'] == 1)
    return layout(title='Аренда PS5 в Ташкенте — PS SHOP', path='/rent/', page='rent',
                  desc=f'Аренда PlayStation 5 в Ташкенте: {money(day1)} сум в сутки, доставка, установка и настройка дома.', body=body)


# ---------- Prime: приставки и аксессуары ----------
_PRIME = None


def load_prime():
    """data/prime.json плюс цены, изменённые в кабинете Prime (они главнее и не затираются обновлением каталога)."""
    global _PRIME
    if _PRIME:
        return _PRIME
    data = json.load(open(os.path.join(ROOT, 'data', 'prime.json'), encoding='utf-8'))
    over = {}
    for _ in range(3):
        try:
            req = urllib.request.Request(ORDER_API.rstrip('/') + '/prime/prices', headers={'User-Agent': 'psshop-build'})
            over = json.load(urllib.request.urlopen(req, timeout=15)).get('items') or {}
            break
        except Exception as e:  # сайт собирается и без сервера: тогда цены из prime.json
            print('Цены из кабинета Prime не получены:', e)
    for it in data['items']:
        o = over.get('prime:' + it['id'])
        if not o:
            continue
        for v in it.get('variants', []):
            if v['name'] in o.get('variants', {}):
                v['from'] = int(o['variants'][v['name']])
        if o.get('from'):
            it['from'] = int(o['from'])
        elif it.get('variants'):
            it['from'] = min(v['from'] for v in it['variants'])
    _PRIME = data
    return data


def prime_tg(pr, text):
    return f"{pr['manager']['tg']}?text=" + urllib.parse.quote(text)


def prime_msg(it, color=None, variant=None):
    what = it['name'] + (f', {"дизайн" if it.get("designs") else "цвет"}: {color}' if color else '') + (f', вариант: {variant}' if variant else '')
    return f"Здравствуйте! Интересует {what} (от ${it['from']}) из PS Shop Prime. Подскажите точную цену и наличие."


def prime_opt0(it):
    """Ключ выбранного по умолчанию цвета/дизайна/варианта (для корзины)."""
    return it['colors'][0]['id'] if it.get('colors') else it['variants'][0]['name'] if it.get('variants') else ''


def prime_add_btn(it):
    """Круглая кнопка «+» в карточке Prime, как у игр: один клик кладёт в корзину выбранный цвет/вариант (app.js primeOpt)."""
    return f'<button type="button" class="card-add pc-add" data-add="prime:{it["id"]}" data-opt="{E(prime_opt0(it))}" aria-label="В корзину: {E(it["name"])}">{icon("plus")}</button>'


def prime_cart_btn(it):
    """Кнопка «В корзину» для товара Prime: app.js подставляет выбранный цвет/вариант в data-opt."""
    return f'<button type="button" class="btn pc-cart" data-add="prime:{it["id"]}" data-opt="{E(prime_opt0(it))}" data-label="В корзину">В корзину</button>'


def prime_catalog_rows():
    """Товары Prime для корзины (static/catalog.json, k=prime). o: [ключ, цена от $, название ru, название uz, картинка]."""
    t = i18n_uz.tr
    rows = []
    for it in load_prime()['items']:
        if it.get('colors'):
            o = [[c['id'], c.get('from') or it['from'], c['name'], t(c['name']), f'/static/prime/th/{c["image"]}?v={VERSION}'] for c in it['colors']]
        elif it.get('variants'):
            o = [[v['name'], v['from'], v['name'], t(v['name']), f'/static/prime/{it["image"]}?v={VERSION}'] for v in it['variants']]
        else:
            o = [['', it['from'], '', '', f'/static/prime/{it["image"]}?v={VERSION}']]
        rows.append({'id': f'prime:{it["id"]}', 't': it['name'], 'tu': t(it['name']), 'k': 'prime', 'o': o, 'pl': [], 'm': it['from'], 'f': [], 's': ''})
    return rows


def design_btn(c, i, names=False):
    """Кнопка цвета или дизайна: маленькое фото из static/prime/th (200x150) вместо кружка цвета."""
    on = i == 0
    cap = f'<span>{E(c["name"])}</span>' if names else ''
    return (f'<button type="button" class="pc-dot pc-ds{" is-on" if on else ""}{" is-hit" if c.get("hit") else ""}" role="radio" aria-checked="{"true" if on else "false"}" data-img="/static/prime/{c["image"]}?v={VERSION}" '
            f'data-id="{c["id"]}" data-name="{E(c["name"])}"{f' data-from="{c["from"]}"' if c.get("from") else ""} aria-label="{E(c["name"])}"><img src="/static/prime/th/{c["image"]}?v={VERSION}" width="200" height="150" alt="" loading="lazy">{'<i class="pc-hit-mark">Хит</i>' if c.get('hit') else ''}{cap}</button>')


def prime_home_banner():
    pr = load_prime()
    by = {i['id']: i for i in pr['items']}
    ps5 = min(by[k]['from'] for k in ('ps5-slim-digital', 'ps5-slim-disc'))
    return f"""<section class="sec wrap">
  <a class="prime-banner" href="/prime/">
    <div class="prime-banner-txt">
      <span class="prime-kicker">{icon('crown')}PS SHOP PRIME</span>
      <h2>Консоли и аксессуары PlayStation</h2>
      <p>PS5 от ${ps5}, DualSense от ${by['dualsense']['from']}, наушники, рули, PS VR2 и игры на дисках. Оригинал, проверка при вас, доставка по Ташкенту бесплатно.</p>
      <span class="btn btn-gold">Смотреть товары</span>
    </div>
    <div class="prime-banner-art"><img src="/static/prime/ps5-slim-disc.webp?v={VERSION}" width="347" height="260" alt="PS5 Slim" loading="lazy"></div>
  </a>
</section>"""


def page_prime():
    pr = load_prime()
    m = pr['manager']
    cards = ''
    for n, it in enumerate(pr['items']):
        from PIL import Image
        iw, ih = Image.open(os.path.join(ROOT, 'src', 'static', 'prime', it['image'])).size
        lazy = 'fetchpriority="high"' if n < 2 else 'loading="lazy"'
        sw = ''
        color = None
        if it.get('colors'):
            sw = f'<div class="pc-sw pc-strip" role="radiogroup" aria-label="{"Дизайн" if it.get("designs") else "Цвет"}">' + ''.join(design_btn(c, i) for i, c in enumerate(it['colors'])) + '</div>'
            color = it['colors'][0]['name']
        if it.get('variants'):
            sw = '<div class="pc-sw" role="radiogroup" aria-label="Вариант">' + ''.join(
                f'<button type="button" class="pc-var{" is-on" if i == 0 else ""}" role="radio" aria-checked="{"true" if i == 0 else "false"}" '
                f'data-from="{v["from"]}" data-name="{E(v["name"])}">{E(v["name"])}</button>' for i, v in enumerate(it['variants'])) + '</div>'
        cname = f'<div class="pc-color">{E(color)}</div>' if color else ''
        cards += f"""<article class="pcard glass" data-sec="{it.get('section', '')}"{' data-hit="1"' if it.get('hit') else ''} data-prime="{it['id']}" data-name="{E(it['name'])}" data-from="{it['from']}">
  <div class="pc-media"><a class="pc-img" href="/prime/{it['id']}/" tabindex="-1" aria-hidden="true"><img src="/static/prime/{it['image']}?v={VERSION}" width="{iw}" height="{ih}" alt="{E(it['name'])}" {lazy}>{'<span class="tag tag-hit pc-hit">Хит продаж</span>' if it.get('hit') else ''}</a>{prime_add_btn(it)}<span class="pc-tip" aria-hidden="true"><span class="pc-tip-add">Добавить в корзину</span><span class="pc-tip-in">В корзине</span></span></div>
  <div class="pc-body">
    <h3><a href="/prime/{it['id']}/">{E(it['name'])}</a></h3>
    <p>{E(it['desc'])}</p>
    {sw}{cname}
    <div class="pc-price"><span class="prime-price">от ${it['from']}</span><a class="pc-more" href="/prime/{it['id']}/">Подробнее</a></div>
  </div>
</article>"""
    cards += f"""<article class="pcard pcard-cta glass"><div class="pc-body"><h3>Не нашли нужную модель?</h3><p>Напишите менеджеру, он подберёт технику под ваш бюджет.</p>
    <div class="pc-btns"><a class="btn btn-gold" href="{prime_tg(pr, 'Здравствуйте! Подскажите, что есть в PS Shop Prime под мой бюджет.')}" target="_blank" rel="noopener">{icon('tg')}Связаться с менеджером</a>
      <a class="btn" href="tel:{m['phone']}">{icon('phone')}Позвонить</a></div></div></article>"""
    steps = ['Пишете менеджеру', 'Он уточняет точную цену и наличие', 'Предоплата 50% или 100%', 'Доставка по Ташкенту бесплатно, в регионы по договорённости', 'Остаток после доставки']
    perks = [('shield', 'Оригинал', 'Только оригинальная техника и аксессуары'), ('check', 'Проверка при вас', 'Проверяете технику при получении'), ('pad', 'Игры и PS Plus сразу', 'Ставим игры и подписку PS Plus на ваш аккаунт от PS SHOP')]
    general = prime_tg(pr, 'Здравствуйте! Хочу купить приставку или аксессуар из PS Shop Prime.')
    body = f"""<div class="wrap prime">
  <div class="prime-hero">
   <div class="prime-hero-txt">
    <span class="prime-kicker">{icon('crown')}PS SHOP PRIME</span>
    <h1>Консоли и аксессуары PlayStation</h1>
    <p>PS5 и PS4, джойстики, наушники, рули, аксессуары и игры на дисках. Пишите менеджеру: уточнит точную цену и наличие.</p>
    <div class="prime-hero-btns">
      <a class="btn btn-gold" href="{general}" target="_blank" rel="noopener">{icon('tg')}Связаться с менеджером</a>
      <a class="btn" href="tel:{m['phone']}">{icon('phone')}Позвонить</a>
    </div>
    <p class="prime-contact">Менеджер {m['name']}: <a href="tel:{m['phone']}">{m['phone_view']}</a></p>
   </div>
   <a class="prime-news" href="#tovary">
    <img src="/static/prime/novyy-zavoz.webp?v={VERSION}" width="1120" height="630" alt="Приставки, джойстики и наушники PlayStation в коробках" fetchpriority="high">
    <span class="prime-news-txt"><b>Новый завоз</b><span>Приставки, джойстики и наушники PlayStation</span></span>
   </a>
  </div>
  <section class="sec" id="tovary"><div class="sec-head"><h2>Что у нас есть</h2></div>
    <div class="ptabs" role="tablist" aria-label="Разделы">{''.join(f'<button type="button" class="ptab{" is-on" if i == 0 else ""}" role="tab" aria-selected="{"true" if i == 0 else "false"}" data-sec="{x["id"]}">{E(x["name"])}</button>' for i, x in enumerate(pr["sections"]))}</div>
    <div class="pgrid">{cards}</div>
    <p class="prime-note">Цены указаны «от». Точную цену и наличие подтвердит менеджер.</p>
  </section>
  <section class="sec"><div class="sec-head"><h2>Как купить</h2></div>
    <ol class="steps">{''.join(f'<li class="glass"><b>{i}</b><span>{E(t)}</span></li>' for i, t in enumerate(steps, 1))}</ol>
  </section>
  <section class="sec"><div class="sec-head"><h2>Почему PS SHOP</h2></div>
    <div class="prime-perks">{''.join(f'<div class="perk glass"><div class="perk-ic">{icon(ic)}</div><div><b>{E(t)}</b><span>{E(d)}</span></div></div>' for ic, t, d in perks)}</div>
  </section>
  <div class="sec prime-end glass">
    <h2>Выберите технику, остальное сделаем мы</h2>
    <div class="prime-hero-btns">
      <a class="btn btn-gold" href="{general}" target="_blank" rel="noopener">{icon('tg')}Связаться с менеджером</a>
      <a class="btn" href="tel:{m['phone']}">{icon('phone')}Позвонить</a>
    </div>
    <p class="prime-contact">Менеджер {m['name']}: <a href="tel:{m['phone']}">{m['phone_view']}</a></p>
  </div>
</div>
<script>
(function(){{
  var base={json.dumps(pr['manager']['tg'])};
  var tabs=document.querySelectorAll('.ptab'), cards=document.querySelectorAll('.pcard[data-sec]:not(.pcard-cta)');
  function show(id){{
    tabs.forEach(function(t){{var on=t.dataset.sec===id;t.classList.toggle('is-on',on);t.setAttribute('aria-selected',on)}});
    cards.forEach(function(c){{c.hidden=!(id==='all'||c.dataset.sec===id||(id==='hit'&&c.dataset.hit))}});
    try{{history.replaceState(null,'',id==='all'?location.pathname:'#'+id)}}catch(e){{}}
  }}
  tabs.forEach(function(t){{t.addEventListener('click',function(){{show(t.dataset.sec)}})}});
  var h=location.hash.slice(1); if(h&&document.querySelector('.ptab[data-sec="'+h+'"]')) show(h);
  var RM=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  function swapIn(im,dir){{if(!im||!im.animate||RM)return;im.classList.add('pc-swap');im.animate([{{opacity:0,transform:'translateX('+(48*dir)+'px) scale(.86) rotate('+(6*dir)+'deg)'}},{{opacity:1,transform:'translateX('+(-5*dir)+'px) scale(1.03) rotate('+(-1*dir)+'deg)',offset:.65}},{{opacity:1,transform:'none'}}],{{duration:460,easing:'cubic-bezier(.2,.8,.2,1)'}})}}
  function swapOut(im,dir,src,done){{var n=new Image(),ready=0,gone=0,end=0,a;function fin(){{if(ready&&gone&&!end){{end=1;done();if(a)a.cancel()}}}}n.onload=n.onerror=function(){{ready=1;fin()}};n.src=src;if(n.complete)ready=1;
    if(!im||!im.animate||RM){{gone=1;return fin()}}im.classList.add('pc-swap');a=im.animate([{{opacity:1,transform:'none'}},{{opacity:0,transform:'translateX('+(-40*dir)+'px) scale(.9) rotate('+(-5*dir)+'deg)'}}],{{duration:180,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'}});a.onfinish=function(){{gone=1;fin()}}}}
  document.querySelectorAll('.pcard').forEach(function(card){{
    var dots=card.querySelectorAll('.pc-dot'); if(!dots.length) return;
    var img=card.querySelector('.pc-img img'), lab=card.querySelector('.pc-color'), seq=0;
    dots.forEach(function(d){{ d.addEventListener('click',function(){{
      var was=[].indexOf.call(dots,card.querySelector('.pc-dot.is-on')),now=[].indexOf.call(dots,d);if(was===now)return;
      var dir=now>was?1:-1,my=++seq;
      dots.forEach(function(x){{x.classList.remove('is-on');x.setAttribute('aria-checked','false')}});
      d.classList.add('is-on'); d.setAttribute('aria-checked','true');
      if(d.scrollIntoView&&d.parentNode.scrollWidth>d.parentNode.clientWidth){{var p=d.parentNode;p.scrollTo({{left:d.offsetLeft-(p.clientWidth-d.offsetWidth)/2,behavior:'smooth'}})}}
      swapOut(img,dir,d.dataset.img,function(){{if(my!==seq)return;img.src=d.dataset.img;swapIn(img,dir)}}); lab.textContent=d.getAttribute('aria-label');
      card.querySelectorAll('a[href*="/prime/"]').forEach(function(l){{l.href=l.href.split('#')[0]+'#'+d.dataset.id}});
      var from=d.dataset.from||card.dataset.from, pr=card.querySelector('.prime-price'); pr.textContent=pr.textContent.replace(/\\d+/,from);
    }}); }});
  }});
  document.querySelectorAll('.pcard[data-prime]').forEach(function(card){{ card.addEventListener('click',function(e){{
    if(e.target.closest('a,button,input,select,label')) return;
    var l=card.querySelector('.pc-more'); if(!l) return;
    if(e.ctrlKey||e.metaKey) window.open(l.href,'_blank'); else location.href=l.href;
  }}); }});
  document.querySelectorAll('.pc-var').forEach(function(v){{ v.addEventListener('click',function(){{
    var card=v.closest('.pcard'), pr=card.querySelector('.prime-price');
    card.querySelectorAll('.pc-var').forEach(function(x){{var on=x===v;x.classList.toggle('is-on',on);x.setAttribute('aria-checked',on)}});
    pr.textContent=pr.textContent.replace(/\\d+/,v.dataset.from);
  }}); }});
}})();
</script>"""
    return layout(title='Консоли и аксессуары PlayStation в Ташкенте: PS5, PS4, DualSense | PS SHOP', path='/prime/', page='prime',
                  desc='Приставки PS5 и PS4, джойстики DualSense, наушники PULSE, рули, PlayStation Portal, PS VR2 и игры на дисках в Ташкенте. Оригинал, проверка при вас, доставка по Ташкенту бесплатно.', body=body)


# ---------- Prime: страница товара ----------
PRIME_REL = {'discs': ['ps5-slim-disc', 'disc-drive', 'dualsense', 'ps4-slim'], 'headsets': ['playstation-link'], 'consoles': []}


def prime_pages():
    """Тексты страниц товаров: data/prime_pages.json (about, specs, box, fits; source: откуда взято, на сайт не выводится)."""
    return json.load(open(os.path.join(ROOT, 'data', 'prime_pages.json'), encoding='utf-8'))


def prime_photos(image):
    """Все фото товара или цвета: основное и <имя>-2.webp, -3.webp... Фото без прозрачности (сцена) занимает весь кадр."""
    from PIL import Image
    d = os.path.join(ROOT, 'src', 'static', 'prime')
    stem = image[:-5]
    names = [image] + [f'{stem}-{n}.webp' for n in range(2, 9) if os.path.exists(os.path.join(d, f'{stem}-{n}.webp'))]
    return [[f'/static/prime/{n}?v={VERSION}', 0 if 'A' in Image.open(os.path.join(d, n)).mode else 1] for n in names]


def prime_similar(it, items):
    by = {x['id']: x for x in items}
    same = sorted((x for x in items if x['section'] == it['section'] and x['id'] != it['id']), key=lambda x: abs(x['from'] - it['from']))
    out = [by[i] for i in PRIME_REL.get(it['section'], []) if i != it['id']] + same
    return list({x['id']: x for x in out}.values())[:4]


def page_prime_item(it, pr, pg):
    m, t = pr['manager'], i18n_uz.tr
    if it.get('colors'):
        sets = {c['id']: prime_photos(c['image']) for c in it['colors']}
        photos = sets[it['colors'][0]['id']]
    else:
        photos = prime_photos(it['image'])
        sets = {}
    name = E(it['name'])
    slides = ''.join(f'<div class="pi-slide{" is-scene" if sc else ""}"><img src="{src}" width="960" height="720" alt="{name}" {"fetchpriority=high" if i == 0 else "loading=lazy"}></div>' for i, (src, sc) in enumerate(photos))
    thumbs = ''.join(f'<button type="button" class="pi-th{" is-on" if i == 0 else ""}{" is-scene" if sc else ""}" aria-label="Фото {i + 1}"><img src="{src}" width="96" height="72" alt="" loading="lazy"></button>' for i, (src, sc) in enumerate(photos))
    opts, color, var = '', None, None
    if it.get('colors'):
        color = it['colors'][0]['name']
        kind = 'Дизайн' if it.get('designs') else 'Цвет'
        opts = f'<div class="pi-opt"><div class="pi-lab">{kind}: <b id="pi-color">{E(color)}</b></div><div class="pc-sw pc-grid" role="radiogroup" aria-label="{kind}">' + ''.join(design_btn(c, i, True) for i, c in enumerate(it['colors'])) + '</div></div>'
    if it.get('variants'):
        var = it['variants'][0]['name']
        opts = '<div class="pi-opt"><div class="pi-lab">Вариант</div><div class="pc-sw" role="radiogroup" aria-label="Вариант">' + ''.join(
            f'<button type="button" class="pc-var{" is-on" if i == 0 else ""}" role="radio" aria-checked="{"true" if i == 0 else "false"}" data-from="{v["from"]}" data-name="{E(v["name"])}">{E(v["name"])}</button>' for i, v in enumerate(it['variants'])) + '</div></div>'

    ck = icon('check')

    def lst(title, rows):
        return f'<section class="pi-box glass"><h2>{title}</h2><ul>{"".join(f"<li>{ck}<span>{E(x)}</span></li>" for x in rows)}</ul></section>' if rows else ''
    specs = ''.join(f'<div><dt>{E(k)}</dt><dd>{E(v)}</dd></div>' for k, v in pg['specs'])
    feats = ''.join(f'<li class="pi-feat glass"><b class="pi-feat-n">{i:02d}</b><h3>{E(a)}</h3><p>{E(b)}</p></li>' for i, (a, b) in enumerate(pg.get('features', []), 1))
    feats = f'<section class="sec pi-feats-sec"><div class="sec-head"><h2>Главное</h2></div><ul class="pi-feats">{feats}</ul></section>' if feats else ''
    side = lst('Что в комплекте', pg.get('box')) + lst('С чем совместимо', pg.get('fits'))
    sim = ''.join(f'''<a class="pi-sim glass" href="/prime/{x['id']}/"><span class="pc-img"><img src="/static/prime/{x['image']}?v={VERSION}" width="960" height="720" alt="" loading="lazy"></span><b>{E(x['name'])}</b><span class="pi-sim-p">от ${x['from']}</span></a>''' for x in prime_similar(it, pr['items']))
    body = f'''<div class="wrap prime pi">
  <nav class="crumbs" aria-label="Навигация"><a href="/prime/">Консоли и аксессуары</a><span>/</span><a href="/prime/#{it['section']}">{E(next(x['name'] for x in pr['sections'] if x['id'] == it['section']))}</a></nav>
  <div class="pi-top">
    <div class="pi-gal">
      <div class="pi-stage"><div class="pi-track" id="pi-track" tabindex="0" aria-label="Фото товара">{slides}</div>
        <button type="button" class="pi-arr pi-prev" aria-label="Предыдущее фото"{" hidden" if len(photos) < 2 and not it.get("colors") else ""}>‹</button><button type="button" class="pi-arr pi-next" aria-label="Следующее фото"{" hidden" if len(photos) < 2 and not it.get("colors") else ""}>›</button></div>
      <div class="pi-ths" id="pi-ths"{" hidden" if len(photos) < 2 else ""}>{thumbs}</div>
    </div>
    <div class="pi-info">
      {'<span class="tag tag-hit pi-hit">Хит продаж</span>' if it.get('hit') else ''}<h1>{name}</h1>
      <p class="pi-about">{E(pg['about'])}</p>
      {opts}
      <div class="pi-price"><span class="prime-price" id="pi-price">от ${it['from']}</span></div>
      <div class="pi-btns">
        <a class="btn btn-main" id="pi-tg" href="{prime_tg(pr, prime_msg(it, color, var))}" target="_blank" rel="noopener">{icon('tg')}Связаться с менеджером</a>
        {prime_cart_btn(it)}
        <a class="btn" href="tel:{m['phone']}">{icon('phone')}Позвонить</a>
      </div>
      <p class="prime-note">Точную цену и наличие подтвердит менеджер {m['name']}.</p>
    </div>
  </div>
  {feats}
  <div class="pi-more{'' if side else ' is-one'}">
    <section class="pi-box glass"><h2>Характеристики</h2><dl class="pi-specs">{specs}</dl></section>
    {f'<div class="pi-side">{side}</div>' if side else ''}
  </div>
  <section class="sec"><div class="sec-head"><h2>Похожие товары</h2><a href="/prime/">Все товары</a></div><div class="pi-sims">{sim}</div></section>
</div>
<script>
(function(){{
  var S={json.dumps(sets, ensure_ascii=False)},NAME={json.dumps(it['name'], ensure_ascii=False)},FROM={it['from']},BASE={json.dumps(m['tg'])};
  var tr=document.getElementById('pi-track'),th=document.getElementById('pi-ths'),tg=document.getElementById('pi-tg'),arr=document.querySelectorAll('.pi-arr'),alt=tr.querySelector('img').alt,wish=0;
  function cur(){{return Math.round(tr.scrollLeft/tr.clientWidth)}}
  function mark(i){{th.querySelectorAll('.pi-th').forEach(function(b,k){{b.classList.toggle('is-on',k===i)}})}}
  function go(i,fast){{var n=tr.children.length;wish=(i+n)%n;tr.scrollTo({{left:wish*tr.clientWidth,behavior:fast?'auto':'smooth'}});mark(wish)}}
  tr.addEventListener('scroll',function(){{clearTimeout(tr._t);tr._t=setTimeout(function(){{wish=cur();mark(wish)}},90)}});
  window.addEventListener('resize',function(){{go(wish,true)}});
  th.addEventListener('click',function(e){{var b=e.target.closest('.pi-th');if(b)go([].indexOf.call(th.children,b))}});
  var ds=document.querySelectorAll('.pi-info .pc-ds');
  function step(k){{var n=tr.children.length,j=wish+k;if(ds.length>1&&(j<0||j>=n)){{var c=[].indexOf.call(ds,document.querySelector('.pi-info .pc-ds.is-on'));slide(ds[(c+k+ds.length)%ds.length],k);return}}go(j)}}
  var busy=0;function img(x){{var s=document.createElement('div'),im=new Image();s.className='pi-slide'+(x[1]?' is-scene':'');im.width=960;im.height=720;im.alt=alt;im.src=x[0];s.appendChild(im);return s}}
  function slide(d,k){{if(busy)return;busy=1;var p=S[d.dataset.id],s=img(p[k<0?p.length-1:0]),w=tr.clientWidth;tr.style.scrollSnapType='none';var a,b;if(k>0){{tr.appendChild(s);a=tr.scrollLeft;b=(tr.children.length-1)*w}}else{{tr.insertBefore(s,tr.firstChild);a=w;b=0;tr.scrollLeft=w}}on(dots,d);document.getElementById('pi-color').textContent=d.getAttribute('aria-label');var t0=Date.now();(function f(){{var q=Math.min(1,(Date.now()-t0)/380);tr.scrollLeft=a+(b-a)*(1-Math.pow(1-q,3));if(q<1)return setTimeout(f,15);pick(d,k<0);tr.style.scrollSnapType='';busy=0}})()}}
  function pre(){{var c=[].indexOf.call(ds,document.querySelector('.pi-info .pc-ds.is-on'));if(c<0)return;[1,-1].forEach(function(k){{var p=S[ds[(c+k+ds.length)%ds.length].dataset.id];(new Image()).src=p[k<0?p.length-1:0][0]}})}}
  arr[0].onclick=function(){{step(-1)}};arr[1].onclick=function(){{step(1)}};
  var tx=null,tw=0;tr.addEventListener('touchstart',function(e){{tx=e.touches[0].clientX;tw=cur()}},{{passive:true}});
  tr.addEventListener('touchend',function(e){{if(tx===null)return;var dx=e.changedTouches[0].clientX-tx,n=tr.children.length;tx=null;if(ds.length>1&&((dx<-40&&tw===n-1)||(dx>40&&tw===0)))step(dx<0?1:-1)}},{{passive:true}});
  function msg(extra,from){{tg.href=BASE+'?text='+encodeURIComponent('Здравствуйте! Интересует '+NAME+extra+' (от $'+from+') из PS Shop Prime. Подскажите точную цену и наличие.')}}
  function on(list,x){{list.forEach(function(b){{var y=b===x;b.classList.toggle('is-on',y);b.setAttribute('aria-checked',y)}})}}
  var dots=document.querySelectorAll('.pi-info .pc-dot'),vars=document.querySelectorAll('.pi-info .pc-var');
  function pick(d,last){{
    on(dots,d);document.getElementById('pi-color').textContent=d.getAttribute('aria-label');
    var p=S[d.dataset.id],lab=th.querySelector('.pi-th').getAttribute('aria-label').replace(/\\d+/,'');
    tr.innerHTML='';th.innerHTML='';
    p.forEach(function(x,i){{
      var s=document.createElement('div'),b=document.createElement('button');s.className='pi-slide'+(x[1]?' is-scene':'');b.type='button';b.className='pi-th'+(x[1]?' is-scene':'');
      [s,b].forEach(function(el,k){{var im=new Image();im.width=k?96:960;im.height=k?72:720;im.alt=k?'':alt;im.src=x[0];el.appendChild(im)}});
      b.setAttribute('aria-label',lab+(i+1));tr.appendChild(s);th.appendChild(b);
    }});
    th.hidden=p.length<2;arr.forEach(function(a){{a.hidden=p.length<2&&ds.length<2}});go(last?p.length-1:0,true);
    if(d.dataset.from){{var q=document.getElementById('pi-price');q.textContent=q.textContent.replace(/\\d+/,d.dataset.from)}}
    msg((d.dataset.from?', дизайн: ':', цвет: ')+d.dataset.name,d.dataset.from||FROM);
    try{{history.replaceState(null,'','#'+d.dataset.id)}}catch(e){{}}
    if(ds.length>1)pre();
  }}
  var RM=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  function swapIn(im,dir){{if(!im||!im.animate||RM)return;im.classList.add('pc-swap');im.animate([{{opacity:0,transform:'translateX('+(48*dir)+'px) scale(.86) rotate('+(6*dir)+'deg)'}},{{opacity:1,transform:'translateX('+(-5*dir)+'px) scale(1.03) rotate('+(-1*dir)+'deg)',offset:.65}},{{opacity:1,transform:'none'}}],{{duration:460,easing:'cubic-bezier(.2,.8,.2,1)'}})}}
  function swapOut(im,dir,src,done){{var n=new Image(),ready=0,gone=0,end=0,a;function fin(){{if(ready&&gone&&!end){{end=1;done();if(a)a.cancel()}}}}n.onload=n.onerror=function(){{ready=1;fin()}};n.src=src;if(n.complete)ready=1;
    if(!im||!im.animate||RM){{gone=1;return fin()}}im.classList.add('pc-swap');a=im.animate([{{opacity:1,transform:'none'}},{{opacity:0,transform:'translateX('+(-40*dir)+'px) scale(.9) rotate('+(-5*dir)+'deg)'}}],{{duration:180,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'}});a.onfinish=function(){{gone=1;fin()}}}}
  function pickAnim(d){{
    var was=[].indexOf.call(dots,document.querySelector('.pi-info .pc-dot.is-on')),now=[].indexOf.call(dots,d);if(was===now||busy)return;
    var dir=now>was?1:-1,sl=tr.children[wish],im=sl&&sl.querySelector('img');busy=1;on(dots,d);document.getElementById('pi-color').textContent=d.getAttribute('aria-label');
    swapOut(im,dir,S[d.dataset.id][0][0],function(){{pick(d);var n=tr.children[0]&&tr.children[0].querySelector('img');swapIn(n,dir);[].forEach.call(th.querySelectorAll('img'),function(x,i){{if(x.animate&&!RM)x.animate([{{opacity:0,transform:'translateY(8px)'}},{{opacity:1,transform:'none'}}],{{duration:260,delay:40*i,easing:'ease-out',fill:'backwards'}})}});busy=0}});
  }}
  dots.forEach(function(d){{d.addEventListener('click',function(){{pickAnim(d)}});if(location.hash==='#'+d.dataset.id)pick(d)}});
  if(ds.length>1)setTimeout(pre,1500);
  vars.forEach(function(v){{v.addEventListener('click',function(){{on(vars,v);var p=document.getElementById('pi-price');p.textContent=p.textContent.replace(/\\d+/,v.dataset.from);msg(', вариант: '+v.dataset.name,v.dataset.from)}})}});
}})();
</script>'''
    title, desc = f"{it['name']} в Ташкенте: цена от ${it['from']} | PS SHOP", f"{it['name']}: цена от ${it['from']}, характеристики, комплект и фото. {pg['about']}"
    # заголовок и описание собраны из частей: их перевод собираем из тех же частей
    i18n_uz.UZ[title] = f"Toshkentda {t(it['name'])}: narxi ${it['from']} dan | PS SHOP"
    i18n_uz.UZ[desc] = f"{t(it['name'])}: narxi ${it['from']} dan, xususiyatlari, to‘plami va rasmlari. {t(pg['about'])}"
    prices = [v['from'] for v in it.get('variants', [])] or [c['from'] for c in it.get('colors', []) if c.get('from')] or [it['from']]
    ld = {'@context': 'https://schema.org', '@type': 'Product', 'name': it['name'], 'description': pg['about'],
          'image': [SITE_URL + p[0] for p in photos], 'offers': {'@type': 'AggregateOffer', 'priceCurrency': 'USD', 'lowPrice': min(prices)} | ({'highPrice': max(prices)} if len(prices) > 1 else {})}
    return layout(title=title, desc=desc, path=f"/prime/{it['id']}/", page='prime', og_image=SITE_URL + photos[0][0], og_type='product', body=body,
                  extra_head=f'<script type="application/ld+json" data-tr>{json.dumps(ld, ensure_ascii=False)}</script>\n', lcp=photos[0][0])


GUARANTEES = [
    ('Игра работает', 'Игра запустится и будет работать. Если что-то пойдёт не так, разберёмся сразу, а не «когда-нибудь».'),
    ('Замена или возврат', 'Если проблему не получилось решить, заменим игру или вернём деньги. Без долгих споров.'),
    ('Аккаунт в безопасности', 'Игра ставится через отдельного пользователя на консоли. Ваш личный профиль и данные остаются нетронутыми.'),
    ('Понятная инструкция', 'Пришлём подробную пошаговую инструкцию. Справится даже тот, кто впервые держит джойстик.'),
    ('На связи 24/7', 'Не пропадаем после оплаты. Пишите в любое время: подскажем, поможем, быстро решим.'),
]


def guarantees_block():
    cards = ''.join(f'''<article class="gcard glass"><div class="perk-ic">{icon('shield' if i < 3 else 'chat' if i == 4 else 'check')}</div><h3>{E(t)}</h3><p>{E(d)}</p></article>'''
                    for i, (t, d) in enumerate(GUARANTEES))
    return f'''<section class="sec wrap"><div class="sec-head"><h2>Гарантии</h2><a href="/reviews/">Отзывы клиентов</a></div>
<div class="gcards">{cards}</div></section>'''


def page_install():
    steps = [
        ('Получаете данные аккаунта', 'После оплаты пришлём логин и пароль от аккаунта с игрой, плюс подробную инструкцию.'),
        ('Добавляете нового пользователя', 'На PlayStation выберите «Добавить пользователя» и войдите с нашими данными. Ваш аккаунт остаётся на месте: на одной консоли помещается до 16 аккаунтов.'),
        ('Открываете Библиотеку', 'Войдите в новый профиль и откройте «Библиотеку». Игра уже ждёт там.'),
        ('Устанавливаете и играете', 'Нажмите «Загрузить», дождитесь окончания установки и запускайте игру.'),
        ('Мы рядом на каждом шаге', 'Если что-то непонятно, пишите в Telegram: подскажем по шагам или подключим дистанционно. Всё под ключ.'),
    ]
    items = ''.join(f'''<li class="istep glass"><b class="grad-text">{i + 1}</b><div><h3>{E(t)}</h3><p>{E(d)}</p></div></li>''' for i, (t, d) in enumerate(steps))
    body = f'''<div class="wrap">
  <div class="page-head lg"><h1>Как происходит установка</h1><p>Пять простых шагов, и игра на вашей консоли. Приезжать никуда не нужно, а если запутаетесь, проведём за руку.</p></div>
  <ol class="isteps">{items}</ol>
  <div class="rent-cta"><a class="btn btn-main" href="/catalog/">Выбрать игру</a><a class="link-quiet" href="{CONTACTS['manager']}" target="_blank" rel="noopener">{icon('tg')}Задать вопрос в Telegram</a></div>
</div>
{guarantees_block()}'''
    return layout(title='Как происходит установка игры — PS SHOP', path='/install/', page='install',
                  desc='Как установить игру из PS SHOP на PS4 или PS5: пять простых шагов, инструкция и поддержка 24/7.', body=body)


def page_stub(path, page, title, h1, text):
    body = f'''<div class="wrap"><div class="page-head lg"><h1>{h1}</h1><p>{text}</p></div>
<p style="margin-top:24px"><a class="btn btn-main" href="{CONTACTS['manager']}" target="_blank" rel="noopener">{icon('tg')}Написать в Telegram</a></p></div>'''
    return layout(title=title, desc=text, path=path, page=page, body=body)


def page_404():
    body = f'''<div class="wrap"><div class="empty glass" style="margin-top:60px"><h3>Такой страницы нет</h3><p>Возможно, игру убрали из каталога. Посмотрите похожие или напишите нам.</p>
<a class="btn btn-main" href="/catalog/">Открыть каталог</a></div></div>'''
    return layout(title='Страница не найдена — PS SHOP', desc='Страница не найдена', path='/404.html', body=body)


# ---------- данные для браузера ----------
from search_aliases import search_words  # noqa: E402  (русские названия, прозвища, транслит)


def catalog_json(games):
    rows = []
    genres = game_genres()
    for g in games:
        rows.append({'id': g['id'], 't': g['title'], 's': search_words(g['title']), 'o': [[o['key'], o['price']] for o in g['opts']],
                     'pl': g['plats'], 'm': g['min'], 'p': g['post'],
                     'f': [k for k in ('pre', 'hit', 'new', 'vr', 'coop') if g.get(k)] + (['sale'] if g.get('promo_until') else []) + (['voice'] if g.get('lang') == 'voice' else [])
                     + (['ru'] if g.get('lang') in ('voice', 'subs') else []) + genres.get(g['id'], []),
                     'r': g['rel'].isoformat() if g['rel'] else None,
                     'od': {o['key']: o['old'] for o in g['opts'] if o.get('old')}}
                    | ({'d': default_opt(g)['key']} if g['id'] in DEFAULT_ED else {})
                    | ({'ps': g['plus']} if g.get('plus') else {}))
    return rows


VERSION = dt.datetime.now(TZ).strftime('%Y%m%d%H%M')


def make_thumbs():
    """Обложки 420x560 для карточек (чёткие на телефоне) (полные 600x800 — для страницы игры)."""
    from PIL import Image
    src = os.path.join(ROOT, 'src', 'static', 'covers')
    dst = os.path.join(DIST, 'static', 'covers', 'sm')
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(src):
        if f.endswith('.webp'):
            Image.open(os.path.join(src, f)).resize((420, 560), Image.LANCZOS).save(os.path.join(dst, f), 'WEBP', quality=80, method=6)


def with_base(text):
    """Добавляет путь сайта к ссылкам вида /catalog/, /static/… (нужно, пока сайт живёт не в корне домена)."""
    if not BASE:
        return text
    text = re.sub(r'(href|src|action)="/(?!/)', lambda m: f'{m.group(1)}="{BASE}/', text)
    return text.replace("url('/static/", f"url('{BASE}/static/")


def to_uz(page):
    """Узбекская версия готовой русской страницы (живёт в корне сайта): переводим тексты."""
    keep = {}

    revs = {str(r['id']): r for r in load_reviews()}

    def ld_uz(x):
        return {k: ld_uz(v) for k, v in x.items()} if isinstance(x, dict) else i18n_uz.tr(x) if isinstance(x, str) else x

    def hold(m):  # скрипты не трогаем, отзывы берём в переводе из data/reviews.json
        block = m.group(0)
        if block.startswith('<script type="application/ld+json" data-tr>'):
            a = block.index('>') + 1
            block = block[:a] + json.dumps(ld_uz(json.loads(block[a:-9])), ensure_ascii=False) + '</script>'
        rid = re.match(r'<article class="rev glass" data-rid="(\d+)"', block)
        if rid and rid.group(1) in revs:
            block = review_card(revs[rid.group(1)], clamp='is-clamp' in block, lang='uz')
        keep[f'@@K{len(keep)}@@'] = block
        return f'@@K{len(keep) - 1}@@'
    page = re.sub(r'<script.*?</script>|<article class="rev.*?</article>', hold, page, flags=re.S)
    # скидка на баннере главной: сумма и срок по-узбекски
    oy = dict(zip(MONTHS, 'yanvar fevral mart aprel may iyun iyul avgust sentabr oktabr noyabr dekabr'.split()))
    page = re.sub(r'<b>Скидка −([\d\s\xa0\u202f]+) сум</b> <span>на Ultimate до (\d+) (\w+)</span>',
                  lambda m: f'<b>−{m[1]} so‘m chegirma</b> <span>Ultimate uchun, {m[2]}-{oy.get(m[3], m[3])}gacha</span>', page)
    # «от 229 000 сум» -> «229 000 so‘m dan»: по-узбекски «от» ставится после числа
    page = re.sub(r'<span class="from">от</span>((?:<s>[^<]*</s>)?[^<]*)<small>сум</small>', r'\1<small>so‘m dan</small>', page)
    page = re.sub(r'<span class="num">от ([^<]+)</span> <small style="display:inline">сум</small>', r'<span class="num">\1</span> <small style="display:inline">so‘m dan</small>', page)
    for ru_t, uz_t in i18n_uz.TITLES.items():
        page = page.replace(ru_t.upper(), uz_t.upper()).replace(E(ru_t.upper()), E(uz_t.upper()))
    page = re.sub(r'>([^<>]+)<', lambda m: '>' + i18n_uz.tr(m.group(1)) + '<', page)
    page = re.sub(r'((?:aria-label|placeholder|content|alt|title)=")([^"]*)(")', lambda m: m.group(1) + E(i18n_uz.tr(html.unescape(m.group(2)))) + m.group(3), page)
    page = page.replace('<html lang="ru" translate="no">', '<html lang="uz" translate="no">').replace('content="ru_RU"', 'content="uz_UZ"')
    page = re.sub(r'<a class="icon-btn lang-btn" id="lang-btn" href="[^"]*" data-alt="([^"]*)" hreflang="uz" aria-label="[^"]*">UZ</a>',
                  r'<a class="icon-btn lang-btn" id="lang-btn" href="/ru\1" hreflang="ru" aria-label="Русский">RU</a>', page)
    for k, v in keep.items():
        page = page.replace(k, v)
    return page


def to_ru(page):
    """Русская версия живёт в /ru/: ссылки на страницы ведём туда же, адрес страницы — /ru/..."""
    page = page.replace('/static/fonts/manrope-latin.woff2" crossorigin', '/static/fonts/manrope-cyrillic.woff2" crossorigin')
    page = page.replace('/static/fonts/unbounded-latin.woff2" crossorigin', '/static/fonts/unbounded-cyrillic.woff2" crossorigin')
    page = re.sub(r'(href|action)="/(?!/|static/|favicon|ru/)', r'\1="/ru/', page)
    page = page.replace('href="/ru/" data-alt=', 'href="/" data-alt=')  # кнопка UZ ведёт на узбекскую версию
    page = re.sub(r'(<a class="icon-btn lang-btn" id="lang-btn" href=")/ru(/[^"]*)(" data-alt)', r'\1\2\3', page)
    page = re.sub(r'(<link rel="canonical" href="{0})(/[^"]*")'.format(re.escape(SITE_URL)), r'\1/ru\2', page)
    page = re.sub(r'(<meta property="og:url" content="{0})(/[^"]*")'.format(re.escape(SITE_URL)), r'\1/ru\2', page)
    return page


def redirect_stub(target):
    """Старые адреса /uz/... перекидывают на новые (узбекский теперь в корне)."""
    return (f'<!doctype html><html lang="uz" translate="no"><head><meta name="google" content="notranslate"><meta charset="utf-8"><title>PS SHOP</title>'
            f'<link rel="canonical" href="{SITE_URL}{target}"><meta http-equiv="refresh" content="0; url={target}">'
            f'<meta name="robots" content="noindex"></head><body><a href="{target}">PS SHOP</a></body></html>')


def write(rel, text):
    if rel.endswith('.html'):
        page_path = '/' + rel[:-len('index.html')] if rel.endswith('index.html') else '/' + rel
        for out_rel, content in ((rel, to_uz(text)), (os.path.join('ru', rel), to_ru(text)),
                                 (os.path.join('uz', rel), redirect_stub(page_path))):
            path = os.path.join(DIST, out_rel)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, 'w', encoding='utf-8').write(with_base(content))
        return
    path = os.path.join(DIST, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'w', encoding='utf-8').write(text)


def main():
    games = load()
    if os.path.exists(DIST):
        shutil.rmtree(DIST)
    shutil.copytree(os.path.join(ROOT, 'src', 'static'), os.path.join(DIST, 'static'))
    shutil.copy(os.path.join(ROOT, 'src', 'static', 'favicon.ico'), os.path.join(DIST, 'favicon.ico'))
    make_thumbs()
    write('index.html', page_home(games))
    write('catalog/index.html', page_catalog(games))
    for g in games:
        write(f'game/{g["id"]}/index.html', page_game(g, games))
    sv = load_services()
    write('subscriptions/index.html', page_subs(sv))
    write('rent/index.html', page_rent(sv))
    write('prime/index.html', page_prime())
    pr, pages = load_prime(), prime_pages()
    for it in pr['items']:
        write(f'prime/{it["id"]}/index.html', page_prime_item(it, pr, pages[it['id']]))
    # лимитированные серии объединены с кастомами (№74): старый адрес ведёт на новую страницу
    for pref, lang in (('', 'uz'), ('ru', 'ru')):
        out = os.path.join(DIST, pref, 'prime', 'dualsense-limited', 'index.html')
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, 'w', encoding='utf-8') as f:
            f.write(redirect_stub(f'{"/" + pref if pref else ""}/prime/dualsense-custom/').replace('lang="uz"', f'lang="{lang}"'))
    write('install/index.html', page_install())
    write('reviews/index.html', page_reviews(load_reviews()))
    write('about/index.html', page_about())
    write('privacy/index.html', page_privacy())
    konkurs = with_base(page_konkurs())  # только русский: пишем мимо write(), один текст на оба адреса
    for rel in ('konkurs', os.path.join('ru', 'konkurs'), os.path.join('uz', 'konkurs')):
        os.makedirs(os.path.join(DIST, rel), exist_ok=True)
        with open(os.path.join(DIST, rel, 'index.html'), 'w', encoding='utf-8') as f:
            f.write(konkurs)
    os.makedirs(os.path.join(DIST, 'admin'), exist_ok=True)  # одна страница, без перевода и без карты сайта
    open(os.path.join(DIST, 'admin', 'index.html'), 'w', encoding='utf-8').write(page_admin())
    write('promos/index.html', page_promos(games, sv))
    # старые адреса игр-дублей (data/redirects.json: {"старый-id": "новый-id"}) ведут на оставленную карточку
    rd_file = os.path.join(ROOT, 'data', 'redirects.json')
    ids = {g['id'] for g in games}
    for old, new in (json.load(open(rd_file, encoding='utf-8')).items() if os.path.exists(rd_file) else []):
        if new not in ids or old in ids:
            continue
        for pref, lang in (('', 'uz'), ('/ru', 'ru')):
            target = f'{pref}/game/{new}/'
            out = os.path.join(DIST, pref.strip('/'), 'game', old, 'index.html')
            os.makedirs(os.path.dirname(out), exist_ok=True)
            open(out, 'w', encoding='utf-8').write(redirect_stub(target).replace('lang="uz"', f'lang="{lang}"').replace('<title>PS SHOP</title>', '<title>PS SHOP</title>'))
    write('404.html', page_404())
    rows = catalog_json(games)
    for p in sv['psplus'] + [sv['eaplay']]:
        rows.append({'id': p['id'], 't': ('PS Plus ' if p['id'].startswith('ps-plus') else '') + p['name'], 'k': 'sub',
                     'o': [[months(m), v] for m, v in p['prices'].items()], 'pl': [], 'm': min(p['prices'].values()), 'f': [], 's': '',
                     'od': {months(m): v for m, v in p.get('old', {}).items()}})
    rows += prime_catalog_rows()
    write('static/catalog.json', json.dumps(rows, ensure_ascii=False, separators=(',', ':')))
    write('static/sub-games.json', json.dumps(sub_games_json(), ensure_ascii=False, separators=(',', ':')))
    urls = ['/', '/catalog/', '/subscriptions/'] + (['/rent/'] if RENT_ACTIVE else []) + ['/prime/', '/install/', '/reviews/', '/about/', '/promos/'] + [f'/prime/{x["id"]}/' for x in pr['items']] + [f'/game/{g["id"]}/' for g in games]
    write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
          + ''.join(f'<url><loc>{SITE_URL}{u}</loc></url>\n<url><loc>{SITE_URL}/ru{u}</loc></url>\n' for u in urls) + '</urlset>\n')
    # подтверждение прав в Яндекс Вебмастере (файл в корне сайта)
    write('yandex_14c1c6187466aca3.html', '<html>\n    <head>\n        <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n    </head>\n    <body>Verification: 14c1c6187466aca3</body>\n</html>\n')
    write('sw.js', open(os.path.join(ROOT, 'src', 'static', 'sw.js'), encoding='utf-8').read())
    write('robots.txt', f'User-agent: *\nAllow: /\nSitemap: {SITE_URL}/sitemap.xml\n')
    if SITE_URL.startswith('https://psshop.uz'):
        open(os.path.join(DIST, 'CNAME'), 'w').write('psshop.uz\n')
    print(f'Собрано: {len(games)} игр, {len(urls)} страниц -> dist/')


if __name__ == '__main__':
    main()
