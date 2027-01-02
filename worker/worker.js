/**
 * PS SHOP — Cloudflare Worker.
 *
 * 1. POST /order  — принимает заявку с сайта и отправляет её Наилю в Telegram-бота.
 * 2. POST /event  — считает, какие игры чаще кладут в корзину (для полки «Хиты»).
 *    GET  /hits   — отдаёт эти счётчики сборщику сайта.
 *    POST /visit  — анонимная сводка визита (источник, страницы, корзина, заказ) в лист «Посетители» таблицы.
 * 3. По расписанию (каждые 10 минут) запускает в GitHub обновление каталога из канала.
 * 4. POST /tgpost — кнопки «Опубликовать / Отмена» бота публикации постов (см. раздел 4 ниже).
 *
 * Настройки (Cloudflare → Workers → psshop → Settings → Variables and Secrets):
 *   BOT_TOKEN   секрет: токен бота от @BotFather
 *   CHAT_ID     кому слать заявки (ID Наиля)
 *   GH_TOKEN    секрет: ключ GitHub с правом запускать Actions в репозитории
 *   GH_REPO     naildominant/Ps-shop-test
 *   ALLOWED     адреса сайта через запятую (https://psshop.uz,https://www.psshop.uz)
 *   SHEET_URL   адрес Google Apps Script — копия каждой заявки строкой в Google Таблицу (необязательно)
 *   SHEET_TOKEN пароль для таблицы (тот же, что в скрипте таблицы)
 *   TGPOST_BOT_TOKEN, TGPOST_SECRET, TGPOST_OWNER  секреты бота публикации постов (раздел 4)
 * Хранилище KV с именем STORE: ограничение частоты заявок и счётчики корзины.
 */

import { Auth } from './auth.js';
import { handleKonkurs, konkursBot, conf as ngConf } from './konkurs.js';
export { Auth };

const MAX_ORDERS_PER_10_MIN = 5;
const money = (n) => Number(n || 0).toLocaleString('ru-RU').replace(/ |,/g, ' ');
const esc = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED || '').split(',').map((s) => s.trim()).filter(Boolean);
  const ok = allowed.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : (allowed[0] || '*'),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

async function tooMany(env, ip) {
  if (!env.STORE) return false;
  const key = `rl:${ip}`;
  const n = Number(await env.STORE.get(key)) || 0;
  if (n >= MAX_ORDERS_PER_10_MIN) return true;
  await env.STORE.put(key, String(n + 1), { expirationTtl: 600 });
  return false;
}

// 18.12 Prime (консоли и аксессуары): своя корзина на сайте, без выбора консоли, цены «от $N»; заявка уходит в рабочую группу Prime.
const isPrimeOrder = (o) => Array.isArray(o.items) && o.items.length > 0 && o.items.every((i) => /^prime:/.test(String(i.id || '')) || /^PRIME · /.test(String(i.title || '')));
const itemLine = (i, k, e = (x) => x) => `${k + 1}. ${e(i.title)} (${e(i.option)})${Number(i.price) ? ` — ${money(i.price)} uzs` : ''}`;
const PRIME_MANAGER = 'https://t.me/para_dise08';
async function primeChat(env) { // куда слать заявки Prime: PRIME_CHAT_ID в настройках, иначе группа, куда Наиль добавил бота (KV prime:chat), иначе Наилю
  return env.PRIME_CHAT_ID || (env.STORE ? await env.STORE.get('prime:chat') : '') || '';
}
// 18.12 Наиль: сообщение Prime в группе — коротко: кто, телефон один раз, что хочет, ссылка в Telegram, сумма, время.
const primeItem = (i) => { const t = String(i.title || '').replace(/^PRIME · /, ''); const op = String(i.option || ''); return `🛒 ${esc(t)}${op && !/^от \$/.test(op) ? ` (${esc(op)})` : ''}`; };
const parseUsd = (t) => { const d = Math.round(Number(String(t || '').replace(/[\s,]/g, '').replace(/[^\d.]/g, ''))); return d > 0 && d < 1e6 ? d : 0; };
function primeMessage(o, n, t) {
  const contact = String(o.contact || '').trim();
  const url = writeUrl(contact);
  const time = new Date(Number(t) || Date.now()).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return [
    `👑 <b>Новый клиент, новый заказ${n ? ` №${ON(n)}` : ''}</b>`,
    '',
    `👤 ${esc(o.name)}`,
    `📞 ${esc(contact)}`,
    ...(o.tg ? [`✈️ ${esc(o.tg)}`] : []),
    ...(url ? [`✍️ <a href="${esc(url)}">Написать в Telegram</a>`] : []),
    '',
    ...(o.items || []).slice(0, 30).map(primeItem),
    `💰 <b>${Number(o.usd) > 0 ? `от $${Number(o.usd)}` : 'цену уточнить'}</b>`,
    `🕒 ${time}`,
  ].join('\n');
}
function orderMessage(o, n) {
  const prime = isPrimeOrder(o);
  if (prime) return primeMessage(o, n);
  const items = (o.items || []).slice(0, 30).map((i, k) => itemLine(i, k, esc)).join('\n');
  const contact = String(o.contact || '').trim();
  const tgUser = contact.match(/^@?([a-zA-Z][a-zA-Z0-9_]{4,31})$/);
  const phone = contact.replace(/[^\d+]/g, '');
  const link = tgUser ? `https://t.me/${tgUser[1]}` : (phone.length >= 9 ? `tel:${phone}` : '');
  const time = new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return [
    prime ? `👑 <b>Новая заявка Prime с сайта${n ? ` №${ON(n)}` : ''}</b>` : `🛒 <b>Новая заявка с сайта${n ? ` №${ON(n)}` : ''}</b>`,
    '',
    `👤 ${esc(o.name)}`,
    `📞 ${esc(contact)}${link ? `  ${link}` : ''}`,
    ...(o.tg ? [`✈️ ${esc(o.tg)}`] : []),
    ...(prime ? [] : [`🎮 Консоль: ${esc(o.console)}`]),
    '',
    items,
    '',
    prime ? `💰 <b>Итого: ${Number(o.usd) > 0 ? `от $${Number(o.usd)}` : 'цену уточнить'}</b> (точную цену и наличие подтверждает менеджер)` : `💰 <b>Итого: ${money(o.total)} uzs</b>`,
    `🕒 ${time} (Ташкент)`,
  ].join('\n');
}

async function sendTelegram(env, text, extra, chat) {
  const r = await ordTg(env, 'sendMessage', { chat_id: chat || env.CHAT_ID, text, parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  return r.ok ? r.result.message_id : 0;
}

/* ---------- Google Таблица (CRM) ---------- */
// Скрипт таблицы универсальный: получает имя листа, заголовки и строку. Что и как писать, решает этот сервер,
// поэтому новые колонки добавляются здесь, без замены скрипта в Google.
const cell = (x) => (typeof x === 'string' && /^[=+\-@]/.test(x) ? `'${x}` : x); // защита от «формул» в тексте посетителя

async function sheetPost(env, payload) {
  if (!env.SHEET_URL) return;
  if (payload.values) payload.values = payload.values.map(cell);
  await fetch(env.SHEET_URL, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ token: env.SHEET_TOKEN || '', ...payload }),
  }).catch(() => {});
}

const ORDER_HEADER = ['Дата', 'Имя', 'Контакт', 'Консоль', 'Что заказали', 'Сумма, uzs', 'Язык сайта', 'Статус', 'Комментарий', 'Посетитель', '№ заявки', 'Оплачено, uzs', 'Статус изменён', 'Telegram'];

// Номер для людей = внутренний n + 1100 (T3 23.11): KV order:<n>, кнопки ord:<n>, а в сообщениях и CRM «№ заявки» — n+1100.
const ON = (n) => Number(n) + 1100;
function orderRow(o, n) {
  const items = (o.items || []).slice(0, 30).map((i) => `${i.title} (${i.option})${Number(i.price) ? ` — ${money(i.price)} uzs` : ''}`).join('\n');
  return [Date.now(), o.name, o.contact, o.console, items, Number(o.total) || 0, o.lang || 'ru', 'Новая', '', String(o.vid || '').slice(0, 12), n ? String(ON(n)) : '', '', '', o.tg || ''];
}

async function toSheet(env, row) {
  const n = row[10];
  await sheetPost(env, { sheet: 'Заявки', header: ORDER_HEADER, dates: [0, 12].filter((i) => row[i] !== ''), values: row, ...(n ? { key: n, keyCol: '№ заявки' } : {}) });
}

/* ---------- База клиентов (листы «Клиенты» и «Клиенты Prime», скрипт docs/google-sheet-clients.gs) ---------- */
// Клиент = телефон. Строку собирает скрипт таблицы из «Заявок» и «Посетителей»; сервер только говорит, кого пересчитать.
// KV cvid:<номер посетителя> — чьи будущие визиты дописывать клиенту. Сбой здесь не влияет на приём заявки.
function normPhone(s) {
  const t = String(s || '').trim();
  if (/[a-zA-Zа-яА-Я@]/.test(t)) return '';
  let d = t.replace(/\D/g, '');
  const plus = t.startsWith('+');
  if (!plus && d.length === 10 && d.startsWith('8')) d = d.slice(1);
  if (!plus && d.length === 9) d = `998${d}`;
  return d.length >= 10 && d.length <= 15 ? `+${d}` : '';
}
const tgName = (x) => { const m = String(x || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').match(/^@?([a-zA-Z][a-zA-Z0-9_]{4,31})$/); return m ? `@${m[1]}` : ''; };
const clientSync = (env, c) => sheetPost(env, { op: 'client', ...c });
async function rememberClient(env, vid, list, phone) {
  if (!env.STORE || !/^[a-z0-9]{4,12}$/.test(vid)) return;
  const was = JSON.parse((await env.STORE.get(`cvid:${vid}`)) || '{}');
  if (was[list] === phone) return;
  await env.STORE.put(`cvid:${vid}`, JSON.stringify({ ...was, [list]: phone }), { expirationTtl: 60 * 60 * 24 * 365 });
}

const VISIT_HEADER = ['Начало визита', 'Посетитель', 'Визит №', 'Новый', 'Источник', 'Откуда пришёл', 'Метка рекламы',
  'Первая страница', 'Страниц', 'Минут на сайте', 'Смотрел игры', 'Клал в корзину', 'Заказ', 'Сумма заказа', 'Устройство', 'Язык', 'Город', 'Код визита',
  'Путь по сайту', 'Искал', 'Спрашивал в чате', 'Положил в корзину', 'Другие действия', 'Простыми словами'];

function sourceOf(v) {
  const ref = String(v.ref || '').toLowerCase();
  const NAMES = { instagram: 'Instagram', ig: 'Instagram', telegram: 'Telegram', tg: 'Telegram', google: 'Google', yandex: 'Яндекс', youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook' };
  if (v.utm) return NAMES[String(v.utm).toLowerCase()] || String(v.utm);
  if (/t\.me|telegram/.test(ref) || (!ref && v.tg)) return 'Telegram';
  if (/instagram/.test(ref) || (!ref && v.ig)) return 'Instagram';
  if (!ref) return 'Прямой заход';
  if (/google/.test(ref)) return 'Google';
  if (/yandex|ya\.ru/.test(ref)) return 'Яндекс';
  if (/facebook|fb\./.test(ref)) return 'Facebook';
  if (/youtube/.test(ref)) return 'YouTube';
  if (/tiktok/.test(ref)) return 'TikTok';
  return 'Другой сайт';
}

const fmtSec = (s) => (s < 60 ? `${s} с` : `${Math.floor(s / 60)} мин${s % 60 ? ` ${s % 60} с` : ''}`);
const quote = (a) => a.map((x) => `«${x}»`).join(', ');
const uniq = (a) => [...new Set(a.filter(Boolean))];
const TG_NAMES = { gaynullin_nail: 'менеджеру', psshopgo: 'в канал', xpsshopotziv: 'в отзывы' };

function visitRow(v, cf) {
  const str = (x, n) => String(x ?? '').slice(0, n);
  const ev = (Array.isArray(v.ev) ? v.ev : []).slice(0, 120).map((e) => ({ t: Number(e.t) || 0, k: str(e.k, 12), v: str(e.v, 80), d: Number(e.d) || 0 }));
  const dur = Math.min(Number(v.dur) || 0, 86400);
  const of = (k) => ev.filter((e) => e.k === k).map((e) => e.v);
  const pages = ev.filter((e) => e.k === 'page');
  const path = pages.map((p, i) => {
    const next = pages[i + 1] ? pages[i + 1].t : dur;
    return `${p.v} (${fmtSec(Math.max(0, next - p.t))}${p.d >= 90 ? ', до конца' : p.d >= 30 ? `, долистал ${p.d}%` : ''})`;
  }).join(' → ');
  const searches = uniq(of('search')), notFound = uniq(of('notfound')), chat = uniq(of('chat'));
  const adds = uniq(of('add')), removed = uniq(of('rm'));
  const tgs = uniq(of('tg').map((h) => TG_NAMES[(h.split('t.me/')[1] || '').split(/[/?]/)[0].toLowerCase()] || h));
  const other = [];
  const cnt = (k) => ev.filter((e) => e.k === k).length;
  if (cnt('cart')) other.push(`открывал корзину${cnt('cart') > 1 ? ` (${cnt('cart')} раза)` : ''}`);
  if (cnt('form')) other.push('начал заполнять заявку');
  if (removed.length) other.push(`убрал из корзины: ${removed.join(', ')}`);
  uniq(of('filter')).forEach((f) => other.push(`фильтр «${f}»`));
  uniq(of('sort')).forEach((s) => other.push(`сортировка «${s}»`));
  if (cnt('chat_open')) other.push('открывал чат');
  if (cnt('video')) other.push('смотрел видео');
  if (cnt('pad')) other.push(`подбросил геймпад${cnt('pad') > 1 ? ` ${cnt('pad')} раза` : ''}`);
  uniq(of('lang')).forEach((l) => other.push(`сменил язык на ${l === 'uz' ? 'узбекский' : 'русский'}`));
  if (tgs.length) other.push(`перешёл в Telegram: ${tgs.join(', ')}`);

  const src = sourceOf(v);
  const device = (v.mobile ? 'телефон' : 'компьютер') + (v.os ? `, ${str(v.os, 20)}` : '');
  const city = [str(cf.city, 40), str(cf.country, 4)].filter(Boolean).join(', ');
  const n = Number(v.n) || 1;
  const order = !!v.order, total = Number(v.total) || 0;
  const story = [
    `${n === 1 ? 'Новый посетитель' : `Вернулся (${n}-й визит)`}, ${src === 'Прямой заход' ? 'зашёл напрямую' : `пришёл из: ${src}`}; ${device}${city ? `; ${str(cf.city, 40) || city}` : ''}; ${v.lang === 'uz' ? 'узбекская' : 'русская'} версия.`,
    `Был на сайте ${fmtSec(dur)}, открыл ${pages.length || Number(v.pages) || 1} стр.: ${pages.slice(0, 10).map((p) => p.v).join(' → ')}${pages.length > 10 ? ' → …' : ''}.`,
    searches.length ? `Искал: ${quote(searches)}.` : '',
    notFound.length ? `Не нашёл на сайте: ${quote(notFound)}.` : '',
    chat.length ? `Спрашивал в чате: ${quote(chat)}.` : '',
    adds.length ? `Положил в корзину: ${adds.join(', ')}.` : '',
    tgs.length ? `Перешёл в Telegram ${tgs.join(', ')}.` : '',
    order ? `✅ Оформил заказ на ${money(total)} сум.`
      : cnt('form') ? '⚠️ Начал оформлять заказ, но не отправил.'
        : adds.length ? '⚠️ Положил в корзину, но не заказал.' : 'Ушёл без заказа.',
  ].filter(Boolean).join(' ');

  return [Number(v.start) || Date.now(), v.vid, n, n === 1 ? 'новый' : 'вернулся', src, str(v.ref, 80), str(v.camp, 60),
    str(v.land, 120), Number(v.pages) || pages.length || 1, Math.round(dur / 6) / 10,
    (Array.isArray(v.games) ? v.games : []).slice(0, 15).map((g) => str(g, 80)).join('; '), Math.min(Number(v.adds) || 0, 999),
    order ? 'да' : '', order ? total : '', device, v.lang === 'uz' ? 'uz' : 'ru', city, v.sid,
    path, searches.join('; '), chat.join('; '), adds.join('; '), other.join('; '), story];
}

// Визит с сайта -> строка в листе «Посетители» Google Таблицы. Если посетитель уже клиент (оставлял заявку), обновляем и его строку.
async function handleVisit(req, env, h, ctx) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!allowed.includes(origin) || !env.SHEET_URL) return new Response(null, { status: 204, headers: h });
  let v;
  try { const t = await req.text(); if (t.length > 24000) throw 0; v = JSON.parse(t); } catch { return new Response(null, { status: 400, headers: h }); }
  if (!/^[a-z0-9]{4,12}$/.test(v.sid || '') || !/^[a-z0-9]{4,12}$/.test(v.vid || '')) return new Response(null, { status: 400, headers: h });
  const send = sheetPost(env, { sheet: 'Посетители', header: VISIT_HEADER, dates: [0], key: v.sid, keyCol: 'Код визита', values: visitRow(v, req.cf || {}) });
  const all = send.then(async () => {
    const known = env.STORE ? JSON.parse((await env.STORE.get(`cvid:${v.vid}`)) || '{}') : {};
    for (const [list, phone] of Object.entries(known)) await clientSync(env, { list, phone, vid: v.vid });
  }).catch(() => {});
  if (ctx) ctx.waitUntil(all); else await all;
  return new Response(null, { status: 204, headers: h });
}

// База клиентов для Экосистемы 3105 (сервер-сервер, по секрету CLIENTS_KEY). Из браузера не открывается: без ключа 403.
// backfill: один раз перенести прежние заявки в базу (повтор безвреден).
async function handleClients(req, env) {
  const no = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  const key = req.headers.get('X-Clients-Key') || '';
  if (!env.CLIENTS_KEY || !sameStr(key, env.CLIENTS_KEY) || !env.SHEET_URL) return new Response('{"ok":false}', { status: 403, headers: no });
  const op = new URL(req.url).searchParams.get('op') === 'backfill' ? 'backfill' : 'read';
  if (op === 'backfill') {
    const r = await fetch(env.SHEET_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', body: JSON.stringify({ token: env.SHEET_TOKEN || '', op }) }).catch(() => null);
    const t = r && r.ok ? await r.text() : '';
    return new Response(JSON.stringify({ ok: t === 'ok' }), { status: t === 'ok' ? 200 : 502, headers: no });
  }
  const d = await clientsData(env);
  return new Response(d ? JSON.stringify(d) : '{"ok":false}', { status: d ? 200 : 502, headers: no });
}
async function clientsData(env) {
  if (!env.SHEET_URL) return null;
  const r = await fetch(env.SHEET_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', body: JSON.stringify({ token: env.SHEET_TOKEN || '', op: 'read' }) }).catch(() => null);
  let d = null; try { d = r && r.ok ? await r.json() : null; } catch { /* не ответ скрипта */ }
  if (!d || !d.ok) return null;
  if (env.STORE) { // заявки и цифры — те же, что в мини-приложении /orderapp
    const now = Date.now(), list = await oaLoad(env, false, now).catch(() => null);
    if (list) {
      // убранные из кабинета (по просьбе владельца): сами заявки и строки в таблице не удаляются
      const hidden = new Set(JSON.parse((await env.STORE.get('oa:hidden')) || '[]'));
      const shown = list.filter((e) => !hidden.has(e.n));
      d.orders = shown.slice().reverse().slice(0, 200); d.stats = oaStats(shown, now);
      // прошлые продажи, восстановленные из переписки: отдельный ключ без срока, в таблицу не пишутся
      let hist = null; try { hist = JSON.parse((await env.STORE.get('oa:hist')) || 'null'); } catch { /* битая запись */ }
      if (hist && Array.isArray(hist.orders)) {
        d.orders = [...d.orders, ...hist.orders].sort((a, b) => b.t - a.t);
        d.stats = oaStats([...shown, ...hist.orders].sort((a, b) => a.t - b.t), now);
        mergeHistClients(d, hist.clients || []);
      }
    }
  }
  return d;
}

// Клиент из истории с тем же телефоном, что и в таблице, не дублируется: числа складываются.
function mergeHistClients(d, clients) {
  const key = (s) => String(s || '').replace(/\D/g, '').slice(-9);
  const lists = d.lists || (d.lists = {}); lists.ps = lists.ps || []; lists.prime = lists.prime || [];
  const byPhone = new Map(lists.ps.filter((c) => key(c['Телефон'])).map((c) => [key(c['Телефон']), c]));
  for (const h of clients) {
    const c = key(h['Телефон']) && byPhone.get(key(h['Телефон']));
    if (!c) { lists.ps.push({ ...h }); continue; }
    for (const f of ['Заявок', 'Куплено заявок', 'Сумма покупок, uzs']) c[f] = (Number(c[f]) || 0) + (Number(h[f]) || 0);
    c['Ключ'] = h['Ключ'];
  }
}

/* ---------- аккаунты покупателей (worker/auth.js) ---------- */
async function authCall(env, op, d, extra = {}) {
  if (!env.AUTH) return { error: 'server' };
  const r = await env.AUTH.get(env.AUTH.idFromName('main')).fetch('https://auth/', { method: 'POST', body: JSON.stringify({ op, d, owner: env.CHAT_ID || '', ...extra }) });
  return r.json();
}
async function saveClient(env, c) {
  if (!c || !c.phone) return;
  await rememberClient(env, c.vid, c.list, c.phone);
  await clientSync(env, c);
}
// Отмечает в списках клиентов тех, у кого есть аккаунт на сайте. Владельцу добавляет и тех, кто зарегистрировался,
// а в таблицу не попал (сбой записи), чтобы список зарегистрированных был полным.
function markRegistered(data, accounts, addMissing) {
  const key = (s) => String(s || '').replace(/\D/g, '').slice(-9);
  const lists = data.lists || (data.lists = {}); lists.ps = lists.ps || []; lists.prime = lists.prime || [];
  const left = new Map(accounts.filter((a) => key(a.phone)).map((a) => [key(a.phone), a]));
  const found = new Set();
  for (const c of [...lists.ps, ...lists.prime]) if (left.has(key(c['Телефон']))) { c.reg = true; found.add(key(c['Телефон'])); }
  if (!addMissing) return;
  for (const [k, a] of left) if (!found.has(k)) lists.ps.push({ 'Дата регистрации': a.created, 'Имя': a.name, 'Телефон': a.phone, 'Telegram': a.tg, 'PlayStation': a.console, 'Заявок': 0, 'Куплено заявок': 0, 'Сумма покупок, uzs': 0, reg: true });
}
const AUTH_OPS = new Set(['prime', 'staffList', 'staffGrant', 'staffRevoke', 'register', 'login', 'me', 'update', 'password', 'logout', 'admin', 'tgApp', 'tgStart', 'tgPoll', 'pkRegStart', 'pkRegFinish', 'pkLoginStart', 'pkLoginFinish']);
const AUTH_STATUS = { auth: 401, too_many: 429, server: 502 };
async function handleAuth(req, env, h, ctx, op) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED || '').split(',').map((x) => x.trim()).filter(Boolean);
  const head = { ...h, 'Cache-Control': 'no-store' };
  if (!allowed.includes(origin) || (!AUTH_OPS.has(op) && !ADM_OPS.has(op))) return json({ error: 'forbidden' }, 403, head);
  let d;
  try { const t = await req.text(); if (t.length > 8000) throw 0; d = JSON.parse(t); if (!d || typeof d !== 'object') throw 0; } catch { return json({ error: 'bad' }, 400, head); }
  if (d.website) return json({ error: 'bad' }, 400, head); // ловушка для ботов
  if (d.phone !== undefined) d.phone = normPhone(d.phone);
  if (op === 'login') d.phone = normPhone(d.login);
  const u = typeof d.initData === 'string' && d.initData ? await tgVerify(env.BOT_TOKEN, d.initData).catch(() => null) : null;
  delete d.initData;
  if (ADM_OPS.has(op)) {
    const who = await authCall(env, 'admin', { token: d.token });
    if (who.error || !who.ok) return json({ error: who.error || 'auth' }, AUTH_STATUS[who.error] || 401, head);
    const r = await adminAct(env, op, d, who.role);
    return json(r, r.error === 'auth' ? 401 : r.error ? 400 : 200, head);
  }
  const out = await authCall(env, op, d, { ip: req.headers.get('CF-Connecting-IP') || 'unknown', tgUser: u ? { id: u.id } : null });
  if (out.error) return json({ error: out.error }, AUTH_STATUS[out.error] || 400, head);
  const { sync, ...res } = out;
  if (sync) { const save = saveClient(env, sync).catch(() => {}); if (ctx) ctx.waitUntil(save); else await save; }
  if (res.me && res.me.admin) res.me.eco = env.ADMIN_URL || '';
  if (op === 'tgStart') res.url = `https://t.me/psshop_zayavki_bot?start=in_${res.code}`;
  if (op === 'admin') {
    const data = await clientsData(env);
    if (!data) return json({ error: 'server' }, 502, head);
    markRegistered(data, (await authCall(env, 'registered', {}).catch(() => ({}))).accounts || [], res.role === 'owner');
    if (res.role !== 'owner') { // Руслану отдаём только Prime: фильтр на сервере, а не в меню
      return json({ ok: true, role: 'prime', name: res.name, lists: { ps: [], prime: data.lists?.prime || [] }, orders: (data.orders || []).filter((o) => o.prime) }, 200, head);
    }
    data.paused = (await env.STORE.get('shop:pause')) === '1';
    return json({ ...data, role: 'owner' }, 200, head);
  }
  return json(res, 200, head);
}
const PAY_WAYS = ['', 'Наличные', 'Карта', 'Click', 'Payme', 'Другое'];
// Действия со страницы /admin. Права уже проверены (вход владельца).
async function adminAct(env, op, d, role) {
  if (op === 'admPause') {
    if (role !== 'owner') return { error: 'auth' };
    await env.STORE.put('shop:pause', d.on ? '1' : '');
    return { ok: true, paused: !!d.on };
  }
  if (op === 'admKonkurs') return role === 'owner' ? authCall(env, 'ng', { a: 'list', conf: ngConf(env) }) : { error: 'auth' };
  const n = Number(d.n) || 0;
  const raw = n && await env.STORE.get(`order:${n}`);
  if (!raw) return { error: 'no_order' };
  const o = JSON.parse(raw);
  if (role !== 'owner' && !o.prime) return { error: 'auth' }; // Руслану заявки PS SHOP закрыты
  if (op === 'admPay') {
    if (!PAY_WAYS.includes(d.pay)) return { error: 'bad' };
    o.log = [...(o.log || []), { t: Date.now(), pay: d.pay, was: o.pay || '', by: role === 'owner' ? 'админка' : 'Руслан' }].slice(-30);
    o.pay = d.pay;
    await env.STORE.put(`order:${n}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
    await oaTouch(env, n, o).catch(() => {});
    return { ok: true, order: oaEntry(n, o) };
  }
  if (!Object.prototype.hasOwnProperty.call(ORD_ST, d.st)) return { error: 'bad' };
  const reason = String(d.reason || '').trim().slice(0, 200);
  const sum = Math.round(Number(d.sum) || 0);
  if (d.st === 'no' && reason.length < 3) return { error: 'no_reason' };
  if (d.st === 'disc' && (o.prime || !(sum > 0 && sum < 1e9))) return { error: 'bad_sum' };
  if (o.prime && d.st === 'buy' && !(sum > 0 && sum < 100000)) return { error: 'bad_sum' }; // Prime: сумма в долларах
  const r = await setOrderStatus(env, n, d.st, sum || undefined, { by: role === 'owner' ? 'админка' : 'Руслан', reason, who: role });
  return r.ok ? { ok: true, order: oaEntry(n, r.o), note: r.text } : { error: 'no_order' };
}
const ADM_OPS = new Set(['admStatus', 'admPay', 'admPause', 'admKonkurs']);
async function authBot(env, op, d) {
  const out = await authCall(env, op, d).catch(() => ({ error: 'server' }));
  for (const x of out.send || []) await ordTg(env, x.method, x.payload);
  return out;
}

async function handleOrder(req, env, h, ctx) {
  let o;
  try { o = await req.json(); } catch { return json({ ok: false, error: 'bad json' }, 400, h); }
  if (o.website) return json({ ok: true }, 200, h); // ловушка для ботов: делаем вид, что всё хорошо
  const name = String(o.name || '').trim();
  const contact = String(o.contact || '').trim();
  const prime = isPrimeOrder(o);
  if (prime) o.console = '';
  const tg = tgName(o.tg), phone = normPhone(contact); // новая форма: contact = телефон, tg отдельно; старая: в contact что угодно
  o.tg = tg;
  if (name.length < 2 || name.length > 60 || contact.length < 5 || contact.length > 60 || (!prime && !['PS4', 'PS5'].includes(o.console))
      || !Array.isArray(o.items) || !o.items.length) {
    return json({ ok: false, error: 'invalid' }, 400, h);
  }
  // Повтор той же заявки (сайт повторяет отправку, если не дождался ответа): второй раз не создаём.
  const dup = env.STORE && /^[a-z0-9]{8,32}$/.test(o.code || '') ? await env.STORE.get(`ordc:${o.code}`) : null;
  if (dup) return json({ ok: true, n: Number(dup), linked: false, dup: true }, 200, h);
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (await tooMany(env, ip)) return json({ ok: false, error: 'too many' }, 429, h);
  const n = await nextOrderNo(env);
  const html = orderMessage({ ...o, name, contact }, n);
  const row = orderRow({ ...o, name, contact }, n);
  const chat = prime ? await primeChat(env) : '';
  const mid = await sendTelegram(env, html, n ? { reply_markup: ordKb(n, undefined, contact, prime) } : {}, chat);
  const code = /^[a-z0-9]{8,32}$/.test(o.code || '') ? o.code : '';
  // Мини-приложение Telegram: заказ пришёл с подписанными данными (initData). Подпись верна → сами связываем заявку с покупателем.
  // Подпись неверна, устарела или данных нет → обычный путь (покупатель откроет бота по ссылке с кодом), заказ не ломается.
  const tgu = typeof o.initData === 'string' && o.initData ? await tgVerify(env.BOT_TOKEN, o.initData).catch(() => null) : null;
  let linked = false;
  if (n && env.STORE) {
    const keep = { expirationTtl: 60 * 60 * 24 * 180 };
    const lang = o.lang === 'uz' ? 'uz' : 'ru';
    const items = (o.items || []).slice(0, 30).map((i) => ({ title: String(i.title || '').slice(0, 120), option: String(i.option || '').slice(0, 40), price: Number(i.price) || 0, ...(prime && /^prime:[a-z0-9-]{1,60}$/.test(String(i.id || '')) ? { id: String(i.id) } : {}) }));
    const rec = { html, row, mid, lang, items, total: Number(o.total) || 0, console: o.console, name, contact, tg, ...(prime ? { prime: 1, usd: Number(o.usd) || 0, ...(chat ? { chat: String(chat) } : {}) } : {}) };
    await env.STORE.put(`order:${n}`, JSON.stringify(rec), keep);
    if (code) await env.STORE.put(`ordc:${code}`, String(n), keep);
    if (tgu && mid) {
      const r = await ordTg(env, 'sendMessage', { chat_id: tgu.id, text: clientConfirm(rec, n), reply_markup: { inline_keyboard: [[{ text: L(rec, 'write'), url: `${mgrOf(rec)}?text=${encodeURIComponent(managerText(rec, n))}` }]] } });
      if (r.ok) { // покупатель уже общался с ботом: подтверждение дошло
        rec.client = tgu.id;
        rec.clientName = tgu.username ? `@${tgu.username}` : [tgu.first_name, tgu.last_name].filter(Boolean).join(' ');
        await env.STORE.put(`order:${n}`, JSON.stringify(rec), keep);
        await ordRender(env, n, rec);
        linked = true;
      }
    }
  }
  const list = prime ? 'prime' : 'ps', vid = String(o.vid || '').slice(0, 12);
  const save = toSheet(env, row).then(async () => { // сначала заявка, потом клиент: скрипт читает лист «Заявки»
    if (!phone) return;
    await rememberClient(env, vid, list, phone);
    await clientSync(env, { list, phone, vid, name, tg, console: o.console, lang: o.lang === 'uz' ? 'uz' : 'ru' });
  }).catch(() => {});
  if (ctx) ctx.waitUntil(save); else await save;
  return json({ ok: !!mid, n, linked }, mid ? 200 : 502, h);
}

async function handleEvent(req, env, h) {
  let e;
  try { e = await req.json(); } catch { return json({ ok: false }, 400, h); }
  if (e.type === 'add' && /^[a-z0-9-]{2,80}$/.test(e.id || '') && env.STORE) {
    const key = `add:${e.id}`;
    const n = Number(await env.STORE.get(key)) || 0;
    await env.STORE.put(key, String(n + 1));
  }
  return json({ ok: true }, 200, h);
}

async function handleHits(env, h) {
  const out = {};
  if (env.STORE) {
    let cursor;
    do {
      const page = await env.STORE.list({ prefix: 'add:', cursor });
      for (const k of page.keys) out[k.name.slice(4)] = Number(await env.STORE.get(k.name)) || 0;
      cursor = page.list_complete ? null : page.cursor;
    } while (cursor);
  }
  return json(out, 200, { ...h, 'Cache-Control': 'max-age=300' });
}

async function runCatalogUpdate(env) {
  if (!env.GH_TOKEN || !env.GH_REPO) return;
  await fetch(`https://api.github.com/repos/${env.GH_REPO}/actions/workflows/update-catalog.yml/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'psshop-worker', 'X-GitHub-Api-Version': '2022-11-28' },
    body: JSON.stringify({ ref: 'main' }),
  });
}

/* ---------------------------------------------------------------------------
 * 4. Бот публикации постов (@psshop_postTG_bot).
 *    Превью приходит владельцу с кнопками «✅ Опубликовать» / «❌ Отмена».
 *    POST /tgpost          — webhook Telegram (проверка заголовка секрета).
 *    GET  /tgpost/setup    — подключить webhook (?key=TGPOST_SECRET).
 *    POST /tgpost/pending  — publish.py сообщает, какой пост ждёт публикации (проверка: токен бота = сохранённому).
 *    Боту в канале Telegram заменяет премиум-эмодзи обычными, поэтому основной путь — владелец пересылает
 *    превью в канал со скрытым отправителем; сервер видит channel_post и отмечает пост опубликованным.
 *    GET  /tgpost/status   — статус поста ?post=<папка>&key=…: pending / published (+link) / cancelled (+feedback).
 *    После «Отмены» бот спрашивает «Что поменять?», ответ владельца сохраняется в feedback.
 *    GET  /tgpost/emoji    — премиум-эмодзи, присланные владельцем боту (?key=TGPOST_SECRET).
 *    POST /tgpost/register — GitHub Actions передаёт токен бота {"token": "..."}; сервер проверяет через getMe,
 *                            что это именно наш бот (TGPOST_BOT_USERNAME, по умолчанию psshop_postTG_bot),
 *                            сохраняет токен в KV и подключает webhook. Без верного токена ничего не происходит.
 *    Секреты: TGPOST_BOT_TOKEN (токен бота), TGPOST_SECRET (случайная строка), TGPOST_OWNER (chat id владельца).
 *    Необязательно: TGPOST_CHANNEL (по умолчанию @psshopgo).
 * ------------------------------------------------------------------------- */
async function botToken(env) {
  return env.TGPOST_BOT_TOKEN || (env.STORE ? await env.STORE.get('tgpost:token') : '') || '';
}
/* ---------- Бот заявок (@psshop_zayavki_bot): статус заявки кнопками ---------- */
// Кнопки под заявкой меняют «Статус» и «Оплачено» в листе «Заявки». «Со скидкой» — бот спрашивает сумму.
// Webhook: POST /orderbot (заголовок-секрет = KV orderbot:secret). Подключение: GET /orderbot/setup?key=<секрет>&set=1
const ORD_ST = {
  buy: { label: 'Купил', icon: '✅' },
  disc: { label: 'Купил со скидкой', icon: '💸' },
  wait: { label: 'В обработке', icon: '⏳' },
  no: { label: 'Отказался', icon: '❌' },
};
// Проверка подписи Telegram Mini App (initData): HMAC-SHA256 с ключом от токена бота, не старше суток. Возвращает user или null.
const sameStr = (a, b) => { a = String(a || ''); b = String(b || ''); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return !d; };
async function tgVerify(token, initData, now = Date.now(), maxAge = 86400) {
  if (!token || typeof initData !== 'string' || !initData || initData.length > 4096) return null;
  const p = new URLSearchParams(initData), hash = p.get('hash');
  if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
  p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const enc = new TextEncoder();
  const key = (k) => crypto.subtle.importKey('raw', k, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const secret = await crypto.subtle.sign('HMAC', await key(enc.encode('WebAppData')), enc.encode(token));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(dcs)));
  if (!sameStr([...sig].map((b) => b.toString(16).padStart(2, '0')).join(''), hash)) return null;
  const age = now / 1000 - (Number(p.get('auth_date')) || 0);
  if (!(age <= maxAge) || age < -300) return null;
  try { const u = JSON.parse(p.get('user') || 'null'); return u && Number.isFinite(Number(u.id)) ? u : null; } catch { return null; }
}
// ── №223 (23.12): рабочая группа «Боты · рабочая группа». Общий кусок у всех ботов: Наиль жмёт название бота внизу, выбранный отвечает, остальные молчат.
const WG_ID = -5365698071, WG_OWNER = 5562428297, WG_BACK = '◀️ Все боты';
const WG_BOTS = [['kaizen', '📊 Отчётчик', 'задачи и напоминания'], ['pravshik', '🛠 Правщик', 'принимает твои правки'], ['zayavki', '📥 Заявки', 'заявки с сайта, Макс'], ['postik', '📝 Постик', 'посты канала PS SHOP'],
  ['avtopilot', '🤝 Автопилот', 'ответы клиентам, отчёт'], ['antiudal', '🗑 Антиудалятор', 'ловит удалённые сообщения'], ['finansist', '💰 Финансист', 'приход, расход, долги']];   // reels и tz (LEADEX) убраны из группы 23.12
