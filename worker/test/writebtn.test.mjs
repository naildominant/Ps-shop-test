import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, makeEnv, mockTelegram, post, ctx, ORDER, OWNER } from './helpers.mjs';
const W = await loadWorker();
const hdr = { Origin: 'https://psshop.uz' };
async function send(contact) {
  const tg = mockTelegram(); const env = makeEnv();
  try {
    const d = await (await W.fetch(post('/order', ORDER({ contact }), hdr), env, ctx)).json();
    assert.equal(d.ok, true);
    return tg.sent(OWNER)[0].body.reply_markup.inline_keyboard;
  } finally { tg.restore(); }
}
const stat = (kb) => kb.at(-2).concat(kb.at(-1)).map((b) => b.callback_data);
for (const [contact, url] of [
  ['@someone_x', 'https://t.me/someone_x'],
  ['someone_x', 'https://t.me/someone_x'],
  ['+998 90 123-45-67', 'https://t.me/+998901234567'],
  ['90 123 45 67', 'https://t.me/+998901234567'],
  ['998901234567', 'https://t.me/+998901234567'],
]) test(`кнопка «Написать клиенту» для ${contact}`, async () => {
  const kb = await send(contact);
  assert.equal(kb.length, 3);
  assert.deepEqual(kb[0], [{ text: '✍️ Написать клиенту', url }]);
  assert.equal(stat(kb).length, 4);
});
test('нет ссылки: кнопки нет, статусы на месте', async () => {
  const kb = await send('как-нибудь потом');
  assert.equal(kb.length, 2); assert.equal(JSON.stringify(kb).includes('Написать'), false);
});
