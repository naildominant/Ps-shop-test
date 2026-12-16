// №63 (16.12): список игр, отправленный как форматированный список, приходит в rich_message без text.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { loadWorker, makeEnv, mockTelegram, post, OWNER } from './helpers.mjs';
const W = await loadWorker();
const CH = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'chindex.json'), 'utf8');
const GAMES = [' (ФИФА 2026)', 'Mortal Kombat', 'Гонки на двоих', 'GTA 6', 'Harry Potter', 'Spider-Man', 'Fortnite', 'UFC 6', ' (ФИФА 2022)'];
const WANT = 'ФИФА 26\nMortal Kombat\nГонки на двоих\nGTA 6\nHarry Potter\nSpider-Man\nFortnite\nUFC 6\nФИФА 22';
async function send(msg) {
  const tgm = mockTelegram(); let asked = '';
  try {
    const env = makeEnv({ TGPOST_OWNER: String(OWNER), TGPOST_SECRET: 's' });
    for (const [k, v] of [['tgpost:chindex', CH], ['tgpost:supindex', '[]'], ['tgpost:find', '1'], ['tgpost:wh1', '1']]) await env.STORE.put(k, v);
    env.AI = { run: async (_, o) => { const s = (o.messages[0].content.match(/Текст: «([^»]*)»/) || [])[1]; if (s) asked = s; return { response: s ? '[{"said":"GTA 6","official":"Grand Theft Auto VI"}]' : '[0]' }; } };
    const jobs = [];
    const r = await W.fetch(post('/tgpost', { update_id: 1, message: { message_id: 5, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, ...msg } }, { 'X-Telegram-Bot-Api-Secret-Token': 's' }), env, { waitUntil: (p) => jobs.push(p) });
    await Promise.all(jobs);
    return { status: r.status, asked, texts: tgm.calls.map((c) => c.body.text || c.method) };
  } finally { tgm.restore(); }
}
test('форматированный список из 9 игр понят целиком', async () => {
  const items = GAMES.map((g, i) => ({ label: `${i + 1}.`, value: i + 1, type: '1', blocks: [{ type: 'paragraph', text: i % 2 ? g : [{ type: 'bold', text: g }] }] }));
  const r = await send({ rich_message: { blocks: [{ type: 'list', items }] } });
  assert.equal(r.asked, WANT, JSON.stringify(r)); assert.equal(r.texts.some((t) => /Напишите задачу текстом/.test(t)), false);
});
test('обычный нумерованный текст понят так же', async () => {
  assert.equal((await send({ text: GAMES.map((g, i) => `${i + 1}. ${g}`).join('\n') })).asked, WANT);
});
test('номер в названии не теряется', async () => {
  assert.equal((await send({ text: '7 Days to Die, GTA 5' })).asked, '7 Days to Die, GTA 5');
});