const wgKey = t => String(t || '').toLowerCase().replace(/[^\p{L}]/gu, '');
const wgName = me => (WG_BOTS.find(b => b[0] === me) || [])[1];
const wgPick = t => { const k = wgKey(t); return k === wgKey(WG_BACK) ? 'all' : (WG_BOTS.find(b => wgKey(b[1]) === k) || [])[0] || null; };
const WG_MENU = { keyboard: [0, 2, 4, 6, 8].filter(i => i < WG_BOTS.length).map(i => WG_BOTS.slice(i, i + 2).map(b => ({ text: b[1] }))), resize_keyboard: true, is_persistent: true };
const WG_TEXT = 'Общее меню\n\n' + WG_BOTS.map(b => `${b[1]}: ${b[2]}`).join('\n') + '\n\nНажми бота внизу. Пишешь, шлёшь фото или голос, всё идёт только ему. Назад: «' + WG_BACK + '».';
const wgHello = me => ({ chat_id: WG_ID, text: `✅ Выбран: ${wgName(me)}\nВсё, что пришлёшь сюда, идёт ему.`, reply_markup: { keyboard: [[{ text: WG_BACK }]], resize_keyboard: true, is_persistent: true } });
// Разбор события: pass = не наша группа; drop = молчать; open = меня выбрали; all = показать общее меню; alert = кнопка, а выбран другой; run = работать (upd уже как из лички)
async function wgTurn(upd, me, get, set) {
  const m = upd.message, q = upd.callback_query, chat = (m || (q && q.message) || upd.my_chat_member || upd.edited_message || {}).chat;
  if (!chat || chat.id !== WG_ID) return { act: 'pass', upd };
  const from = (m || q || {}).from;
  if (!from || from.id !== WG_OWNER || from.is_bot) return { act: 'drop' };
  const as = c => ({ ...c, type: 'private' });
  if (q) return (await get()) === me ? { act: 'run', upd: { ...upd, callback_query: { ...q, message: { ...q.message, chat: as(q.message.chat) } } } } : { act: 'alert', q };
  if (m.new_chat_members || m.left_chat_member || m.pinned_message || m.new_chat_title || m.new_chat_photo || m.group_chat_created || m.migrate_to_chat_id) return { act: 'drop' };
  const pick = /^\/(menu|start)(@\w+)?$/i.test(m.text || '') ? 'all' : wgPick(m.text);
  if (pick) { await set(pick); return { act: pick === me ? 'open' : pick === 'all' ? 'all' : 'drop' }; }
  const sel = await get();
  return sel === me ? { act: 'run', upd: { ...upd, message: { ...m, chat: as(m.chat) } } } : { act: !sel || sel === 'all' ? 'none' : 'drop' };
}
// Исходящее во время работы в группе: личка Наиля → группа, «Все боты» всегда внизу, чистка и закреп чата запрещены. null = не отправлять
function wgOut(method, body, bot) {
  if (!body || !(body.chat_id === WG_ID || String(body.chat_id) === String(WG_OWNER))) return body;
  if (/^(deleteMessages|pinChatMessage|unpinChatMessage|unpinAllChatMessages|setChatMenuButton|sendChecklist|sendMessageDraft)$/.test(method)) return null;
  const b = { ...body, chat_id: WG_ID }; delete b.message_effect_id;
  let k = b.reply_markup; const str = typeof k === 'string'; if (str) k = JSON.parse(k);
  if (k && k.keyboard && wgPick(k.keyboard[0]?.[0]?.text)) { /* само общее меню: «Все боты» не нужна */ } else if (k && k.keyboard) k = { ...k, keyboard: [...k.keyboard.map(r => r.filter(x => !x.web_app && !x.request_contact)).filter(r => r.length && !r.some(x => x.text === WG_BACK)), [{ text: WG_BACK }]] };
  else if (k && k.remove_keyboard) k = { keyboard: [[{ text: WG_BACK }]], resize_keyboard: true, is_persistent: true };
  else if (k && k.inline_keyboard) k = { ...k, inline_keyboard: k.inline_keyboard.map(r => r.map(x => x.web_app ? { text: x.text, url: 'https://t.me/' + bot } : x)) };   // приложение в группе не открывается: ведём в личку бота
  if (k) b.reply_markup = str ? JSON.stringify(k) : k;
  return b;
}
// ── конец куска №223
// Память «кто выбран»: KV плюс память процесса (KV может отстать до минуты)
const wgMem = {};
const wgGet = async (env, me) => (wgMem[me] && Date.now() - wgMem[me].at < 9e4 ? wgMem[me].v : (await env.STORE.get('wg:' + me)) || '');
const wgSet = async (env, me, v) => { const old = await wgGet(env, me); wgMem[me] = { v, at: Date.now() }; if (old !== v) await env.STORE.put('wg:' + me, v); };
async function ordTg(env, method, body) {
  if (env.WG) { body = wgOut(method, body, 'psshop_zayavki_bot'); if (!body) return { ok: true, result: {} }; }
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return r.json().catch(() => ({ ok: false }));
}
async function nextOrderNo(env) {
  if (!env.STORE) return 0;
  const n = (Number(await env.STORE.get('order:seq')) || 14) + 1;
  await env.STORE.put('order:seq', String(n));
  return n;
}
// Ссылка «Написать клиенту»: @username -> t.me/username; телефон -> t.me/+цифры (9 цифр = узбекский без кода, добавляем 998). Иначе ''.
function writeUrl(contact) {
  const c = String(contact || '').trim();
  const m = c.match(/^@?([a-zA-Z][a-zA-Z0-9_]{4,31})$/);
  if (m) return `https://t.me/${m[1]}`;
  let d = c.replace(/\D/g, '');
  if (d.length === 9) d = '998' + d;
  return d.length >= 11 && d.length <= 15 ? `https://t.me/+${d}` : '';
}
function ordKb(n, cur, contact, prime) {
  const b = (k) => ({ text: `${cur === k ? '• ' : ''}${ORD_ST[k].icon} ${ORD_ST[k].label}`, callback_data: `ord:${n}:${k}` });
  const url = writeUrl(contact);
  return { inline_keyboard: [...(url ? [[{ text: '✍️ Написать клиенту', url }]] : []), ...(prime ? [[b('buy')]] : [[b('buy'), b('disc')]]), [b('wait'), b('no')]] };
}
const parseSum = (t) => {
  const s = String(t || '').toLowerCase().replace(/сум|uzs|so'm|сўм/g, '').trim();
  const k = /(к|k|тыс)\s*$/.test(s);
  const d = Number(s.replace(/[^\d]/g, ''));
  if (!d) return 0;
  return k || d < 10000 ? d * 1000 : d;
};
const MANAGER = 'https://t.me/Gaynullin_Nail';
const CL = {
  write: { ru: '✍️ Написать менеджеру', uz: '✍️ Menejerga yozish' },
  site: { ru: '🎮 Каталог игр', uz: '🎮 O‘yinlar katalogi' },
};
const L = (o, k) => CL[k][o.lang === 'uz' ? 'uz' : 'ru'];
const mgrOf = (o) => (o && o.prime ? PRIME_MANAGER : MANAGER);
const CLIENT_MSG = {
  buy: { ru: (n) => `🎉 Спасибо за покупку! Заявка №${ON(n)} выполнена. Приятной игры! 🎮`, uz: (n) => `🎉 Xaridingiz uchun rahmat! Buyurtma №${ON(n)} bajarildi. Yoqimli o‘yin! 🎮` },
  disc: { ru: (n) => `🎉 Спасибо за покупку! Заявка №${ON(n)} выполнена. Приятной игры! 🎮`, uz: (n) => `🎉 Xaridingiz uchun rahmat! Buyurtma №${ON(n)} bajarildi. Yoqimli o‘yin! 🎮` },
  wait: { ru: (n) => `⏳ Заявка №${ON(n)} в работе. Менеджер с вами свяжется.`, uz: (n) => `⏳ Buyurtma №${ON(n)} ko‘rib chiqilmoqda. Menejer siz bilan bog‘lanadi.` },
};
function ordItems(o) {
  return (o.items || []).map((i, k) => itemLine(i, k)).join('\n');
}
function ordSum(o) { // строки «Итого» и «Консоль» для клиента и менеджера
  const uz = o.lang === 'uz';
  if (o.prime) return [`${uz ? 'Jami' : 'Итого'}: ${o.usd ? (uz ? `$${o.usd} dan` : `от $${o.usd}`) : ''}${uz ? ', aniq narxni menejer tasdiqlaydi' : ', точную цену подтвердит менеджер'}`];
  return [`${uz ? 'Jami' : 'Итого'}: ${money(o.total)} uzs`, `${uz ? 'Konsol' : 'Консоль'}: ${o.console || ''}`];
}
function clientConfirm(o, n) {
  const uz = o.lang === 'uz';
  return [
    uz ? `✅ Buyurtma №${ON(n)} qabul qilindi!` : `✅ Заявка №${ON(n)} принята!`,
    '',
    ordItems(o),
    '',
    ...ordSum(o),
    '',
    uz ? 'Menejer tez orada siz bilan bog‘lanadi. Tezroq bo‘lishi uchun pastdagi tugmani bosing va buyurtma matnini yuboring. Buyurtma holati shu yerga keladi.'
      : 'Менеджер скоро с вами свяжется. Если хотите быстрее, нажмите кнопку ниже и отправьте текст заказа. Статус заявки будет приходить сюда.',
  ].join('\n');
}
function managerText(o, n) {
  const uz = o.lang === 'uz';
  return [uz ? `Assalomu alaykum! Saytdagi buyurtma №${ON(n)}:` : `Здравствуйте! Заявка №${ON(n)} с сайта:`, '', ordItems(o), '',
    ...ordSum(o), `${uz ? 'Ism' : 'Имя'}: ${o.name || ''}`].join('\n');
}
async function ordRender(env, n, o) {
  if (!o.mid) return;
  const st = o.status && ORD_ST[o.status];
  if (o.prime) {
    const lines = [primeMessage(o, n, o.row?.[0])];
    if (o.client) lines.push(`📲 Клиент в боте${o.clientName ? ` (${esc(o.clientName)})` : ''}`);
    if (st) lines.push('', `<b>Статус: ${st.icon} ${st.label}${o.status === 'buy' && o.paidUsd ? ` за $${o.paidUsd}` : ''}</b>`);
    return ordTg(env, 'editMessageText', { chat_id: o.chat || env.CHAT_ID, message_id: o.mid, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: ordKb(n, o.status, o.contact || o.row?.[2], 1) });
  }
  const sum = o.row[11];
  const lines = [o.html];
  if (o.client) lines.push('', `📲 Клиент подтвердил в боте${o.clientName ? ` (${esc(o.clientName)})` : ''}, статусы ему приходят`);
  if (st) lines.push('', `<b>Статус: ${st.icon} ${st.label}</b>${sum ? ` — ${money(sum)} uzs` : ''}`);
  await ordTg(env, 'editMessageText', { chat_id: o.chat || env.CHAT_ID, message_id: o.mid, text: lines.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: ordKb(n, o.status, o.contact || o.row?.[2], o.prime) });
}
async function clientStart(env, msg, code) {
  const chat = msg.chat.id;
  const lang = /^uz/.test(msg.from?.language_code || '') ? 'uz' : 'ru';
  const n = code && /^[a-z0-9]{8,32}$/.test(code) ? await env.STORE.get(`ordc:${code}`) : null;
  const raw = n && await env.STORE.get(`order:${n}`);
  if (!raw) {
    if (!code || !/^[a-z0-9]{8,32}$/.test(code)) return clientWelcome(env, chat, { lang });
    // заявка могла ещё не дойти до этого узла Cloudflare (до минуты): даём кнопку повторной проверки
    return ordTg(env, 'sendMessage', { chat_id: chat,
      text: lang === 'uz' ? '⏳ Buyurtmangiz yuklanmoqda. Bir daqiqadan so‘ng pastdagi tugmani bosing.' : '⏳ Заявка ещё загружается. Нажмите кнопку ниже через минуту.',
      reply_markup: { inline_keyboard: [[{ text: lang === 'uz' ? '🔄 Tekshirish' : '🔄 Проверить заявку', callback_data: `chk:${code}` }]] } });
  }
  const o = JSON.parse(raw);
  const first = !o.client;
  o.client = chat;
  o.clientName = msg.from?.username ? `@${msg.from.username}` : [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ');
  await env.STORE.put(`order:${n}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
  await ordTg(env, 'sendMessage', { chat_id: chat, text: clientConfirm(o, n), reply_markup: { inline_keyboard: [[{ text: L(o, 'write'), url: `${mgrOf(o)}?text=${encodeURIComponent(managerText(o, n))}` }]] } });
  if (first) await ordRender(env, n, o);
}
// Каталог в мини-приложении: кнопка слева от поля ввода у всех клиентов и первая кнопка приветствия (Наиль 1.01).
const CAT_URL = { uz: 'https://psshop.uz/catalog/', ru: 'https://psshop.uz/ru/catalog/' };
const catBtn = (uz) => ({ text: uz ? '🎮 Katalog' : '🎮 Каталог', web_app: { url: CAT_URL[uz ? 'uz' : 'ru'] }, style: 'primary' });
const clientMenu = (env) => ordTg(env, 'setChatMenuButton', { menu_button: { type: 'web_app', text: 'Каталог', web_app: { url: CAT_URL.uz } } }); // язык страницы сайт выбирает сам по Telegram
const MENU_V = 'katalog-1'; // сменили кнопку выше → сменить и это: поставится сама при первом сообщении боту
async function clientMenuOnce(env) {
  if (await env.STORE.get('orderbot:menu') === MENU_V) return;
  if ((await clientMenu(env)).ok) await env.STORE.put('orderbot:menu', MENU_V);
}
const em = (id, c) => `<tg-emoji emoji-id="${id}">${c}</tg-emoji>`;
async function clientWelcome(env, chat, o) { // /start: картинка, пара строк и кнопки
  const uz = o.lang === 'uz', c = ngConf(env), now = Date.now(), ng = now >= c.start && now < c.draw;
  const game = em('5276401738708987106', '🎮'), ok = em('5274154130783384489', '✅');
  const text = uz ? `${game} <b>PS SHOP: PS4 va PS5 uchun o‘yinlar va obunalar</b>\n\n«Katalog» tugmasini bosing: narxlar, qidiruv va savat shu yerda, Telegram ichida ochiladi.\n\n${ok} Buyurtma tasdig‘i va holati shu chatga keladi.`
    : `${game} <b>PS SHOP: игры и подписки для PS4 и PS5</b>\n\nНажмите «Каталог»: цены, поиск и корзина откроются прямо в Telegram.\n\n${ok} Подтверждение и статус заявки придут в этот чат.`;
  const reply_markup = { inline_keyboard: [[catBtn(uz)], ...(ng ? [[{ text: uz ? '🎁 Yangi yil tanlovi' : '🎁 Новогодний конкурс', callback_data: 'go:konkurs' }]] : []), [{ text: L(o, 'write'), url: MANAGER }]] };
  const r = await ordTg(env, 'sendPhoto', { chat_id: chat, photo: 'https://psshop.uz/static/img/bot-privet.jpg?v=1', caption: text, parse_mode: 'HTML', reply_markup });
  if (!r.ok) await ordTg(env, 'sendMessage', { chat_id: chat, text: text.replace(/<[^>]+>/g, ''), reply_markup }); // картинка или значки не прошли: клиент всё равно получит меню
}
async function clientHelp(env, chat, o) {
  const uz = o.lang === 'uz';
  await ordTg(env, 'sendMessage', { chat_id: chat,
    text: uz ? 'Bu PS SHOP buyurtmalar boti. Bu yerga saytdagi buyurtmangiz tasdig‘i va holati keladi. Savollar bo‘lsa, menejerga yozing.'
      : 'Это бот заказов PS SHOP. Сюда приходит подтверждение и статус вашей заявки с сайта. По любым вопросам напишите менеджеру.',
    reply_markup: { inline_keyboard: [[catBtn(uz)], [{ text: L(o, 'write'), url: MANAGER }], [{ text: L(o, 'site'), url: uz ? 'https://psshop.uz/' : 'https://psshop.uz/ru/' }]] } });
}
async function setOrderStatus(env, n, key, paid, meta = {}) {
  const raw = await env.STORE.get(`order:${n}`);
  if (!raw) return { ok: false, text: `Заявка №${ON(n)} не найдена` };
  const o = JSON.parse(raw);
  const st = ORD_ST[key];
  const sum = o.prime ? '' : key === 'buy' ? Number(o.row[5]) || 0 : key === 'disc' ? paid : '';
  if (o.prime && key === 'buy' && paid) { o.paidUsd = paid; o.row[8] = `Куплено за $${paid}`; }
  o.log = [...(o.log || []), { t: Date.now(), from: o.status || '', st: key, by: meta.by || 'бот заявок', ...(meta.reason ? { reason: meta.reason } : {}) }].slice(-30);
  if (meta.reason) o.row[8] = meta.reason;
  o.row[7] = st.label; o.row[11] = sum; o.row[12] = Date.now(); o.status = key;
  await env.STORE.put(`order:${n}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
  await oaTouch(env, n, o).catch(() => {}); // сводный список для /orderapp (не должен ломать смену статуса)
  await ordRender(env, n, o);
  if (o.prime) await authCall(env, 'primeSale', { n: Number(n), sold: key === 'buy', items: (o.items || []).map((i) => i.id).filter(Boolean), by: meta.who || 'bot' }).catch(() => {}); // склад Prime
  await toSheet(env, o.row);
  const phone = normPhone(o.contact || o.row[2]);
  if (phone) await clientSync(env, { list: o.prime ? 'prime' : 'ps', phone }); // пересчитать покупки и сумму клиента
  if (o.client && !o.quiet && o.notified !== key && CLIENT_MSG[key]) {
    const t = CLIENT_MSG[key][o.lang === 'uz' ? 'uz' : 'ru'](n);
    const r = await ordTg(env, 'sendMessage', { chat_id: o.client, text: t, reply_markup: { inline_keyboard: [[{ text: L(o, 'write'), url: mgrOf(o) }]] } });
    if (r.ok) { o.notified = key; await env.STORE.put(`order:${n}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 }); }
  }
  return { ok: true, text: `${st.icon} ${st.label}${o.client ? '' : ' (клиент не в боте, ему не пришло)'}`, o };
}
// Ответ с суммой на вопрос «за сколько купили?» (Prime, после кнопки «Купил»): только в том чате, где спросили.
async function primeSumReply(env, msg) {
  const chat = msg.chat?.id, text = String(msg.text || '').trim();
  if (!text) return false;
  const raw = await env.STORE.get(`prime:await:${chat}`);
  if (!raw) return false;
  const aw = JSON.parse(raw);
  const reply = !!aw.mid && msg.reply_to_message?.message_id === aw.mid;
  const mine = String(msg.from?.id) === String(aw.uid);
  if (!reply && !(mine && /^(\$?\s*[\d\s.,]+\s*\$?|отмена|стоп|cancel)$/i.test(text))) return false;
  if (/^(отмена|стоп|cancel)$/i.test(text)) {
    await env.STORE.delete(`prime:await:${chat}`);
    await ordTg(env, 'sendMessage', { chat_id: chat, text: 'Хорошо, статус не меняю.' });
    return true;
  }
  const usd = parseUsd(text);
  if (!usd) { await ordTg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: msg.message_id, text: `Не понял сумму. Напишите число в $ для заказа №${ON(aw.n)}, например 1050. Или «отмена».`, reply_markup: { force_reply: true } }); return true; }
  await env.STORE.delete(`prime:await:${chat}`);
  const r = await setOrderStatus(env, aw.n, 'buy', usd);
  await ordTg(env, 'sendMessage', { chat_id: chat, text: r.ok ? `✅ Записал: заказ №${ON(aw.n)} куплен за $${usd}.` : r.text });
  return true;
}
async function handleOrderBot(req, env, ctx) {
  const secret = env.STORE && await env.STORE.get('orderbot:secret');
  if (!secret || req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('forbidden', { status: 403 });
  let u = await req.json().catch(() => ({}));
  const wg = env.STORE ? await wgTurn(u, 'zayavki', () => wgGet(env, 'zayavki'), (v) => wgSet(env, 'zayavki', v)) : { act: 'pass' };   // №223: рабочая группа ботов
  if (wg.act === 'alert') return json({ method: 'answerCallbackQuery', callback_query_id: wg.q.id, text: 'Сначала выбери внизу: ' + wgName('zayavki'), show_alert: true }, 200);
  if (wg.act !== 'pass') {
    env = Object.create(env); env.WG = true;
    if (wg.act === 'open') { await ordTg(env, 'sendMessage', wgHello('zayavki')); await ownerPanel(env, WG_OWNER, new URL(req.url).origin); return new Response('ok'); }
    if (wg.act !== 'run') return new Response('ok');
    u = wg.upd;
    const own = (x) => ({ ...x, chat: { ...x.chat, id: WG_OWNER } });   // заявки узнают Наиля по номеру чата
    u = u.message ? { ...u, message: own(u.message) } : { ...u, callback_query: { ...u.callback_query, message: own(u.callback_query.message) } };
  }
  if (!env.WG) await clientMenuOnce(env).catch(() => {});
  const owner = String(env.CHAT_ID);
  let q = u.callback_query;
  if (!env.WG && q?.data === 'go:konkurs' && q.message?.chat?.type === 'private') { // «Конкурс» в приветствии = то же, что ссылка ?start=konkurs
    await ordTg(env, 'answerCallbackQuery', { callback_query_id: q.id });
    u = { message: { chat: q.message.chat, from: q.from, text: '/start konkurs' } }; q = null;
  }
  const ng = () => konkursBot(env, u, { authCall, postToken: botToken, saveClient, normPhone });
  if (!env.WG && !u.message?.contact && await ng()) return new Response('ok'); // новогодний конкурс
  if (q) {
    const ans = (text, alert) => json({ method: 'answerCallbackQuery', callback_query_id: q.id, text, show_alert: !!alert }, 200);
    const ck = /^chk:([a-z0-9]{8,32})$/.exec(q.data || '');
    if (ck && q.message?.chat) { await clientStart(env, { chat: q.message.chat, from: q.from }, ck[1]); return ans(''); }
    const lg = /^lg:([A-Za-z0-9]{8,24}):(\d{2})$/.exec(q.data || '');
    if (lg) {
      const out = await authBot(env, 'botPick', { code: lg[1], num: Number(lg[2]), tgId: q.from?.id });
      if (q.message?.chat && out.text) await ordTg(env, 'editMessageText', { chat_id: q.message.chat.id, message_id: q.message.message_id, text: out.text });
      return ans('');
    }
    const pc = await primeChat(env);
    const inPrime = !!pc && q.message?.chat && String(q.message.chat.id) === String(pc) && String(pc) !== owner;
    if (String(q.from?.id) !== owner && !inPrime) return ans('Нет доступа');
    if (!inPrime && /^mx:/.test(q.data || '')) return maxBtn(env, q, ans);
    const m = /^ord:(\d+):(buy|disc|wait|no)$/.exec(q.data || '');
    if (!m) return ans('');
    const [, n, key] = m;
    if (inPrime) { // в группе Prime: только заявки Prime и без «со скидкой»
      const rec = JSON.parse(await env.STORE.get(`order:${n}`) || 'null');
      if (!rec || !rec.prime || key === 'disc') return ans('Нет доступа');
    }
    if (key === 'buy') { // Prime: «Купил» — сначала спросить, за сколько купили (в $)
      const rec = JSON.parse(await env.STORE.get(`order:${n}`) || 'null');
      if (rec && rec.prime && q.message?.chat) {
        const chat = q.message.chat.id;
        const r = await ordTg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: q.message.message_id, text: `✅ Заказ №${ON(n)}: за сколько купили? Напишите сумму в $ ответом на это сообщение, например 1050. Передумали: «отмена».`, reply_markup: { force_reply: true, input_field_placeholder: 'Сумма в $, например 1050' } });
        await env.STORE.put(`prime:await:${chat}`, JSON.stringify({ n, uid: q.from?.id, mid: r.ok ? r.result.message_id : 0 }), { expirationTtl: 3600 });
        return ans('Напишите сумму в $');
      }
    }
    if (key === 'disc') {
      await env.STORE.put('orderbot:await', n, { expirationTtl: 3600 });
      await ordTg(env, 'sendMessage', { chat_id: owner, reply_to_message_id: q.message?.message_id, text: `💸 Заявка №${ON(n)}: на какую сумму купили со скидкой? Напишите число, например 950000 или 950к.`, reply_markup: { force_reply: true, input_field_placeholder: 'Сумма, например 950000' } });
      return ans('Напишите сумму');
    }
    const r = await setOrderStatus(env, n, key);
    return ans(r.text, !r.ok);
  }
  const msg = u.message;
  if (msg && /group/.test(msg.chat?.type || '') && env.STORE) { // группа Prime: Наиль добавил бота в группу со словом Prime или написал там /prime
    const cur = await env.STORE.get('prime:chat');
    if (msg.migrate_to_chat_id && cur && String(msg.chat.id) === cur) { await env.STORE.put('prime:chat', String(msg.migrate_to_chat_id)); return new Response('ok'); }
    if (await primeSumReply(env, msg)) return new Response('ok');
    const byOwner = String(msg.from?.id) === owner;
    const added = Array.isArray(msg.new_chat_members) && msg.new_chat_members.some((m) => m.is_bot);
    const cmd = /^\/prime(@\w+)?\s*$/i.test(msg.text || '');
    if (byOwner && ((added && /prime/i.test(msg.chat.title || '')) || cmd)) {
      await env.STORE.put('prime:chat', String(msg.chat.id));
      await ordTg(env, 'sendMessage', { chat_id: msg.chat.id, text: '👑 Готово: сюда будут приходить заявки Prime с сайта psshop.uz (консоли и аксессуары). Под заявкой кнопки статуса.' });
      await ordTg(env, 'sendMessage', { chat_id: owner, text: `👑 Заявки Prime с сайта теперь идут в группу «${msg.chat.title || msg.chat.id}».` });
    }
    return new Response('ok');
  }
  if (msg && msg.chat?.type === 'private' && msg.contact) {
    const out = await authBot(env, 'botContact', { tgId: msg.from?.id, userId: msg.contact.user_id, phone: normPhone(`+${String(msg.contact.phone_number || '').replace(/\D/g, '')}`), first: msg.from?.first_name, nick: msg.from?.username });
    if (out.handled || (!env.WG && await ng())) return new Response('ok');
  }
  if (msg && msg.chat?.type === 'private') {
    const st = /^\/start(?:\s+(\S+))?/.exec(msg.text || '');
    const login = st && /^in_([A-Za-z0-9]{8,24})$/.exec(st[1] || '');
    if (login) { await authBot(env, 'botStart', { code: login[1], tgId: msg.from?.id, lang: /^uz/.test(msg.from?.language_code || '') ? 'uz' : 'ru' }); return new Response('ok'); }
    if (String(msg.chat.id) === owner && (/^\/orderapp(?:@\w+)?\s*$/.test(msg.text || '') || (st && !st[1]))) { await ownerPanel(env, msg.chat.id, new URL(req.url).origin); return new Response('ok'); }
    if (st) { await clientStart(env, msg, st[1]); return new Response('ok'); }
    if (String(msg.chat.id) !== owner) { await clientHelp(env, msg.chat.id, { lang: /^uz/.test(msg.from?.language_code || '') ? 'uz' : 'ru' }); return new Response('ok'); }
  }
  if (msg && String(msg.chat?.id) === owner && msg.text) {
    if (await primeSumReply(env, msg)) return new Response('ok');
    if (/^(\/max(@\w+)?|(🎧\s*)?макс)$/i.test(msg.text.trim())) { await maxPanel(env); return new Response('ok'); }
    if (await maxReply(env, msg)) return new Response('ok');
    const n = await env.STORE.get('orderbot:await');
    if (n) {
      if (/^(отмена|стоп|cancel)$/i.test(msg.text.trim())) {
        await env.STORE.delete('orderbot:await');
        await ordTg(env, 'sendMessage', { chat_id: owner, text: 'Хорошо, скидку не записываю.' });
      } else {
        const sum = parseSum(msg.text);
        if (!sum) await ordTg(env, 'sendMessage', { chat_id: owner, text: `Не понял сумму. Напишите число для заявки №${ON(n)}, например 950000. Или «отмена».`, reply_markup: { force_reply: true } });
        else {
          await env.STORE.delete('orderbot:await');
          const r = await setOrderStatus(env, n, 'disc', sum);
          await ordTg(env, 'sendMessage', { chat_id: owner, text: r.ok ? `💸 Записал: заявка №${ON(n)} куплена со скидкой за ${money(sum)} сум.` : r.text });
        }
      }
    }
  }
  return new Response('ok');
}
/* ---------- 🎧 Макс (техподдержка): пульт и черновики в боте заявок, только для Наиля (08.12, до этого было в Маркус-боте) ---------- */
// Макс работает на СТАЦИОНАРНОМ и ходит сюда: POST /maxq с ключом SAYTER_KEY. Память в KV: max:on|auto|remind|ok и max:d:<номер> (черновик, живёт 2 дня), max:m:<сообщение> → номер.
// KV не мгновенный, поэтому у каждого переключателя и черновика свой ключ, а кнопка несёт готовое значение, а не «переключи».
const MAX_TTL = { expirationTtl: 2 * 86400 };
async function maxCfg(env) { const [on, auto, remind] = await Promise.all(['on', 'auto', 'remind'].map((k) => env.STORE.get(`max:${k}`))); return { on: on !== '0', auto: auto === '1', remind: remind !== '0' }; }
const maxText = (x) => `🎧 <b>Макс, техподдержка</b>\n\n${x.on ? '✅ Включён, 9:00–14:00' : '⏸ Выключен'}\n✍️ Пишет ${x.auto ? 'сам' : 'после вашего «Отправить»'}\n🔔 Напоминалка: ${x.remind ? 'включена' : 'выключена'}`;
const maxKb = (x) => ({ inline_keyboard: [
  [{ text: x.on ? '⏸ Выключить Макса' : '✅ Включить Макса', callback_data: `mx:on:${x.on ? 0 : 1}` }],
  [{ text: x.auto ? '✋ Спрашивать меня' : '🤖 Пусть пишет сам', callback_data: `mx:auto:${x.auto ? 0 : 1}` }],
  [{ text: x.remind ? '🔕 Выключить напоминалку' : '🔔 Включить напоминалку', callback_data: `mx:remind:${x.remind ? 0 : 1}` }]] });
const maxDraftText = (d) => `🎧 <b>Макс → ${esc(d.to)}</b>\nКлиент: ${esc(d.who)}\n\n${esc(d.text)}`;
async function maxPanel(env) { const x = await maxCfg(env); return ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, text: maxText(x), parse_mode: 'HTML', reply_markup: maxKb(x) }); }
async function maxGet(env, id) { try { return JSON.parse(await env.STORE.get(`max:d:${id}`) || 'null'); } catch { return null; } }
const maxPut = (env, d) => env.STORE.put(`max:d:${d.id}`, JSON.stringify(d), MAX_TTL);
async function maxCard(env, d) {
  const r = await ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, parse_mode: 'HTML', disable_web_page_preview: true, text: maxDraftText(d) + '\n\n<i>Изменить текст: ответьте на это сообщение</i>',
    reply_markup: { inline_keyboard: [[{ text: '✅ Отправить', callback_data: `mx:y:${d.id}` }, { text: '✖️ Не надо', callback_data: `mx:n:${d.id}` }]] } });
  if (r.ok) { d.mid = r.result.message_id; await maxPut(env, d); await env.STORE.put(`max:m:${d.mid}`, String(d.id), MAX_TTL); }
  return !!r.ok;
}
const maxEdit = (env, mid, text, kb) => ordTg(env, 'editMessageText', { chat_id: env.CHAT_ID, message_id: mid, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(kb ? { reply_markup: kb } : {}) });
async function maxBtn(env, q, ans) { // владелец уже проверен
  const m = /^mx:(show|keep|on|auto|remind|y|n)(?::(\d+))?$/.exec(q.data || ''), mid = q.message?.message_id;
  if (!m) return ans('');
  const [, a, v] = m;
  if (a === 'show') { await maxPanel(env); return ans(''); }
  if (a === 'keep') { await maxEdit(env, mid, '🎧 Хорошо, Макс и дальше спрашивает вас.'); return ans(''); }
  if (a === 'y' || a === 'n') {
    const d = await maxGet(env, v);
    if (!d || d.st !== 'wait') return ans('Уже решено');
    if (d.mid !== mid) return ans('Текст изменён, нажмите на новом сообщении', true); // старая карточка
    d.st = a === 'y' ? 'yes' : 'no'; await maxPut(env, d);
    await maxEdit(env, mid, maxDraftText(d) + (a === 'y' ? '\n\n✅ Можно, Макс отправит' : '\n\n✖️ Не отправляю'));
    if (a === 'y') {
      let ok = []; try { ok = JSON.parse(await env.STORE.get('max:ok') || '[]'); } catch { /* заново */ }
      if (!ok.includes(d.who)) {
        ok.push(d.who); await env.STORE.put('max:ok', JSON.stringify(ok.slice(-20)));
        if (ok.length === 3 && !(await maxCfg(env)).auto) await ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, text: '🎧 Уже три клиента с вашей проверкой. Пусть Макс дальше пишет сам?', reply_markup: { inline_keyboard: [[{ text: '🤖 Да, сам', callback_data: 'mx:auto:1' }, { text: 'Пока нет', callback_data: 'mx:keep' }]] } });
      }
    }
    return ans(a === 'y' ? 'Отправляю' : 'Не отправлю');
  }
  if (v !== '0' && v !== '1') return ans('');
  await env.STORE.put(`max:${a}`, v);
  const x = { ...(await maxCfg(env)), [a]: v === '1' };
  await maxEdit(env, mid, maxText(x), maxKb(x));
  return ans('');
}
async function maxReply(env, msg) { // ответ Наиля на черновик = новый текст; true — сообщение было для Макса
  const r = msg.reply_to_message, id = r && await env.STORE.get(`max:m:${r.message_id}`);
  if (!id) return false;
  const d = await maxGet(env, id);
  if (!d || d.st !== 'wait') { await ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, text: 'Это сообщение уже решено.' }); return true; }
  d.text = msg.text.trim().slice(0, 1000); await maxPut(env, d); await maxCard(env, d);
  return true;
}
async function handleMaxQueue(req, env) {
  const out = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json' } });
  if (!env.SAYTER_KEY || !env.STORE || !sameStr(req.headers.get('x-sayter-key'), env.SAYTER_KEY)) return out({ ok: false }, 403);
  const b = await req.json().catch(() => ({})), x = await maxCfg(env), c = (v, n) => String(v || '').trim().slice(0, n);
  if (b.op === 'say') { const t = c(b.text, 3500); return out({ ok: !!t && !!(await ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, parse_mode: 'HTML', disable_web_page_preview: true, text: '🎧 <b>Макс</b>\n' + esc(t) })).ok }); }
  if (b.op === 'draft') {
    const d = { id: Date.now(), who: c(b.who, 60), to: c(b.to, 60), text: c(b.text, 1000), st: x.auto ? 'yes' : 'wait', at: Date.now() };
    if (!x.on) return out({ ok: false, error: 'Макс выключен' });
    if (!d.who || !d.to || !d.text) return out({ ok: false, error: 'нужны who, to, text' });
    if (d.st === 'yes') { await maxPut(env, d); return out({ ok: true, id: d.id, st: d.st }); }
    return out({ ok: await maxCard(env, d), id: d.id, st: d.st });
  }
  if (b.op === 'sent') {
    const d = await maxGet(env, Number(b.id));
    if (!d || d.st !== 'yes') return out({ ok: false });
    d.st = 'sent'; await maxPut(env, d);
    if (d.mid) await maxEdit(env, d.mid, maxDraftText(d) + '\n\n✅ Отправлено');
    return out({ ok: true });
  }
  if (b.op !== 'get') return out({ ok: false }, 400);
  const keys = (await env.STORE.list({ prefix: 'max:d:' })).keys.slice(-40);
  const ds = (await Promise.all(keys.map((k) => maxGet(env, k.name.slice(6))))).filter((d) => d && d.st !== 'sent' && Date.now() - d.at < DAY_MS);
  return out({ ok: true, ...x, drafts: ds.map(({ id, who, to, text, st, at }) => ({ id, who, to, text, st, мин: Math.round((Date.now() - at) / 6e4) })) });
}
/* ---------- Мини-приложение Наиля /orderapp (заявки, цифры, задачи Сайтеру) и очередь Сайтера /sayterq ---------- */
// Доступ ко всем /orderapp/api: верная подпись initData И user.id == CHAT_ID. Любой другой — 403 без данных.
// Сводный список заявок хранится одним ключом KV oa:idx (не сотни чтений на открытие); KV не мгновенный, поэтому
// после смены статуса приложение показывает ответ сервера (overlay), а запись в списке сравнивается по времени u.
const OA_IDX = 'oa:idx', OA_TTL = 6 * 3600 * 1000, OA_MAX = 300, DAY_MS = 86400000;
async function ownerPanel(env, chat, origin) {
  // кнопка слева от поля ввода: у покупателей «Каталог», у Наиля «Заявки» (ставится при каждом его /start, повтор безвреден)
  await clientMenu(env).catch(() => {});
  await ordTg(env, 'setChatMenuButton', { chat_id: chat, menu_button: { type: 'web_app', text: '📋 Заявки', web_app: { url: `${origin}/orderapp` } } }).catch(() => {});
  await ordTg(env, 'sendMessage', { chat_id: chat, text: '📋 Заявки, цифры и задачи Сайтеру — в приложении ниже.',
    reply_markup: { inline_keyboard: [[{ text: '📋 Заявки', web_app: { url: `${origin}/orderapp` } }], [{ text: '🎧 Макс', callback_data: 'mx:show' }], [{ text: '🎮 Магазин', web_app: { url: 'https://psshop.uz/ru/' } }]] } });
}
function oaItems(o) {
  if (Array.isArray(o.items) && o.items.length) return o.items.slice(0, 30).map((i) => [String(i.title || ''), String(i.option || ''), Number(i.price) || 0, String(i.id || '')]);
  return String((o.row || [])[4] || '').split('\n').filter(Boolean).slice(0, 30).map((l) => { const m = /^(.*) \((.*)\) — [\d\s]+ uzs$/.exec(l); return m ? [m[1], m[2], 0] : [l, '', 0]; });
}
function oaEntry(n, o) {
  const row = o.row || [];
  return { n: Number(n), no: ON(n), t: Number(row[0]) || 0, name: String(o.name || row[1] || ''), contact: String(o.contact || row[2] || ''), console: String(o.console || row[3] || ''),
    items: oaItems(o), total: Number(o.total) || Number(row[5]) || 0, st: o.status || '', paid: Number(row[11]) || 0, cl: o.client ? 1 : 0, u: Number(row[12]) || 0,
    pay: o.pay || '', log: o.log || [], prime: o.prime ? 1 : 0, usd: Number(o.usd) || 0, paidUsd: Number(o.paidUsd) || 0 };
}
const oaPaid = (e) => (e.st === 'disc' ? e.paid : e.st === 'buy' ? (e.paid || e.total) : 0);
async function oaTouch(env, n, o) { // обновить запись в сводном списке (если она там уже есть)
  if (!env.STORE) return;
  let idx; try { idx = JSON.parse(await env.STORE.get(OA_IDX) || 'null'); } catch { idx = null; }
  if (!idx || idx.v !== 1) return;
  const i = idx.list.findIndex((e) => e.n === Number(n));
  if (i < 0) return;
  idx.list[i] = oaEntry(n, o);
  await env.STORE.put(OA_IDX, JSON.stringify(idx));
}
// Список заявок: обычно 2 чтения (seq + список). Новые заявки дочитываются по одной; полная пересборка — раз в 6 часов или по кнопке.
async function oaLoad(env, force, now = Date.now()) {
  const seq = Number(await env.STORE.get('order:seq')) || 14;
  let idx = null; try { idx = JSON.parse(await env.STORE.get(OA_IDX) || 'null'); } catch { /* пересоберём */ }
  if (idx && idx.v !== 1) idx = null;
  const full = !idx || now - idx.ts > OA_TTL || (force && now - idx.ts > 20000);
  const from = full ? Math.max(15, seq - OA_MAX + 1) : idx.seq + 1;
  const got = new Map(); let firstMissing = 0;
  for (let a = from; a <= seq; a += 25) {
    const ns = []; for (let n = a; n < Math.min(a + 25, seq + 1); n++) ns.push(n);
    const raws = await Promise.all(ns.map((n) => env.STORE.get(`order:${n}`)));
    raws.forEach((raw, k) => { if (!raw) { if (!firstMissing) firstMissing = ns[k]; return; } try { got.set(ns[k], oaEntry(ns[k], JSON.parse(raw))); } catch { /* битая запись */ } });
  }
  const map = new Map();
  if (!full) for (const e of idx.list) map.set(e.n, e);
  for (const [n, e] of got) { const old = idx && idx.list.find((x) => x.n === n); map.set(n, old && old.u > e.u ? old : e); } // свежее по времени смены статуса
  const list = [...map.values()].sort((a, b) => a.n - b.n);
  // заявка могла быть записана чуть позже счётчика: недавние пропуски перечитаем в следующий раз
  const newSeq = firstMissing && seq - firstMissing < 10 ? firstMissing - 1 : seq;
  const next = { v: 1, ts: full ? now : idx.ts, seq: newSeq, list };
  if (full || got.size || newSeq !== idx.seq) await env.STORE.put(OA_IDX, JSON.stringify(next));
  return list;
}
function oaStats(list, nowMs = Date.now()) {
  const p = tashkentParts(nowMs), day0 = fromTashkent(p.y, p.mo, p.d, 0, 0);
  const win = { today: day0, d7: day0 - 6 * DAY_MS, d30: day0 - 29 * DAY_MS };
  const out = {};
  for (const k of Object.keys(win)) {
    const xs = list.filter((e) => e.t >= win[k] && e.t <= nowMs + 3600000);
    const sold = xs.filter((e) => e.st === 'buy' || e.st === 'disc');
    out[k] = { orders: xs.length, bought: sold.length, refused: xs.filter((e) => e.st === 'no').length, sum: sold.reduce((s, e) => s + oaPaid(e), 0) };
  }
  const top = (since) => {
    const c = new Map();
    for (const e of list) if (e.t >= since) for (const t of new Set(e.items.map((i) => i[0].trim()).filter(Boolean))) c.set(t, (c.get(t) || 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
  };
  out.top = { 7: top(win.d7), 30: top(win.d30), all: top(0) };
  return out;
}
async function oaAuth(env, initData) { // → user владельца или null
  const u = await tgVerify(env.BOT_TOKEN, initData).catch(() => null);
  return u && env.CHAT_ID && String(u.id) === String(env.CHAT_ID) ? u : null;
}
const oaBusy = new Set(); // защита от двойного нажатия внутри одного узла
async function handleOrderAppApi(req, env) {
  const deny = () => new Response('{"ok":false}', { status: 403, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (!env.STORE) return deny();
  const raw = await req.text().catch(() => ''); if (raw.length > 12000) return deny();
  let b; try { b = JSON.parse(raw); } catch { return deny(); }
  if (!(await oaAuth(env, b && b.initData))) return deny();
  const out = (d, st = 200) => new Response(JSON.stringify(d), { status: st, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const op = b.op;
  if (op === 'list') {
    const now = Date.now(), list = await oaLoad(env, !!b.force, now);
    return out({ ok: true, now, orders: list.slice().reverse(), stats: oaStats(list, now) });
  }
  if (op === 'status') {
    const n = Number(b.n), key = String(b.key);
    if (!Number.isInteger(n) || n < 1 || !ORD_ST[key]) return out({ ok: false, text: 'Не понял' }, 400);
    let paid = 0;
    if (key === 'disc') { paid = parseSum(b.sum); if (!paid) return out({ ok: false, text: 'Не понял сумму' }); }
    if (oaBusy.has(n)) return out({ ok: false, text: 'Уже обрабатываю, подождите' });
    oaBusy.add(n);
    try {
      const rawo = await env.STORE.get(`order:${n}`);
      if (!rawo) return out({ ok: false, text: `Заявка №${ON(n)} не найдена` });
      const cur = JSON.parse(rawo);
      if (cur.status === key && (key !== 'disc' || Number(cur.row[11]) === paid)) return out({ ok: true, text: 'Этот статус уже стоит', order: oaEntry(n, cur) });
      const r = await setOrderStatus(env, n, key, paid);
      return out({ ok: r.ok, text: r.text, order: r.o ? oaEntry(n, r.o) : undefined });
    } finally { oaBusy.delete(n); }
  }
  if (op === 'tasks') return out({ ok: true, tasks: (await sqLoad(env)).list.slice().reverse() });
  if (op === 'taskAdd') {
    const text = String(b.text || '').trim();
    if (!text || text.length > 2000) return out({ ok: false, text: 'Напишите задачу (до 2000 знаков)' });
    const q = await sqLoad(env);
    if (q.list.filter((t) => t.st === 'new').length >= 30) return out({ ok: false, text: 'Слишком много невзятых задач' });
    q.seq += 1; q.list.push({ id: q.seq, text, st: 'new', ts: Date.now() });
    await sqSave(env, q);
    return out({ ok: true, tasks: q.list.slice().reverse() });
  }
  return out({ ok: false }, 400);
}
// Очередь задач Сайтеру: приложение → KV sq:q → Мак забирает через POST /sayterq (ключ SAYTER_KEY). По образцу /brain Маркус-бота.
async function sqLoad(env) { let q; try { q = JSON.parse(await env.STORE.get('sq:q') || 'null'); } catch { q = null; } return q && Array.isArray(q.list) ? q : { seq: 0, list: [] }; }
async function sqSave(env, q) { q.list = q.list.slice(-100); await env.STORE.put('sq:q', JSON.stringify(q)); }
async function handleSayterQueue(req, env) {
  const no = () => new Response('{"ok":false}', { status: 403, headers: { 'Content-Type': 'application/json' } });
  if (!env.SAYTER_KEY || !env.STORE || !sameStr(req.headers.get('x-sayter-key'), env.SAYTER_KEY)) return no();
  const b = await req.json().catch(() => ({}));
  const q = await sqLoad(env), ids = (a) => (Array.isArray(a) ? a : []).map((i) => q.list.find((t) => t.id === Number(i))).filter(Boolean);
  let changed = false; const finished = [];
  for (const t of ids(b.taken)) if (t.st === 'new') { t.st = 'taken'; t.tk = Date.now(); changed = true; }
  for (const t of ids(b.done)) if (t.st === 'taken') { t.st = 'done'; t.dn = Date.now(); changed = true; finished.push(t); }
  if (changed) await sqSave(env, q);
  for (const t of finished) await ordTg(env, 'sendMessage', { chat_id: env.CHAT_ID, text: `✅ Сайтер сделал: ${t.text.slice(0, 300)}` });
  return new Response(JSON.stringify({ ok: true, tasks: q.list.filter((t) => t.st === 'new').map((t) => ({ id: t.id, text: t.text })) }), { headers: { 'Content-Type': 'application/json' } });
}
const ORDERAPP_HTML = /*ORDERAPP_HTML*/"<!doctype html>\n<html lang=\"ru\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no\">\n<meta name=\"robots\" content=\"noindex\">\n<title>PS SHOP: заявки</title>\n<script src=\"https://telegram.org/js/telegram-web-app.js\"></script>\n<style>\n:root { --bg:#0b0a18; --card:#16152b; --card2:#1d1c38; --line:#2b2a4d; --text:#f2f1ff; --mute:#9d9bc4; --acc:#8b7bff; --ok:#3ddc97; --warn:#ffb84d; --bad:#ff6b7a; --top:var(--tg-content-safe-area-inset-top,0px); }\n* { box-sizing:border-box; -webkit-tap-highlight-color:transparent; }\nhtml, body { margin:0; background:var(--bg); color:var(--text); font:17px/1.4 -apple-system, \"SF Pro Text\", system-ui, sans-serif; }\nbody { padding:calc(12px + var(--top)) 14px calc(96px + env(safe-area-inset-bottom,0px)); max-width:640px; margin:0 auto; }\nh1 { font-size:24px; margin:4px 0 12px; }\n.tabs { position:fixed; left:0; right:0; bottom:0; z-index:20; display:flex; gap:8px; padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px)); background:rgba(11,10,24,.96); border-top:1px solid var(--line); max-width:640px; margin:0 auto; }\n.tabs button { flex:1; min-height:56px; border:0; border-radius:16px; background:var(--card); color:var(--mute); font-weight:600; font-size:16px; line-height:1.1; font-family:inherit; }\n.tabs button b { display:block; font-size:22px; margin-bottom:2px; }\n.tabs button.on { background:var(--acc); color:#fff; }\n.chips { display:flex; gap:8px; overflow-x:auto; padding:2px 0 12px; margin:0 -14px; padding-left:14px; padding-right:14px; scrollbar-width:none; }\n.chips::-webkit-scrollbar { display:none; }\n.chip { flex:none; min-height:44px; padding:0 16px; border-radius:22px; border:1px solid var(--line); background:var(--card); color:var(--text); font-weight:600; font-size:16px; font-family:inherit; }\n.chip.on { background:var(--acc); border-color:var(--acc); }\n.chip i { font-style:normal; color:var(--mute); margin-left:6px; }\n.chip.on i { color:#e4e0ff; }\n.card { background:var(--card); border:1px solid var(--line); border-radius:20px; padding:16px; margin-bottom:12px; }\n.row { display:flex; justify-content:space-between; align-items:center; gap:10px; }\n.no { font-size:22px; font-weight:700; }\n.date { color:var(--mute); font-size:15px; }\n.badge { display:inline-block; padding:5px 12px; border-radius:14px; font-size:15px; font-weight:600; background:var(--card2); }\n.b-buy, .b-disc { color:var(--ok); } .b-wait { color:var(--warn); } .b-no { color:var(--bad); } .b-new { color:var(--acc); }\n.games { margin:10px 0; padding:0; list-style:none; }\n.games li { padding:3px 0; font-size:17px; }\n.games small { color:var(--mute); }\n.sum { font-size:22px; font-weight:700; margin:6px 0 4px; }\n.who { color:var(--mute); font-size:16px; margin-bottom:10px; word-break:break-word; }\n.btn { display:flex; align-items:center; justify-content:center; gap:6px; min-height:52px; width:100%; border:0; border-radius:16px; background:var(--acc); color:#fff; font-weight:700; font-size:17px; font-family:inherit; text-decoration:none; }\n.btn.ghost { background:var(--card2); }\n.btn[disabled] { opacity:.5; }\n.grid2 { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:10px; }\n.st { min-height:52px; border:1px solid var(--line); border-radius:16px; background:var(--card2); color:var(--text); font-weight:600; font-size:16px; font-family:inherit; }\n.st.cur { border-color:var(--acc); box-shadow:inset 0 0 0 2px var(--acc); }\n.st[disabled] { opacity:.5; }\n.empty, .hint { color:var(--mute); text-align:center; padding:28px 8px; }\n.hint { padding:10px 4px; font-size:15px; text-align:left; }\n.stat3 { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; margin-bottom:12px; }\n.stat3 .card { margin:0; padding:12px 10px; text-align:center; }\n.stat3 small { color:var(--mute); display:block; font-size:14px; }\n.stat3 b { font-size:26px; display:block; margin:4px 0; }\n.stat3 span { font-size:14px; color:var(--mute); }\n.big { font-size:20px; font-weight:700; }\n.top-row { display:flex; justify-content:space-between; gap:10px; padding:8px 0; border-bottom:1px solid var(--line); }\n.top-row:last-child { border:0; }\ntextarea { width:100%; min-height:120px; padding:14px; border-radius:16px; border:1px solid var(--line); background:var(--card2); color:var(--text); font-size:17px; line-height:1.4; font-family:inherit; resize:vertical; }\ninput.sumin { width:100%; min-height:54px; padding:0 14px; border-radius:16px; border:1px solid var(--line); background:var(--card2); color:var(--text); font-size:20px; font-family:inherit; margin:10px 0; }\n.sheet-bg { position:fixed; inset:0; z-index:50; background:rgba(0,0,0,.6); display:flex; align-items:flex-end; justify-content:center; }\n.sheet { width:100%; max-width:640px; background:var(--card); border-radius:24px 24px 0 0; padding:20px 16px calc(20px + env(safe-area-inset-bottom,0px)); }\n.sheet h3 { margin:0 0 8px; font-size:21px; }\n.sheet p { margin:0 0 12px; color:var(--mute); }\n.sheet .grid2 { margin-top:6px; }\n.toast { position:fixed; left:50%; bottom:calc(92px + env(safe-area-inset-bottom,0px)); transform:translateX(-50%); z-index:60; background:#fff; color:#111; padding:12px 18px; border-radius:16px; font-weight:600; max-width:90%; text-align:center; }\n.toast.err { background:var(--bad); color:#fff; }\n.upd { color:var(--mute); font-size:14px; text-align:center; margin:4px 0 10px; }\n.link { background:none; border:0; color:var(--acc); font-weight:600; font-size:16px; font-family:inherit; padding:8px; }\n</style>\n</head>\n<body>\n<h1 id=\"ttl\">Заявки</h1>\n<div id=\"view\"><div class=\"empty\">Загружаю…</div></div>\n<nav class=\"tabs\" id=\"tabs\">\n  <button data-t=\"orders\" class=\"on\"><b>📋</b>Заявки</button>\n  <button data-t=\"stats\"><b>📊</b>Цифры</button>\n  <button data-t=\"sayter\"><b>🛠</b>Сайтеру</button>\n</nav>\n<script>\n(function () {\n  'use strict';\n  var tg = window.Telegram && window.Telegram.WebApp;\n  var ID = (tg && tg.initData) || '';\n  try { if (tg) { tg.ready(); tg.expand(); tg.setHeaderColor('#0b0a18'); tg.setBackgroundColor('#0b0a18'); } } catch (e) {}\n  var view = document.getElementById('view'), ttl = document.getElementById('ttl');\n  var S = { tab: 'orders', orders: null, stats: null, filter: 'all', top: '30', tasks: null, over: {}, upd: 0, busy: {}, sending: false };\n  var ST = { buy: ['✅', 'Купил'], disc: ['💸', 'Купил со скидкой'], wait: ['⏳', 'В обработке'], no: ['❌', 'Отказался'] };\n\n  function esc(s) { return String(s == null ? '' : s).replace(/[&<>\"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]; }); }\n  function money(n) { return Number(n || 0).toLocaleString('ru-RU').replace(/\\s/g, ' '); }\n  function pad(n) { return (n < 10 ? '0' : '') + n; }\n  function when(ms) { var d = new Date(Number(ms) + 5 * 3600000); return pad(d.getUTCDate()) + '.' + pad(d.getUTCMonth() + 1) + ', ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); }\n  function toast(t, err) { var e = document.createElement('div'); e.className = 'toast' + (err ? ' err' : ''); e.textContent = t; document.body.appendChild(e); setTimeout(function () { e.remove(); }, 2600); }\n\n  function api(op, extra) {\n    return fetch('/orderapp/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ initData: ID, op: op }, extra || {})) })\n      .then(function (r) { if (r.status === 403) throw new Error('403'); return r.json(); });\n  }\n  function fail(e) {\n    if (e && e.message === '403') view.innerHTML = '<div class=\"empty\">Нет доступа.<br>Откройте это приложение из бота PS SHOP на своём телефоне. Если уже так открыли и видите это, закройте и откройте заново.</div>';\n    else toast('Нет связи. Попробуйте ещё раз', true);\n  }\n\n  // что видно сейчас: данные сервера + свежие ваши изменения (KV сервера обновляется не мгновенно)\n  function merged() {\n    return (S.orders || []).map(function (o) { var v = S.over[o.n]; return v && v.u >= o.u ? v : o; });\n  }\n  function link(o) {\n    var c = String(o.contact || '').trim(), m = c.match(/^@?([a-zA-Z][a-zA-Z0-9_]{4,31})$/), ph = c.replace(/[^\\d+]/g, '');\n    if (m) return { href: 'https://t.me/' + m[1], text: '✍️ Написать в Telegram', tg: true };\n    if (ph.length >= 9) return { href: 'https://t.me/' + (ph[0] === '+' ? ph : '+' + ph), text: '✍️ Написать', tg: true, tel: 'tel:' + ph };\n    return null;\n  }\n  function badge(o) { var k = o.st; return k && ST[k] ? '<span class=\"badge b-' + k + '\">' + ST[k][0] + ' ' + ST[k][1] + (k === 'disc' && o.paid ? ' · ' + money(o.paid) : '') + '</span>' : '<span class=\"badge b-new\">🆕 Новая</span>'; }\n\n  function renderOrders() {\n    ttl.textContent = 'Заявки';\n    if (!S.orders) { view.innerHTML = '<div class=\"empty\">Загружаю…</div>'; return; }\n    var all = merged().slice().sort(function (a, b) { return b.n - a.n; });\n    var F = [['all', 'Все', function () { return true; }], ['new', 'Новые', function (o) { return !o.st; }], ['wait', 'В обработке', function (o) { return o.st === 'wait'; }], ['buy', 'Купил', function (o) { return o.st === 'buy'; }], ['disc', 'Со скидкой', function (o) { return o.st === 'disc'; }], ['no', 'Отказ', function (o) { return o.st === 'no'; }]];\n    var cur = F.filter(function (f) { return f[0] === S.filter; })[0] || F[0];\n    var html = '<div class=\"chips\">' + F.map(function (f) { return '<button class=\"chip' + (f[0] === S.filter ? ' on' : '') + '\" data-f=\"' + f[0] + '\">' + f[1] + '<i>' + all.filter(f[2]).length + '</i></button>'; }).join('') + '</div>';\n    var list = all.filter(cur[2]);\n    html += '<div class=\"upd\">Обновлено ' + (S.upd ? when(S.upd) : '') + ' · <button class=\"link\" data-act=\"reload\">Обновить</button></div>';\n    if (!list.length) html += '<div class=\"empty\">Тут пока пусто</div>';\n    html += list.map(function (o) {\n      var l = link(o), b = S.busy[o.n];\n      return '<div class=\"card\" data-n=\"' + o.n + '\"><div class=\"row\"><span class=\"no\">№' + o.no + '</span><span class=\"date\">' + when(o.t) + '</span></div>'\n        + '<div style=\"margin-top:8px\">' + badge(o) + (o.cl ? ' <span class=\"date\">· клиент в боте</span>' : '') + '</div>'\n        + '<ul class=\"games\">' + (o.items || []).map(function (i) { return '<li>🎮 ' + esc(i[0]) + ' <small>' + esc(i[1]) + '</small></li>'; }).join('') + '</ul>'\n        + '<div class=\"sum\">' + money(o.total) + ' сум</div>'\n        + '<div class=\"who\">' + esc(o.name) + ' · ' + esc(o.contact) + ' · ' + esc(o.console) + '</div>'\n        + (l ? '<div class=\"grid2\" style=\"margin:0 0 4px;grid-template-columns:' + (l.tel ? '1fr 1fr' : '1fr') + '\"><a class=\"btn ghost\" href=\"' + esc(l.href) + '\" data-tg=\"1\">' + l.text + '</a>' + (l.tel ? '<a class=\"btn ghost\" href=\"' + esc(l.tel) + '\">📞 Позвонить</a>' : '') + '</div>' : '')\n        + '<div class=\"grid2\">' + ['buy', 'disc', 'wait', 'no'].map(function (k) { return '<button class=\"st' + (o.st === k ? ' cur' : '') + '\" data-n=\"' + o.n + '\" data-k=\"' + k + '\"' + (b ? ' disabled' : '') + '>' + ST[k][0] + ' ' + ST[k][1] + '</button>'; }).join('') + '</div></div>';\n    }).join('');\n    view.innerHTML = html;\n  }\n\n  function renderStats() {\n    ttl.textContent = 'Цифры';\n    var s = S.stats; if (!s) { view.innerHTML = '<div class=\"empty\">Загружаю…</div>'; return; }\n    var names = { today: 'Сегодня', d7: '7 дней', d30: '30 дней' };\n    var html = '<div class=\"stat3\">' + ['today', 'd7', 'd30'].map(function (k) { var p = s[k]; return '<div class=\"card\"><small>' + names[k] + '</small><b>' + p.orders + '</b><span>заявок</span><div class=\"big\" style=\"margin-top:8px\">' + p.bought + '</div><span>купили</span></div>'; }).join('') + '</div>';\n    html += '<div class=\"card\"><div class=\"row\"><span>Продажи сегодня</span><span class=\"big\">' + money(s.today.sum) + '</span></div><div class=\"row\" style=\"margin-top:8px\"><span>За 7 дней</span><span class=\"big\">' + money(s.d7.sum) + '</span></div><div class=\"row\" style=\"margin-top:8px\"><span>За 30 дней</span><span class=\"big\">' + money(s.d30.sum) + '</span></div><div class=\"hint\" style=\"padding:8px 0 0\">В сумах. Считаю заявки со статусом «Купил» и «Купил со скидкой», по дате заявки.</div></div>';\n    html += '<div class=\"chips\" style=\"padding-top:6px\">' + [['7', '7 дней'], ['30', '30 дней'], ['all', 'Всё время']].map(function (x) { return '<button class=\"chip' + (S.top === x[0] ? ' on' : '') + '\" data-top=\"' + x[0] + '\">' + x[1] + '</button>'; }).join('') + '</div>';\n    var top = (s.top && s.top[S.top]) || [];\n    html += '<div class=\"card\"><div class=\"big\" style=\"margin-bottom:6px\">Что чаще заказывают</div>' + (top.length ? top.map(function (t, i) { return '<div class=\"top-row\"><span>' + (i + 1) + '. ' + esc(t[0]) + '</span><b>' + t[1] + '</b></div>'; }).join('') : '<div class=\"empty\" style=\"padding:12px\">Пока нет заявок</div>') + '</div>';\n    html += '<div class=\"hint\">Посетители сайта здесь не показаны: они пишутся в таблицу CRM, лист «Посетители».</div>';\n    view.innerHTML = html;\n  }\n\n  var TN = { new: ['🕒', 'В очереди', 'b-wait'], taken: ['🛠', 'Сайтер взял', 'b-new'], done: ['✅', 'Сделано', 'b-buy'] };\n  function renderSayter() {\n    ttl.textContent = 'Задача Сайтеру';\n    var html = '<div class=\"card\"><textarea id=\"tt\" maxlength=\"2000\" placeholder=\"Что сделать на сайте? Пишите как есть, своими словами.\"></textarea><button class=\"btn\" id=\"tsend\" style=\"margin-top:10px\"' + (S.sending ? ' disabled' : '') + '>Отправить задачу</button></div>';\n    if (!S.tasks) html += '<div class=\"empty\">Загружаю…</div>';\n    else if (!S.tasks.length) html += '<div class=\"empty\">Задач пока нет</div>';\n    else html += S.tasks.map(function (t) { var x = TN[t.st] || TN.new; return '<div class=\"card\"><div class=\"row\"><span class=\"no\">С' + t.id + '</span><span class=\"badge ' + x[2] + '\">' + x[0] + ' ' + x[1] + '</span></div><div style=\"margin:8px 0 4px;white-space:pre-wrap;word-break:break-word\">' + esc(t.text) + '</div><div class=\"date\">Отправлено ' + when(t.ts) + (t.dn ? ' · сделано ' + when(t.dn) : t.tk ? ' · взято ' + when(t.tk) : '') + '</div></div>'; }).join('');\n    var keep = document.getElementById('tt'); var val = keep ? keep.value : '';\n    view.innerHTML = html; var n = document.getElementById('tt'); if (n) n.value = val;\n  }\n\n  function render() { ({ orders: renderOrders, stats: renderStats, sayter: renderSayter })[S.tab](); }\n\n  function loadOrders(force) {\n    return api('list', { force: force ? 1 : 0 }).then(function (r) {\n      if (!r.ok) throw new Error('bad');\n      S.orders = r.orders; S.stats = r.stats; S.upd = r.now;\n      Object.keys(S.over).forEach(function (n) { var s = r.orders.filter(function (o) { return o.n == n; })[0]; if (s && s.u >= S.over[n].u) delete S.over[n]; });\n      if (S.tab !== 'sayter') render();\n    }).catch(fail);\n  }\n  function loadTasks() { return api('tasks').then(function (r) { if (r.ok) { S.tasks = r.tasks; if (S.tab === 'sayter') render(); } }).catch(fail); }\n\n  function sheet(title, text, extra, okText, onOk) {\n    var bg = document.createElement('div'); bg.className = 'sheet-bg';\n    bg.innerHTML = '<div class=\"sheet\"><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' + (extra || '') + '<div class=\"grid2\"><button class=\"btn ghost\" data-x=\"no\">Отмена</button><button class=\"btn\" data-x=\"ok\">' + esc(okText) + '</button></div></div>';\n    document.body.appendChild(bg);\n    var inp = bg.querySelector('input'); if (inp) setTimeout(function () { inp.focus(); }, 80);\n    bg.addEventListener('click', function (e) {\n      var x = e.target.closest('[data-x]');\n      if (e.target === bg || (x && x.dataset.x === 'no')) { bg.remove(); return; }\n      if (x && x.dataset.x === 'ok') { var v = inp ? inp.value : ''; if (onOk(v, bg) !== false) bg.remove(); }\n    });\n  }\n  function setStatus(n, k, sumText) {\n    if (S.busy[n]) return; S.busy[n] = 1; render();\n    api('status', { n: n, key: k, sum: sumText || '' }).then(function (r) {\n      delete S.busy[n];\n      if (r.ok && r.order) { S.over[n] = r.order; var i = S.orders.map(function (o) { return o.n; }).indexOf(n); if (i >= 0 && S.orders[i].u <= r.order.u) S.orders[i] = r.order; toast(r.text || 'Готово'); }\n      else toast(r.text || 'Не получилось', true);\n      render();\n    }).catch(function (e) { delete S.busy[n]; render(); fail(e); });\n  }\n  function askStatus(n, k) {\n    var o = merged().filter(function (x) { return x.n === n; })[0]; if (!o) return;\n    var what = ST[k][0] + ' «' + ST[k][1] + '»';\n    var note = (k === 'buy' || k === 'disc') ? (o.cl ? 'Клиенту в боте придёт «Спасибо за покупку».' : 'Клиент не в боте, ему ничего не придёт.')\n      : k === 'wait' ? (o.cl ? 'Клиенту в боте придёт «Заявка в работе».' : 'Клиент не в боте, ему ничего не придёт.') : 'Клиенту ничего не отправляется.';\n    if (o.st === k && k !== 'disc') { toast('Уже стоит этот статус'); return; }\n    if (k === 'disc') {\n      sheet('Заявка №' + o.no, 'За сколько купили со скидкой? ' + note, '<input class=\"sumin\" inputmode=\"numeric\" placeholder=\"Например 950000 или 950к\" value=\"' + (o.paid || '') + '\">', 'Записать', function (v, bg) {\n        if (!/\\d/.test(v)) { toast('Напишите сумму цифрами', true); return false; }\n        setStatus(n, k, v);\n      });\n    } else sheet('Заявка №' + o.no, 'Поставить ' + what + '? ' + note, '', 'Да, поставить', function () { setStatus(n, k); });\n  }\n\n  function open(tab) {\n    S.tab = tab;\n    [].forEach.call(document.querySelectorAll('#tabs button'), function (b) { b.classList.toggle('on', b.dataset.t === tab); });\n    render();\n    if (tab === 'sayter') loadTasks(); else if (!S.orders) loadOrders();\n  }\n\n  document.addEventListener('click', function (e) {\n    var t;\n    if ((t = e.target.closest('#tabs button'))) return open(t.dataset.t);\n    if ((t = e.target.closest('[data-f]'))) { S.filter = t.dataset.f; return render(); }\n    if ((t = e.target.closest('[data-top]'))) { S.top = t.dataset.top; return render(); }\n    if ((t = e.target.closest('[data-act=\"reload\"]'))) { toast('Обновляю…'); return loadOrders(true); }\n    if ((t = e.target.closest('.st'))) return askStatus(Number(t.dataset.n), t.dataset.k);\n    if ((t = e.target.closest('a[data-tg]'))) { if (tg && tg.openTelegramLink) { e.preventDefault(); tg.openTelegramLink(t.getAttribute('href')); } return; }\n    if (e.target.closest('#tsend')) {\n      if (S.sending) return; var v = document.getElementById('tt').value.trim(); if (!v) return toast('Напишите, что сделать', true);\n      S.sending = true; render();\n      api('taskAdd', { text: v }).then(function (r) { S.sending = false; if (r.ok) { S.tasks = r.tasks; toast('Задача отправлена'); document.getElementById('tt') && (document.getElementById('tt').value = ''); } else toast(r.text || 'Не отправилось', true); render(); var n = document.getElementById('tt'); if (n && !r.ok) n.value = v; })\n        .catch(function (er) { S.sending = false; render(); fail(er); });\n    }\n  });\n\n  if (!ID) { view.innerHTML = '<div class=\"empty\">Это приложение открывается из бота PS SHOP в Telegram.</div>'; return; }\n  loadOrders();\n  setInterval(function () { if (!document.hidden && S.tab === 'orders' && !Object.keys(S.busy).length && !document.querySelector('.sheet-bg')) loadOrders(); }, 60000);\n})();\n</script>\n</body>\n</html>\n"/*END_ORDERAPP_HTML*/;
function handleOrderAppPage() {
  return new Response(ORDERAPP_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline' https://telegram.org; style-src 'unsafe-inline'; connect-src 'self'; img-src data:" } });
}

// T2 23.11: GET /orderbot/resend?key=<секрет>&from=1&to=17 — заново шлёт владельцу старые заявки с кнопками статуса.
// Клиентам при отметке старой заявки ничего не уходит (quiet).
async function handleOrderBotResend(req, env) {
  const url = new URL(req.url);
  const secret = env.STORE && await env.STORE.get('orderbot:secret');
  if (!secret || url.searchParams.get('key') !== secret) return new Response('forbidden', { status: 403 });
  const from = Number(url.searchParams.get('from')) || 1;
  const to = Math.min(Number(url.searchParams.get('to')) || from, from + 40);
  const out = [];
  for (let n = from; n <= to; n++) {
    const raw = await env.STORE.get(`order:${n}`);
    if (!raw) { out.push(`${n}: нет`); continue; }
    const o = JSON.parse(raw);
    const st = o.status && ORD_ST[o.status];
    const head = `📂 <b>Старая заявка, отметьте: купил или нет</b>\n\n`;
    const html = head + o.html + (st ? `\n\n<b>Статус: ${st.icon} ${st.label}</b>${o.row[11] ? ` — ${money(o.row[11])} uzs` : ''}` : '');
    const mid = await sendTelegram(env, html, { reply_markup: ordKb(n, o.status, o.contact || o.row?.[2]) });
    if (mid) { o.mid = mid; o.quiet = 1; await env.STORE.put(`order:${n}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 }); }
    out.push(`${n}: ${mid ? 'ok' : 'ошибка'}`);
    await new Promise((r) => setTimeout(r, 1200));
  }
  return new Response(out.join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
async function handleOrderBotSetup(req, env) {
  const url = new URL(req.url);
  const secret = env.STORE && await env.STORE.get('orderbot:secret');
  if (!secret || url.searchParams.get('key') !== secret) return new Response('forbidden', { status: 403 });
  const before = await ordTg(env, 'getWebhookInfo', {});
  const me = await ordTg(env, 'getMe', {});
  let set = null;
  if (url.searchParams.get('set') === '1') {
    set = await ordTg(env, 'setWebhook', { url: `${url.origin}/orderbot`, secret_token: secret, allowed_updates: ['message', 'callback_query'], max_connections: 5 });
  }
  return json({ me: me.result?.username, before: before.result, set }, 200);
}

// ВСЕ эмоджи — премиум (владелец 29.11): сообщения бота получают custom_emoji автоматически; не принял Telegram — повтор без них.
const PREM_MAP = {"👉": "5465198403573012261", "👉️": "5465198403573012261", "↪️": "5314606606678237326", "↪": "5314606606678237326", "🎮": "5467583879948803288", "🎮️": "5467583879948803288", "💵": "5409048419211682843", "💵️": "5409048419211682843", "🛒": "5440841102871517055", "🛒️": "5440841102871517055", "🔥": "5807654210715522568", "🔥️": "5807654210715522568", "🇷🇺": "5190924072678085128", "🇷🇺️": "5190924072678085128", "4️⃣": "5382054253403577563", "4⃣": "5382054253403577563", "4⃣️": "5382054253403577563", "🚀": "5188481279963715781", "🚀️": "5188481279963715781", "⬇️": "5406745015365943482", "⬇": "5406745015365943482", "➡️": "5352599427817151172", "➡": "5352599427817151172", "❗️": "5274099962655816924", "❗": "5274099962655816924", "🥊": "5231406626228948265", "🥊️": "5231406626228948265", "🇺🇸": "5780829794899858599", "🇺🇸️": "5780829794899858599", "▶️": "5226952925531621937", "▶": "5226952925531621937", "🖤": "5269768213259892762", "🖤️": "5269768213259892762", "🎯": "5310278924616356636", "🎯️": "5310278924616356636", "🚗": "5249449345752780736", "🚗️": "5249449345752780736", "🐉": "5327820296902682497", "🐉️": "5327820296902682497", "🗡️": "5330458265815900391", "🗡": "5330458265815900391", "🎉": "5461151367559141950", "🎉️": "5461151367559141950", "🪙": "5449418135381759397", "🪙️": "5449418135381759397", "‼️": "5440660757194744323", "‼": "5440660757194744323", "👀": "5210956306952758910", "👀️": "5210956306952758910", "🎃": "5199613659101289564", "🎃️": "5199613659101289564", "✔️": "5206607081334906820", "✔": "5206607081334906820", "🐭": "5316783347643464436", "🐭️": "5316783347643464436", "🦸‍♂️": "5359397703916730925", "🦸‍♂": "5359397703916730925", "🏹": "5456349731561154007", "🏹️": "5456349731561154007", "🐺": "5316933229117194293", "🐺️": "5316933229117194293", "✈️": "5436109324516607541", "✈": "5436109324516607541", "🤠": "5456461374941053404", "🤠️": "5456461374941053404", "🏀": "6034910005612778344", "🏀️": "6034910005612778344", "✅": "5805185261650318119", "✅️": "5805185261650318119", "🕔": "5255971360965930740", "🕔️": "5255971360965930740", "🗓": "5251675899748700976", "🗓️": "5251675899748700976", "📆": "5249442259056744272", "📆️": "5249442259056744272", "🤝": "5463249828450424568", "🤝️": "5463249828450424568", "🥽": "5066864204326110691", "🥽️": "5066864204326110691", "🔖": "5222444124698853913", "🔖️": "5222444124698853913", "🎁": "5203996991054432397", "🎁️": "5203996991054432397", "👻": "5875378298715903386", "👻️": "5875378298715903386", "📌": "5397782960512444700", "📌️": "5397782960512444700", "⏰": "5269337080147748373", "⏰️": "5269337080147748373", "💰": "6336904532177459836", "💰️": "6336904532177459836", "🐶": "5337047059180566409", "🐶️": "5337047059180566409", "🧛‍♂️": "5298937071333817643", "🧛‍♂": "5298937071333817643", "🐍": "5197646705813634076", "🐍️": "5197646705813634076", "🌿": "5368338090660209672", "🌿️": "5368338090660209672", "🌀": "5429187589582111255", "🌀️": "5429187589582111255", "🕸": "5280657832255957346", "🕸️": "5280657832255957346", "⚡️": "5402109564537558152", "⚡": "5402109564537558152", "👇": "5305522282695768654", "👇️": "5305522282695768654", "🔵": "5100402448594371391", "🔵️": "5100402448594371391", "🙂": "5461117441612462242", "🙂️": "5461117441612462242", "💀": "5323733687060147962", "💀️": "5323733687060147962", "🚨": "5395695537687123235", "🚨️": "5395695537687123235", "😂": "5406913184810409829", "😂️": "5406913184810409829", "👑": "5217822164362739968", "👑️": "5217822164362739968", "✨": "5325547803936572038", "✨️": "5325547803936572038", "❌": "5465665476971471368", "❌️": "5465665476971471368", "🌙": "5208554136039073738", "🌙️": "5208554136039073738", "💬": "5409085085347502750", "💬️": "5409085085347502750", "👥": "6028453664744542677", "👥️": "6028453664744542677", "💲": "6336902367513943118", "💲️": "6336902367513943118", "⬅️": "5215261582170278752", "⬅": "5215261582170278752", "📥": "5443127283898405358", "📥️": "5443127283898405358", "⚽️": "5204380948245784141", "⚽": "5204380948245784141", "🔗": "5409028984484681757", "🔗️": "5409028984484681757", "📣": "5424818078833715060", "📣️": "5424818078833715060", "7️⃣": "5382132232829804982", "7⃣": "5382132232829804982", "7⃣️": "5382132232829804982", "🫶": "5460724202996773009", "🫶️": "5460724202996773009", "⚠️": "5420323339723881652", "⚠": "5420323339723881652", "🔈": "5388632425314140043", "🔈️": "5388632425314140043", "⭐️": "6334380749264789828", "⭐": "6334380749264789828", "🥉": "5453902265922376865", "🥉️": "5453902265922376865", "🥈": "5447203607294265305", "🥈️": "5447203607294265305", "🥇": "5440539497383087970", "🥇️": "5440539497383087970", "🏆": "5462927083132970373", "🏆️": "5462927083132970373", "1️⃣": "5382322671679708881", "1⃣": "5382322671679708881", "1⃣️": "5382322671679708881", "2️⃣": "5381990043642502553", "2⃣": "5381990043642502553", "2⃣️": "5381990043642502553", "3️⃣": "5381879959335738545", "3⃣": "5381879959335738545", "3⃣️": "5381879959335738545", "📊": "5231200819986047254", "📊️": "5231200819986047254", "💥": "5276032951342088188", "💥️": "5276032951342088188", "🤙": "5393123530881641149", "🤙️": "5393123530881641149", "🆕": "5458526506886124915", "🆕️": "5458526506886124915", "🌐": "5447410659077661506", "🌐️": "5447410659077661506", "😨": "5363809112071085623", "😨️": "5363809112071085623", "🎄": "5463156670609768068", "🎄️": "5463156670609768068", "🚔": "5390920135349383558", "🚔️": "5390920135349383558", "❤️": "6269177012498207693", "❤": "6269177012498207693", "🅰️": "5370783176887116921", "🅰": "5370783176887116921", "🧟‍♂️": "5190733157086796387", "🧟‍♂": "5190733157086796387", "🔫": "5454177848203951217", "🔫️": "5454177848203951217", "⚔️": "5215304501778462442", "⚔": "5215304501778462442", "🔤": "5301078516257796572", "🔤️": "5301078516257796572", "📩": "6030548393309244912", "📩️": "6030548393309244912", "🥵": "5370987419761909622", "🥵️": "5370987419761909622", "😀": "5370815131443797598", "😀️": "5370815131443797598", "🛑": "5373227107767821205", "🛑️": "5373227107767821205", "💸": "5373174941095050893", "💸️": "5373174941095050893", "⏩": "6334412690936568416", "⏩️": "6334412690936568416", "🌵": "5201881706776253301", "🌵️": "5201881706776253301", "🙌": "5429451536797284796", "🙌️": "5429451536797284796", "✉️": "5253742260054409879", "✉": "5253742260054409879", "🚕": "6170037287426984262", "🚕️": "6170037287426984262", "🚎": "6169987126503934766", "🚎️": "6169987126503934766", "✍️": "5470060791883374114", "✍": "5470060791883374114", "🌍": "5192961390414929960", "🌍️": "5192961390414929960", "🪐": "5357290687450591562", "🪐️": "5357290687450591562", "🍾": "5451814216031809603", "🍾️": "5451814216031809603", "🫢": "5222130557726506491", "🫢️": "5222130557726506491", "📱": "6028509391945206804", "📱️": "6028509391945206804", "🆗": "5863894806001881819", "🆗️": "5863894806001881819", "🏳️‍🌈": "6194898409267140270", "🏳‍🌈": "6194898409267140270", "🏳‍🌈️": "6194898409267140270", "🤩": "5294201204170053545", "🤩️": "5294201204170053545", "👹": "5332781512410556378", "👹️": "5332781512410556378", "🕷": "5323811872644812081", "🕷️": "5323811872644812081", "🐋": "5222292529533167322", "🐋️": "5222292529533167322", "🩸": "5334671517064117716", "🩸️": "5334671517064117716", "❄️": "5469773475751142833", "❄": "5469773475751142833", "🧟‍♀️": "5190533149049757592", "🧟‍♀": "5190533149049757592", "🙉": "5465507121527266133", "🙉️": "5465507121527266133", "🧶": "5197498864449371267", "🧶️": "5197498864449371267", "🍃": "5379749784405951947", "🍃️": "5379749784405951947", "🤫": "5431609822288033666", "🤫️": "5431609822288033666", "☢️": "5426959893124884146", "☢": "5426959893124884146", "⏺": "5372942785227792021", "⏺️": "5372942785227792021", "🐅": "5474425672657021493", "🐅️": "5474425672657021493", "👁": "5472306823555985042", "👁️": "5472306823555985042", "🍔": "5372998546788194447", "🍔️": "5372998546788194447", "🛞": "5312490871428490076", "🛞️": "5312490871428490076", "🐲": "5319156849650441091", "🐲️": "5319156849650441091", "🤔": "5316567190529384159", "🤔️": "5316567190529384159", "🗺": "5316811544103755058", "🗺️": "5316811544103755058", "🔍": "5319230516929502602", "🔍️": "5319230516929502602", "👆": "5469718869536940860", "👆️": "5469718869536940860", "☝️": "5472105307985419058", "☝": "5472105307985419058", "🎭": "5359441070201513074", "🎭️": "5359441070201513074", "🎤": "5382360961313152917", "🎤️": "5382360961313152917", "🎙": "5382013970905309819", "🎙️": "5382013970905309819", "🧭": "5433825729060018456", "🧭️": "5433825729060018456", "📰": "5433982607035474385", "📰️": "5433982607035474385", "📝": "5334882760735598374", "📝️": "5334882760735598374", "✏️": "5334673106202010226", "✏": "5334673106202010226", "🔎": "5188311512791393083", "🔎️": "5188311512791393083", "⛔️": "5260293700088511294", "⛔": "5260293700088511294", "🚫": "5240241223632954241", "🚫️": "5240241223632954241", "🕒": "5440621591387980068", "🕒️": "5440621591387980068"};
let PREM_RX = premRx();
function premRx() { return new RegExp(Object.keys(PREM_MAP).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gu'); }
let PREM_KV_AT = 0, PREM_OFF_UNTIL = 0; // DOCUMENT_INVALID = боту Telegram не разрешает премиум → час не пробовать
async function premLoadKv(env) { // премиум, присланные владельцем боту (KV emoji:<символ>), раз в 10 мин
  if (!env?.STORE || Date.now() - PREM_KV_AT < 600000) return;
  PREM_KV_AT = Date.now();
  try {
    const l = await env.STORE.list({ prefix: 'emoji:' });
    for (const k of l.keys) { const v = await env.STORE.get(k.name); if (v) PREM_MAP[k.name.slice(6)] = v; }
    PREM_RX = premRx();
  } catch (e) {}
}
function premHtml(h) {
  return String(h).split(/(<tg-emoji[^>]*>[\s\S]*?<\/tg-emoji>|<[^>]+>)/).map((p, i) => (i % 2 ? p : p.replace(PREM_RX, (c) => `<tg-emoji emoji-id="${PREM_MAP[c]}">${c}</tg-emoji>`))).join('');
}
function premEntities(text, ents) {
  const out = [...(ents || [])];
  const busy = (o, l) => out.some((e) => e.type === 'custom_emoji' && o < e.offset + e.length && e.offset < o + l);
  for (const m of String(text).matchAll(PREM_RX)) if (!busy(m.index, m[0].length)) out.push({ type: 'custom_emoji', offset: m.index, length: m[0].length, custom_emoji_id: PREM_MAP[m[0]] });
  return out.sort((a, b) => a.offset - b.offset);
}
function premBody(method, body) {
  if (!body || !['sendMessage', 'editMessageText', 'copyMessage', 'editMessageCaption'].includes(method)) return null;
  const key = body.text != null ? 'text' : (body.caption != null ? 'caption' : null);
  if (!key) return null;
  const b = { ...body };
  if (b.parse_mode === 'HTML') b[key] = premHtml(b[key]);
  else if (!b.parse_mode) { const ek = key === 'text' ? 'entities' : 'caption_entities'; b[ek] = premEntities(b[key], b[ek]); if (!b[ek].length) delete b[ek]; }
  else return null;
  return JSON.stringify(b) === JSON.stringify(body) ? null : b;
}
async function tg(env, method, body, token) {
  if (env.WG) { body = wgOut(method, body, 'psshop_postTG_bot'); if (!body) return { ok: true, result: {} }; }
  const call = async (b) => (await fetch(`https://api.telegram.org/bot${token || await botToken(env)}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  })).json();
  await premLoadKv(env);
  const pb = Date.now() > PREM_OFF_UNTIL ? premBody(method, body) : null;
  if (pb) { const r = await call(pb); if (r.ok) return r; if (/DOCUMENT_INVALID/.test(r.description || '')) PREM_OFF_UNTIL = Date.now() + 3600000; }
  return call(body);
}
const kb = (rows) => ({ inline_keyboard: rows });
// Пост с кнопкой-ссылкой (posts/<папка>/button.json): под превью только «Да / Нет», кнопку в канале ставит бот по channel_post.
// Свой пост в канале узнаём по тексту (буквы и цифры), а не по порядку: иначе чужой отложенный пост считался «вышедшим» (20.12).
const textKey = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(lt|gt|amp|quot);/g, ' ').replace(/[^\p{L}\p{N}]/gu, '');
const btnList = async (env) => JSON.parse(await env.STORE.get('tgpost:btn') || '[]').filter((b) => Date.now() - b.ts < 30 * 864e5);
const saveBtns = (env, list) => env.STORE.put('tgpost:btn', JSON.stringify(list.slice(-20)));
const BTN_STYLES = ['primary', 'success', 'danger']; // цвет кнопки: синяя / зелёная / красная
const linkButton = ({ text, url, style }) => ({ text, url, ...(BTN_STYLES.includes(style) ? { style } : {}) });
// Кнопки поста: одна ({text, url, style}) или несколько рядов ({rows: [[{text, url, style}]]}), до 4 рядов по 3.
const btnOk = (b) => b && String(b.text || '').trim() && /^https:\/\/\S{4,200}$/.test(String(b.url || ''));
const btnRows = (b) => (Array.isArray(b.rows) ? b.rows : [[b]]).slice(0, 4).map((row) => (Array.isArray(row) ? row : [row]).filter(btnOk).slice(0, 3)
  .map((x) => linkButton({ text: String(x.text).trim().slice(0, 64), url: x.url, style: x.style }))).filter((row) => row.length);
const yesNoKb = (post) => kb([[{ text: '✅ Да', callback_data: `go::${post}`.slice(0, 64) }, { text: '❌ Нет', callback_data: `no::${post}`.slice(0, 64) }]]);
const ctrlKb = (post) => kb([[{ text: '✅ Опубликовать', callback_data: `go::${post}`.slice(0, 64) }], [{ text: '🕒 Отправить позже', callback_data: `later::${post}`.slice(0, 64) }], [{ text: '❌ Нужна доработка', callback_data: `no::${post}`.slice(0, 64) }], [{ text: '📲 Только в историю', callback_data: `sonly::${post}`.slice(0, 64) }], [{ text: '🗑 Отменить пост', callback_data: `del::${post}`.slice(0, 64) }]]);
async function setStatus(env, post, patch) {
  if (!env.STORE || !post) return;
  const key = `tgpost:post:${post}`;
  const cur = JSON.parse(await env.STORE.get(key) || '{}');
  await env.STORE.put(key, JSON.stringify({ ...cur, ...patch, post, updated: new Date().toISOString() }), { expirationTtl: 60 * 60 * 24 * 60 });
}

// ── модерация (задача №231, Наиль 26.12): @psshop_postTG_bot — админ сообщества. Явный спам банит сам, спорное присылает Наилю,
// «бан» ответом на сообщение (Наиль и админы), «разбан». Список общий: канал, чат при нём и группа Prime. В чатах бот ничего не пишет.
// Журнал и списки только в KV (личные данные в репозиторий не попадают).
const MOD_PLACES = [[-1002339699914, 'канал'], [-1002416470846, 'чат PS SHOP'], [-1003909451872, 'группа Prime']];
const MOD_CHANNEL = MOD_PLACES[0][0], MOD_GROUPS = [MOD_PLACES[1][0], MOD_PLACES[2][0]];
const MOD_SERVICE_IDS = [777000, 1087968824, 136817688];
const MOD_SAFE_NAMES = ['gaynullin_nail', 'para_dise08', 'psshopgo', 'psshopprime', 'psshopchatgo', 'psshop_posttg_bot', 'psshop_zayavki_bot', 'psshop_avtopilot_bot',
  'psshop_antiudalyator_bot', 'nailkaizenbot', 'pravshik_nail_bot', 'finanstopbot', 'leadex_reels_bot', 'tzbriefbot'];
const MOD_SAFE_HOSTS = /(^|\.)(psshop\.uz|playstation\.com|psshop\.psshop\.workers\.dev)$/;
const MOD_SOFT_HOSTS = /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|google\.[a-z]+|wikipedia\.org|yandex\.[a-z]+|goo\.gl|metacritic\.com|psnprofiles\.com|playstationtrophies\.org|ign\.com|steampowered\.com|olx\.uz|2gis\.uz|g\.page)$/;
// слова: казино и 18+ сами по себе сильные; «заработок», реклама и зазывалы — только вместе со ссылкой или «пиши в лс»
const MOD_CASINO = /казино|casino|1\s?x\s?bet|1хбет|1\s?win|1вин|mostbet|мостбет|mel\s?bet|мелбет|pin-?up|пин-?ап|vavada|вавада|фри-?спин|free\s?spin|букмекер|ставки на спорт|игровые автоматы/i;
const MOD_ADULT = /(?<![0-9])18\s?\+.{0,40}(фото|видео|канал|чат|девоч|девуш)|порно|porn|интим(?![а-яё])|интим[ -]?услуг|эскорт|onlyfans|nudes|секс[ -]?(услуг|знаком|чат)|горячие (девуш|фото|видео)|слив(ы)? (фото|видео)/i;
const MOD_EARN = /(заработ(ок|ать|ай|аете|ывай|ывать)|доход|daromad|pul ishlash|pul topish)[^.!?\n]{0,60}(в день|в сутки|в неделю|от \d|\d+\s?\$|\$\s?\d|без вложений|удал[её]нн|на крипт|kuniga|kunlik)|\d+\s?\$\s?(в день|в сутки)|пассивн\w* доход|без вложений|набираю (людей|в команду)|нужны люди (в команду|на удал[её]нн)|крипт\w* (сигнал|инвест|арбитраж)|обнал|дроп(ы|ов)\b|арендую карт|куплю карт[уы]/i;
const MOD_ADVERT = /подпис(ывайтесь|ывайся|ка на (наш )?канал)|подпишись|переходи(те)? (по ссылке|в (наш )?(канал|бот|группу))|заходи(те)? (в|на) (наш )?(канал|бот|сайт|группу)|жми(те)? (на )?(ссылку|сюда)|наш(ем)? (канал|бот|магазин)|kanal(imiz)?ga (obuna|a'zo)|obuna bo['’`]?ling/i;
const MOD_DM = /(пиши(те)?|напиши(те)?|писать|отпиши(те)?(сь)?|отпишись|обращайтесь|жду|подробности)[^.!?\n]{0,25}(в )?(лс|л\/с|личк[уе]|личные сообщения|директ)|(^|\s)в лс(\s|$|[!.,])|lichkaga yoz|lsga yoz/i;

// латинские буквы внутри русского слова («кaзинo») → русские, невидимые знаки убираем
const modNorm = (s) => String(s || '').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
  .replace(/[a-zA-Zа-яёА-ЯЁ]+/g, (w) => (/[а-яё]/i.test(w) && /[a-z]/i.test(w)) ? w.replace(/[aceopxyABCEHKMOPTX]/g, (c) => ({ a: 'а', c: 'с', e: 'е', o: 'о', p: 'р', x: 'х', y: 'у', A: 'А', B: 'В', C: 'С', E: 'Е', H: 'Н', K: 'К', M: 'М', O: 'О', P: 'Р', T: 'Т', X: 'Х' })[c]) : w);

function modLinks(m) {
  const text = m.text || m.caption || '', out = [];
  for (const e of m.entities || m.caption_entities || []) {
    if (e.type === 'url') out.push(text.substr(e.offset, e.length));
    if (e.type === 'text_link') out.push(e.url);
    if (e.type === 'mention') out.push('@' + text.substr(e.offset + 1, e.length - 1));
  }
  for (const row of m.reply_markup?.inline_keyboard || []) for (const b of row) if (b.url) out.push(b.url);
  return out;
}
// ok — своё; invite/tg — чужой телеграм; name — @имя (кто это, спрашиваем у Telegram); soft — обычный сайт; web — незнакомый сайт
function modLinkKind(link) {
  let s = String(link).trim();
  if (s.startsWith('@')) return MOD_SAFE_NAMES.includes(s.slice(1).toLowerCase()) ? { kind: 'ok' } : { kind: 'mention', name: s.slice(1) };
  if (/^tg:/i.test(s)) return { kind: 'invite' };
  let u; try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s); } catch { return { kind: 'web' }; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (/^(t\.me|telegram\.me|telegram\.dog)$/.test(host)) {
    const seg = u.pathname.split('/').filter(Boolean);
    if (!seg.length) return { kind: 'ok' };
    if (seg[0].startsWith('+') || /^(joinchat|addlist)$/i.test(seg[0])) return { kind: 'invite' };
    if (/^(addstickers|addemoji|share|c|iv)$/i.test(seg[0])) return { kind: 'soft' };
    const name = seg[0] === 's' ? seg[1] || '' : seg[0];
    return MOD_SAFE_NAMES.includes(name.toLowerCase()) ? { kind: 'ok' } : { kind: 'tgname', name };
  }
  if (MOD_SAFE_HOSTS.test(host)) return { kind: 'ok' };
  return { kind: MOD_SOFT_HOSTS.test(host) ? 'soft' : 'web', host };
}
// verdict: 'ban' (явный спам) | 'ask' (спорно) | null. chatType(name) → 'channel' | 'supergroup' | 'group' | '' (человек или неизвестно)
async function modClassify(m, chatType = async () => '') {
  const text = modNorm(m.text || m.caption);
  let foreignTg = false, tgLink = false, invite = false, web = false, soft = false, mention = false;
  for (const l of modLinks(m).slice(0, 8)) {
    const k = modLinkKind(l);
    if (k.kind === 'invite') invite = true;
    else if (k.kind === 'web') web = true;
    else if (k.kind === 'soft') soft = true;
    else if (k.kind === 'tgname' || k.kind === 'mention') {
      const t = await chatType(k.name);
      if (t === 'channel' || t === 'supergroup' || t === 'group' || /bot$/i.test(k.name)) { foreignTg = true; if (k.kind === 'tgname') tgLink = true; }
      else if (k.kind === 'tgname') soft = true; else mention = true;
    }
  }
  const fwd = m.forward_origin?.chat || m.forward_from_chat;
  const foreignFwd = !!fwd && !MOD_SAFE_NAMES.includes(String(fwd.username || '').toLowerCase()) && !MOD_PLACES.some(([id]) => id === fwd.id);
  const casino = MOD_CASINO.test(text), adult = MOD_ADULT.test(text), earn = MOD_EARN.test(text), advert = MOD_ADVERT.test(text), dm = MOD_DM.test(text);
  const hook = invite || foreignTg || web || dm || mention || soft || foreignFwd || !!m.via_bot || !!m.reply_markup;
  if (casino && (hook || advert)) return { verdict: 'ban', reason: 'казино и ставки' };
  if (adult && (hook || advert)) return { verdict: 'ban', reason: '18+' };
  if (earn && (hook || advert)) return { verdict: 'ban', reason: 'обещание заработка' };
  // участник переслал новость из канала: в конце часто ссылка этого канала, своя причина в отчёте
  if (foreignFwd) return { verdict: 'ask', reason: invite || tgLink || advert ? 'переслано из чужого канала со ссылкой' : 'переслано из чужого канала' };
  if (invite) return { verdict: 'ban', reason: 'приглашение в чужой чат' };
  if (tgLink) return { verdict: 'ban', reason: 'реклама чужого канала или бота' };
  if (advert && (web || foreignTg || mention)) return { verdict: 'ban', reason: 'реклама' };
  if (foreignTg) return { verdict: 'ask', reason: 'упоминает чужой канал или бота' };
  if (casino) return { verdict: 'ask', words: true, reason: 'упоминает казино или ставки' };
  if (adult) return { verdict: 'ask', words: true, reason: 'похоже на 18+' };
  if (earn) return { verdict: 'ask', reason: 'похоже на предложение заработка' };
  if (advert) return { verdict: 'ask', words: true, reason: 'похоже на рекламу' };
  if (web) return { verdict: 'ask', reason: 'ссылка на незнакомый сайт' };
  if (m.via_bot && !MOD_SAFE_NAMES.includes(String(m.via_bot.username || '').toLowerCase()) && (soft || mention || m.reply_markup)) return { verdict: 'ask', reason: 'сообщение через чужого бота' };
  return { verdict: null };
}

const modGet = async (env, key, def) => { try { return JSON.parse(await env.STORE.get(key)) ?? def; } catch { return def; } };
const modPut = (env, key, v, ttl) => env.STORE.put(key, JSON.stringify(v), ttl ? { expirationTtl: Math.max(60, ttl) } : undefined);
const modName = (p) => [p?.title || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Без имени', p?.username ? '@' + p.username : ''].filter(Boolean).join(' ');
const modWhen = (ms = Date.now()) => new Date(ms + 5 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const modOwner = (env) => String(env.TGPOST_OWNER || '');
const modTell = (env, text, rows) => tg(env, 'sendMessage', { chat_id: modOwner(env), text: text.slice(0, 4000), disable_web_page_preview: true, ...(rows ? { reply_markup: kb(rows) } : {}) });
async function modAdmins(env) {
  const c = await modGet(env, 'mod:admins', null);
  if (c && Date.now() - c.at < 600000) return c.ids;
  const ids = new Set(), mods = new Set(); let ok = false;
  for (const [chat] of MOD_PLACES) {
    const r = await tg(env, 'getChatAdministrators', { chat_id: chat });
    if (r.ok) { ok = true; for (const a of r.result) { ids.add(a.user.id); if (a.status === 'creator' || a.can_restrict_members) mods.add(a.user.id); } }
  }
  if (ok) await modPut(env, 'mod:admins', { at: Date.now(), ids: [...ids], mods: [...mods] });
  return ok ? [...ids] : (c?.ids || []);
}
// кто автор: человек (user) или «от имени канала» (sender_chat)
const modWho = (m) => m.sender_chat ? { id: m.sender_chat.id, sc: true, name: modName(m.sender_chat), username: m.sender_chat.username || '' }
  : { id: m.from?.id, sc: false, name: modName(m.from), username: m.from?.username || '' };
// наши: Наиль, админы, боты сообщества, Руслан, сам канал и чаты
async function modProtected(env, m) {
  const w = modWho(m);
  if (m.is_automatic_forward || !w.id) return true;
  if (MOD_SAFE_NAMES.includes(w.username.toLowerCase())) return true;
  if (w.sc) return MOD_PLACES.some(([id]) => id === w.id);
  if (String(w.id) === modOwner(env) || MOD_SERVICE_IDS.includes(w.id)) return true;
  return (await modAdmins(env)).includes(w.id);
}
// команду принимаем только от Наиля и админов с правом банить; анонимный админ и «от имени канала PS SHOP» пишут только админы
async function modMayCommand(env, m) {
  if (m.sender_chat) return m.sender_chat.id === m.chat.id || m.sender_chat.id === MOD_CHANNEL;
  if (String(m.from?.id) === modOwner(env)) return true;
  await modAdmins(env);                                   // только админы, у которых самих есть право банить
  return (await modGet(env, 'mod:admins', {})).mods?.includes(m.from?.id) || false;
}
async function modBan(env, v, by) {
  const done = [], fail = [];
  if (v.mid) await tg(env, 'deleteMessage', { chat_id: v.chat, message_id: v.mid });
  for (const [chat, label] of MOD_PLACES) {
    if (v.sc && chat === MOD_CHANNEL) continue;
    const r = v.sc ? await tg(env, 'banChatSenderChat', { chat_id: chat, sender_chat_id: v.id })
      : await tg(env, 'banChatMember', { chat_id: chat, user_id: v.id, revoke_messages: true });
    r.ok ? done.push(label) : fail.push(`${label} (${r.description || 'ошибка'})`);
  }
  const rec = { at: modWhen(), id: v.id, sc: v.sc, name: v.name, username: v.username, where: v.where, reason: v.reason, by, text: v.text, done, fail };
  await modPut(env, `mod:log:${Date.now()}:${v.id}`, rec, 60 * 60 * 24 * 365);
  if (done.length) await modPut(env, `mod:banned:${v.id}`, rec);
  const head = done.length ? '🚫 Забанил' : '⚠️ Не смог забанить';
  await modTell(env, `${head}: ${v.name}\nГде: ${v.where}\nЗа что: ${v.reason}\nКто: ${by}\n\n«${(v.text || 'без текста').slice(0, 700)}»`
    + (done.length ? `\n\nЗакрыт: ${done.join(', ')}` : '') + (fail.length ? `\nНе вышло: ${fail.join('; ')}` : ''),
  done.length ? [[{ text: 'Разбанить', callback_data: `mu:${v.id}:${v.sc ? 1 : 0}` }]] : null);
  return done.length > 0;
}
async function modUnban(env, id, sc) {
  const done = [], fail = [];
  for (const [chat, label] of MOD_PLACES) {
    if (sc && chat === MOD_CHANNEL) continue;
    const r = sc ? await tg(env, 'unbanChatSenderChat', { chat_id: chat, sender_chat_id: id }) : await tg(env, 'unbanChatMember', { chat_id: chat, user_id: id, only_if_banned: true });
    r.ok ? done.push(label) : fail.push(label);
  }
  if (done.length) {
    await env.STORE.delete(`mod:banned:${id}`);
    await modPut(env, `mod:white:${id}`, modWhen());          // разбаненного сам больше не трогаю
    await modPut(env, `mod:log:${Date.now()}:${id}`, { at: modWhen(), id, by: 'разбан' }, 60 * 60 * 24 * 365);
  }
  return { done, fail };
}
async function modAsk(env, v) {
  const key = `${Math.abs(v.chat) % 1000000}-${v.msg}`;
  if (await env.STORE.get(`mod:q:${key}`)) return;
  await modPut(env, `mod:q:${key}`, v, 60 * 60 * 24 * 30);
  await modTell(env, `🤔 Похоже на спам, сам не трогаю: ${v.name}\nГде: ${v.where}\nПочему: ${v.reason}\n\n«${(v.text || 'без текста').slice(0, 900)}»`,
    [[{ text: 'Забанить', callback_data: `mb:${key}` }, { text: 'Оставить', callback_data: `mk:${key}` }]]);
}
// сообщение в чате или в группе Prime
async function modMessage(env, m, edited) {
  const place = MOD_PLACES.find(([id]) => id === m.chat.id);
  if (!place || !env.STORE) return;
  const text = m.text || m.caption || '';
  const cmd = text.trim().match(/^\/?(раз)?бан(?:@psshop_posttg_bot)?[\s.!]*$/i);
  if (cmd && await modMayCommand(env, m)) {
    const t = m.reply_to_message;
    if (edited || !t || t.forum_topic_created) return;
    const w = modWho(t);
    if (cmd[1]) { const r = await modUnban(env, w.id, w.sc); return void await modTell(env, `✅ Разбанил: ${w.name}\n${r.done.join(', ')}`); }
    if (await modProtected(env, t)) return void await modTell(env, `Не баню: ${w.name} — свой (админ, канал, бот сообщества или Руслан).`);
    const by = m.sender_chat ? 'анонимный админ' : String(m.from.id) === modOwner(env) ? 'Наиль' : 'админ ' + modName(m.from);
    return void await modBan(env, { id: w.id, sc: w.sc, name: w.name, username: w.username, chat: m.chat.id, mid: t.message_id, msg: t.message_id, where: place[1], reason: 'команда «бан»', text: t.text || t.caption || '' }, by);
  }
  const w = modWho(m);
  if (await env.STORE.get(`mod:banned:${w.id}`)) {          // остаток альбома или сообщение в пути: убираем молча
    if (!(await modProtected(env, m))) await tg(env, 'deleteMessage', { chat_id: m.chat.id, message_id: m.message_id });
    return;
  }
  const res = await modClassify(m, async (name) => (await tg(env, 'getChat', { chat_id: '@' + name })).result?.type || '');
  if (!res.verdict) return;
  if (await modProtected(env, m) || await env.STORE.get(`mod:white:${w.id}`)) return;
  const v = { id: w.id, sc: w.sc, name: w.name, username: w.username, chat: m.chat.id, mid: m.message_id, msg: m.message_id, where: place[1], reason: res.reason, text };
  // решение Наиля 26.12: спорное тоже баню сам и докладываю, он разбанит, если что.
  // Одни слова без ссылки (вопрос про казино в игре) только спрашиваю: это клиенты.
  if (res.verdict === 'ask' && res.words) return modAsk(env, v);
  if ((await modGet(env, 'mod:clients', [])).includes(w.id)) return modAsk(env, { ...v, reason: res.reason + ' (это наш клиент, есть переписка)' });
  if ((await env.STORE.get('mod:auto')) !== 'on') return modAsk(env, v);
  const hour = (await modGet(env, 'mod:rate', [])).filter((t) => Date.now() - t < 3600000);
  if (hour.length >= 5) {
    await env.STORE.put('mod:auto', 'off');
    await modTell(env, '✋ За час уже 5 автобанов. Автобан остановил, дальше спрашиваю тебя. Проверь, не ошибаюсь ли я.', [[{ text: 'Включить снова', callback_data: 'ma:on' }]]);
    return modAsk(env, v);
  }
  await modPut(env, 'mod:rate', [...hour, Date.now()], 3600);
  await modBan(env, v, 'бот сам');
}
// кнопки под уведомлениями (только Наиль, проверено выше по коду)
async function modCallback(env, q) {
  const [a, x, sc] = String(q.data).split(':');
  const done = async (label, toast) => {
    await tg(env, 'editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: label ? kb([[{ text: label, callback_data: 'mn:0' }]]) : kb([]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: toast || label || '' }, 200);
  };
  if (a === 'ma') { await env.STORE.put('mod:auto', x === 'on' ? 'on' : 'off'); await env.STORE.delete('mod:rate'); return done('✅ Автобан включён'); }
  if (a === 'mu') { const r = await modUnban(env, Number(x), sc === '1'); return r.done.length ? done('✅ Разбанен') : json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Не получилось', show_alert: true }, 200); }
  if (a === 'mb' || a === 'mk') {
    const v = await modGet(env, `mod:q:${x}`, null);
    if (!v) return done('', 'Уже неактуально');
    await env.STORE.delete(`mod:q:${x}`);
    if (a === 'mk') return done('✅ Оставил');
    await modBan(env, v, 'Наиль (кнопка)');
    return done('🚫 Забанен');
  }
  return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
}
// слова Наиля в личке бота: «автобан выкл», «автобан вкл», «бан журнал», «разбан @ник или номер»
async function modOwnerCommand(env, m) {
  const t = String(m.text || '').trim().toLowerCase();
  let x;
  if ((x = t.match(/^автобан( (вкл|выкл))?$/))) {
    if (x[2]) { await env.STORE.put('mod:auto', x[2] === 'вкл' ? 'on' : 'off'); await env.STORE.delete('mod:rate'); }
    await modTell(env, (await env.STORE.get('mod:auto')) === 'on' ? 'Автобан включён. Выключить: «автобан выкл»' : 'Автобан выключен, про спам спрашиваю кнопками. Включить: «автобан вкл»');
    return true;
  }
  if (/^бан (журнал|список)$/.test(t)) {
    const keys = (await env.STORE.list({ prefix: 'mod:log:' })).keys.slice(-15);
    const rows = [];
    for (const k of keys) { const r = await modGet(env, k.name, {}); rows.push(r.by === 'разбан' ? `${r.at} разбан (${r.id})` : `${r.at} ${r.name} (${r.id}) · ${r.where} · ${r.reason} · ${r.by}\n«${(r.text || '').slice(0, 150)}»`); }
    await modTell(env, rows.length ? rows.join('\n\n') : 'Банов ещё не было.');
    return true;
  }
  if ((x = t.match(/^разбан\s+(@?[a-z0-9_]{3,32}|-?\d{5,20})$/))) {
    const want = x[1].replace('@', '');
    let found = null;
    for (const k of (await env.STORE.list({ prefix: 'mod:banned:' })).keys) {
      const r = await modGet(env, k.name, null);
      if (r && (String(r.id) === want || String(r.username || '').toLowerCase() === want)) found = r;
    }
    if (!found && !/^-?\d+$/.test(want)) { await modTell(env, 'В чёрном списке такого не нашёл. Напиши «бан журнал».'); return true; }
    const r = await modUnban(env, found ? found.id : Number(want), found ? found.sc : want.startsWith('-'));
    await modTell(env, r.done.length ? `✅ Разбанил: ${found?.name || want} (${r.done.join(', ')})` : 'Не получилось разбанить.');
    return true;
  }
  return false;
}
// служебное: проверка прав, веб-хук, список клиентов из переписки (ключ = KV mod:key)
async function handleModApi(req, env) {
  const key = env.STORE ? await env.STORE.get('mod:key') : null;
  if (!key || req.headers.get('X-Mod-Key') !== key) return new Response('forbidden', { status: 403 });
  const url = new URL(req.url), op = url.pathname.split('/').pop();
  if (op === 'clients' && req.method === 'POST') {
    const ids = ((await req.json().catch(() => ({}))).ids || []).filter(Number.isInteger);
    const all = [...new Set([...(await modGet(env, 'mod:clients', [])), ...ids])].slice(-20000);
    await modPut(env, 'mod:clients', all);
    return json({ ok: true, total: all.length }, 200);
  }
  if (op === 'webhook' && req.method === 'POST') return json(await tg(env, 'setWebhook', { url: `${url.origin}/tgpost?u=2`, secret_token: env.TGPOST_SECRET, allowed_updates: TGPOST_UPDATES, max_connections: 1, drop_pending_updates: false }), 200);
  const me = (await tg(env, 'getMe', {})).result || {};
  const places = [];
  for (const [chat, label] of MOD_PLACES) {
    const r = (await tg(env, 'getChatMember', { chat_id: chat, user_id: me.id }));
    const a = await tg(env, 'getChatAdministrators', { chat_id: chat });
    places.push({ label, status: r.result?.status || r.description, ban: !!r.result?.can_restrict_members, del: !!r.result?.can_delete_messages,
      admins: (a.result || []).length, mods: (a.result || []).filter((x) => x.status === 'creator' || x.can_restrict_members).map((x) => x.user.username || x.user.first_name) });
  }
  const wh = (await tg(env, 'getWebhookInfo', {})).result || {};
  return json({ bot: me.username, places, auto: (await env.STORE.get('mod:auto')) || 'off', webhook: { allowed: wh.allowed_updates, pending: wh.pending_update_count, error: wh.last_error_message || '' }, clients: (await modGet(env, 'mod:clients', [])).length }, 200);
}

const TGPOST_UPDATES = ['message', 'edited_message', 'callback_query', 'channel_post'];
async function handleTgPost(req, env, ctx) {
  if (!env.TGPOST_SECRET || req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.TGPOST_SECRET) return new Response('forbidden', { status: 403 });
  let u = await req.json().catch(() => ({}));
  const wg = env.STORE ? await wgTurn(u, 'postik', () => wgGet(env, 'postik'), (v) => wgSet(env, 'postik', v)) : { act: 'pass' };   // №223: рабочая группа ботов
  if (wg.act === 'alert') return json({ method: 'answerCallbackQuery', callback_query_id: wg.q.id, text: 'Сначала выбери внизу: ' + wgName('postik'), show_alert: true }, 200);
  if (wg.act !== 'pass') {
    env = Object.create(env); env.WG = true;
    if (wg.act === 'open') { await tg(env, 'sendMessage', wgHello('postik')); await ownerMessage(env, { ...u.message, text: '/menu', chat: { id: WG_ID, type: 'private' } }); return new Response('ok'); }
    if (wg.act !== 'run') return new Response('ok');
    u = wg.upd;
  }
  const owner = String(env.TGPOST_OWNER || '');

  // Чаты сообщества: только модерация. Команды владельца боту (ниже) из групп не выполняются.
  const gm = u.message || u.edited_message;
  if (gm && gm.chat && (gm.chat.type === 'group' || gm.chat.type === 'supergroup')) {
    await modMessage(env, gm, !u.message).catch((e) => tg(env, 'sendMessage', { chat_id: owner, text: `⚠️ Модерация: ${e.message}` }));
    return new Response('ok');
  }

  // Сообщение владельца боту: кнопки меню, задача агенту, правки к посту, премиум-эмодзи
  const m = u.message;
  if (m && String(m.from?.id) === owner) {
    // сообщения альбома запоминаем сразу (до ответа Telegram), каждое под своим ключом
    if (m.media_group_id) {
      const photo = m.photo?.length ? m.photo[m.photo.length - 1].file_id : (m.document?.file_id || '');
      await env.STORE.put(`tgpost:mg:${m.media_group_id}:${String(m.message_id).padStart(12, '0')}`, JSON.stringify({ photo, text: describeMessage(m) }), { expirationTtl: 600 });
    }
    // один раз: Telegram шлёт обновления по одному (иначе альбом приходит параллельно)
    if (!(await env.STORE.get('tgpost:wh1'))) {
      await env.STORE.put('tgpost:wh1', '1');
      await tg(env, 'setWebhook', { url: `${new URL(req.url).origin}/tgpost?u=2`, secret_token: env.TGPOST_SECRET, allowed_updates: TGPOST_UPDATES, max_connections: 1 });
    }
    if (env.STORE && await modOwnerCommand(env, m)) return new Response('ok');
    if (ctx) ctx.waitUntil(ownerMessage(env, m).catch((e) => tg(env, 'sendMessage', { chat_id: m.chat.id, text: `⚠️ Ошибка: ${e.message}` })));
    else await ownerMessage(env, m);
    return new Response('ok');
  }

  // Пост появился в канале (владелец переслал со скрытым отправителем) — отмечаем опубликованным
  const cp = u.channel_post;
  if (cp) {
    const channel = (env.TGPOST_CHANNEL || '@psshopgo').replace('@', '').toLowerCase();
    if (env.STORE && String(cp.chat?.username || '').toLowerCase() === channel) await indexChannelPost(env, cp).catch(() => {});
    const ours = env.STORE && String(cp.chat?.username || '').toLowerCase() === channel;
    const key = textKey(cp.caption || cp.text);
    if (ours && key) {
      const list = await btnList(env), b = list.find((x) => x.key === key);
      if (b) {
        const r = await tg(env, 'editMessageReplyMarkup', { chat_id: cp.chat.id, message_id: cp.message_id, reply_markup: kb(btnRows(b)) });
        if (r.ok) await saveBtns(env, list.filter((x) => x !== b));
        else await say(env, owner, `⚠️ Пост вышел, но кнопка «${b.text || 'ссылки'}» не встала: ${r.description}`);
      }
    }
    const pend = env.STORE ? JSON.parse(await env.STORE.get('tgpost:pending') || 'null') : null;
    if (pend && ours && !cp.media_group_id && key && pend.key === key) {
      const link = `https://t.me/${channel}/${cp.message_id}`;
      await setStatus(env, pend.post, { status: 'published', link });
      await env.STORE.delete('tgpost:pending');
      if ((await env.STORE.get('tgpost:await')) === pend.post) await env.STORE.delete('tgpost:await');
      await tg(env, 'editMessageText', { chat_id: pend.chat, message_id: pend.ctrl, text: '✅ Пост вышел в канале. Выложить его в историю канала?', reply_markup: kb([[{ text: 'Открыть пост', url: link }], [{ text: '📲 Выложить в историю', callback_data: `story:${cp.message_id}:${pend.post}`.slice(0, 64) }]]) });
    }
    return new Response('ok');
  }

  const q = u.callback_query;
  if (!q) return new Response('ok');
  if (String(q.from?.id) !== owner) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Нет доступа' }, 200);
  const chat = q.message.chat.id, mid = q.message.message_id;
  if (/^m[abkun]:/.test(String(q.data || ''))) return modCallback(env, q);
  const [action, idsPart, post] = String(q.data || '').split(':');
  const said = { go: 'опубликовать', no: 'нужна доработка', del: 'отменить пост', upd: 'да, меняем пост в канале', keep: 'нет, оставить пост', fixp: 'правки к посту канала', prfix: 'есть правки к ценам', prok: 'отчёт по ценам принят', later: 'отправить позже', story: 'выложить в историю', sonly: 'только в историю' }[action];
  if (said && env.STORE) await remember(env, { result: `владелец нажал: ${said}${post ? ' (' + post + ')' : ''}` });

  if (action === 'no') {
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '❌ Отменено', callback_data: 'x' }]]) });
    await setStatus(env, post, { status: 'cancelled', feedback: [] });
    if (env.STORE) await env.STORE.delete('tgpost:pending');
    if (env.STORE && post) await env.STORE.put('tgpost:await', post, { expirationTtl: 60 * 60 * 24 * 3 });
    await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: mid, text: '❌ Что поменять? Напишите одним сообщением (картинка, текст, цены…), я переделаю и пришлю новое превью.' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Отменено' }, 200);
  }
  if (action === 'go') return publishAsOwner(env, q, chat, mid, post);
  if (action === 'story') {
    const gh = await env.STORE.get('tgpost:gh');
    const lock = `story:${idsPart}`;
    if (await env.STORE.get(lock)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Уже выкладываю' }, 200);
    await env.STORE.put(lock, '1', { expirationTtl: 60 * 60 * 24 * 7 });
    const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/story.yml/dispatches`, {
      method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', inputs: { post, msg: idsPart, target: 'psshopgo' } }),
    });
    if (r.status !== 204) { await env.STORE.delete(lock); return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: `Не получилось (GitHub ${r.status})`, show_alert: true }, 200); }
    const link = `https://t.me/${(env.TGPOST_CHANNEL || '@psshopgo').replace('@', '')}/${idsPart}`;
    await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: '✅ Пост вышел в канале. ⏳ Выкладываю в историю…', reply_markup: kb([[{ text: 'Открыть пост', url: link }]]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Выкладываю в историю' }, 200);
  }
  if (action === 'rm') { // «🔔 Напоминалка» передана Максу (08.12): старые кнопки только подсказывают
    const ans = (text, alert) => json({ method: 'answerCallbackQuery', callback_query_id: q.id, text, show_alert: !!alert }, 200);
    return ans('Напоминалка теперь у Макса: бот заявок @psshop_zayavki_bot, команда /max', true);
  }
  if (action === 'sonly') {
    const gh = await env.STORE.get('tgpost:gh');
    const lock = `sonly:${post}`;
    if (await env.STORE.get(lock)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Уже выкладываю' }, 200);
    await env.STORE.put(lock, '1', { expirationTtl: 60 * 10 });
    const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/story.yml/dispatches`, {
      method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', inputs: { post, msg: '0', target: 'psshopgo' } }),
    });
    if (r.status !== 204) { await env.STORE.delete(lock); return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: `Не получилось (GitHub ${r.status})`, show_alert: true }, 200); }
    await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: mid, text: '⏳ Выкладываю только в историю (в канал пост не уходит)…' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Выкладываю в историю' }, 200);
  }
  if (action === 'nolater') {
    await env.STORE.delete('tgpost:awaittime');
    await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: '↩️ Отложенную отправку отменил. Кнопки поста выше остались.' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'del') {
    const ids = JSON.parse(await env.STORE.get(`tgpost:ids:${post}`) || '[]');
    for (const id of ids) await tg(env, 'deleteMessage', { chat_id: chat, message_id: id });
    const pend = JSON.parse(await env.STORE.get('tgpost:pending') || 'null');
    if (pend?.post === post) await env.STORE.delete('tgpost:pending');
    if ((await env.STORE.get('tgpost:await')) === post) await env.STORE.delete('tgpost:await');
    if ((await env.STORE.get('tgpost:awaittime')) === post) await env.STORE.delete('tgpost:awaittime');
    await setStatus(env, post, { status: 'deleted' });
    await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: '🗑 Пост отменён. Ничего не публикую.' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Отменено' }, 200);
  }
  if (action === 'gp') { // «🎯 Подбор по жанру»: кнопка игры → как «🔎 Найти игру» (переслать пост / сделать у поставщика / нет в наличии)
    const list = JSON.parse(await env.STORE.get(`tgpost:gp:${idsPart}`) || 'null');
    const it = list?.[Number(post)];
    if (!it) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Подборка устарела — нажмите «🎯 Подбор по жанру» ещё раз', show_alert: true }, 200);
    const r = it.id ? await tg(env, 'forwardMessage', { chat_id: chat, from_chat_id: env.TGPOST_CHANNEL || '@psshopgo', message_id: it.id }) : null;
    if (!r?.ok) await findGames(env, chat, it.t, { sure: true });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'dym' || action === 'dyn') { // «Вы имели в виду …?»
    const d = JSON.parse(await env.STORE.get(`tgpost:dym:${idsPart}`) || 'null');
    if (!d) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Уже ответили' }, 200);
    await env.STORE.delete(`tgpost:dym:${idsPart}`);
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: action === 'dym' ? `✅ ${d.official}` : '❌ Нет', callback_data: 'x' }]]) });
    if (action === 'dym') await findGames(env, chat, d.official, { sure: true });
    else await say(env, chat, `❌ Данной игры нет в наличии: ${d.asked}`);
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'prok') {
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '✅ Принято', callback_data: 'x' }]]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Принято' }, 200);
  }
  if (action === 'prfix') {
    await env.STORE.put('tgpost:await', 'prices', { expirationTtl: 60 * 60 * 24 * 3 });
    await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: mid, text: '✏️ Что поправить в ценах? Напишите одним сообщением, например: «Assassin’s Creed — верни 429 000» или «NBA 2K26 PS5 — 419 000».' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Жду правки' }, 200);
  }
  if (action === 'fixp') {
    if (!/^\d+$/.test(idsPart)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
    await env.STORE.put('tgpost:await', `upd-${idsPart}`, { expirationTtl: 60 * 60 * 24 * 3 });
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '✏️ Жду правки', callback_data: 'x' }]]) });
    await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: mid, text: '✏️ Что поменять в этом посте? Напишите одним сообщением, я пришлю новый вариант «было / стало».' });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Жду правки' }, 200);
  }
  if (action === 'keep') {
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '👌 Оставили как было', callback_data: 'x' }]]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Оставили' }, 200);
  }
  if (action === 'upd') {
    if (!/^\d+$/.test(idsPart)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
    const lock = `upd:${idsPart}:${mid}`;
    if (await env.STORE.get(lock)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Уже меняю' }, 200);
    await env.STORE.put(lock, '1', { expirationTtl: 60 * 60 * 24 });
    const gh = await env.STORE.get('tgpost:gh');
    const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/channel.yml/dispatches`, {
      method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', inputs: { cmd: 'edit', arg: idsPart } }),
    });
    if (r.status !== 204) { await env.STORE.delete(lock); return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: `Не получилось (GitHub ${r.status})`, show_alert: true }, 200); }
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '⏳ Меняю пост в канале…', callback_data: 'x' }]]) });
    await waitMark(env, chat);
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Меняю, около минуты' }, 200);
  }
  if (action === 'later') {
    await env.STORE.put('tgpost:awaittime', post, { expirationTtl: 60 * 60 * 24 });
    await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: mid, text: '🕒 Когда опубликовать? Выберите кнопку или напишите время (Ташкент), например: «19:30», «завтра 10:00», «25.11 18:00».', reply_markup: kb(timeOptions(post)) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'odate' || action === 'cal' || action === 'cd') { // «📅 Другая дата»: календарь → время (то же сообщение); текст/голос тоже работают
    await env.STORE.put('tgpost:awaittime', post, { expirationTtl: 60 * 60 * 24 });
    await env.STORE.delete('tgpost:awaitday');
    const v = action === 'cd' ? await dayView(env, post, idsPart) : await calView(env, post, action === 'cal' ? idsPart : '');
    await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: v.text, reply_markup: kb(v.kb) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'ct') { // «✏️ Своё время» для выбранного дня
    await env.STORE.put('tgpost:awaittime', post, { expirationTtl: 60 * 60 * 24 });
    await env.STORE.put('tgpost:awaitday', idsPart, { expirationTtl: 60 * 60 * 24 });
    const d = idsPart;
    await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: `✏️ Напишите время для ${d.slice(6, 8)}.${d.slice(4, 6)} (Ташкент), например: 14:30`, reply_markup: kb([[{ text: '⬅️ Назад к календарю', callback_data: `cal:${d.slice(0, 6)}:${post}`.slice(0, 64) }]]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);
  }
  if (action === 'at' || action === 'atf') {
    const r = await scheduleAt(env, chat, post, Number(idsPart), action === 'atf');
    if (r.busy) { await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: r.text, reply_markup: kb(r.kb) }); return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200); }
    if (r.ok) await tg(env, 'editMessageText', { chat_id: chat, message_id: mid, text: r.text });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: r.ok ? 'Запланировано ✅' : r.text, show_alert: !r.ok }, 200);
  }
  if (action !== 'pub') return json({ method: 'answerCallbackQuery', callback_query_id: q.id }, 200);

  const lock = `pub:${chat}:${mid}`;
  if (env.STORE && await env.STORE.get(lock)) return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Уже опубликовано' }, 200);
  if (env.STORE) await env.STORE.put(lock, '1', { expirationTtl: 60 * 60 * 24 * 30 });

  // убираем кнопки с превью, чтобы они не скопировались, и копируем пост в канал
  await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '⏳ Публикую…', callback_data: 'x' }]]) });
  await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([]) });
  const channel = env.TGPOST_CHANNEL || '@psshopgo';
  // новый формат: pub:<id1,id2>:<пост> — id сообщений поста; старый: pub[:<photoId>] — пост = сообщение с кнопками
  const listed = String(idsPart || '').split(',').map(Number).filter(Boolean);
  const ids = post ? listed : (listed.length ? [...listed, mid] : [mid]);
  let last;
  for (const id of ids) {
    last = await tg(env, 'copyMessage', { chat_id: channel, from_chat_id: chat, message_id: id });
    if (!last.ok) break;
  }
  if (!last?.ok) {
    if (env.STORE) await env.STORE.delete(lock);
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '✅ Опубликовать', callback_data: q.data }], [{ text: '❌ Отмена', callback_data: `no::${post || ''}` }]]) });
    return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: `Ошибка: ${last?.description || 'не удалось'}`, show_alert: true }, 200);
  }
  const link = `https://t.me/${channel.replace('@', '')}/${last.result.message_id}`;
  if (env.STORE) await env.STORE.delete('tgpost:pending');
  await setStatus(env, post, { status: 'published', link, by: 'bot' });
  if (env.STORE && post && (await env.STORE.get('tgpost:await')) === post) await env.STORE.delete('tgpost:await');
  await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '✅ Опубликовано — открыть', url: link }]]) });
  return json({ method: 'answerCallbackQuery', callback_query_id: q.id, text: 'Опубликовано в канале ✅' }, 200);
}

