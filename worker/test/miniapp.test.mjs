import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, makeEnv, signInit, mockTelegram, post, get, ctx, ORDER, OWNER, BUYER, FAKE_TOKEN } from './helpers.mjs';
import { execFileSync } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const W = await loadWorker();
const user = (id, extra = {}) => ({ id, first_name: 'Имя', username: 'someone_x', language_code: 'ru', ...extra });
const fx = async (req, env) => W.fetch(req, env, ctx);
const j = async (r) => r.json();
const hdr = { Origin: 'https://psshop.uz' };

test('HTML в worker.js совпадает с исходником', () => { execFileSync('node', [path.join(here, '..', 'build-orderapp.mjs'), '--check']); });

/* ---------- подпись ---------- */
test('заказ из Telegram: верная подпись связывает покупателя и шлёт подтверждение', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const r = await fx(post('/order', ORDER({ initData: signInit(user(BUYER)) }), hdr), env);
    const d = await j(r); assert.equal(d.ok, true); assert.equal(d.linked, true);
    assert.equal(tg.sent(BUYER).length, 1); assert.match(tg.sent(BUYER)[0].body.text, /принята/);
    const rec = JSON.parse(env.STORE.m.get(`order:${d.n}`)); assert.equal(rec.client, BUYER); assert.equal(rec.clientName, '@someone_x');
    assert.ok(tg.calls.some((c) => c.method === 'editMessageText'), 'сообщение Наилю обновлено');
    assert.equal(tg.sent(OWNER).length, 1);
    assert.equal(JSON.stringify(rec).includes('hash='), false, 'initData не сохраняется');
  } finally { tg.restore(); }
});
for (const [name, mk] of [
  ['подделанная подпись', () => signInit(user(BUYER)).replace(/hash=[0-9a-f]{4}/, 'hash=0000')],
  ['подпись чужим токеном', () => signInit(user(BUYER), { token: '999:other' })],
  ['просроченная (больше суток)', () => signInit(user(BUYER), { authDate: Math.floor(Date.now() / 1000) - 86400 - 60 })],
  ['подменён пользователь', () => signInit(user(BUYER)).replace('2000002', '2000003')],
  ['мусор', () => 'garbage'],
]) test(`заказ с плохой подписью (${name}): заказ принят старым путём, связи нет`, async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const d = await j(await fx(post('/order', ORDER({ initData: mk() }), hdr), env));
    assert.equal(d.ok, true); assert.equal(d.linked, false);
    assert.equal(tg.sent(BUYER).length + tg.sent(3000003).length, 0);
    assert.equal(JSON.parse(env.STORE.m.get(`order:${d.n}`)).client, undefined);
    assert.equal(env.STORE.m.get('ordc:abcdefgh1234'), String(d.n), 'код для старого пути сохранён');
  } finally { tg.restore(); }
});
test('заказ с обычного сайта (без Telegram): как раньше', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const d = await j(await fx(post('/order', ORDER(), hdr), env));
    assert.deepEqual([d.ok, d.linked], [true, false]); assert.equal(tg.calls.length, 1); assert.equal(tg.calls[0].body.chat_id, String(OWNER));
    // старый путь: /start <код>
    const upd = (text, from) => post('/orderbot', { message: { chat: { id: from, type: 'private' }, from: { id: from, language_code: 'uz' }, text } }, { 'X-Telegram-Bot-Api-Secret-Token': 'sec' });
    env.STORE.m.set('orderbot:secret', 'sec');
    await fx(upd('/start abcdefgh1234', BUYER), env);
    assert.equal(tg.sent(BUYER).length, 1);
    assert.equal(JSON.parse(env.STORE.m.get(`order:${d.n}`)).client, BUYER);
  } finally { tg.restore(); }
});
test('покупатель не писал боту (Telegram отказал): linked=false, клиент не записан', async () => {
  const tg = mockTelegram({ failSendTo: [BUYER] }); const env = makeEnv();
  try {
    const d = await j(await fx(post('/order', ORDER({ initData: signInit(user(BUYER)) }), hdr), env));
    assert.equal(d.ok, true); assert.equal(d.linked, false); assert.equal(JSON.parse(env.STORE.m.get(`order:${d.n}`)).client, undefined);
  } finally { tg.restore(); }
});

