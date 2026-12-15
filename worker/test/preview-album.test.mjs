// Превью поста в бот Постика: 9 картинок уходят альбомом по порядку, одна картинка — как раньше (Наиль 15.12).
import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, makeEnv, OWNER, ctx } from './helpers.mjs';
const W = await loadWorker();
async function preview(n, { html = '<b>Тест</b>' } = {}) {
  const calls = []; const real = globalThis.fetch; let id = 700;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.github.com/')) return new Response(JSON.stringify({ permissions: { push: true }, full_name: 'x' }));
    if (!u.startsWith('https://api.telegram.org/')) throw new Error('внешний запрос в тесте: ' + u);
    const method = u.split('/').pop();
    const body = init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : JSON.parse(init.body);
    calls.push({ method, body });
    if (method === 'sendMediaGroup') return new Response(JSON.stringify({ ok: true, result: JSON.parse(body.media).map(() => ({ message_id: ++id })) }));
    return new Response(JSON.stringify({ ok: true, result: { message_id: ++id } }));
  };
  try {
    const f = new FormData(); f.append('post', '2026-12-15-test'); f.append('html', html);
    for (let i = 1; i <= n; i++) f.append(i === 1 ? 'image' : `image${i}`, new Blob([`картинка ${i}`], { type: 'image/jpeg' }), `image${i}.jpg`);
    const env = makeEnv({ TGPOST_OWNER: String(OWNER), TGPOST_SECRET: 'test' }); await env.STORE.put('tgpost:gh', 'test-gh');
    const r = await W.fetch(new Request('https://psshop.psshop.workers.dev/tgpost/preview', { method: 'POST', headers: { Authorization: 'Bearer test-gh' }, body: f }), env, ctx);
    return { status: r.status, d: await r.json(), calls };
  } finally { globalThis.fetch = real; }
}
test('9 картинок: один альбом по порядку, подпись на первой, кнопки ответом', async () => {
  const { d, calls } = await preview(9);
  assert.equal(d.ok, true); assert.equal(d.photos, 9);
  const g = calls.filter((c) => c.method === 'sendMediaGroup'); assert.equal(g.length, 1);
  const media = JSON.parse(g[0].body.media); assert.equal(media.length, 9);
  assert.equal(media[0].caption, '<b>Тест</b>'); assert.equal(media.slice(1).some((x) => x.caption), false);
  for (let i = 0; i < 9; i++) assert.equal(await g[0].body[media[i].media.replace('attach://', '')].text(), `картинка ${i + 1}`);
  assert.equal(calls.some((c) => c.method === 'sendPhoto'), false);
  const btn = calls.at(-1); assert.equal(btn.method, 'sendMessage'); assert.equal(btn.body.reply_to_message_id, 701); assert.ok(btn.body.reply_markup);
});
test('1 картинка: как раньше, sendPhoto', async () => {
  const { d, calls } = await preview(1);
  assert.equal(d.photos, 1); assert.equal(calls.filter((c) => c.method === 'sendPhoto').length, 1); assert.equal(calls.some((c) => c.method === 'sendMediaGroup'), false);
});
test('длинный текст: альбом без подписи и текст отдельно', async () => {
  const { d, calls } = await preview(3, { html: 'я'.repeat(1500) });
  assert.equal(d.photos, 3); assert.equal(JSON.parse(calls.find((c) => c.method === 'sendMediaGroup').body.media)[0].caption, undefined);
  assert.ok(calls.some((c) => c.method === 'sendMessage' && c.body.text.length === 1500));
});
test('без картинок: только текст', async () => {
  const { d, calls } = await preview(0); assert.equal(d.photos, 0); assert.equal(calls.every((c) => c.method === 'sendMessage'), true);
});