// «✅ Опубликовать»: запускает публикацию от аккаунта владельца (закрытый репозиторий, премиум-эмодзи сохраняются).
const AUTOPOST_REPO = 'naildominant/ps-shop-autopost';
function ghHeaders(token) {
  return { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'psshop-worker', 'X-GitHub-Api-Version': '2022-11-28' };
}
async function publishAsOwner(env, q, chat, mid, post) {
  const answer = (text, alert) => json({ method: 'answerCallbackQuery', callback_query_id: q.id, text, show_alert: !!alert }, 200);
  const gh = env.STORE ? await env.STORE.get('tgpost:gh') : '';
  if (!gh || !/^[\w.-]{1,80}$/.test(post || '')) return answer('Публикация не настроена', true);
  const lock = `go:${post}`;
  if (await env.STORE.get(lock)) return answer('Уже публикуется');
  await env.STORE.put(lock, '1', { expirationTtl: 60 * 10 });
  await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: kb([[{ text: '⏳ Публикую от вашего аккаунта…', callback_data: 'x' }]]) });
  const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/post.yml/dispatches`, {
    method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { post, target: 'psshopgo' } }),
  });
  if (r.status !== 204) {
    await env.STORE.delete(lock);
    await tg(env, 'editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: (await btnList(env)).some((b) => b.post === post) ? yesNoKb(post) : ctrlKb(post) });
    return answer(`Не получилось запустить публикацию (GitHub ${r.status})`, true);
  }
  // pending остаётся: когда пост появится в канале, обработчик channel_post сменит кнопки на «✅ Пост вышел»
  await setStatus(env, post, { status: 'publishing' });
  return answer('Публикую, через ~30 секунд пост будет в канале');
}

// ── Ассистент в боте: меню и задачи агенту (закрытый репозиторий, workflow agent.yml) ──
const BTN_NEW_GAME = '🆕', BTN_NEW_POST = '✍️ Новый пост', BTN_PRICES = '💰 Цены', BTN_CANCEL = '⛔️', BTN_CANCEL_OLD = '🛑 Отменить всё', BTN_CANCEL_OLD2 = '🛑 Отмена', BTN_FIND = '🔎', BTN_NEWS = '📰', BTN_GENRE = '🎯', BTN_REMIND = '🔔';
// Кнопки — одни эмодзи в один ряд (владелец 24.11); старые длинные надписи (у кого осталась старая клавиатура) понимаем так же.
const BTN_ALIAS = { '🆕 Игра от поставщика': BTN_NEW_GAME, '⛔️ Отмена': BTN_CANCEL, '⛔ Отмена': BTN_CANCEL, '⛔': BTN_CANCEL, '🔎 Найти игру': BTN_FIND, '📰 Новость': BTN_NEWS, '🎯 Подбор по жанру': BTN_GENRE, '🔔 Напоминалка': BTN_REMIND, 'напоминалка': BTN_REMIND, 'Напоминалка': BTN_REMIND };
const MENU = { keyboard: [[{ text: BTN_FIND }, { text: BTN_GENRE }, { text: BTN_NEW_GAME }, { text: BTN_NEWS }, { text: BTN_CANCEL }]], resize_keyboard: true, is_persistent: true }; // «Новый пост» и «Цены» убраны (владелец 22.11)

// ── «🔎 Найти игру»: владелец пишет названия → бот пересылает посты из канала (для клиента).
// Нет в канале → проверка у поставщика: нет → «нет в наличии»; есть → агент готовит объявление (обычное превью).
// Индексы в KV: tgpost:chindex [{id,t}] (посты канала с ценой), tgpost:supindex [название] (каталог поставщика).
const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
const STOP = new Set(['ea', 'sports', 'the', 'marvels', 'marvel', 'tom', 'clancys', 'sid', 'meiers', 'edition', 'standard', 'game', 'of', 'and', 'игра', 'издание']);
// Русские, разговорные и короткие названия → как в объявлениях (А36, 10.12): «ГТА 5» = «GTA 5», «Человек-паук 2» = «Spider-Man 2», «RDR 2» = «Red Dead Redemption 2».
const ALIAS = [['человек паук', 'spider man'], ['спайдер мен', 'spider man'], ['спайдермен', 'spider man'], ['майлз моралес', 'miles morales'], ['гта', 'gta'], ['гтa', 'gta'],
  ['рдр', 'red dead redemption'], ['rdr', 'red dead redemption'], ['ред дед редемпшн', 'red dead redemption'], ['бог войны', 'god war'], ['год оф вар', 'god war'], ['годофвар', 'god war'], ['gow', 'god war'],
  ['рагнарек', 'ragnarok'], ['фифа', 'fc'], ['фк', 'fc'], ['мафия', 'mafia'], ['анчартед', 'uncharted'], ['анчартэд', 'uncharted'], ['ведьмак', 'witcher'], ['дикая охота', 'wild hunt'],
  ['одни из нас', 'last us'], ['ласт оф ас', 'last us'], ['tlou', 'last us'], ['призрак цусимы', 'ghost tsushima'], ['элден ринг', 'elden ring'], ['киберпанк', 'cyberpunk'],
  ['резидент эвил', 'resident evil'], ['резидент', 'resident evil'], ['мортал комбат', 'mortal kombat'], ['колда', 'call duty'], ['кол оф дьюти', 'call duty'], ['ит тейкс ту', 'it takes two'],
  ['хогвартс', 'hogwarts'], ['гран туризмо', 'gran turismo'], ['форза', 'forza'], ['детройт', 'detroit'], ['стеллар блейд', 'stellar blade'], ['ассасин', 'assassins'], ['ассасинс', 'assassins'],
  ['сплит фикшн', 'split fiction'], ['хеллдайверс', 'helldivers']];
const aliasRu = (s) => { let t = ` ${s} `; for (const [a, b] of ALIAS) t = t.split(` ${a} `).join(` ${b} `); return t.trim(); };
const gnorm = (s) => aliasRu(String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/ё/g, 'е').replace(/[’'`ʼ]/g, '').replace(/grand theft auto/g, 'gta').replace(/\bfifa\b/g, 'fc').replace(/(^|[^a-zа-я])(gta|rdr|gow|fc|tlou|гта|рдр|фифа|фк)(\d)/g, '$1$2 $3').replace(/[^a-z0-9а-я]+/g, ' ').trim())
  .split(' ').map((w) => ROMAN[w] || w).filter((w) => w && !STOP.has(w)).join(' ');