/* ---------- бот ---------- */
const SEC = { 'X-Telegram-Bot-Api-Secret-Token': 'sec' };
const botMsg = (text, lc = 'ru') => post('/orderbot', { message: { chat: { id: BUYER, type: 'private' }, from: { id: BUYER, language_code: lc }, text } }, SEC);
const rows = (b) => b.reply_markup.inline_keyboard.map((x) => x[0]);
test('/start без кода: картинка, «Каталог» в мини-приложении, конкурс и менеджер; у узбека на узбекском', async () => {
  const tg = mockTelegram(); const env = makeEnv({ NG_START: '2020-01-01T00:00:00Z', NG_DRAW: '2099-01-01T00:00:00Z' }); env.STORE.m.set('orderbot:secret', 'sec');
  try {
    for (const [lc, label, url] of [['ru', '🎮 Каталог', 'https://psshop.uz/ru/catalog/'], ['uz', '🎮 Katalog', 'https://psshop.uz/catalog/']]) {
      tg.calls.length = 0;
      await fx(botMsg('/start', lc), env);
      const c = tg.calls.filter((x) => x.method === 'sendPhoto'); assert.equal(c.length, 1); assert.equal(tg.sent(BUYER).length, 0);
      const b = rows(c[0].body); assert.equal(b[0].text, label); assert.equal(b[0].web_app.url, url);
      assert.equal(b[1].callback_data, 'go:konkurs'); assert.match(b[2].url, /^https:\/\/t\.me\//); assert.ok(!c[0].body.caption.includes('—'));
    }
  } finally { tg.restore(); }
});
test('после колеса кнопки конкурса в приветствии нет', async () => {
  const tg = mockTelegram(); const env = makeEnv({ NG_START: '2020-01-01T00:00:00Z', NG_DRAW: '2020-01-02T00:00:00Z' }); env.STORE.m.set('orderbot:secret', 'sec');
  try {
    await fx(botMsg('/start'), env);
    assert.equal(JSON.stringify(tg.calls).includes('go:konkurs'), false);
  } finally { tg.restore(); }
});
test('картинка не отправилась: клиент получает то же меню текстом', async () => {
  const tg = mockTelegram(); const env = makeEnv(); env.STORE.m.set('orderbot:secret', 'sec');
  const inner = globalThis.fetch;
  globalThis.fetch = async (u, o) => (String(u).endsWith('/sendPhoto') ? new Response(JSON.stringify({ ok: false })) : inner(u, o));
  try {
    await fx(botMsg('/start'), env);
    const m = tg.sent(BUYER); assert.equal(m.length, 1); assert.equal(rows(m[0].body)[0].text, '🎮 Каталог'); assert.ok(!/[<>]/.test(m[0].body.text));
  } finally { tg.restore(); }
});
test('кнопка меню «Каталог» ставится всем один раз', async () => {
  const tg = mockTelegram(); const env = makeEnv(); env.STORE.m.set('orderbot:secret', 'sec');
  try {
    await fx(botMsg('/start'), env); await fx(botMsg('привет'), env);
    const c = tg.calls.filter((x) => x.method === 'setChatMenuButton'); assert.equal(c.length, 1);
    assert.equal(c[0].body.chat_id, undefined); assert.equal(c[0].body.menu_button.text, 'Каталог'); assert.equal(c[0].body.menu_button.web_app.url, 'https://psshop.uz/catalog/');
  } finally { tg.restore(); }
});
test('/start у Наиля: кнопка «Заявки» на /orderapp; со старым кодом всё по-старому', async () => {
  const tg = mockTelegram(); const env = makeEnv(); env.STORE.m.set('orderbot:secret', 'sec');
  try {
    await fx(post('/orderbot', { message: { chat: { id: OWNER, type: 'private' }, from: { id: OWNER }, text: '/start' } }, { 'X-Telegram-Bot-Api-Secret-Token': 'sec' }), env);
    assert.equal(tg.sent(OWNER)[0].body.reply_markup.inline_keyboard[0][0].web_app.url, 'https://psshop.psshop.workers.dev/orderapp');
  } finally { tg.restore(); }
});
test('кнопки заявки в чате бота и скидка суммой работают как раньше', async () => {
  const tg = mockTelegram(); const env = makeEnv(); env.STORE.m.set('orderbot:secret', 'sec');
  try {
    const d = await j(await fx(post('/order', ORDER({ initData: signInit(user(BUYER)) }), hdr), env));
    const cb = (data, from = OWNER) => fx(post('/orderbot', { callback_query: { id: 'q', from: { id: from }, data, message: { message_id: 1, chat: { id: from } } } }, { 'X-Telegram-Bot-Api-Secret-Token': 'sec' }), env);
    assert.equal((await j(await cb(`ord:${d.n}:buy`, 777))).text, 'Нет доступа');
    await cb(`ord:${d.n}:buy`); assert.equal(JSON.parse(env.STORE.m.get(`order:${d.n}`)).status, 'buy');
    assert.ok(tg.sent(BUYER).some((c) => /Спасибо за покупку/.test(c.body.text)));
    await cb(`ord:${d.n}:disc`); assert.equal(env.STORE.m.get('orderbot:await'), String(d.n));
    await fx(post('/orderbot', { message: { chat: { id: OWNER, type: 'private' }, from: { id: OWNER }, text: '950к' } }, { 'X-Telegram-Bot-Api-Secret-Token': 'sec' }), env);
    const rec = JSON.parse(env.STORE.m.get(`order:${d.n}`)); assert.equal(rec.status, 'disc'); assert.equal(rec.row[11], 950000);
  } finally { tg.restore(); }
});

/* ---------- /orderapp ---------- */
const api = (env, body) => fx(post('/orderapp/api', body), env);
test('/orderapp/api: чужие получают 403 без данных', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    await fx(post('/order', ORDER(), hdr), env);
    const cases = [{}, { op: 'list' }, { op: 'list', initData: 'x' }, { op: 'list', initData: signInit(user(BUYER)) }, // чужой, подпись верна
      { op: 'list', initData: signInit(user(OWNER), { token: '1:x' }) }, { op: 'list', initData: signInit(user(OWNER), { authDate: 1000 }) },
      { op: 'list', initData: signInit(user(OWNER)).replace(/hash=[0-9a-f]{3}/, 'hash=000') }];
    for (const c of cases) { const r = await api(env, c); assert.equal(r.status, 403); assert.equal(await r.text(), '{"ok":false}'); }
    for (const op of ['status', 'tasks', 'taskAdd']) assert.equal((await api(env, { op, initData: signInit(user(BUYER)) })).status, 403);
    const bad = await fx(new Request('https://x/orderapp/api', { method: 'POST', body: 'not json' }), env); assert.equal(bad.status, 403);
  } finally { tg.restore(); }
});
test('/orderapp отдаёт страницу без данных клиентов, GET api нет', async () => {
  const env = makeEnv(); const r = await fx(get('/orderapp'), env); assert.equal(r.status, 200);
  const t = await r.text(); assert.match(t, /telegram-web-app\.js/); assert.ok(!/@test_user|Тест Тестов/.test(t));
  assert.equal((await fx(get('/orderapp/api'), env)).status, 404);
});
let seedNo = 0; // у каждой заявки свой код: одинаковый код сервер считает повтором
async function seed(env, k = 3) {
  for (let i = 0; i < k; i++) await fx(post('/order', ORDER({ name: `Клиент ${i}<b>`, code: `code${seedNo++}abcdefgh`, items: [{ title: i === 0 ? 'Игра Один' : 'Игра Два', option: 'PS5', price: 100000 }], total: 100000 + i }), hdr), env);
}
test('список: новые сверху, мало чтений KV, новые заявки подхватываются, статус виден сразу', async () => {
  const tg = mockTelegram(); const env = makeEnv(); const owner = signInit(user(OWNER));
  try {
    await seed(env);
    let d = await j(await api(env, { op: 'list', initData: owner }));
    assert.deepEqual(d.orders.map((o) => o.no), [1117, 1116, 1115]); assert.equal(d.orders[0].name, 'Клиент 2<b>');
    env.STORE.gets = 0; await api(env, { op: 'list', initData: owner }); assert.ok(env.STORE.gets <= 3, 'повторное открытие: ' + env.STORE.gets + ' чтений');
    await seed(env, 1); d = await j(await api(env, { op: 'list', initData: owner })); assert.equal(d.orders.length, 4);
    assert.equal(d.orders[0].st, '');
    const s = await j(await api(env, { op: 'status', initData: owner, n: 17, key: 'buy' }));
    assert.equal(s.ok, true); assert.equal(s.order.st, 'buy');
    d = await j(await api(env, { op: 'list', initData: owner })); assert.equal(d.orders.find((o) => o.n === 17).st, 'buy', 'сразу в списке');
  } finally { tg.restore(); }
});
test('статусы: клиенту уходит одно уведомление, двойное нажатие и повтор не шлют второе; скидка суммой; отказ молча', async () => {
  const tg = mockTelegram(); const env = makeEnv(); const owner = signInit(user(OWNER));
  try {
    const o = await j(await fx(post('/order', ORDER({ initData: signInit(user(BUYER)) }), hdr), env));
    tg.calls.length = 0;
    const [a, b] = await Promise.all([api(env, { op: 'status', initData: owner, n: o.n, key: 'buy' }), api(env, { op: 'status', initData: owner, n: o.n, key: 'buy' })]);
    const ra = await j(a), rb = await j(b); assert.equal([ra, rb].filter((x) => x.ok && /Купил/.test(x.text) && !/уже/.test(x.text)).length, 1);
    await api(env, { op: 'status', initData: owner, n: o.n, key: 'buy' });
    assert.equal(tg.sent(BUYER).filter((c) => /Спасибо/.test(c.body.text)).length, 1);
    const sd = await j(await api(env, { op: 'status', initData: owner, n: o.n, key: 'disc', sum: '' })); assert.equal(sd.ok, false);
    const sd2 = await j(await api(env, { op: 'status', initData: owner, n: o.n, key: 'disc', sum: '900к' })); assert.equal(sd2.order.paid, 900000); assert.equal(sd2.order.st, 'disc');
    tg.calls.length = 0;
    await api(env, { op: 'status', initData: owner, n: o.n, key: 'no' }); assert.equal(tg.sent(BUYER).length, 0);
    assert.equal((await api(env, { op: 'status', initData: owner, n: o.n, key: 'hack' })).status, 400);
    assert.equal((await j(await api(env, { op: 'status', initData: owner, n: 9999, key: 'buy' }))).ok, false);
  } finally { tg.restore(); }
});
test('цифры: сегодня / 7 / 30 дней, продажи, топ игр', () => {
  const now = Date.UTC(2026, 11, 8, 10, 0); // 08.12 15:00 по Ташкенту
  const day = 86400000; const e = (n, ago, st, items, total = 100, paid = 0) => ({ n, t: now - ago, st, paid, total, items: items.map((t) => [t, 'PS5', 0]) });
  const list = [e(1, 3600e3, 'buy', ['A'], 500), e(2, 3 * day, 'disc', ['A', 'B'], 600, 450), e(3, 10 * day, 'no', ['B']), e(4, 40 * day, 'buy', ['C'], 999), e(5, 7e3, '', ['A'])];
  return import('./helpers.mjs').then(async (h) => {
    const env = h.makeEnv(); const keys = Object.keys(env.STORE.m);
    // oaStats не экспортируется: проверяем через API с подменой Date
    const realNow = Date.now; Date.now = () => now; const tg = mockTelegram();
    try {
      env.STORE.m.set('order:seq', '19'); env.STORE.m.set('oa:idx', JSON.stringify({ v: 1, ts: now, seq: 19, list }));
      const d = await j(await api(env, { op: 'list', initData: signInit(user(OWNER), { authDate: Math.floor(now / 1000) }) }));
      assert.deepEqual(d.stats.today, { orders: 2, bought: 1, refused: 0, sum: 500 });
      assert.deepEqual(d.stats.d7, { orders: 3, bought: 2, refused: 0, sum: 950 });
      assert.deepEqual(d.stats.d30, { orders: 4, bought: 2, refused: 1, sum: 950 });
      assert.deepEqual(d.stats.top['30'][0], ['A', 3]); assert.equal(d.stats.top.all.find((x) => x[0] === 'C')[1], 1);
    } finally { Date.now = realNow; tg.restore(); }
  });
});

