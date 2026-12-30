// №255: база клиентов. Скрипт таблицы проверяем на поддельной таблице в памяти, воркер — на заглушках. Номера выдуманные.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { fileURLToPath } from 'node:url';
import { loadWorker, makeEnv, mockTelegram, post, ctx, ORDER } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const main = fs.readFileSync(path.join(root, 'docs', 'google-sheet-script.js'), 'utf8');
const extra = fs.readFileSync(path.join(root, 'docs', 'google-sheet-clients.gs'), 'utf8');

function fakeBook() {
  const sheets = new Map();
  const sheet = () => {
    const d = [];
    const range = (r, c, h = 1, w = 1) => ({
      getValues: () => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, k) => d[r - 1 + i]?.[c - 1 + k] ?? '')),
      getValue: () => d[r - 1]?.[c - 1] ?? '',
      setValues(v) { v.forEach((row, i) => { d[r - 1 + i] = d[r - 1 + i] || []; row.forEach((x, k) => { d[r - 1 + i][c - 1 + k] = typeof x === 'string' && x.startsWith("'") ? x.slice(1) : x; }); }); return this; },
      setFontWeight() { return this; }, setBackground() { return this; },
      createTextFinder: (t) => ({ matchEntireCell: () => ({ findNext: () => { const i = d.findIndex((row) => row?.[c - 1] === t); return i < 0 ? null : { getRow: () => i + 1 }; } }) }),
    });
    return { d, getRange: range, getLastRow: () => d.length, getLastColumn: () => Math.max(0, ...d.map((r) => r.length)), getMaxRows: () => 1000, setFrozenRows() {}, appendRow(v) { range(d.length + 1, 1, 1, v.length).setValues([v]); } };
  };
  return { sheets, getName: () => 'x', getSheetByName: (n) => sheets.get(n) || null, insertSheet(n) { const s = sheet(); sheets.set(n, s); return s; } };
}
function script() {
  const book = fakeBook();
  const g = {
    SpreadsheetApp: { openById: () => book },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
    ContentService: { createTextOutput: (t) => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'j' } },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 16).replace('T', ' ') },
    Logger: { log() {} },
  };
  vm.createContext(g); vm.runInContext(main + '\n' + extra, g);
  const run = (body) => g.doPost({ postData: { contents: JSON.stringify({ token: 'ВСТАВЬ_КЛЮЧ', ...body }) } }).t;
  const rows = (name) => { const d = book.sheets.get(name)?.d || []; return d.slice(1).map((r) => Object.fromEntries(d[0].map((h, i) => [h, r[i]]))); };
  return { run, rows };
}
// воркер пишет прямо в поддельный скрипт
function wire() {
  const s = script(); const tg = mockTelegram(); const tgFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url) === 'https://sheet.test/x' ? new Response(s.run(JSON.parse(init.body))) : tgFetch(url, init));
  return { ...s, tg, env: makeEnv({ SHEET_URL: 'https://sheet.test/x', SHEET_TOKEN: 'ВСТАВЬ_КЛЮЧ', CLIENTS_KEY: 'k-test' }) };
}
const W = await loadWorker();
const hdr = { Origin: 'https://psshop.uz' };
const VISIT = (sid, extra = {}) => ({ sid, vid: 'vidtest01', n: 1, start: 1767000000000, dur: 40, games: ['Игра Один'], ev: [{ t: 1, k: 'search', v: 'фифа' }, { t: 2, k: 'add', v: 'Игра Два (PS5)' }, { t: 3, k: 'add', v: 'Тестовая игра (PS5)' }, { t: 4, k: 'add', v: 'prime:dualsense (white)' }], ...extra });
const order = (W2, env, extra) => W2.fetch(post('/order', ORDER({ contact: '+998 90 000 00 01', tg: 'test_client', vid: 'vidtest01', ...extra }), hdr), env, ctx);

