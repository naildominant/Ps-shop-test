// 18.12 Prime: заявка без консоли уходит в группу Prime; группу запоминает бот, когда Наиль добавляет его в группу со словом Prime.
import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, makeEnv, mockTelegram, post, ctx, ORDER, OWNER } from './helpers.mjs';
const W = await loadWorker();
const hdr = { Origin: 'https://psshop.uz' };
const GROUP = -1001234567890;
const PRIME = (extra = {}) => ({ name: 'Тест', contact: '@test_user', items: [{ id: 'prime:ps5-slim', title: 'PRIME · PS5 Slim', option: 'от $1080', price: 0 }], total: 0, usd: 1080, lang: 'ru', code: 'primecode1234', ...extra });
const bot = async (env, update) => { await env.STORE.put('orderbot:secret', 's3cret'); return W.fetch(post('/orderbot', update, { 'X-Telegram-Bot-Api-Secret-Token': 's3cret' }), env, ctx); };

test('Prime без группы: без консоли принимается, уходит Наилю, без uzs и без «Консоль»', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const d = await (await W.fetch(post('/order', PRIME(), hdr), env, ctx)).json();
    assert.equal(d.ok, true);
    const m = tg.sent(OWNER)[0].body;
    assert.match(m.text, /Prime/); assert.match(m.text, /от \$1080/);
    assert.equal(/uzs|Консоль/.test(m.text), false);
    assert.equal(JSON.stringify(m.reply_markup).includes(':disc'), false);
  } finally { tg.restore(); }
});
test('игры без консоли по-прежнему отклоняются', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try { const r = await W.fetch(post('/order', ORDER({ console: '' }), hdr), env, ctx); assert.equal(r.status, 400); } finally { tg.restore(); }
});
test('Наиль добавил бота в группу Prime: группа запомнена, заявки Prime идут туда, игры Наилю', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    await bot(env, { message: { message_id: 1, chat: { id: GROUP, type: 'supergroup', title: 'PS Shop Prime работа' }, from: { id: OWNER }, new_chat_members: [{ id: 9, is_bot: true }] } });
    assert.equal(await env.STORE.get('prime:chat'), String(GROUP));
    await W.fetch(post('/order', PRIME(), hdr), env, ctx);
    await W.fetch(post('/order', ORDER(), hdr), env, ctx);
    assert.equal(tg.sent(GROUP).filter((c) => /Новая заявка Prime/.test(c.body.text)).length, 1);
    assert.equal(tg.sent(OWNER).filter((c) => /Новая заявка с сайта/.test(c.body.text)).length, 1);
    assert.equal(tg.sent(OWNER).filter((c) => /Новая заявка Prime/.test(c.body.text)).length, 0);
    // кнопку статуса в группе жмёт сотрудник Prime
    const n = Number((await env.STORE.get('order:seq')));
    const prev = n - 1; // первая заявка — Prime
    await bot(env, { callback_query: { id: 'q', data: `ord:${prev}:buy`, from: { id: 777 }, message: { message_id: 5, chat: { id: GROUP } } } });
    assert.equal(JSON.parse(await env.STORE.get(`order:${prev}`)).status, 'buy');
    const ed = tg.calls.find((c) => c.method === 'editMessageText');
    assert.equal(String(ed.body.chat_id), String(GROUP));
    // заявку игр из группы трогать нельзя
    await bot(env, { callback_query: { id: 'q2', data: `ord:${n}:buy`, from: { id: 777 }, message: { message_id: 6, chat: { id: GROUP } } } });
    assert.equal(JSON.parse(await env.STORE.get(`order:${n}`)).status, undefined);
  } finally { tg.restore(); }
});
test('чужой человек или группа без Prime не перехватывают заявки', async () => {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    await bot(env, { message: { message_id: 1, chat: { id: GROUP, type: 'group', title: 'Prime' }, from: { id: 555 }, new_chat_members: [{ id: 9, is_bot: true }] } });
    await bot(env, { message: { message_id: 2, chat: { id: -5, type: 'group', title: 'Друзья' }, from: { id: OWNER }, new_chat_members: [{ id: 9, is_bot: true }] } });
    assert.equal(await env.STORE.get('prime:chat'), null);
    await bot(env, { message: { message_id: 3, chat: { id: -5, type: 'group', title: 'Друзья' }, from: { id: OWNER }, text: '/prime' } });
    assert.equal(await env.STORE.get('prime:chat'), '-5');
  } finally { tg.restore(); }
});

// 18.12: заявка №1132 (Prime) — клиент открыл бота по ссылке с сайта, кнопка «Написать менеджеру» вела Наилю. Должна вести на @para_dise08.
for (const [prime, mgr] of [[true, 'https://t.me/para_dise08'], [false, 'https://t.me/Gaynullin_Nail']]) test(`/start с кодом: кнопка менеджера ${prime ? 'Prime → Руслан' : 'игры → Наиль'}`, async () => {
  const h = await import('./helpers.mjs');
  const tg = h.mockTelegram(); const env = h.makeEnv();
  try {
    await env.STORE.put('orderbot:secret', 'sec');
    const rec = prime
      ? { lang: 'ru', prime: 1, usd: 1030, total: 0, items: [{ id: 'prime:ps5-slim-digital', title: 'PRIME · PS5 Slim Digital', option: 'от $1030', price: 0 }], name: 'Тест', row: [] }
      : { lang: 'ru', total: 500000, console: 'PS5', items: [{ id: 'g1', title: 'Игра Один', option: 'PS5', price: 500000 }], name: 'Тест', row: [] };
    await env.STORE.put('ordc:code1132abcd', '32'); await env.STORE.put('order:32', JSON.stringify(rec));
    const W2 = await h.loadWorker();
    await W2.fetch(h.post('/orderbot', { message: { chat: { id: h.BUYER, type: 'private' }, from: { id: h.BUYER, language_code: 'ru' }, text: '/start code1132abcd' } }, { 'X-Telegram-Bot-Api-Secret-Token': 'sec' }), env, h.ctx);
    const m = tg.sent(h.BUYER).find((x) => /Заявка №1132 принята/.test(x.body.text));
    assert.ok(m, 'нет подтверждения клиенту');
    const url = m.body.reply_markup.inline_keyboard[0][0].url;
    assert.ok(url.startsWith(mgr + '?text='), url);
    assert.ok(decodeURIComponent(url).includes('Заявка №1132'));
  } finally { tg.restore(); }
});