// Ключ для точного совпадения: без изданий и года («God of War 2018» = «God of War», «Resident Evil 4 Remake» = «Resident Evil 4»).
const coreKey = (s) => gnorm(s).split(' ').filter((w) => w && !EDITION.has(w) && !/^(19|20)\d{2}$/.test(w)).join(' ');
function bigrams(s) { const a = []; for (let i = 0; i < s.length - 1; i++) a.push(s.slice(i, i + 2)); return a; }
function dice(a, b) {
  const x = bigrams(a), y = bigrams(b);
  if (!x.length || !y.length) return 0;
  const m = new Map(); for (const g of y) m.set(g, (m.get(g) || 0) + 1);
  let n = 0; for (const g of x) if (m.get(g)) { n++; m.set(g, m.get(g) - 1); }
  return (2 * n) / (x.length + y.length);
}
function matchTitles(q, titles, opt = {}) {
  const qn = gnorm(q), qs = qn.replace(/ /g, '');
  if (!qn) return [];
  const words = qn.split(' ');
  const hits = [];
  titles.forEach((t, i) => {
    const tn = gnorm(t), tw = tn.split(' ');
    if ((qs.length >= 4 && tn.replace(/ /g, '').includes(qs)) || words.every((w) => tw.some((x) => x === w || (w.length >= 3 && x.startsWith(w))))) hits.push(i);
  });
  if (hits.length) return hits;
  titles.forEach((t, i) => { // название поста целиком внутри запроса: «Witcher 3» для «The Witcher 3 Wild Hunt»
    const tw = gnorm(t).split(' ').filter(Boolean);
    if (tw.length && tw.join('').length >= 4 && tw.length > words.length / 2 && tw.every((w) => words.includes(w)) && (!/\d/.test(qn) || tw.some((w) => /\d/.test(w)))) hits.push(i);
  });
  if (hits.length || opt.strict) return hits;
  const scored = titles.map((t, i) => [dice(qs, gnorm(t).replace(/ /g, '')), i]).filter(([d]) => d >= 0.62).sort((a, b) => b[0] - a[0]);
  return scored.slice(0, 3).map(([, i]) => i);
}
// Название у поставщика — это сама игра, а не слово внутри другого названия (решение Боса 22.11: «League of Legends» ≠ «Song of Nunu: A League of Legends Story»).
// Одно название должно начинаться с другого (по целым словам): «The Witcher 3» ↔ «The Witcher 3: Wild Hunt», «FC 25» ↔ «EA Sports FC 25».
function sameGame(supTitle, names) {
  const a = gnorm(supTitle);
  return names.filter(Boolean).some((n) => { const b = gnorm(n); return b && (a === b || a.startsWith(b + ' ') || b.startsWith(a + ' ')); });
}
// ── Понимание запроса: нейросеть получает запрос владельца и каталог ОБЪЯВЛЕНИЙ ИГР канала и выбирает нужные.
const LLM = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
async function llmJson(env, prompt, maxTokens = 900) {
  const r = await env.AI.run(LLM, { max_tokens: maxTokens, temperature: 0, messages: [{ role: 'user', content: prompt }] });
  const out = String(r?.choices?.[0]?.message?.content ?? r?.response ?? '');
  return JSON.parse(out.slice(out.indexOf('['), out.lastIndexOf(']') + 1));
}
const HINTS = 'Русские и разговорные названия: Ведьмак = The Witcher, Человек-паук = Spider-Man, Майлз Моралес = Spider-Man Miles Morales, ГТА = GTA (Grand Theft Auto), РДР = Red Dead Redemption, Одни из нас = The Last of Us, Бог войны = God of War, Призрак Цусимы = Ghost of Tsushima, Фифа/ФК = EA Sports FC / FIFA, Эф один/Формула 1 = F1 (гонки, НЕ FC), Призрак Ётэй/Ёотэй/Йотей = Ghost of Yōtei (НЕ Tsushima), Стеллар блейд = Stellar Blade, Год оф вар/Годофвар = God of War, Рагнарёк = Ragnarök, Элден ринг = Elden Ring, Анчартед = Uncharted, Детройт = Detroit: Become Human, Гран туризмо = Gran Turismo, Форза = Forza Horizon, Ратчет = Ratchet & Clank, Колда/Кол оф дьюти = Call of Duty, Мортал комбат = Mortal Kombat, Ассасин = Assassin\'s Creed, Хогвартс = Hogwarts Legacy, Киберпанк = Cyberpunk 2077, Резидент = Resident Evil, Ласт оф ас = The Last of Us. Числа словами = цифры («пять» = 5, «шесть» = 6, «два» = 2). Текст мог быть распознан из голоса с ошибками — угадывай по звучанию.';