/* ---------- очередь Сайтера ---------- */
const sq = (env, body, key = 'KEY123') => fx(post('/sayterq', body, key === null ? {} : { 'x-sayter-key': key }), env);
test('/sayterq: нет секрета или неверный ключ — 403; поток новые → взято → сделано', async () => {
  const tg = mockTelegram(); const owner = signInit(user(OWNER));
  try {
    assert.equal((await sq(makeEnv(), {})).status, 403, 'нет секрета в окружении');
    const env = makeEnv({ SAYTER_KEY: 'KEY123' });
    assert.equal((await sq(env, {}, 'wrong')).status, 403); assert.equal((await sq(env, {}, null)).status, 403); assert.equal((await sq(env, {}, '')).status, 403);
    assert.equal((await api(env, { op: 'taskAdd', initData: owner, text: '   ' })).status, 200); // пусто: ok:false
    const a = await j(await api(env, { op: 'taskAdd', initData: owner, text: 'Поменять баннер <b>' })); assert.equal(a.tasks[0].id, 1);
    await api(env, { op: 'taskAdd', initData: owner, text: 'Вторая' });
    let q = await j(await sq(env, {})); assert.deepEqual(q.tasks.map((t) => t.id), [1, 2]);
    q = await j(await sq(env, { taken: [1] })); assert.deepEqual(q.tasks.map((t) => t.id), [2]);
    await sq(env, { done: [2] }); // не взята: игнор
    assert.equal(tg.sent(OWNER).length, 0);
    await sq(env, { done: [1] }); await sq(env, { done: [1] });
    assert.equal(tg.sent(OWNER).length, 1, 'Наилю одно «сделано»');
    const l = await j(await api(env, { op: 'tasks', initData: owner })); assert.deepEqual(l.tasks.map((t) => [t.id, t.st]), [[2, 'new'], [1, 'done']]);
  } finally { tg.restore(); }
});

test('повтор той же заявки (тот же код) не создаёт вторую', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const a = await j(await fx(post('/order', ORDER({ code: 'povtor12345678' })), env));
    const b = await j(await fx(post('/order', ORDER({ code: 'povtor12345678' })), env));
    assert.equal(a.ok, true); assert.equal(b.ok, true); assert.equal(b.n, a.n); assert.equal(b.dup, true);
    const c = await j(await fx(post('/order', ORDER({ code: 'drugaya1234567' })), env));
    assert.equal(c.n, a.n + 1, 'другая заявка получает новый номер');
  } finally { tg.restore(); }
});
