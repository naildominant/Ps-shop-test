// Модерация сообщества (№231): node worker/test/moderation.test.mjs. Telegram — заглушка.
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, post, ctx, OWNER } from './helpers.mjs';
const CH = -1002339699914, CHAT = -1002416470846, PRIME = -1003909451872, ADMIN = 3000003;
const worker = await loadWorker();
let calls = [];
globalThis.fetch = async (url, init) => {
  assert.ok(String(url).startsWith('https://api.telegram.org/'), 'внешний запрос');
  const method = String(url).split('/').pop(), body = JSON.parse(init.body); calls.push({ method, body });
  let result = { message_id: 900 };
  if (method === 'getChatAdministrators') result = [{ user: { id: ADMIN }, can_restrict_members: true }, { user: { id: OWNER }, status: 'creator' }, { user: { id: 3000004 } }];
  if (method === 'getChat') result = { type: /news|kanal/.test(body.chat_id) ? 'channel' : '' };
  return new Response(JSON.stringify({ ok: true, result }));
};
const env = makeEnv({ TGPOST_SECRET: 's', TGPOST_OWNER: String(OWNER) });
await env.STORE.put('tgpost:token', '1:t'); await env.STORE.put('mod:auto', 'on');
const send = async (u) => { calls = []; const r = await worker.fetch(post('/tgpost', u, { 'X-Telegram-Bot-Api-Secret-Token': 's' }), env, ctx); assert.equal(r.status, 200); return calls; };
let n = 10;
const msg = (from, text, extra = {}) => ({ message: { message_id: ++n, chat: { id: CHAT, type: 'supergroup' }, from: { id: from, first_name: 'U' + from }, date: 1, text, ...extra } });
const link = (text, url) => ({ entities: [{ type: 'url', offset: text.indexOf(url), length: url.length }] });
const bans = (c) => c.filter((x) => x.method === 'banChatMember');
const sentTo = (c) => c.filter((x) => x.method === 'sendMessage').map((x) => x.body.chat_id);
const silent = (c) => c.filter((x) => x.method === 'sendMessage' && String(x.body.chat_id) !== String(OWNER)).length === 0;

const reply = (from, target, extra = {}) => msg(from, 'Бан', { reply_to_message: { message_id: 5, chat: { id: CHAT }, from: { id: target, first_name: 'T' }, text: 'привет' }, ...extra });
// обычное — не трогаем
const ok = ['Сколько стоит FC 26?', 'Ужасный магазин, обманули, не берите', 'Дорого, в другом месте 200 000', 'Можно подработать скидку?', 'Мне 18+ лет, что посоветуете из хорроров?',
  'В игре Red Dead есть казино и покер?', 'Интимная сцена в Baldurs Gate вырезана?', 'Напишите в лс пожалуйста', 'Можно писать в личку?', 'Есть ли подписка PS Plus?', 'Заработал трофей платину за день'];