// Каталог: одно объявление на название (самое свежее). Новости, попавшие в индекс («Сегодня GTA исполнилось 29 лет», «Топ-5 …»), — не объявления.
const NOT_GAME = /исполнил|сегодня|^топ[- ]?\d|\bлет\b|новост|подборк/i;
function uniqueCatalog(idx) {
  const best = new Map();
  for (const x of idx) { const k = gnorm(x.t); if (k && !NOT_GAME.test(x.t) && (!best.has(k) || x.id > best.get(k).id)) best.set(k, x); }
  return [...best.values()];
}

// «гта шесть», «фифа двадцать шесть» → число, если нейросеть его потеряла
const NUMW = { 'один': 1, 'одна': 1, 'первая': 1, 'два': 2, 'две': 2, 'вторая': 2, 'три': 3, 'третья': 3, 'четыре': 4, 'четвертая': 4, 'пять': 5, 'пятая': 5, 'шесть': 6, 'шестая': 6, 'семь': 7, 'восемь': 8, 'девять': 9, 'десять': 10, 'одиннадцать': 11, 'двенадцать': 12, 'тринадцать': 13, 'четырнадцать': 14, 'пятнадцать': 15, 'двадцать': 20, 'тридцать': 30 };
function spokenNumber(said) {
  const d = String(said).match(/\b\d{1,4}\b/); if (d) return d[0];
  const w = String(said).toLowerCase().replace(/ё/g, 'е').split(/[^а-я]+/);
  let n = 0;
  for (const x of w) if (NUMW[x]) n = n >= 20 && NUMW[x] < 10 ? n + NUMW[x] : NUMW[x];
  return n ? String(n) : '';
}
// Числа в названии (часть игры): «Resident Evil 4» не должен находить «Resident Evil 2».
function partOk(official, title) {
  const want = (gnorm(official).match(/\b\d{1,2}\b/g) || []);
  if (!want.length) return true;
  const have = gnorm(title).match(/\b\d{1,4}\b/g) || [];
  return want.every((n) => have.includes(n));
}