test('один клиент = одна строка: визиты до и после заявки, повторная заявка, статус «Купил»', async () => {
  const w = wire();
  try {
    await W.fetch(post('/visit', VISIT('sess0001'), hdr), w.env, ctx);
    assert.equal(w.rows('Клиенты').length, 0, 'без заявки посетитель анонимен');
    await order(W, w.env, { code: 'clientcode0001' });
    await new Promise((r) => setTimeout(r, 50));
    let c = w.rows('Клиенты');
    assert.equal(c.length, 1);
    assert.equal(c[0]['Телефон'], '+998 90 000 00 01'); assert.equal(c[0]['Telegram'], '@test_client'); assert.equal(c[0]['PlayStation'], 'PS5');
    assert.equal(c[0]['Смотрел игры'], 'Игра Один'); assert.equal(c[0]['Искал'], 'фифа');
    assert.equal(c[0]['Сумма покупок, uzs'], 0);
    assert.equal(w.rows('Заявки')[0]['Telegram'], '@test_client');
    await W.fetch(post('/visit', VISIT('sess0002', { games: ['Игра Три'], start: 1767100000000 }), hdr), w.env, ctx);
    await order(W, w.env, { code: 'clientcode0002', tg: '', contact: '900000001' });
    await new Promise((r) => setTimeout(r, 50));
    c = w.rows('Клиенты');
    assert.equal(c.length, 1); assert.equal(c[0]['Заявок'], 2); assert.equal(c[0]['Telegram'], '@test_client', 'прежнее не стёрто');
    assert.equal(c[0]['Смотрел игры'], 'Игра Один; Игра Три');
    assert.match(c[0]['Клал в корзину и не купил'], /Тестовая игра/);
    assert.doesNotMatch(c[0]['Клал в корзину и не купил'], /prime/i, 'товары Prime не смешиваются с PS SHOP');
    // купил первую заявку → сумма и корзина
    await w.env.STORE.put('orderbot:secret', 's');
    const n = Number(await w.env.STORE.get('order:seq'));
    await W.fetch(post('/orderbot', { callback_query: { id: 'q', data: `ord:${n - 1}:buy`, from: { id: 1000001 }, message: { message_id: 1, chat: { id: 1000001 } } } }, { 'X-Telegram-Bot-Api-Secret-Token': 's' }), w.env, ctx);
    c = w.rows('Клиенты');
    assert.equal(c[0]['Куплено заявок'], 1); assert.ok(c[0]['Сумма покупок, uzs'] > 0);
    assert.doesNotMatch(c[0]['Клал в корзину и не купил'], /Игра Два/, 'купленное убирается из «не купил»');
    assert.match(c[0]['Клал в корзину и не купил'], /Тестовая игра/);
  } finally { w.tg.restore(); }
});
test('Prime — отдельный лист; старая форма с @username принимается без клиента; перенос старых без дублей', async () => {
  const w = wire();
  try {
    await W.fetch(post('/order', { name: 'Тест', contact: '+998900000002', items: [{ title: 'PRIME · PS5 Slim', option: 'от $1080', price: 0 }], total: 0, usd: 1080, lang: 'uz', code: 'primeclient001' }, hdr), w.env, ctx);
    const old = await (await W.fetch(post('/order', ORDER({ contact: '@only_name', code: 'oldform000001' }), hdr), w.env, ctx)).json();
    assert.equal(old.ok, true);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(w.rows('Клиенты').length, 0);
    assert.equal(w.rows('Клиенты Prime').length, 1);
    assert.equal(w.rows('Клиенты Prime')[0]['PlayStation'], undefined);
    w.run({ op: 'backfill' }); w.run({ op: 'backfill' });
    assert.equal(w.rows('Клиенты Prime').length, 1); assert.equal(w.rows('Клиенты').length, 0);
  } finally { w.tg.restore(); }
});
test('базу без ключа не отдаём; с ключом — обе базы без номеров посетителя', async () => {
  const w = wire();
  try {
    await order(W, w.env, { code: 'clientcode0009' });
    await new Promise((r) => setTimeout(r, 50));
    const req = (key) => new Request('https://w.test/clients', { method: 'POST', headers: key ? { 'X-Clients-Key': key } : {} });
    assert.equal((await W.fetch(req(''), w.env, ctx)).status, 403);
    assert.equal((await W.fetch(req('k-wrong'), w.env, ctx)).status, 403);
    assert.equal((await W.fetch(req('k-test'), { ...w.env, CLIENTS_KEY: '' }, ctx)).status, 403);
    const d = await (await W.fetch(req('k-test'), w.env, ctx)).json();
    assert.equal(d.lists.ps.length, 1); assert.equal(d.lists.ps[0]['Номера посетителя'], undefined);
  } finally { w.tg.restore(); }
});
test('таблица не отвечает — заявка всё равно принята', async () => {
  const tg = mockTelegram(); const f = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url) === 'https://sheet.test/x') throw new Error('down'); return f(url, init); };
  try {
    const d = await (await order(W, makeEnv({ SHEET_URL: 'https://sheet.test/x' }), { code: 'clientcode0010' })).json();
    assert.equal(d.ok, true);
  } finally { tg.restore(); }
});
test('регистрация без заказа: клиент в базе, чужое не переписывается, админ получает только адрес', async () => {
  const w = wire();
  const env = { ...w.env, ADMIN_PHONE: '+998 90 000 00 09', ADMIN_URL: 'https://admin.test/#sayt' };
  const reg = (extra) => W.fetch(post('/register', { name: 'Тест', phone: '900000003', console: 'PS4', tg: 'first_name', lang: 'ru', vid: 'vidreg001', ...extra }, hdr), env, ctx).then((r) => r.json());
  try {
    assert.deepEqual(await reg(), { ok: true });
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(await reg({ name: 'Чужой', tg: 'other_name', console: 'PS5' }), { ok: true }, 'ничего из базы назад не отдаём');
    await new Promise((r) => setTimeout(r, 50));
    let c = w.rows('Клиенты');
    assert.equal(c.length, 1); assert.equal(c[0]['Имя'], 'Тест'); assert.equal(c[0]['Telegram'], '@first_name'); assert.equal(c[0]['PlayStation'], 'PS4'); assert.equal(c[0]['Заявок'], 0);
    assert.deepEqual(await reg({ phone: '+998900000009' }), { ok: true, admin: 'https://admin.test/#sayt' });
    assert.equal(w.rows('Клиенты').length, 1, 'админа в клиенты не пишем');
    const bad = await W.fetch(post('/register', { name: 'Тест', phone: '900000004', console: 'PS4' }, { Origin: 'https://evil.test' }), env, ctx);
    assert.equal(bad.status, 403);
    const d = await (await W.fetch(new Request('https://w.test/clients', { method: 'POST', headers: { 'X-Clients-Key': 'k-test' } }), env, ctx)).json();
    assert.equal(Array.isArray(d.orders), true); assert.equal(d.stats.today.orders, 0); assert.equal(d.visits.today.visits, 0);
  } finally { w.tg.restore(); }
});