for (const t of ok) { const c = await send(msg(555, t)); assert.equal(bans(c).length, 0, 'забанил: ' + t); if (!/казино/.test(t)) assert.equal(sentTo(c).length, 0, 'спросил: ' + t); else assert.ok(silent(c)); }
for (const url of ['psshop.uz', 'https://t.me/psshopgo/900', 't.me/psshopprime', 'https://store.playstation.com/ru-ua/product/1']) {
  const c = await send(msg(555, 'вот ' + url, link('вот ' + url, url))); assert.equal(c.filter((x) => x.method === 'sendMessage').length, 0, url);
}
// явный спам — бан в трёх местах с отзывом, в чат ни слова
for (const [t, url] of [['Заходите https://t.me/+AbCdEf', 'https://t.me/+AbCdEf'], ['1xbet промокод, фриспины тут bit.ly/x1', 'bit.ly/x1'], ['Заработок от 100$ в день, пиши в лс', null], ['заработок от 100$ писать в личку', null], ['Горячие девушки 18+ фото t.me/newsgirls', 't.me/newsgirls'], ['Подписывайтесь на наш канал t.me/best_news', 't.me/best_news'], ['Кaзинo онлайн, пишите в лс', null]]) {
  await env.STORE.delete('mod:rate'); const uid = 600 + n;
  const c = await send(msg(uid, t, url ? link(t, url) : {}));
  assert.deepEqual(bans(c).map((x) => x.body.chat_id), [CH, CHAT, PRIME], t); assert.ok(bans(c).every((x) => x.body.revoke_messages)); assert.ok(silent(c), t);
}
// спорное тоже банит сам и докладывает с кнопкой «Разбанить»
await env.STORE.delete('mod:rate');
let c = await send(msg(699, 'смотрите cheap-games.shop', link('смотрите cheap-games.shop', 'cheap-games.shop')));
assert.equal(bans(c).length, 3); assert.ok(silent(c)); assert.ok(c.find((x) => x.method === 'sendMessage').body.reply_markup.inline_keyboard[0][0].callback_data.startsWith('mu:699'));
// только слова без ссылки — вопрос, не бан
c = await send(msg(698, 'Есть ли казино в этой игре?')); assert.equal(bans(c).length, 0); assert.ok(sentTo(c).includes(String(OWNER)));
// клиенту — вопрос с кнопками
await env.STORE.put('mod:clients', '[700]');
c = await send(msg(700, 'смотрите cheap-games.shop', link('смотрите cheap-games.shop', 'cheap-games.shop')));
assert.equal(bans(c).length, 0); const q = calls.find((x) => x.method === 'sendMessage'); assert.ok(q.body.reply_markup.inline_keyboard[0][0].callback_data.startsWith('mb:'));
// чужой не нажмёт, Наиль нажмёт
const cb = (from, data) => ({ callback_query: { id: '1', from: { id: from }, data, message: { message_id: 1, chat: { id: from, type: 'private' } } } });
assert.equal(bans(await send(cb(700, q.body.reply_markup.inline_keyboard[0][0].callback_data))).length, 0);
assert.equal(bans(await send(cb(OWNER, q.body.reply_markup.inline_keyboard[0][0].callback_data))).length, 3);
assert.equal((await send(cb(OWNER, 'mu:700:0'))).filter((x) => x.method === 'unbanChatMember').length, 3);
assert.equal(bans(await send(msg(700, 'Заработок 100$ в день без вложений t.me/+zz', link('Заработок 100$ в день без вложений t.me/+zz', 't.me/+zz')))).length, 0, 'разбаненного не трогаем');
// новость из канала и просто @канал — тоже бан
await env.STORE.delete('mod:rate');
for (const m of [msg(710, 'Новости GTA VI\n@best_news', { entities: [{ type: 'mention', offset: 17, length: 10 }] }), msg(711, 'Новость, Подписаться t.me/+Qq', { ...link('Новость, Подписаться t.me/+Qq', 't.me/+Qq'), forward_origin: { chat: { id: -100777 } } })]) { c = await send(m); assert.equal(bans(c).length, 3); assert.ok(sentTo(c).includes(String(OWNER))); }
assert.equal(bans(await send(msg(712, 't.me/best_news', link('t.me/best_news', 't.me/best_news')))).length, 3);
assert.equal(bans(await send(reply(3000004, 913))).length, 0, 'админ без права банить');
// своих не банить ни самому, ни по команде
const spam = 'Казино, пиши в лс';
for (const m of [msg(OWNER, spam), msg(ADMIN, spam), msg(801, spam, { from: { id: 801, username: 'para_dise08' } }), msg(136817688, spam, { sender_chat: { id: CH, title: 'PS SHOP' } }), msg(777000, spam, { is_automatic_forward: true, sender_chat: { id: CH } })]) assert.equal(bans(await send(m)).length, 0, JSON.stringify(m.message.from));
assert.equal(bans(await send(reply(OWNER, ADMIN))).length, 0);
assert.equal(bans(await send(reply(555, 901))).length, 0, 'не админ');
assert.equal(bans(await send(reply(OWNER, 902))).length, 3);
assert.equal(bans(await send(reply(ADMIN, 903))).length, 3);
assert.equal(bans(await send(reply(1087968824, 904, { sender_chat: { id: CHAT, title: 'ЧАТ' } }))).length, 3, 'анонимный админ');
assert.equal(bans(await send(reply(136817688, 905, { sender_chat: { id: -100555, title: 'чужой' } }))).length, 0, 'чужой канал не админ');
// клиент из переписки — только спросить
await env.STORE.put('mod:clients', '[906]');
c = await send(msg(906, spam)); assert.equal(bans(c).length, 0); assert.ok(sentTo(c).includes(String(OWNER)));
// предел: после 5 автобанов за час — стоп и вопрос
await env.STORE.delete('mod:rate'); let total = 0;
for (let i = 0; i < 7; i++) total += bans(await send(msg(1000 + i, spam))).length;
assert.equal(total, 15); assert.equal(await env.STORE.get('mod:auto'), 'off');
// Наиль пишет в чате обычное — боту это не задача
assert.equal((await send(msg(OWNER, 'сделай пост про FC 26'))).filter((x) => x.method === 'sendMessage').length, 0);
// посторонняя группа — тишина
assert.equal((await send({ message: { message_id: 1, chat: { id: -100999, type: 'supergroup' }, from: { id: 5 }, text: spam } })).length, 0);
console.log('модерация: всё прошло');