// Лишнее убираем: конкретная игра → только её объявление (точное название, иначе самое короткое);
// серия → по одному объявлению на каждую часть, сборники («+», bundle, trilogy) — только если части нет отдельно.
const EDITION = new Set(['ultimate', 'deluxe', 'gold', 'complete', 'remastered', 'remaster', 'definitive', 'goty', 'premium', 'digital', 'ps4', 'ps5', 'version', 'director', 'cut', 'directors', 'enhanced', 'special', 'collectors', 'launch', 'cross', 'gen', 'bundle', 'vr', 'vr2', 'remake']);
const extraWords = (q, t) => gnorm(t).split(' ').filter((w) => w && !gnorm(q).split(' ').includes(w)).length;
const isBundle = (t) => /\+|bundle|trilogy|collection|сборник|части сразу|игры сразу/i.test(t);
function pickMain(it, posts) {
  if (posts.length <= 1) return posts;
  if (!it.series && /\d/.test(gnorm(it.official))) {
    const exact = posts.filter((p) => gnorm(p.t) === gnorm(it.official) || (it.ru && gnorm(p.t) === gnorm(it.ru)));
    if (exact.length) return exact.slice(0, 1);
    const plain = posts.filter((p) => !isBundle(p.t));
    const pool = plain.length ? plain : posts;
    const min = Math.min(...pool.map((p) => extraWords(it.official, p.t)));
    return pool.filter((p) => extraWords(it.official, p.t) === min).slice(0, 1);
  }
  // серия: разные игры оставляем, издания одной игры («MK 11» и «MK 11 Ultimate») схлопываем в одно
  const words = (t) => gnorm(t).split(' ').filter(Boolean);
  const nums = (t) => (gnorm(t).match(/\b\d{1,4}\b/g) || []).join(' ');
  const sorted = [...posts].sort((a, b) => isBundle(a.t) - isBundle(b.t) || words(a.t).length - words(b.t).length || b.id - a.id);
  const out = [];
  for (const p of sorted) {
    if (out.some((q) => nums(q.t) === nums(p.t) && words(q.t).every((w) => words(p.t).includes(w)) && words(p.t).every((w) => words(q.t).includes(w) || EDITION.has(w)))) continue;
    if (isBundle(p.t) && out.length) continue;
    out.push(p);
  }
  return out;
}

// Точное совпадение (без изданий и года): первым — официальное название, потом русское, потом как сказал. Свежий пост первым.
function exactPosts(idx, names) {
  for (const n of names) {
    const k = n && coreKey(n);
    if (!k) continue;
    const hit = idx.filter((x) => coreKey(x.t) === k).sort((a, b) => b.id - a.id);
    if (hit.length) return hit;
  }
  return [];
}
// Несколько похожих объявлений → список на выбор: издания одной игры схлопнуты, ближе к запросу — выше, потом свежее.
function variants(it, posts) {
  const q = it.official || it.asked;
  const words = (t) => coreKey(t).split(' ').filter(Boolean);
  const sorted = [...posts].sort((a, b) => extraWords(q, a.t) - extraWords(q, b.t) || isBundle(a.t) - isBundle(b.t) || b.id - a.id);
  const out = [];
  for (const p of sorted) if (!out.some((x) => coreKey(x.t) === coreKey(p.t) || (words(x.t).join(' ') === words(p.t).join(' ')))) out.push(p);
  return out;
}
// «1. (ФИФА 2026)» → «ФИФА 2026»: номер пункта и скобки вокруг всей строки не часть названия.
const cleanGameList = (text) => text.split('\n').map((l) => l.trim().replace(/^(?:\d{1,2}[.)]|[•*–—-])\s+/, '').replace(/^\(([^()]*)\)$/, '$1').replace(/(фифа|fifa|fc|фк)\s*20(\d\d)$/i, '$1 $2').trim()).filter(Boolean).join('\n');
async function resolveGames(env, text) {
  text = cleanGameList(text);
  const idx = uniqueCatalog(JSON.parse(await env.STORE.get('tgpost:chindex') || '[]'));
  const sup = JSON.parse(await env.STORE.get('tgpost:supindex') || '[]');
  const byId = new Map(idx.map((x) => [x.id, x]));
  let items = null;
  if (env.AI) {
    try { // шаг 1: какие игры просит владелец (каждая отдельно, официальное английское название)
      const arr = await llmJson(env, `Владелец магазина игр PlayStation назвал игры (текст мог быть распознан из голоса с ошибками).
${HINTS}
Текст: «${text.slice(0, 600)}»
Перечисли КАЖДУЮ названную игру по порядку, ни одной не пропусти и не добавляй лишних. "official" — ВСЕГДА официальное английское название латиницей; номер части — цифрой, только если владелец его назвал; год и издание не выдумывай. "ru" — как игру называют по-русски (например «Ведьмак 3: Дикая Охота»), если есть. "series": true, если назвал серию без номера части.
Ответ — только JSON-массив: [{"said": "как сказал", "official": "...", "ru": "...", "series": false}]`, 1500);
      if (Array.isArray(arr) && arr.length) items = arr.slice(0, 15).map((x) => ({ asked: String(x.said || x.official || ''), official: String(x.official || x.said || ''), ru: String(x.ru || ''), series: !!x.series, posts: [] }));
    } catch { items = null; }
  }
  if (!items) items = text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 15).map((q) => ({ asked: q, official: q, series: !/\d/.test(q), posts: [] }));
  for (const it of items) {
    const num = spokenNumber(it.asked);
    if (num && !/\d/.test(gnorm(it.official))) { it.official += ' ' + num; it.series = false; }
    // точное сравнение названий: английское → русское → как сказал (первое, что нашлось)
    for (const q of [it.official, it.ru, it.asked]) {
      if (it.posts.length || !q) continue;
      it.posts = matchTitles(q, idx.map((x) => x.t), { strict: true }).map((i) => idx[i].id);
    }
    if (!it.series) it.posts = it.posts.filter((id) => partOk(it.official, byId.get(id).t)); // без номера — как серия
    // А36 (10.12): точное название выше частичного. «God of War» → только «God of War (2018)», не Ragnarok; «Spider-Man» → не «Spider-Man 2».
    const exact = exactPosts(idx, [it.official, it.ru, it.asked]);
    if (exact.length) { it.posts = [exact[0].id]; it.exact = true; continue; }
    const list = variants(it, it.posts.map((id) => byId.get(id)));
    if (list.length > 1) { it.choices = list.slice(0, 8); it.posts = []; } else it.posts = list.map((x) => x.id);
  }
  // нет в канале → каталог поставщика: кандидаты по буквам, выбор — нейросетью
  for (const it of items) {
    if (it.posts.length || it.choices) continue;
    const cand = new Set();
    for (const q of [it.official, it.asked, it.official.replace(/\b(19|20)\d{2}\b/g, '')]) for (const i of matchTitles(q, sup)) cand.add(sup[i]);
    const qs = gnorm(it.official).replace(/ /g, '');
    sup.map((t) => [dice(qs, gnorm(t).replace(/ /g, '')), t]).sort((a, b) => b[0] - a[0]).slice(0, 15).forEach(([, t]) => cand.add(t));
    const list = [...cand].slice(0, 30);
    it.supplier = null;
    if (env.AI && list.length) {
      try {
        const pick = await llmJson(env, `Владелец магазина ищет игру «${it.asked}» (официально: «${it.official}»). ${HINTS}
Вот названия из каталога поставщика:
${list.map((t, i) => `${i + 1}. ${t}`).join('\n')}
Какое из них — ИМЕННО эта игра (та же часть)? Если владелец не назвал часть — самая новая часть. Если ни одно не подходит — 0.
Ответ — только JSON-массив из одного числа, например [3] или [0].`, 20);
        const n = Number(pick?.[0]);
        if (n > 0 && n <= list.length && sameGame(list[n - 1], [it.official, it.ru, it.asked])) it.supplier = list[n - 1];
      } catch { it.supplier = null; }
    } else if (list.length && matchTitles(it.official, sup).length && sameGame(sup[matchTitles(it.official, sup)[0]], [it.official, it.asked])) it.supplier = sup[matchTitles(it.official, sup)[0]];
  }
  return items.map((it) => ({ ...it, posts: it.posts.map((id) => byId.get(id)) }));
}

// Без кнопки: «скинь/отправь мне GTA 6, FIFA» — это поиск готовых объявлений, а не новый пост.
async function isFindRequest(env, text) {
  if (!env.AI || text.length > 400) return false;
  if (/(сделай|создай|напиши|подготовь|нужен|нужна)\s+(пост|новост|объявлен|картинк|истори)/i.test(text)) return false;
  try {
    const r = await env.AI.run(LLM, { max_tokens: 5, temperature: 0, messages: [{ role: 'user', content: `Владелец магазина игр пишет боту. Бот умеет: FIND — прислать УЖЕ ГОТОВЫЕ объявления игр из канала (владелец просит «отправь/скинь/пришли/покажи/есть ли» игры или просто перечисляет названия игр); POST — сделать НОВЫЙ пост/новость/картинку/правку для канала.
Сообщение: «${text}»
Ответь одним словом: FIND или POST.` }] });
    return /FIND/i.test(String(r?.choices?.[0]?.message?.content ?? r?.response ?? ''));
  } catch { return false; }
}

