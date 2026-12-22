// Пост с кнопкой-ссылкой: в превью кнопка и «Да / Нет», в канале бот ставит кнопку только своему посту (Наиль 20.12, №130).
import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, makeEnv, OWNER, ctx, post } from './helpers.mjs';
const W = await loadWorker();
const HTML = '<tg-emoji emoji-id="1">✨</tg-emoji> <b>Открылся PS SHOP Prime</b> &amp; всё +998 99';
let lastEnv; const URL_ = 'https://t.me/psshopprime';
async function run(fn, { canEdit = true } = {}) {
  const calls = []; const real = globalThis.fetch; let id = 700;
  globalThis.fetch = async (url, init) => {
    const u = String(url); const method = u.split('/').pop();
    if (!u.startsWith('https://api.telegram.org/')) throw new Error('внешний запрос в тесте: ' + u);
    const body = init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(init.body);
    calls.push({ method, body });
    const result = method === 'getCustomEmojiStickers' ? [{ custom_emoji_id: '1' }] : method === 'getChatMember' ? { status: 'administrator', can_edit_messages: canEdit } : { message_id: ++id };
    return new Response(JSON.stringify({ ok: true, result }));
  };
  const env = lastEnv = makeEnv({ TGPOST_OWNER: String(OWNER), TGPOST_SECRET: 'test' }); await env.STORE.put('tgpost:gh', 'test-gh'); await env.STORE.put('tgpost:wh1', '1');
  const preview = async (button) => {
    const f = new FormData(); f.append('post', 'p1'); f.append('html', HTML); f.append('image', new Blob(['x']), 'image.jpg');
    if (button) { f.append('button_text', 'Вступить в группу'); f.append('button_url', URL_); }
    return (await W.fetch(new Request('https://psshop.psshop.workers.dev/tgpost/preview', { method: 'POST', headers: { Authorization: 'Bearer test-gh' }, body: f }), env, ctx)).json();
  };
  const channel = (text, message_id) => W.fetch(post('/tgpost', { channel_post: { message_id, chat: { id: -100, username: 'psshopgo' }, caption: text } }, { 'X-Telegram-Bot-Api-Secret-Token': 'test' }), env, ctx);
  try { await fn({ env, calls, preview, channel }); } finally { globalThis.fetch = real; }
}
const rows = (c) => (typeof c.body.reply_markup === 'string' ? JSON.parse(c.body.reply_markup) : c.body.reply_markup).inline_keyboard;
test('превью: кнопка под постом, под ним только Да / Нет', () => run(async ({ calls, preview }) => {
  const d = await preview(true); assert.equal(d.canEdit, true);
  assert.equal(rows(calls.find((c) => c.method === 'sendPhoto'))[0][0].url, URL_);
  assert.deepEqual(rows(calls.at(-1)).flat().map((b) => b.text), ['✅ Да', '❌ Нет']);
}));
test('без кнопки всё как раньше', () => run(async ({ calls, preview }) => {
  await preview(false);
  assert.equal(calls.find((c) => c.method === 'sendPhoto').body.reply_markup, undefined);
  assert.equal(rows(calls.at(-1))[0][0].text, '✅ Опубликовать'); assert.equal(calls.some((c) => c.method === 'getChatMember'), false);
}));
test('чужой пост канала не считается вышедшим, свой получает кнопку', () => run(async ({ env, calls, preview, channel }) => {
  await preview(true); calls.length = 0;
  await channel('FORZA HORIZON 6 ВЫЙДЕТ НА PS5', 1458);
  assert.equal(calls.some((c) => /editMessage/.test(c.method)), false); assert.ok(await env.STORE.get('tgpost:pending'));
  await channel('✨ Открылся PS SHOP Prime & всё +998 99', 1460);
  const e = calls.find((c) => c.method === 'editMessageReplyMarkup');
  assert.equal(e.body.message_id, 1460); assert.equal(rows(e)[0][0].url, URL_);
  assert.equal(await env.STORE.get('tgpost:pending'), null);
  assert.equal(JSON.parse(await env.STORE.get('tgpost:post:p1')).link, 'https://t.me/psshopgo/1460');
}));
test('нет права редактировать: предупреждение', () => run(async ({ calls, preview }) => {
  const d = await preview(true); assert.equal(d.canEdit, false); assert.match(calls.at(-1).body.text, /Изменять сообщения/);
}, { canEdit: false }));
test('кнопка у вышедшего поста: только с ключом агента, цвет уходит в Telegram', () => run(async ({ env, calls }) => {
  const send = (auth, style) => W.fetch(post('/tgpost/button', { msg: 1459, text: 'Вступить в группу', url: URL_, style }, { Authorization: auth }), env, ctx);
  assert.equal((await send('Bearer чужой'.replace('чужой', 'bad'), 'primary')).status, 403); assert.equal(calls.length, 0);
  await send('Bearer test-gh', 'primary');
  assert.equal(calls.at(-1).method, 'editMessageReplyMarkup'); assert.equal(calls.at(-1).body.message_id, 1459);
  assert.deepEqual(rows(calls.at(-1))[0][0], { text: 'Вступить в группу', url: URL_, style: 'primary' });
  await send('Bearer test-gh', 'pink'); assert.equal(rows(calls.at(-1))[0][0].style, undefined);
}));
test('три кнопки к отложенному посту: запомнили и поставили, когда пост вышел', () => run(async ({ calls, channel }) => {
  const three = [[{ text: 'A', url: 'https://psshop.uz/a', style: 'danger' }], [{ text: 'B', url: 'https://psshop.uz/b', style: 'primary' }], [{ text: 'C', url: 'https://psshop.uz/c', style: 'success' }]];
  const send = async (b) => (await W.fetch(new Request('https://psshop.psshop.workers.dev/tgpost/button', { method: 'POST', headers: { Authorization: 'Bearer test-gh' }, body: JSON.stringify(b) }), { ...lastEnv }, ctx)).json();
  assert.equal((await send({ post: 'ny', html: HTML, rows: three })).ok, true);
  await channel('Чужой пост, совсем другой текст', 50);
  assert.equal(calls.filter((c) => c.method === 'editMessageReplyMarkup').length, 0);
  await channel('✨ Открылся PS SHOP Prime & всё +998 99', 51);
  assert.deepEqual(rows(calls.find((c) => c.method === 'editMessageReplyMarkup')), three);
  assert.equal((await send({ msg: 5, rows: [[{ text: 'x', url: 'http://bad' }]] })).ok, false);
}));
test('показ владельцу (look): пост с тремя кнопками, без «Опубликовать?» и без записи в очередь', () => run(async ({ env, calls }) => {
  const three = [[{ text: 'A', url: 'https://psshop.uz/a', style: 'danger' }], [{ text: 'B', url: 'https://psshop.uz/b', style: 'primary' }], [{ text: 'C', url: 'https://psshop.uz/c', style: 'success' }]];
  const send = async (r) => {
    const f = new FormData(); f.append('post', 'p1'); f.append('html', HTML); f.append('look', '1'); f.append('rows', r); f.append('image', new Blob(['x']), 'image.jpg');
    return (await W.fetch(new Request('https://psshop.psshop.workers.dev/tgpost/preview', { method: 'POST', headers: { Authorization: 'Bearer test-gh' }, body: f }), env, ctx)).json();
  };
  assert.equal((await send('мусор')).ok, false); assert.equal(calls.length, 0);
  const d = await send(JSON.stringify(three)); assert.equal(d.ok, true); assert.equal(d.canEdit, true);
  const p = calls.find((c) => c.method === 'sendPhoto'); assert.equal(String(p.body.chat_id), String(OWNER)); assert.deepEqual(rows(p), three);
  assert.equal(calls.some((c) => c.method === 'sendMessage'), false);
  assert.equal(await env.STORE.get('tgpost:pending'), null); assert.equal(await env.STORE.get('tgpost:btn'), null);
}));