// Выходила ли игра на PlayStation (решение владельца 22.11, через Боса): Wikidata, свойство «платформа» (P400).
// 'ps' — есть PS4/PS5; 'pc_only' — платформы известны и это только ПК; 'other' — есть Xbox/Switch, но нет PlayStation;
// 'unknown' — не нашёл точно или не уверен (тогда отвечаем как раньше «нет в наличии»).
const WD_PS45 = new Set(['Q5014725', 'Q63184502']);
const WD_PS_ANY = new Set(['Q5014725', 'Q63184502', 'Q10683', 'Q10680', 'Q10677', 'Q188808', 'Q170323']);
const WD_PC = new Set(['Q1406', 'Q14116', 'Q388', 'Q16338', 'Q47604', 'Q11368', 'Q1052', 'Q1047', 'Q3251801']);
async function platformCheck(env, names, dbg) {
  const dbgRef = dbg;
  const wd = async (params) => {
    const url = 'https://www.wikidata.org/w/api.php?format=json&' + new URLSearchParams(params), hd = { headers: { 'User-Agent': 'psshop-bot/1.0 (Telegram bot)' } };
    let r = await fetch(url, hd);
    if (!r.ok) { await new Promise((ok) => setTimeout(ok, 800)); r = await fetch(url, hd); }
    if (!r.ok && dbgRef) dbgRef.push({ http: r.status });
    return r.ok ? r.json() : null;
  };
  try {
    for (const name of names.filter(Boolean)) {
      const want = gnorm(name);
      if (!want) continue;
      const found = await wd({ action: 'wbsearchentities', search: name, language: 'en', type: 'item', limit: '7' });
      const ids = (found?.search || []).map((x) => x.id);
      if (dbg) dbg.push({ name, ids, err: found?.error?.info });
      if (!ids.length) continue;
      const ents = (await wd({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|aliases', languages: 'mul|en|ru' }))?.entities || {};
      for (const id of ids) {
        const e = ents[id];
        if (!e) continue;
        const vals = (p) => (e.claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean);
        if (!vals('P31').some((v) => v === 'Q7889')) continue; // только «видеоигра»
        const labels = [...Object.values(e.labels || {}).map((l) => l.value), ...Object.values(e.aliases || {}).flat().map((a) => a.value)];
        if (dbg) dbg.push({ id, labels: labels.slice(0, 4), plat: vals('P400') });
        if (!labels.some((l) => gnorm(l) === want)) continue; // название должно совпасть точно
        const plat = vals('P400');
        if (!plat.length) return 'unknown';
        if (plat.some((p) => WD_PS45.has(p))) return 'ps';
        if (plat.some((p) => WD_PS_ANY.has(p))) return 'unknown'; // только старые PlayStation — не говорим «только ПК»
        if (plat.every((p) => WD_PC.has(p))) return 'pc_only';
        return 'other';
      }
    }
  } catch { /* сеть/ответ — не уверены */ }
  return 'unknown';
}

// Нейросеть заметно поменяла латинское название («Dead Reset» → Red Dead Redemption) — сначала спросить владельца (Бос 22.11).
function doubtful(asked, official) {
  const a = gnorm(asked), o = gnorm(official);
  if (!a || !o || a === o || !/^[\x20-\x7E]+$/.test(asked)) return false; // русские/разговорные названия — переводит нейросеть, не спрашиваем
  const as = a.replace(/ /g, ''), os = o.replace(/ /g, '');
  if (os.includes(as) || as.includes(os)) return false;
  const initials = o.split(' ').map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  const raw = String(official).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  if (as === initials || as === raw) return false; // аббревиатура: rdr2, gow, lol
  return dice(as, os) < 0.5;
}
async function findGames(env, chat, text, opts = {}) {
  if (!text.trim()) return say(env, chat, '🔎 Напишите или скажите названия игр.');
  await remember(env, { task: `найти игры для клиента: ${text}`, mode: 'find' });
  const ch = env.TGPOST_CHANNEL || '@psshopgo';
  let items = await resolveGames(env, text);
  if (!items.length) return say(env, chat, 'Не понял, какие игры нужны 🤔 Скажите ещё раз.');
  if (!opts.sure) {
    const ask = items.filter((it) => doubtful(it.asked, it.official));
    for (const it of ask) {
      const id = String(Date.now()).slice(-9) + Math.floor(Math.random() * 90 + 10);
      await env.STORE.put(`tgpost:dym:${id}`, JSON.stringify({ official: it.official, asked: it.asked }), { expirationTtl: 60 * 60 * 24 });
      await tg(env, 'sendMessage', { chat_id: chat, text: `🤔 «${it.asked}» — вы имели в виду «${it.official}»?`,
        reply_markup: kb([[{ text: '✅ Да', callback_data: `dym:${id}:` }, { text: '❌ Нет', callback_data: `dyn:${id}:` }]]) });
    }
    items = items.filter((it) => !ask.includes(it));
    if (!items.length) return;
  }
  await tg(env, 'sendMessage', { chat_id: chat, text: `🔎 Понял: ${items.map((x) => x.official || x.asked).join(', ')}` });
  const none = [], make = [], sched = [];
  let sent = 0;
  for (const it of items) {
    if (it.posts.length) {
      for (const x of it.posts.sort((a, b) => b.id - a.id).slice(0, 6)) {
        if (x.s) { sched.push(`${x.t} — ${fmtTashkent(Date.parse(x.s))}`); continue; } // отложенный пост: переслать нельзя, сообщаем дату
        const r = await tg(env, 'forwardMessage', { chat_id: chat, from_chat_id: ch, message_id: x.id });
        if (r.ok) sent++;
      }
    } else if (it.choices) { // несколько похожих — список на выбор, пересылаю выбранное (кнопка как в «🎯 Подбор»)
      const key = String(Date.now()).slice(-9) + Math.floor(Math.random() * 90 + 10);
      await env.STORE.put(`tgpost:gp:${key}`, JSON.stringify(it.choices.map(({ t, id }) => ({ t, id }))), { expirationTtl: 60 * 60 * 24 * 3 });
      await tg(env, 'sendMessage', { chat_id: chat, text: `🔎 «${it.asked}»: в канале несколько игр. Какую переслать?`,
        reply_markup: kb(it.choices.map((x, i) => [{ text: `${x.s ? '🕒' : '📨'} ${x.t}${x.p ? ' — ' + x.p : ''}`.slice(0, 60), callback_data: `gp:${key}:${i}` }])) });
    } else if (it.supplier) make.push(it); else none.push(it);
  }
  const notes = [], pcOnly = [], absent = [];
  if (sched.length) notes.push(`🕒 Уже стоит в отложенных:\n${sched.join('\n')}`);
  for (const it of none) ((await platformCheck(env, [it.official, it.asked])) === 'pc_only' ? pcOnly : absent).push(it.official || it.asked);
  if (pcOnly.length) notes.push(`❌ Данная игра на PlayStation не выходила, она вышла только на ПК: ${pcOnly.join(', ')}`);
  if (absent.length) notes.push(`❌ Данной игры нет в наличии: ${absent.join(', ')}`);
  if (make.length) notes.push(`🛠 Нет в канале, но есть у поставщика — готовлю объявление: ${make.map((x) => x.supplier).join(', ')}. Пришлю, как будет готово.`);
  if (notes.length) await say(env, chat, notes.join('\n\n'));
  await remember(env, { result: `переслал объявлений: ${sent}${absent.length ? '; нет в наличии: ' + absent.join(', ') : ''}${pcOnly.length ? '; только ПК: ' + pcOnly.join(', ') : ''}${make.length ? '; готовлю: ' + make.map((x) => x.supplier).join(', ') : ''}` });
  if (make.length) {
    const task = 'Владелец ищет для клиента игры, которых нет в канале, но они есть у поставщика. Сделай объявление по шаблону для КАЖДОЙ игры (отдельная папка и отдельная строка в out/preview.txt). Название у поставщика указано точно.\n'
      + make.map((x) => `- ${x.supplier} (владелец сказал: «${x.asked}»)`).join('\n');
    const err = await dispatchAgent(env, { mode: 'new_game', task });
    if (err) return say(env, chat, `⚠️ Не получилось запустить подготовку объявления: ${err}`);
    await waitMark(env, chat);
  }
}
// ── «🎯 Подбор по жанру» (владелец 23.11): жанр → топ-5 игр этого жанра + похожие. Сначала то, что есть в канале (с ценой),
// потом известные игры, которых в канале нет (помечаем «есть у поставщика» / «нет в наличии»). Цены только из постов канала.
function priceOf(t) {
  const m = [...String(t || '').matchAll(/(PS ?[45])\D{0,12}?(\d{1,3}(?:[ .\u00a0]\d{3})+|\d{5,7})/g)].map((x) => [x[1].replace(' ', ''), x[2].replace(/\D/g, '').replace(/\B(?=(\d{3})+$)/g, ' ')]);
  if (!m.length) return '';
  const u = [...new Map(m).entries()];
  return (new Set(u.map((x) => x[1])).size === 1 ? `${u[0][1]}` : u.map(([k, v]) => `${k} ${v}`).join(' / ')) + ' сум';
}
async function genreSelect(env, genre) {
  const idx = uniqueCatalog(JSON.parse(await env.STORE.get('tgpost:chindex') || '[]'));
  const sup = JSON.parse(await env.STORE.get('tgpost:supindex') || '[]');
  const arr = await llmJson(env, `Ты консультант магазина игр PlayStation. Владелец просит подобрать игры по жанру (текст мог быть распознан из голоса).
Запрос: «${genre.slice(0, 200)}»
Наш каталог (номер: название):
${idx.map((x, i) => `${i}: ${x.t}`).join('\n')}
Задача: "top" — 5 лучших и самых популярных игр ИМЕННО этого жанра; "similar" — 3–5 игр соседних/похожих жанров (например для «шутер» — тактические шутеры, королевская битва). Сначала бери игры из нашего каталога (поле "n" = номер из списка); если подходящих в каталоге мало — добавь известные игры для PS4/PS5 без номера ("n": null, "title" — официальное английское название). Бери игру, только если её основной жанр ТОЧНО подходит (файтинг — не шутер, спорт — не гонки, экшен — не хоррор); лучше меньше, чем неподходящие. Похожие — близкий поджанр того же типа игр (гонки → ралли, внедорожники, аркадные гонки, но НЕ спорт; хоррор → выживание в ужасах, мрачные триллеры, но НЕ обычный экшен; шутер → тактические, королевская битва, шутеры от 3-го лица), а не любые. Игры вне каталога — только реальные отдельные игры (не серии и не «Lego Games»). Внутри списка — самые известные и лучшие первыми. Не выдумывай игры и не бери игры, которых нет на PlayStation. "g" — точный жанр игры по-русски, 1–3 слова, с маленькой буквы.
Ответ — только JSON-массив: [{"list": "top"|"similar", "n": 12, "title": "...", "g": "..."}]`, 900);
  const out = [], seen = new Set();
  for (const x of Array.isArray(arr) ? arr : []) {
    const c = Number.isInteger(x?.n) && idx[x.n] ? idx[x.n] : null;
    let t = c ? c.t : String(x?.title || '').trim();
    if (!t) continue;
    let id = c ? c.id : 0, p = c?.p || '', s = c?.s || '';
    if (!c) { const h = matchTitles(t, idx.map((y) => y.t), { strict: true }); if (h.length) ({ id, t, p = '', s = '' } = idx[h[0]]); } // нейросеть не дала номер, а игра в канале есть
    const k = gnorm(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push({ list: x.list === 'similar' ? 'similar' : 'top', t: t.slice(0, 100), g: String(x.g || '').slice(0, 30), id, p, s, sup: !id && sup.some((y) => sameGame(y, [t])) });
  }
  const top = out.filter((x) => x.list === 'top').sort((a, b) => !!b.id - !!a.id).slice(0, 5);
  return [...top, ...out.filter((x) => x.list === 'similar').sort((a, b) => !!b.id - !!a.id).slice(0, 5)];
}
async function genrePick(env, chat, genre) {
  if (!genre.trim()) return say(env, chat, '🎯 Напишите или скажите жанр.');
  if (!env.AI) return say(env, chat, '⚠️ Подбор сейчас недоступен.');
  await remember(env, { task: `подбор по жанру: ${genre}`, mode: 'genre' });
  let list;
  try { list = await genreSelect(env, genre); } catch (e) { return say(env, chat, '⚠️ Не получилось подобрать, попробуйте ещё раз.'); }
  if (!list.length) return say(env, chat, 'Не понял жанр 🤔 Скажите по-другому, например «гонки» или «хоррор».');
  const key = String(Date.now()).slice(-9) + Math.floor(Math.random() * 90 + 10);
  await env.STORE.put(`tgpost:gp:${key}`, JSON.stringify(list.map(({ t, id }) => ({ t, id }))), { expirationTtl: 60 * 60 * 24 * 3 });
  const line = (x, i) => `${i + 1}. ${x.t}${x.g ? ` (${x.g})` : ''} — ${x.id ? (x.s ? `🕒 в отложенных на ${fmtTashkent(Date.parse(x.s))}` : `✅ в канале${x.p ? ', ' + x.p : ''}`) : x.sup ? '🛠 нет в канале, есть у поставщика' : '❌ нет в наличии'}`;
  const top = list.filter((x) => x.list === 'top'), sim = list.filter((x) => x.list === 'similar');
  const text = [`🎯 ${genre}: топ-5`, ...top.map(line), ...(sim.length ? ['', '🔁 Похожие варианты', ...sim.map((x, i) => line(x, top.length + i))] : []),
    '', 'Нажмите игру: ✅ — пришлю пост из канала, 🛠 — сделаю объявление.'].join('\n');
  const btns = list.map((x, i) => [x, i]).filter(([x]) => (x.id && !x.s) || x.sup).map(([x, i]) => [{ text: `${x.id ? '📨' : '🛠'} ${i + 1}. ${x.t}`.slice(0, 60), callback_data: `gp:${key}:${i}` }]);
  await tg(env, 'sendMessage', { chat_id: chat, text, link_preview_options: { is_disabled: true }, ...(btns.length ? { reply_markup: kb(btns) } : {}) });
  await remember(env, { result: `подбор «${genre}»: ${list.map((x) => x.t).join(', ')}` });
}
// Проверка подбора без Telegram: GET /tgpost/findtest?key=…&genre=шутер
// Проверка поиска без отправки в Telegram: GET /tgpost/findtest?key=<KV tgpost:testkey>&q=...
async function handleFindTest(req, env) {
  const u = new URL(req.url);
  const key = await env.STORE.get('tgpost:testkey');
  if ((!key || u.searchParams.get('key') !== key) && !(await agentAuth(req, env))) return json({ ok: false }, 403); // ключ проверки или ключ агента (GitHub)
  if (u.searchParams.get('intent')) return json({ find: await isFindRequest(env, u.searchParams.get('q') || '') }, 200);
  if (u.searchParams.get('genre')) { try { return json({ list: await genreSelect(env, u.searchParams.get('genre')) }, 200); } catch (e) { return json({ error: String(e?.stack || e) }, 200); } }
  const items = await resolveGames(env, u.searchParams.get('q') || '');
  const out = [];
  for (const x of items) out.push({ asked: x.asked, official: x.official, ask: doubtful(x.asked, x.official) || undefined, exact: x.exact || undefined, posts: x.posts.map((p) => `${p.id}: ${p.t}${p.s ? ' [отложен ' + p.s + ']' : ''}`),
    choices: x.choices?.map((p) => `${p.id}: ${p.t}`), supplier: x.supplier ?? null,
    platform: !x.posts.length && !x.supplier ? await platformCheck(env, [x.official, x.asked], u.searchParams.get('dbg') ? (x.dbg = []) : null) : undefined, dbg: x.dbg });
  return json(out, 200);
}

async function handleAgentIndex(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const b = await req.json().catch(() => ({}));
  if (Array.isArray(b.channel) && b.channel.length) await env.STORE.put('tgpost:chindex', JSON.stringify(b.channel.map((x) => ({ id: Number(x.id), t: String(x.t || '').slice(0, 150), ...(x.s ? { s: String(x.s).slice(0, 40) } : {}), ...(x.p ? { p: String(x.p).slice(0, 60) } : {}) })).filter((x) => x.id && x.t)));
  if (Array.isArray(b.sched)) await env.STORE.put('tgpost:schedtimes', JSON.stringify(b.sched.map((x) => ({ ms: Date.parse(x.d), t: String(x.t || '').slice(0, 80) })).filter((x) => x.ms > Date.now())));
  if (Array.isArray(b.supplier) && b.supplier.length) await env.STORE.put('tgpost:supindex', JSON.stringify(b.supplier.map((t) => String(t).slice(0, 150))));
  return json({ ok: true }, 200);
}
const NEWS_RE = /игра дня|выходит|скидк|акци|подписк|black friday|день рождени|таких цен|ps ?plus|распродаж|результат|голосовани|обновлени|релиз|осталось|в наличии|предзаказ/i;
// Объявление игры (а не новость/акция/«игра дня»): есть «ЦЕНА» и цена в сумах; название — первая строка с буквами.
function listingTitle(t) {
  if (!/ЦЕНА/i.test(t) || !/(\d{1,3}[ . ]\d{3}|\d{5,7})\s*(UZS|сум)/i.test(t)) return null;
  const title = t.split('\n').map((l) => l.replace(/[^\p{L}\p{N}_:+&.'’ -]/gu, '').trim().replace(/^-+|-+$/g, '').trim()).find((l) => /\p{L}/u.test(l) && (l.match(/[\p{L}\p{N}]/gu) || []).length >= 2);
  if (!title || /^(ЦЕНА|ИЗДАНИ|РУССК|АНГЛИЙ)/i.test(title)) return null;
  if (NEWS_RE.test(title) || /по результатам|голосовани|акция|только сегодня|успей/i.test(t)) return null;
  return title.slice(0, 150);
}
async function indexChannelPost(env, cp) {
  const title = listingTitle(cp.text || cp.caption || '');
  const idx = JSON.parse(await env.STORE.get('tgpost:chindex') || '[]').filter((x) => x.id !== cp.message_id);
  if (!title) { await env.STORE.put('tgpost:chindex', JSON.stringify(idx)); return; }
  const p = priceOf(cp.text || cp.caption || '');
  idx.unshift({ id: cp.message_id, t: title, ...(p ? { p } : {}) });
  await env.STORE.put('tgpost:chindex', JSON.stringify(idx));
}
const PRICE_TABLE = 'https://claude.ai/artifact/1HecKDQKSoeNU2APs897rk';
const say = (env, chat, text, extra) => tg(env, 'sendMessage', { chat_id: chat, text, reply_markup: MENU, link_preview_options: { is_disabled: true }, ...extra });

// Пока агент работает, в чате висит только любимый эмоджи владельца; с ответом агента он удаляется.
async function waitMark(env, chat) {
  const fav = JSON.parse(await env.STORE.get('tgpost:fav') || 'null') || { text: '⏳' };
  const body = { chat_id: chat, text: fav.text };
  if (fav.id) body.entities = [{ type: 'custom_emoji', offset: 0, length: fav.text.length, custom_emoji_id: fav.id }];
  let r = await tg(env, 'sendMessage', body);
  if (!r.ok && fav.id) r = await tg(env, 'sendMessage', { chat_id: chat, text: fav.text });
  if (!r.ok) return;
  const list = JSON.parse(await env.STORE.get('tgpost:waitmsgs') || '[]');
  list.push([chat, r.result.message_id]);
  await env.STORE.put('tgpost:waitmsgs', JSON.stringify(list.slice(-20)), { expirationTtl: 60 * 60 * 24 * 2 });
}
async function clearWait(env) {
  const list = JSON.parse(await env.STORE.get('tgpost:waitmsgs') || '[]');
  if (!list.length) return;
  await env.STORE.delete('tgpost:waitmsgs');
  for (const [chat, id] of list) await tg(env, 'deleteMessage', { chat_id: chat, message_id: id });
  await sendDone(env, list[list.length - 1][0]);
}
async function sendDone(env, chat) {
  const done = JSON.parse(await env.STORE.get('tgpost:donemsg') || 'null');
  if (!done?.text) return;
  const r = await tg(env, 'sendMessage', { chat_id: chat, text: done.text, entities: done.entities });
  if (!r.ok) await tg(env, 'sendMessage', { chat_id: chat, text: done.text });
}

// Память бота: последние 5 задач владельца и что бот ответил/прислал
async function remember(env, patch) {
  const h = JSON.parse(await env.STORE.get('tgpost:history') || '[]');
  if (patch.task !== undefined) h.push({ at: new Date().toISOString().slice(0, 16), task: String(patch.task).slice(0, 400), mode: patch.mode || '', post: patch.post || '' });
  else if (h.length) { const last = h[h.length - 1]; last.result = [last.result, String(patch.result).slice(0, 400)].filter(Boolean).join(' | '); }
  await env.STORE.put('tgpost:history', JSON.stringify(h.slice(-5)));
}

async function dispatchWorkflow(env, wf, inputs) {
  const gh = env.STORE ? await env.STORE.get('tgpost:gh') : '';
  if (!gh) return 'нет доступа к GitHub';
  const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/${wf}/dispatches`, {
    method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs }),
  });
  return r.status === 204 ? '' : `GitHub ${r.status}`;
}

async function dispatchAgent(env, inputs) {
  const gh = env.STORE ? await env.STORE.get('tgpost:gh') : '';
  if (!gh) return 'нет доступа к GitHub';
  const history = await env.STORE.get('tgpost:history') || '[]';
  await remember(env, { task: inputs.task, mode: inputs.mode, post: inputs.post });
  const clean = Object.fromEntries(Object.entries({ ...inputs, history }).map(([k, v]) => [k, String(v || '').slice(0, 6000)]));
  const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/agent.yml/dispatches`, {
    method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: clean }),
  });
  return r.status === 204 ? '' : `GitHub ${r.status}`;
}

function describeMessage(m) {
  let t = m.text || m.caption || '';
  const fo = m.forward_origin;
  if (fo) {
    const from = fo.chat ? `${fo.chat.title || ''}${fo.chat.username ? ' @' + fo.chat.username : ''}` : (fo.sender_user?.first_name || fo.sender_user_name || 'неизвестно');
    const link = fo.chat?.username && fo.message_id ? ` https://t.me/${fo.chat.username}/${fo.message_id}` : '';
    t = `[Переслано из: ${from}${link}]\n${t}`;
  }
  return t;
}

// Голосовое владельца → текст (Workers AI Whisper), дальше как обычное сообщение.
async function transcribe(env, fileId) {
  const f = await tg(env, 'getFile', { file_id: fileId });
  if (!f.ok) throw new Error('не смог скачать голосовое');
  const buf = new Uint8Array(await (await fetch(`https://api.telegram.org/file/bot${await botToken(env)}/${f.result.file_path}`)).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: btoa(bin), language: 'ru' });
  return String(r?.text || '').trim();
}

// Списки, заголовки и другое «богатое» форматирование Telegram шлёт без m.text, в m.rich_message (Bot API 10.1).
// Превращаем в обычный текст: пункт списка = строка «1. Игра» (16.12, №63: бот не видел список из 9 игр).
function richInline(x) {
  if (x == null) return '';
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map(richInline).join('');
  return richInline(x.text) || x.alternative_text || x.expression || '';
}
function richBlocks(blocks) {
  return (blocks || []).map((b) => {
    if (b.type === 'list') return (b.items || []).map((i) => `${i.label || '•'} ${richBlocks(i.blocks)}`.trim()).join('\n');
    if (b.type === 'table') return (b.cells || []).map((row) => row.map((c) => richInline(c.text)).join(' | ')).join('\n');
    return [richInline(b.summary), richInline(b.text) || b.expression || '', richBlocks(b.blocks), richInline(b.caption?.text)].filter(Boolean).join('\n');
  }).filter(Boolean).join('\n');
}

async function ownerMessage(env, m) {
  if (!m.text && m.rich_message) m = { ...m, text: richBlocks(m.rich_message.blocks).trim() };
  // Telegram шлёт одиночный 🎯 (кнопка «Подбор по жанру») как анимацию-дротик (dice), а не текст (26.11).
  if (m.dice && !m.text) { tg(env, 'deleteMessage', { chat_id: m.chat.id, message_id: m.message_id }).catch(() => {}); m = { ...m, text: m.dice.emoji }; }
  const chat = m.chat.id;
  const voice = m.voice || m.audio || m.video_note;
  if (voice && env.AI) {
    let text = '';
    try { text = await transcribe(env, voice.file_id); } catch (e) { return say(env, chat, `⚠️ Не получилось разобрать голосовое: ${e.message}. Попробуйте ещё раз или напишите текстом.`); }
    if (!text) return say(env, chat, '🎤 Не расслышал 🤔 Скажите ещё раз или напишите текстом.');
    if (!(await env.STORE.get('tgpost:find')) && !(await env.STORE.get('tgpost:genre'))) await tg(env, 'sendMessage', { chat_id: chat, reply_to_message_id: m.message_id, text: `🎤 ${text}` });
    return ownerMessage(env, { ...m, voice: undefined, audio: undefined, video_note: undefined, text, caption: undefined, entities: [] });
  }
  const t0 = (m.text || m.caption || '').trim(), t = BTN_ALIAS[t0] || t0;
  const ents = (m.entities || m.caption_entities || []).filter((e) => e.type === 'custom_emoji');
  const photo = m.photo?.length ? m.photo[m.photo.length - 1].file_id : (m.document?.mime_type?.startsWith('image/') ? m.document.file_id : '');

  if (t === '/start' || t === '/menu' || t.toLowerCase() === 'меню') return say(env, chat, 'Меню внизу 👇 Можно просто написать задачу своими словами или переслать пост из другого канала.');
  if (t === BTN_CANCEL || t === BTN_CANCEL_OLD || t === BTN_CANCEL_OLD2 || t === '⛔ Отмена' || /^(отмена|стоп|отмени(ть)?( всё| все)?)[.!]*$/i.test(t)) return cancelAll(env, chat);
  if (t === BTN_NEWS) { // «📰 Новость» (владелец 22.11): агент ищет свежую новость PlayStation и присылает превью
    await env.STORE.delete('tgpost:find');
    const err = await dispatchAgent(env, { mode: 'news', task: 'Кнопка «📰 Новость»: найди одну свежую интересную новость PlayStation и сделай пост с картинкой (AGENT.md, режим news).' });
    return err ? say(env, chat, `⚠️ Не получилось запустить: ${err}`) : waitMark(env, chat);
  }
  if (t === BTN_REMIND) { // «🔔 Напоминалка» (владелец 08.12): передана Максу, пульт в боте заявок
    await env.STORE.delete('tgpost:find'); await env.STORE.delete('tgpost:genre');
    return tg(env, 'sendMessage', { chat_id: chat, text: '🔔 Напоминалка теперь у Макса: бот заявок @psshop_zayavki_bot, команда /max.', reply_markup: MENU });
  }
  if (t === BTN_GENRE) {
    await env.STORE.delete('tgpost:find');
    await env.STORE.put('tgpost:genre', '1', { expirationTtl: 60 * 30 });
    return say(env, chat, '🎯 Напишите или скажите жанр. Например: «шутер», «гонки», «хоррор», «на двоих», «как GTA».');
  }
  if (t && ![BTN_NEW_GAME, BTN_NEW_POST, BTN_PRICES, BTN_CANCEL, BTN_FIND, BTN_NEWS].includes(t) && !t.startsWith('/') && !photo && !m.forward_origin && await env.STORE.get('tgpost:genre')) {
    await env.STORE.delete('tgpost:genre');
    return genrePick(env, chat, t);
  }
  if (t === BTN_FIND) {
    await env.STORE.delete('tgpost:genre');
    await env.STORE.put('tgpost:find', '1', { expirationTtl: 60 * 30 });
    return say(env, chat, '🔎 Напишите названия игр — через запятую или каждую с новой строки. Например: «Spider-Man, FC 26, GTA 5».');
  }
  if (t && ![BTN_NEW_GAME, BTN_NEW_POST, BTN_PRICES, BTN_CANCEL].includes(t) && !t.startsWith('/') && !photo && !m.forward_origin && await env.STORE.get('tgpost:find')) {
    await env.STORE.delete('tgpost:find');
    return findGames(env, chat, t);
  }
  const waitTime = await env.STORE.get('tgpost:awaittime');
  if (waitTime && t && ![BTN_NEW_GAME, BTN_NEW_POST, BTN_PRICES, BTN_CANCEL, BTN_FIND].includes(t) && !t.startsWith('/')) {
    const day = await env.STORE.get('tgpost:awaitday'), hm = t.match(/^(?:в\s*)?(\d{1,2})[:.\s-]?(\d{2})?$/);
    const ms = day && hm && Number(hm[1]) < 24 && Number(hm[2] || 0) < 60 ? fromTashkent(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)), Number(hm[1]), Number(hm[2] || 0)) : parseTime(t);
    if (ms) await env.STORE.delete('tgpost:awaitday');
    if (!ms) return say(env, chat, 'Не понял дату и время 🤔 Напишите ещё раз, например: «12.12 14:00», «12 декабря 14:00» или «завтра 10:00».');
    const r = await scheduleAt(env, chat, waitTime, Math.floor(ms / 1000));
    if (r.busy) return tg(env, 'sendMessage', { chat_id: chat, text: r.text, reply_markup: kb(r.kb) });
    return say(env, chat, r.ok ? r.text : `${r.text}. Напишите другую дату и время, например: «12.12 14:00».`);
  }
  // «поставь в отложенные на 12.12 14:00» без кнопки — про последний пост, ждущий решения
  if (t && t.length <= 60 && /^(?:пожалуйста\s+)?(?:постав|отлож|запланир)/i.test(t) && parseTime(t)) {
    const pend = JSON.parse(await env.STORE.get('tgpost:pending') || 'null');
    if (pend?.post) {
      await env.STORE.put('tgpost:awaittime', pend.post, { expirationTtl: 60 * 60 * 24 });
      const r = await scheduleAt(env, chat, pend.post, Math.floor(parseTime(t) / 1000));
      if (r.busy) return tg(env, 'sendMessage', { chat_id: chat, text: r.text, reply_markup: kb(r.kb) });
      return say(env, chat, r.ok ? r.text : `${r.text}. Напишите другую дату и время, например: «12.12 14:00».`);
    }
  }
  if (t === BTN_PRICES) return say(env, chat, `💰 Таблица сверки цен канала с поставщиком:\n${PRICE_TABLE}\n\nЦены поставщика обновляются каждый день. Чтобы поменять цены в канале, напишите сюда, например: «меняй всё из „Цена меняется“».`);
  if (t === BTN_NEW_POST) return say(env, chat, '✍️ Напишите одним сообщением, какой пост нужен. Например: «пост про игру Hogwarts Legacy» или «новость: скидки на PS Plus до конца недели». Можно приложить фото или переслать пост из другого канала.');

  // сообщение, которое выходит вместо эмоджи ожидания, когда работа готова
  if (await env.STORE.get('tgpost:askdone') && /[\p{L}\p{N}]/u.test(t)) {
    await env.STORE.put('tgpost:donemsg', JSON.stringify({ text: m.text || m.caption, entities: m.entities || m.caption_entities || [] }));
    await env.STORE.delete('tgpost:askdone');
    await tg(env, 'sendMessage', { chat_id: chat, text: 'Запомнил ✅ Так будет выглядеть ответ, когда работа готова:', reply_markup: MENU });
    return sendDone(env, chat);
  }

  // ответ на вопрос «какой ваш любимый эмоджи?»
  if (await env.STORE.get('tgpost:askfav')) {
    const onlyEmoji = t && t.length <= 16 && !/[\p{L}\p{N}]/u.test(t);
    if (onlyEmoji) {
      const e = ents[0];
      const fav = e ? { text: t.slice(e.offset, e.offset + e.length), id: e.custom_emoji_id } : { text: t };
      await env.STORE.put('tgpost:fav', JSON.stringify(fav));
      await env.STORE.delete('tgpost:askfav');
      const body = { chat_id: chat, text: `Запомнил ${fav.text} Теперь, пока я работаю над задачей, в чате будет только он, а с ответом он исчезнет.`, reply_markup: MENU };
      if (fav.id) body.entities = [{ type: 'custom_emoji', offset: 9, length: fav.text.length, custom_emoji_id: fav.id }];
      return tg(env, 'sendMessage', body);
    }
  }

  // «🇺🇸 -> [премиум]»: какой премиум-эмоджи ставить вместо обычного
  const arrow = t.match(/^(\S{1,8})\s*(?:->|→|=>|=|—>|–>|-)\s*(\S{1,8})$/u);
  if (arrow && ents.length) {
    const e = ents[ents.length - 1];
    const left = arrow[1];
    if (!ents.some((x) => x.offset === 0)) {
      await env.STORE.put(`emoji:${left}`, e.custom_emoji_id);
      const head = `Запомнил: ${left} → `, prem = t.slice(e.offset, e.offset + e.length);
      return tg(env, 'sendMessage', { chat_id: chat, text: `${head}${prem} ✅ Теперь в постах вместо ${left} будет этот премиум.`, entities: [{ type: 'custom_emoji', offset: head.length, length: e.length, custom_emoji_id: e.custom_emoji_id }], reply_markup: MENU });
    }
  }

  // только премиум-эмодзи без текста — запоминаем для постов
  if (ents.length && !photo) {
    let rest = t;
    for (const e of [...ents].sort((a, b) => b.offset - a.offset)) rest = rest.slice(0, e.offset) + rest.slice(e.offset + e.length);
    if (!rest.trim()) {
      for (const e of ents) await env.STORE.put(`emoji:${t.slice(e.offset, e.offset + e.length)}`, e.custom_emoji_id);
      return say(env, chat, `Запомнил премиум-эмодзи: ${ents.length} ✅`);
    }
  }

  // альбом: задачу запускает только первое сообщение альбома, собрав все фото и подписи
  if (m.media_group_id) {
    await new Promise((r) => setTimeout(r, 6000));
    const prefix = `tgpost:mg:${m.media_group_id}:`;
    const keys = (await env.STORE.list({ prefix })).keys.map((k) => k.name).filter((k) => !k.endsWith('done')).sort();
    if (!keys.length || keys[0] !== prefix + String(m.message_id).padStart(12, '0')) return;
    if (await env.STORE.get(`${prefix}done`)) return;
    await env.STORE.put(`${prefix}done`, '1', { expirationTtl: 600 });
    const parts = (await Promise.all(keys.map((k) => env.STORE.get(k)))).map((v) => JSON.parse(v || '{}'));
    const text = [...new Set(parts.map((x) => x.text).filter(Boolean))].join('\n');
    return startTask(env, chat, text || '[Альбом без подписи]', parts.map((x) => x.photo).filter(Boolean));
  }
  if (!t && !photo) return say(env, chat, 'Напишите задачу текстом или выберите кнопку в меню 👇');
  if (t === BTN_NEW_GAME) {
    const err = await dispatchAgent(env, { mode: 'new_game', task: 'Найди у поставщика новую игру, которой нет в канале, и сделай пост.' });
    return err ? say(env, chat, `⚠️ Не получилось запустить: ${err}`) : waitMark(env, chat);
  }
  // текст сразу после пересланного поста/фото — это комментарий к нему
  const pend = !photo && !m.forward_origin ? JSON.parse(await env.STORE.get('tgpost:pendtask') || 'null') : null;
  if (pend) {
    pend.text += `\n[Комментарий владельца к этому посту]: ${t}`;
    await env.STORE.put('tgpost:pendtask', JSON.stringify(pend), { expirationTtl: 300 });
    return;
  }
  return startTask(env, chat, describeMessage(m), photo ? [photo] : []);
}

// «🛑 Отменить всё»: останавливает работу агента и сбрасывает ожидания (правки, время)
// «⛔️ Отмена» (владелец 22.11): останавливает то, что идёт прямо сейчас по задачам владельца.
// Агент, публикация, история, правка поста канала, сообщения контактам — отменяются (в очереди и в работе);
// ожидания (поиск, комментарий, правки, время, пересланный пост) сбрасываются. Расписание (цены, проверка постов) не выключается,
// опубликованное в канале не трогается.
async function cancelAll(env, chat) {
  const gh = await env.STORE.get('tgpost:gh');
  let stopped = 0;
  for (const wf of ['agent.yml', 'post.yml', 'story.yml', 'channel.yml', 'dm.yml']) {
    for (const st of ['in_progress', 'queued', 'waiting', 'pending']) {
      const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/${wf}/runs?status=${st}&per_page=20`, { headers: ghHeaders(gh) });
      const runs = r.ok ? (await r.json()).workflow_runs || [] : [];
      for (const run of runs) {
        if (wf === 'channel.yml' && run.event === 'schedule') continue; // ежедневный индекс канала не трогаем
        const c = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/runs/${run.id}/cancel`, { method: 'POST', headers: ghHeaders(gh) });
        if (c.status === 202) stopped++;
      }
    }
  }
  for (const k of ['tgpost:await', 'tgpost:awaittime', 'tgpost:find', 'tgpost:genre', 'tgpost:pendtask', 'tgpost:pending']) await env.STORE.delete(k);
  const list = JSON.parse(await env.STORE.get('tgpost:waitmsgs') || '[]');
  await env.STORE.delete('tgpost:waitmsgs');
  for (const [c, id] of list) await tg(env, 'deleteMessage', { chat_id: c, message_id: id });
  return say(env, chat, stopped ? `⛔️ Всё остановил (задач: ${stopped}). Ничего не публикую.` : '⛔️ Всё остановил. Сейчас ничего не делается.');
}

// Пересланный пост / фото ждут ~15 с: следующее текстовое сообщение владельца — комментарий к ним (одна задача).
async function startTask(env, chat, text, files, opts = {}) {
  if (!opts.now && (files.length || text.startsWith('[Переслано'))) {
    const id = String(Date.now());
    await env.STORE.put('tgpost:pendtask', JSON.stringify({ id, text, files }), { expirationTtl: 300 });
    await waitMark(env, chat);
    await new Promise((r) => setTimeout(r, 15000));
    const p = JSON.parse(await env.STORE.get('tgpost:pendtask') || 'null');
    if (!p || p.id !== id) return;
    await env.STORE.delete('tgpost:pendtask');
    return startTask(env, chat, p.text, p.files, { now: true, marked: true });
  }
  const mark = () => (opts.marked ? null : waitMark(env, chat));
  const waiting = await env.STORE.get('tgpost:await');
  if (waiting) {
    await setStatus(env, waiting, { feedback: [...(JSON.parse(await env.STORE.get(`tgpost:post:${waiting}`) || '{}').feedback || []), text] });
    await env.STORE.delete('tgpost:await');
    const err = await dispatchAgent(env, { mode: 'edit', post: waiting, task: text, files: files.join(',') });
    return err ? say(env, chat, `⚠️ Не получилось запустить правки: ${err}`) : mark();
  }
  if (!files.length && !text.startsWith('[Переслано') && await isFindRequest(env, text)) return findGames(env, chat, text);
  const err = await dispatchAgent(env, { mode: 'task', task: text, files: files.join(',') });
  return err ? say(env, chat, `⚠️ Не получилось запустить: ${err}`) : mark();
}

// Агент (GitHub Actions закрытого репозитория) входит по тому же токену GitHub, что сохранён в KV.
async function agentAuth(req, env) {
  const saved = env.STORE ? await env.STORE.get('tgpost:gh') : '';
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  return !!saved && got.length === saved.length && got === saved;
}

function visibleLen(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&(lt|gt|amp|quot|#\d+);/g, 'x').length;
}

async function tgForm(env, method, form) {
  const r = await fetch(`https://api.telegram.org/bot${await botToken(env)}/${method}`, { method: 'POST', body: form });
  return r.json();
}

// Утренний отчёт по ценам: бот-обход (6:00) кладёт текст в KV, ровно в 7:00 Ташкент (cron 0 2 * * *) он уходит владельцу.
async function handleAgentReport(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const b = await req.json().catch(() => ({}));
  const text = String(b.text || '').slice(0, 20000), day = String(b.day || '');
  if (!text) return json({ ok: false, error: 'bad input' }, 400);
  await env.STORE.put('tgpost:report', JSON.stringify({ text, day, ts: Date.now() }), { expirationTtl: 60 * 60 * 24 * 3 });
  // Опоздал (после 7:00 Ташкент = 2:00 UTC) — шлём сразу, иначе отчёт до завтра протухнет.
  const late = new Date().getUTCHours() >= 2 && new Date().getUTCHours() < 19;
  const sent = (b.now || late) ? await sendPriceReport(env, true, { text, day }) : null;
  return json({ ok: true, sent }, 200);
}
async function sendPriceReport(env, force, given) {
  const chat = env.TGPOST_OWNER;
  const rep = given ? { ...given, ts: Date.now() } : JSON.parse(await env.STORE.get('tgpost:report') || 'null');
  const fresh = rep && Date.now() - rep.ts < 1000 * 60 * 60 * 20;
  if (!fresh && !force) return tg(env, 'sendMessage', { chat_id: chat, text: '⚠️ Утренняя проверка цен ещё не закончилась или не сработала — посмотрю.' });
  if (!rep) return 'нет отчёта';
  const parts = [];
  let cur = '';
  for (const block of rep.text.split('\n\n')) {
    if (cur && (cur + '\n\n' + block).length > 3800) { parts.push(cur); cur = block; } else cur = cur ? cur + '\n\n' + block : block;
  }
  if (cur) parts.push(cur);
  for (let i = 0; i < parts.length; i++) {
    const last = i === parts.length - 1;
    const r = await tg(env, 'sendMessage', { chat_id: chat, text: parts[i], link_preview_options: { is_disabled: true }, ...(last ? { reply_markup: kb([[{ text: '✅ Принято', callback_data: 'prok::' }, { text: '✏️ Есть правки', callback_data: 'prfix::' }]]) } : {}) });
    if (!r.ok) return `telegram: ${r.description}`;
  }
  await env.STORE.delete('tgpost:report');
  await remember(env, { result: `утренний отчёт по ценам ${rep.day} отправлен` });
  return 'отправлен';
}

// «БЫЛО» (пересланный пост канала) → «СТАЛО» (тот же пост с новым текстом) → кнопки Да / Нет / Правки.
async function handleAgentReview(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const b = await req.json().catch(() => ({}));
  const id = Number(String(b.msg || '').replace(/\D/g, '')); let html = String(b.html || ''); const note = String(b.note || '').slice(0, 600);
  if (!id || !html) return json({ ok: false, error: 'bad input' }, 400);
  const chat = env.TGPOST_OWNER, ch = env.TGPOST_CHANNEL || '@psshopgo';
  const link = `https://t.me/${ch.replace('@', '')}/${id}`;
  const strip = (x) => x.replace(/<tg-emoji[^>]*>(.*?)<\/tg-emoji>/g, '$1');
  html = (await premiumSafe(env, html)).html;
  await clearWait(env);
  const btns = kb([[{ text: '✅ Да', callback_data: `upd:${id}:` }], [{ text: '❌ Нет', callback_data: `keep:${id}:` }], [{ text: '✏️ Правки', callback_data: `fixp:${id}:` }]]);
  if (b.short) { // цены: одно короткое сообщение «игра: было → стало» без постов
    const r = await tg(env, 'sendMessage', { chat_id: chat, text: `${note}\n\nПост: ${link}`, link_preview_options: { is_disabled: true }, reply_markup: btns });
    if (!r.ok) return json({ ok: false, error: r.description }, 502);
    await remember(env, { result: `прислал изменение цены поста канала ${id}: ${note}` });
    return json({ ok: true }, 200);
  }
  await tg(env, 'sendMessage', { chat_id: chat, text: '⬇️ БЫЛО' });
  const fw = await tg(env, 'forwardMessage', { chat_id: chat, from_chat_id: ch, message_id: id });
  if (!fw.ok) await tg(env, 'sendMessage', { chat_id: chat, text: `(не смог показать пост: ${link})` });
  await tg(env, 'sendMessage', { chat_id: chat, text: '⬇️ СТАЛО' });
  let r = null;
  const media = fw.ok && (fw.result.photo || fw.result.video || fw.result.animation || fw.result.document);
  if (b.img) { // новая обложка (ежедневная проверка поста)
    const bytes = Uint8Array.from(atob(String(b.img)), (c) => c.charCodeAt(0));
    const sendImg = async (cap) => {
      const f = new FormData();
      f.append('chat_id', chat); f.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'image.jpg');
      if (cap) { f.append('caption', cap); f.append('parse_mode', 'HTML'); }
      return tgForm(env, 'sendPhoto', f);
    };
    if (visibleLen(html) <= 1024) { r = await sendImg(html); if (!r.ok) r = await sendImg(strip(html)); }
    else await sendImg('');
  }
  if (!r?.ok && !b.img && media && visibleLen(html) <= 1024) {
    r = await tg(env, 'copyMessage', { chat_id: chat, from_chat_id: ch, message_id: id, caption: html, parse_mode: 'HTML' });
    if (!r.ok) r = await tg(env, 'copyMessage', { chat_id: chat, from_chat_id: ch, message_id: id, caption: strip(html), parse_mode: 'HTML' });
  }
  if (!r?.ok) {
    r = await tg(env, 'sendMessage', { chat_id: chat, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    if (!r.ok) r = await tg(env, 'sendMessage', { chat_id: chat, text: strip(html), parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }
  if (!r.ok) return json({ ok: false, error: r.description }, 502);
  await tg(env, 'sendMessage', {
    chat_id: chat, reply_to_message_id: r.result.message_id, link_preview_options: { is_disabled: true },
    text: `${note ? '💡 ' + note + '\n\n' : ''}Пост в канале: ${link}\nМеняем?`,
    reply_markup: kb([[{ text: '✅ Да', callback_data: `upd:${id}:` }], [{ text: '❌ Нет', callback_data: `keep:${id}:` }], [{ text: '✏️ Правки', callback_data: `fixp:${id}:` }]]),
  });
  await remember(env, { result: `прислал «было / стало» для поста канала ${id}${note ? ': ' + note : ''}` });
  return json({ ok: true }, 200);
}

// Премиум-эмоджи (владелец 29.11: ВСЕ эмоджи — премиум): убрать только id, которые Telegram не знает, остальные оставить.
const PREM_BLOCKED = new Set(["4900082176021758894", "4900380749263275153", "4935947107153479183", "4935948623276934789", "4936417977303041134", "4936486413311935830", "4938349295247034028", "4938718907247625952", "5186099926756492567", "5195198411246151700", "5197542806259783137", "5204020888252461922", "5204046675236109418", "5206517458252344275", "5208506363117857292", "5217619373186917972", "5222315846910645685", "5226656353744862682", "5249180021238556619", "5249483078425923131", "5256047523620995497", "5271788802099133123", "5280709603791764566", "5280880844137834035", "5282847372223740079", "5283048969398680672", "5284975073252374999", "5291731524960415816", "5305777498242426332", "5312134462157372022", "5312476345849094587", "5323379047315555501", "5325538810275055890", "5332807088940785741", "5334917262207889846", "5341437628153615340", "5348445120700102867", "5348510803634960850", "5355222566208292039", "5361909160273255840", "5364319689193312487", "5366541591739655869", "5368595256122035408", "5368623736050176234", "5368848551818318322", "5370599150423384088", "5370625147860426635", "5370672156277483305", "5372900677368423003", "5372992224596336543", "5373189526803980816", "5377339096572132785", "5377459832397789456", "5377678257254594885", "5377683127747508415", "5377726902054190525", "5377841637810535674", "5379567793756728268", "5379627510982017090", "5379722726112000720", "5386367538735104399", "5386587088873331829", "5391172232749793372", "5402113593216901869", "5402529053993355750", "5404835644704838983", "5406611098285650804", "5427107837568360763", "5429240168571776335", "5431672893882778047", "5440382344529719005", "5440422395099754542", "5440477035673694181", "5440500799727743101", "5440600206745810399", "5440622471856271776", "5440745990820738040", "5440872743895575862", "5440902297565541440", "5442628337547623317", "5442648644152997614", "5442665604978850084", "5442760356252366111", "5442820717722743409", "5443011706328461445", "5447350997686958240", "5453901475648390219", "5453921696354419743", "5454089058345042483", "5458859628844557895", "5465186493628685874", "5465465194056525619", "5812002130663313019", "5983495003651970699", "5999157327746309135", "6129513871557267734", "6147545389806391735", "6160934641114024720"]);
async function premiumSafe(env, html) {
  html = html.replace(/<tg-emoji emoji-id="(\d+)">(.*?)<\/tg-emoji>/g, (a, id, ch) => (PREM_BLOCKED.has(id) ? ch : a));
  const ids = [...new Set([...html.matchAll(/<tg-emoji emoji-id="(\d+)">/g)].map((m) => m[1]))];
  if (!ids.length) return { html, dropped: [] };
  const r = await tg(env, 'getCustomEmojiStickers', { custom_emoji_ids: ids.slice(0, 200) });
  if (!r.ok) return { html, dropped: [], err: r.description };
  const ok = new Set((r.result || []).map((x) => String(x.custom_emoji_id)));
  const dropped = ids.filter((i) => !ok.has(i));
  for (const i of dropped) html = html.replace(new RegExp(`<tg-emoji emoji-id="${i}">(.*?)</tg-emoji>`, 'g'), '$1');
  return { html, dropped };
}
const premCount = (r) => ((r?.result?.caption_entities || r?.result?.entities || []).filter((e) => e.type === 'custom_emoji').length);
async function handleAgentPreview(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const fd = await req.formData();
  const post = String(fd.get('post') || ''), html = String(fd.get('html') || ''), image = fd.get('image'), plain = String(fd.get('plain') || '').slice(0, 100), update = String(fd.get('update') || '').replace(/\D/g, '');
  if (!/^[\w.-]{1,80}$/.test(post) || !html) return json({ ok: false, error: 'bad input' }, 400);
  const btnText = String(fd.get('button_text') || '').trim().slice(0, 64), btnUrl = String(fd.get('button_url') || '').trim();
  const button = !update && btnText && /^https:\/\/\S{4,200}$/.test(btnUrl) ? linkButton({ text: btnText, url: btnUrl, style: String(fd.get('button_style') || '') }) : null;
  // look=1: просто показать владельцу пост с кнопками (rows = JSON), без «Опубликовать?» и без записи в очередь
  const look = fd.get('look') === '1';
  let lookRows = []; if (look) { try { lookRows = btnRows({ rows: JSON.parse(String(fd.get('rows') || '[]')) }); } catch { /* пустой список ниже = ошибка */ } }
  if (look && !lookRows.length) return json({ ok: false, error: 'bad rows' }, 400);
  const linkKb = look ? kb(lookRows) : button ? kb([[button]]) : null;
  const chat = env.TGPOST_OWNER;
  // альбом (Наиль 15.12: прислал 9 картинок, в превью пришла одна): image + image2 … image10, порядок сохраняется
  const images = [image, ...Array.from({ length: 9 }, (_, i) => fd.get(`image${i + 2}`))].filter((x) => x && typeof x !== 'string');
  if (!look) await clearWait(env);
  let photos = 0; // сколько картинок реально ушло владельцу (bot.py сверяет с папкой поста)
  const send = async (body) => {
    const ids = [];
    const short = visibleLen(body) <= 1024;
    if (images.length > 1) {
      const f = new FormData();
      f.append('chat_id', chat);
      f.append('media', JSON.stringify(images.map((_, i) => ({ type: 'photo', media: `attach://p${i}`, ...(i === 0 && short ? { caption: body, parse_mode: 'HTML' } : {}) }))));
      images.forEach((x, i) => f.append(`p${i}`, x, x.name || `image${i + 1}.jpg`));
      const g = await tgForm(env, 'sendMediaGroup', f);
      if (!g.ok) return { r: g };
      ids.push(...g.result.map((x) => x.message_id));
      photos = g.result.length;
      if (short) return { r: { ok: true, result: g.result[0] }, ids };
    } else if (images.length) {
      const f = new FormData();
      f.append('chat_id', chat); f.append('photo', images[0], images[0].name || 'image.jpg');
      if (short) { f.append('caption', body); f.append('parse_mode', 'HTML'); if (linkKb) f.append('reply_markup', JSON.stringify(linkKb)); }
      const r = await tgForm(env, 'sendPhoto', f);
      if (!r.ok) return { r };
      ids.push(r.result.message_id);
      photos = 1;
      if (short) return { r, ids };
    }
    const r = await tg(env, 'sendMessage', { chat_id: chat, text: body, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(linkKb ? { reply_markup: linkKb } : {}) });
    if (r.ok) ids.push(r.result.message_id);
    return { r, ids };
  };
  const want = (html.match(/<tg-emoji /g) || []).length;
  const ps = await premiumSafe(env, html);
  let res = await send(ps.html), firstErr = '';
  if (!res.r.ok) { firstErr = res.r.description || ''; res = await send(ps.html.replace(/<tg-emoji[^>]*>(.*?)<\/tg-emoji>/g, '$1')); } // запасной вариант: обычные эмодзи
  if (!res.r.ok) return json({ ok: false, error: res.r.description, firstErr }, 502);
  if (look) {
    const me = await tg(env, 'getChatMember', { chat_id: env.TGPOST_CHANNEL || '@psshopgo', user_id: Number((await botToken(env)).split(':')[0]) });
    return json({ ok: true, photos, rows: res.r.result?.reply_markup?.inline_keyboard, canEdit: !!(me.ok && (me.result.status === 'creator' || me.result.can_edit_messages)) }, 200);
  }
  const got = premCount(res.r);
  const premInfo = { photos, want, prem: got, dropped: ps.dropped, firstErr };
  const premWarn = (want && got < want) ? `\n\n⚠️ Премиум-эмоджи: ${got} из ${want}${ps.dropped.length ? ` (Telegram не знает id: ${ps.dropped.join(', ')})` : ''}${firstErr ? ` — ошибка: ${firstErr}` : ''}` : '';
  const plainNote = premWarn + (plain ? `\n\nОбычные (не премиум) эмоджи: ${plain}\nЧтобы заменить, пришлите: ${[...plain.matchAll(/\S+/gu)][0]?.[0] || ''} -> премиум-эмоджи` : '');
  if (update) {
    await remember(env, { result: `предложил обновить пост канала ${update}` });
    const link = `https://t.me/${(env.TGPOST_CHANNEL || '@psshopgo').replace('@', '')}/${update}`;
    await tg(env, 'sendMessage', {
      chat_id: chat, reply_to_message_id: res.ids[0], link_preview_options: { is_disabled: true },
      text: `👆 Так станет пост в канале (картинка останется прежней):\n${link}\n\nМеняем?${plainNote}`,
      reply_markup: kb([[{ text: '✅ Да, меняем', callback_data: `upd:${update}:` }], [{ text: '❌ Нет, оставь', callback_data: `keep:${update}:` }]]),
    });
    return json({ ok: true, ...premInfo }, 200);
  }
  // кнопка в канале: запоминаем до публикации и проверяем, что боту можно редактировать посты канала
  const key = textKey(html), btns = (await btnList(env)).filter((b) => b.post !== post);
  let canEdit = null, btnWarn = '';
  if (button) {
    btns.push({ post, key, ...button, ts: Date.now() });
    const me = await tg(env, 'getChatMember', { chat_id: env.TGPOST_CHANNEL || '@psshopgo', user_id: Number((await botToken(env)).split(':')[0]) });
    canEdit = !!(me.ok && (me.result.status === 'creator' || me.result.can_edit_messages));
    if (!canEdit) btnWarn = `\n\n⚠️ Кнопка в канале не встанет: дайте боту в канале право «Изменять сообщения».`;
  }
  await saveBtns(env, btns);
  const c = await tg(env, 'sendMessage', {
    chat_id: chat, reply_to_message_id: res.ids[0], text: '👆 Пост готов. Опубликовать в канал?' + btnWarn + plainNote,
    reply_markup: button ? yesNoKb(post) : ctrlKb(post),
  });
  await env.STORE.put('tgpost:pending', JSON.stringify({ post, chat, ctrl: c.result?.message_id, ids: res.ids, key, ts: Date.now() }), { expirationTtl: 60 * 60 * 48 });
  await env.STORE.put(`tgpost:ids:${post}`, JSON.stringify(res.ids), { expirationTtl: 60 * 60 * 24 * 7 });
  await remember(env, { result: `прислал превью поста ${post}` });
  await setStatus(env, post, { status: 'pending' });
  return json({ ok: true, ...premInfo, ...(button ? { button: true, canEdit } : {}) }, 200);
}

// Поставить или поменять кнопку-ссылку у уже вышедшего поста канала (текст и картинку не трогает).
async function handleAgentButton(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const b = await req.json().catch(() => ({}));
  const rows = btnRows(b), msg = Number(b.msg);
  if (!rows.length) return json({ ok: false, error: 'bad input' }, 400);
  if (b.html && b.post) { // пост стоит в отложенных Telegram: запоминаем кнопки, встанут сами, когда он выйдет (channel_post)
    const key = textKey(b.html), post = String(b.post).slice(0, 64);
    if (key.length < 20) return json({ ok: false, error: 'bad input' }, 400);
    await saveBtns(env, [...(await btnList(env)).filter((x) => x.post !== post), { post, key, text: rows[0][0].text, rows, ts: Date.now() }]);
    const saved = (await btnList(env)).find((x) => x.post === post);
    return json({ ok: !!saved, waiting: saved?.rows }, 200);
  }
  if (!Number.isInteger(msg) || msg <= 0) return json({ ok: false, error: 'bad input' }, 400);
  const r = await tg(env, 'editMessageReplyMarkup', { chat_id: env.TGPOST_CHANNEL || '@psshopgo', message_id: msg, reply_markup: kb(rows) });
  return json({ ok: !!r.ok, error: r.description, button: r.result?.reply_markup?.inline_keyboard?.[0]?.[0], rows: r.result?.reply_markup?.inline_keyboard }, 200);
}

async function handleAgentSay(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const { text } = await req.json().catch(() => ({}));
  if (!text) return json({ ok: false }, 400);
  await clearWait(env);
  await remember(env, { result: `ответил: ${text}` });
  const r = await say(env, env.TGPOST_OWNER, String(text).slice(0, 4000));
  return json({ ok: !!r.ok }, 200);
}

async function handleAgentEmoji(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const out = {};
  let cursor;
  do {
    const page = await env.STORE.list({ prefix: 'emoji:', cursor });
    for (const k of page.keys) out[k.name.slice(6)] = await env.STORE.get(k.name);
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return json(out, 200);
}

// Картинки премиум-эмоджи по их id (для проверки, что значок совпадает со смыслом)
async function handleAgentEmojiInfo(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const { ids } = await req.json().catch(() => ({}));
  const list = (ids || []).map(String).filter((x) => /^\d+$/.test(x)).slice(0, 200);
  const out = {};
  for (let i = 0; i < list.length; i += 50) {
    const r = await tg(env, 'getCustomEmojiStickers', { custom_emoji_ids: list.slice(i, i + 50) });
    for (const st of r.result || []) {
      const f = st.thumbnail?.file_id || (!st.is_animated && !st.is_video ? st.file_id : '');
      let path = '';
      if (f) { const g = await tg(env, 'getFile', { file_id: f }); path = g.result?.file_path || ''; }
      out[st.custom_emoji_id] = { emoji: st.emoji, set: st.set_name, animated: st.is_animated, video: st.is_video, file: path ? `/tgpost/file-path?p=${encodeURIComponent(path)}` : '' };
    }
  }
  return json(out, 200);
}

async function handleAgentFile(req, env) {
  if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
  const id = new URL(req.url).searchParams.get('id') || '';
  const f = await tg(env, 'getFile', { file_id: id });
  if (!f.ok) return json({ ok: false, error: f.description }, 404);
  return fetch(`https://api.telegram.org/file/bot${await botToken(env)}/${f.result.file_path}`);
}

// ── Отложенная публикация: пост уходит в «Отложенные» канала от аккаунта владельца (Telethon schedule) ──
const TZ_SHIFT = 5 * 3600 * 1000; // Ташкент UTC+5
function tashkentParts(ms) { const d = new Date(ms + TZ_SHIFT); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes() }; }
function fromTashkent(y, mo, d, h, mi) { return Date.UTC(y, mo, d, h, mi) - TZ_SHIFT; }
function fmtTashkent(ms) { const p = tashkentParts(ms); const z = (n) => String(n).padStart(2, '0'); return `${z(p.d)}.${z(p.mo + 1)} в ${z(p.h)}:${z(p.mi)}`; }
function timeOptions(post) {
  const now = Date.now(), t = tashkentParts(now), rows = [];
  const add = (dayShift, h, label) => {
    const ms = fromTashkent(t.y, t.mo, t.d + dayShift, h, 0);
    if (ms > now + 10 * 60 * 1000) rows.push({ text: `${label} ${h}:00`, callback_data: `at:${Math.floor(ms / 1000)}:${post}`.slice(0, 64) });
  };
  for (const h of [12, 15, 18, 20, 22]) add(0, h, 'Сегодня');
  for (const h of [10, 12, 18, 20]) add(1, h, 'Завтра');
  const out = [];
  for (let i = 0; i < rows.length; i += 2) out.push(rows.slice(i, i + 2));
  out.push([{ text: '📅 Другая дата', callback_data: `odate::${post}`.slice(0, 64) }]);
  out.push([{ text: '↩️ Не откладывать', callback_data: `nolater::${post}`.slice(0, 64) }]);
  return out;
}
function parseTime(text) {
  const s = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const tm = s.match(/(\d{1,2})[:.\s-](\d{2})\s*$/) || s.match(/^(?:в\s*)?(\d{1,2})\s*$/);
  if (!tm) return null;
  const h = Number(tm[1]), mi = Number(tm[2] || 0);
  if (h > 23 || mi > 59) return null;
  const now = Date.now(), t = tashkentParts(now);
  const MON = ['янв', 'фев', 'мар', 'апр', 'мая|май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  let date = s.match(/(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\s/);
  if (!date) {
    const w = s.match(/(\d{1,2})\s*([а-яё]+)(?:\s+(\d{4}))?\s/);
    const mo = w ? MON.findIndex((x) => new RegExp(`^(${x})`).test(w[2])) : -1;
    if (mo >= 0) date = [w[0], w[1], String(mo + 1), w[3]];
  }
  let ms;
  if (date) {
    const d = Number(date[1]), mo = Number(date[2]) - 1;
    if (d < 1 || d > 31 || mo < 0 || mo > 11) return null;
    const y = date[3] ? (Number(date[3]) < 100 ? 2000 + Number(date[3]) : Number(date[3])) : t.y;
    ms = fromTashkent(y, mo, d, h, mi);
    if (tashkentParts(ms).d !== d) return null; // 31.11 и т. п.
    if (!date[3] && mo < t.mo) ms = fromTashkent(y + 1, mo, d, h, mi); // январь в декабре — следующий год; прошедший день этого месяца → «уже прошло»
  } else {
    const shift = /послезавтра/.test(s) ? 2 : /завтра/.test(s) ? 1 : 0;
    ms = fromTashkent(t.y, t.mo, t.d + shift, h, mi);
    if (!shift && ms < now) ms += 24 * 3600 * 1000; // время уже прошло — значит завтра
  }
  return ms;
}
// Календарь для «📅 Другая дата»: callback cal:YYYYMM:post, cd:YYYYMMDD:post, ct:YYYYMMDD:post, at:<sec>:post
const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MON_S = ['Янв', 'Фев', 'Март', 'Апр', 'Май', 'Июнь', 'Июль', 'Авг', 'Сен', 'Окт', 'Нояб', 'Дек'];
async function busyByDay(env) { // {'YYYYMMDD': [ 'HH:MM', ... ]} по Ташкенту
  const out = {}, z = (n) => String(n).padStart(2, '0');
  for (const x of JSON.parse(await env.STORE.get('tgpost:schedtimes') || '[]')) {
    if (!(x.ms > Date.now())) continue;
    const p = tashkentParts(x.ms), k = `${p.y}${z(p.mo + 1)}${z(p.d)}`;
    (out[k] = out[k] || []).push(`${z(p.h)}:${z(p.mi)}`);
  }
  return out;
}
async function calView(env, post, ym) {
  const now = tashkentParts(Date.now()), z = (n) => String(n).padStart(2, '0');
  let y = Number(ym.slice(0, 4)) || now.y, mo = ym ? Number(ym.slice(4, 6)) - 1 : now.mo;
  const idx = (yy, mm) => yy * 12 + mm, first = idx(now.y, now.mo);
  if (idx(y, mo) < first || idx(y, mo) > first + 11) { y = now.y; mo = now.mo; }
  const busy = await busyByDay(env), cb = (a, x) => `${a}:${x}:${post}`.slice(0, 64), rows = [];
  const pm = new Date(Date.UTC(y, mo - 1, 1)), nm = new Date(Date.UTC(y, mo + 1, 1));
  rows.push([
    idx(y, mo) > first ? { text: `◀️ ${MON_S[pm.getUTCMonth()]}`, callback_data: cb('cal', `${pm.getUTCFullYear()}${z(pm.getUTCMonth() + 1)}`) } : { text: ' ', callback_data: 'x' },
    { text: `${MONTHS[mo]} ${y}`, callback_data: 'x' },
    idx(y, mo) < first + 11 ? { text: `${MON_S[nm.getUTCMonth()]} ▶️`, callback_data: cb('cal', `${nm.getUTCFullYear()}${z(nm.getUTCMonth() + 1)}`) } : { text: ' ', callback_data: 'x' },
  ]);
  rows.push(['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => ({ text: d, callback_data: 'x' })));
  const days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate(), lead = (new Date(Date.UTC(y, mo, 1)).getUTCDay() + 6) % 7;
  let row = Array.from({ length: lead }, () => ({ text: ' ', callback_data: 'x' }));
  for (let d = 1; d <= days; d++) {
    const key = `${y}${z(mo + 1)}${z(d)}`, n = (busy[key] || []).length;
    const past = idx(y, mo) === first && d < now.d;
    row.push(past ? { text: '·', callback_data: 'x' } : { text: `${d}${n ? '📌' + (n > 1 ? n : '') : ''}`, callback_data: cb('cd', key) });
    if (row.length === 7) { if (row.some((b) => b.callback_data !== 'x')) rows.push(row); row = []; } // целиком прошедшие недели не показываем
  }
  if (row.length) { while (row.length < 7) row.push({ text: ' ', callback_data: 'x' }); rows.push(row); }
  rows.push([{ text: '↩️ Не откладывать', callback_data: `nolater::${post}`.slice(0, 64) }]);
  return { text: '📅 Выберите день (время Ташкента). 📌 — в этот день уже есть отложенный пост.\nИли напишите дату и время, например: 12.12 14:00', kb: rows };
}
async function dayView(env, post, key) {
  const y = Number(key.slice(0, 4)), mo = Number(key.slice(4, 6)) - 1, d = Number(key.slice(6, 8));
  const taken = (await busyByDay(env))[key] || [], now = Date.now(), btns = [];
  for (const h of [10, 12, 14, 16, 18, 20]) {
    const ms = fromTashkent(y, mo, d, h, 0), hh = `${h}:00`;
    if (ms > now + 10 * 60 * 1000) btns.push({ text: `${hh}${taken.includes(hh) ? '📌' : ''}`, callback_data: `at:${Math.floor(ms / 1000)}:${post}`.slice(0, 64) });
  }
  const rows = [];
  for (let i = 0; i < btns.length; i += 3) rows.push(btns.slice(i, i + 3));
  rows.push([{ text: '✏️ Своё время', callback_data: `ct:${key}:${post}`.slice(0, 64) }]);
  rows.push([{ text: '⬅️ Назад к календарю', callback_data: `cal:${key.slice(0, 6)}:${post}`.slice(0, 64) }]);
  const note = taken.length ? `\n📌 Уже занято: ${taken.sort().join(', ')}` : '';
  return { text: `🕒 ${String(d).padStart(2, '0')}.${String(mo + 1).padStart(2, '0')} — во сколько опубликовать? (Ташкент)${note}`, kb: rows };
}
async function scheduleAt(env, chat, post, sec, force = false) {
  const ms = sec * 1000;
  if (!/^[\w.-]{1,80}$/.test(post || '') || !ms) return { ok: false, text: 'Не понял, какой пост' };
  if (ms < Date.now() + 2 * 60 * 1000) return { ok: false, text: `Это время уже прошло (${fmtTashkent(ms)})` };
  if (ms > Date.now() + 360 * 24 * 3600 * 1000) return { ok: false, text: 'Слишком далеко, максимум год' };
  const busy = JSON.parse(await env.STORE.get('tgpost:schedtimes') || '[]');
  const same = busy.find((x) => Math.abs(x.ms - ms) < 60 * 1000);
  if (same && !force) {
    let alt = ms + 30 * 60 * 1000;
    while (busy.some((x) => Math.abs(x.ms - alt) < 60 * 1000)) alt += 30 * 60 * 1000;
    return { ok: false, busy: true, text: `⚠️ На ${fmtTashkent(ms)} уже стоит пост${same.t ? ` «${same.t}»` : ''}. Поставить на ${fmtTashkent(alt).split(' в ')[1]}?`,
      kb: [[{ text: `✅ На ${fmtTashkent(alt)}`, callback_data: `at:${Math.floor(alt / 1000)}:${post}`.slice(0, 64) }], [{ text: `Всё равно на ${fmtTashkent(ms)}`, callback_data: `atf:${sec}:${post}`.slice(0, 64) }], [{ text: '📅 Другая дата', callback_data: `odate::${post}`.slice(0, 64) }]] };
  }
  const gh = await env.STORE.get('tgpost:gh');
  const at = new Date(ms).toISOString().slice(0, 16) + 'Z';
  const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/post.yml/dispatches`, {
    method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', inputs: { post, target: 'psshopgo', at } }),
  });
  if (r.status !== 204) return { ok: false, text: `Не получилось (GitHub ${r.status})` };
  await env.STORE.delete('tgpost:awaittime');
  await setStatus(env, post, { status: 'scheduled', at });
  busy.push({ ms, t: post }); await env.STORE.put('tgpost:schedtimes', JSON.stringify(busy.filter((x) => x.ms > Date.now())));
  const text = `🕒 Поставил в отложенные на ${fmtTashkent(ms)}`;
  const pend = JSON.parse(await env.STORE.get('tgpost:pending') || 'null');
  if (pend?.post === post && pend.ctrl) await tg(env, 'editMessageReplyMarkup', { chat_id: pend.chat, message_id: pend.ctrl, reply_markup: kb([[{ text: `🕒 Запланирован на ${fmtTashkent(ms)}`, callback_data: 'x' }]]) });
  return { ok: true, text };
}

// Токен GitHub для запуска публикации передаётся из закрытого репозитория; принимаем только токен с доступом к нему.
async function handleTgPostRegisterGh(req, env) {
  if (!env.STORE) return json({ ok: false }, 500);
  const { token } = await req.json().catch(() => ({}));
  if (!/^[\w]{20,255}$/.test(token || '')) return json({ ok: false }, 400);
  const r = await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}`, { headers: ghHeaders(token) });
  const repo = r.ok ? await r.json() : null;
  if (!repo || !repo.private || repo.full_name?.toLowerCase() !== AUTOPOST_REPO) return json({ ok: false, error: 'no access' }, 403);
  await env.STORE.put('tgpost:gh', token);
  return json({ ok: true }, 200);
}

async function handleTgPostPending(req, env) {
  const b = await req.json().catch(() => ({}));
  const saved = env.STORE ? await env.STORE.get('tgpost:token') : '';
  if (!saved || b.token !== saved || !b.post) return json({ ok: false }, 403);
  await env.STORE.put('tgpost:pending', JSON.stringify({ post: b.post, chat: b.chat, ctrl: b.ctrl, ts: Date.now() }), { expirationTtl: 60 * 60 * 48 });
  await setStatus(env, b.post, { status: 'pending' });
  return json({ ok: true }, 200);
}

async function handleTgPostRegister(req, env) {
  if (!env.TGPOST_SECRET || !env.STORE) return json({ ok: false, error: 'not configured' }, 500);
  const { token } = await req.json().catch(() => ({}));
  if (!/^\d+:[\w-]{30,}$/.test(token || '')) return json({ ok: false }, 400);
  const me = await tg(env, 'getMe', {}, token);
  const want = (env.TGPOST_BOT_USERNAME || 'psshop_postTG_bot').toLowerCase();
  if (!me.ok || String(me.result?.username || '').toLowerCase() !== want) return json({ ok: false, error: 'wrong bot' }, 403);
  await env.STORE.put('tgpost:token', token);
  const origin = new URL(req.url).origin;
  const r = await tg(env, 'setWebhook', { url: `${origin}/tgpost?u=2`, secret_token: env.TGPOST_SECRET, allowed_updates: TGPOST_UPDATES }, token);
  return json({ ok: !!r.ok, webhook: r.description || r.ok }, 200);
}

async function handleTgPostSetup(req, env) {
  const url = new URL(req.url);
  if (!env.TGPOST_SECRET || url.searchParams.get('key') !== env.TGPOST_SECRET) return new Response('forbidden', { status: 403 });
  if (url.pathname.endsWith('/status')) {
    const post = url.searchParams.get('post') || '';
    const st = env.STORE ? JSON.parse(await env.STORE.get(`tgpost:post:${post}`) || 'null') : null;
    return json(st || { post, status: 'pending' }, 200);
  }
  if (url.pathname.endsWith('/emoji')) {
    const out = {};
    if (env.STORE) {
      let cursor;
      do {
        const page = await env.STORE.list({ prefix: 'emoji:', cursor });
        for (const k of page.keys) out[k.name.slice(6)] = await env.STORE.get(k.name);
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
    }
    return json(out, 200);
  }
  const r = await tg(env, 'setWebhook', {
    url: `${url.origin}/tgpost?u=2`, secret_token: env.TGPOST_SECRET,
    allowed_updates: TGPOST_UPDATES, drop_pending_updates: false,
  });
  return json(r, 200);
}

// Постик 04.12 (owner): scheduled post went live → auto channel story. Called from */10 cron.
async function autoStory(env) {
  const now = Date.now();
  const due = JSON.parse(await env.STORE.get('tgpost:schedtimes') || '[]').map((x) => x.ms).filter((ms) => ms <= now - 60000 && ms > now - 3 * 3600000);
  if (!due.length) return;
  const top = Math.max(...due);
  if (top <= +(await env.STORE.get('tgpost:autostory') || 0)) return;
  await env.STORE.put('tgpost:autostory', String(top));
  const gh = await env.STORE.get('tgpost:gh'); if (!gh) return;
  await fetch(`https://api.github.com/repos/${AUTOPOST_REPO}/actions/workflows/autostory.yml/dispatches`, {
    method: 'POST', headers: { ...ghHeaders(gh), 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }),
  });
}

export default {
  async fetch(req, env, ctx) {
    const h = cors(req, env);
    const { pathname } = new URL(req.url);
    if (req.method === 'POST' && pathname === '/tgpost') return handleTgPost(req, env, ctx);
    if (pathname.startsWith('/tgpost/mod/')) return handleModApi(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/pending') return handleTgPostPending(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/register') return handleTgPostRegister(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/register-gh') return handleTgPostRegisterGh(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/preview') return handleAgentPreview(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/say') return handleAgentSay(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/button') return handleAgentButton(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/review') return handleAgentReview(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/report') return handleAgentReport(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/index') return handleAgentIndex(req, env);
    if (req.method === 'GET' && pathname === '/tgpost/findtest') return handleFindTest(req, env);
    if (req.method === 'GET' && pathname === '/tgpost/file') return handleAgentFile(req, env);
    if (req.method === 'GET' && pathname === '/tgpost/file-path') {
      if (!(await agentAuth(req, env))) return json({ ok: false }, 403);
      const fp = new URL(req.url).searchParams.get('p') || '';
      if (!/^[\w./-]{3,200}$/.test(fp)) return json({ ok: false }, 400);
      return fetch(`https://api.telegram.org/file/bot${await botToken(env)}/${fp}`);
    }
    if (req.method === 'GET' && pathname === '/tgpost/emoji-map') return handleAgentEmoji(req, env);
    if (req.method === 'POST' && pathname === '/tgpost/emoji-info') return handleAgentEmojiInfo(req, env);
    if (req.method === 'GET' && (pathname === '/tgpost/setup' || pathname === '/tgpost/emoji' || pathname === '/tgpost/status')) return handleTgPostSetup(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (req.method === 'POST' && pathname === '/orderbot') return handleOrderBot(req, env, ctx);
    if (req.method === 'GET' && pathname === '/orderbot/setup') return handleOrderBotSetup(req, env);
    if (req.method === 'GET' && pathname === '/orderbot/resend') return handleOrderBotResend(req, env);
    if (req.method === 'GET' && pathname === '/orderapp') return handleOrderAppPage();
    if (req.method === 'POST' && pathname === '/orderapp/api') return handleOrderAppApi(req, env);
    if (req.method === 'POST' && pathname === '/maxq') return handleMaxQueue(req, env);
    if (req.method === 'POST' && pathname === '/sayterq') return handleSayterQueue(req, env);
    if (req.method === 'POST' && pathname === '/clients') return handleClients(req, env);
    if (pathname.startsWith('/konkurs/')) return handleKonkurs(req, env, h, { authCall, agentAuth, postToken: botToken });
    if (req.method === 'POST' && pathname.startsWith('/auth/')) return handleAuth(req, env, h, ctx, pathname.slice(6));
    if (req.method === 'POST' && pathname === '/order') return handleOrder(req, env, h, ctx);
    if (req.method === 'GET' && pathname === '/prime/prices') return json(await authCall(env, 'primePrices', {}).catch(() => ({ items: {} })), 200, { ...h, 'Cache-Control': 'no-store' });
    if (req.method === 'GET' && pathname === '/status') return json({ paused: !!env.STORE && (await env.STORE.get('shop:pause')) === '1' }, 200, { ...h, 'Cache-Control': 'no-store' });
    if (req.method === 'POST' && pathname === '/event') return handleEvent(req, env, h);
    if (req.method === 'POST' && pathname === '/visit') return handleVisit(req, env, h, ctx);
    if (req.method === 'GET' && pathname === '/hits') return handleHits(env, h);
    if (req.method === 'GET' && pathname === '/') return new Response('PS SHOP worker: ok', { headers: h });
    return json({ ok: false }, 404, h);
  },
  async scheduled(event, env, ctx) {
    // Один cron «0,14,29 2,9,10 * * *» (лимит 5 cron на аккаунт): 2:00 UTC = 7:00 Ташкент — отчёт по ценам;
    // владелец 02.12: 9:14 UTC — новость (придёт ~14:16), 10:29 UTC — игра (~15:31); агент работает 1–3 мин.
    if (event.cron !== '*/10 * * * *') {
      const d = new Date(event.scheduledTime), hm = d.getUTCHours() * 100 + d.getUTCMinutes();
      if (hm === 29) return ctx.waitUntil(dispatchWorkflow(env, 'morning.yml', { now: 'no' })); // 5:29 Ташкент — проверка цен (GitHub cron опаздывал на 2+ ч)
      if (hm === 200) return ctx.waitUntil(sendPriceReport(env));
      if (hm === 914) return ctx.waitUntil(dispatchAgent(env, { mode: 'news', task: 'Ежедневная новость (14:16): найди одну свежую новость и сделай пост (максимально коротко).' }));
      if (hm === 1029) return ctx.waitUntil(dispatchAgent(env, { mode: 'new_game', task: 'Ежедневная новинка (15:31): выбери самую популярную игру поставщика, которой нет в канале, и сделай пост.' }));
      return;
    }
    ctx.waitUntil(runCatalogUpdate(env));
    ctx.waitUntil(autoStory(env));
  },
};
