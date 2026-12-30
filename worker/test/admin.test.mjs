import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, mockTelegram, post, OWNER } from './helpers.mjs';
import { Auth } from '../auth.js';

// Все данные выдуманные.
async function setup() {
  const W = await loadWorker(); const db = new Map();
  const mem = { get: async (k) => structuredClone(db.get(k)), put: async (k, v) => { db.set(k, structuredClone(v)); }, delete: async (k) => { db.delete(k); }, list: async () => new Map() };
  const env = makeEnv({ ALLOWED: 'https://psshop.uz', SHEET_URL: '' });
  const obj = new Auth({ storage: mem }, env);
  env.AUTH = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }) };
  mockTelegram();
  const call = async (op, body) => { const r = await W.fetch(post(`/auth/${op}`, body, { Origin: 'https://psshop.uz' }), env, { waitUntil() {} }); return { status: r.status, ...(await r.json()) }; };
  const owner = async () => {
    const a = { id: 'own', name: 'Тест', phone: '+998900000009', email: '', tg: '', console: '', pass: null, keys: [], tgId: String(OWNER), verified: true, gen: 1 };
    await mem.put('a:own', a);
    return obj.session(a, 'tg', { owner: env.CHAT_ID });
  };
  await env.STORE.put('order:20', JSON.stringify({ row: [Date.now(), 'ТЕСТ', '+998900000001', 'PS5', 'Игра (PS5) — 100 000 uzs', 100000], name: 'ТЕСТ', contact: '+998900000001', console: 'PS5', total: 100000, items: [{ title: 'Игра', option: 'PS5', price: 100000 }], html: 'x' }));
  return { W, env, call, owner };
}

test('действия админки закрыты без входа владельца', async () => {
  const { call } = await setup();
  for (const op of ['admStatus', 'admPay', 'admPause']) assert.equal((await call(op, { n: 20, st: 'buy', on: true })).status, 401);
  const user = await call('register', { name: 'ТЕСТ', phone: '+998900000002', password: 'test-only-1', console: 'PS4', consent: true });
  assert.equal((await call('admStatus', { token: user.token, n: 20, st: 'buy' })).status, 401);
});

test('смена статуса пишет историю, отмена только с причиной', async () => {
  const { env, call, owner } = await setup(); const token = await owner();
  assert.equal((await call('admStatus', { token, n: 20, st: 'no' })).error, 'no_reason');
  assert.equal((await call('admStatus', { token, n: 20, st: 'disc' })).error, 'bad_sum');
  assert.equal((await call('admStatus', { token, n: 999, st: 'buy' })).error, 'no_order');
  const buy = await call('admStatus', { token, n: 20, st: 'buy' });
  assert.equal(buy.order.st, 'buy'); assert.equal(buy.order.paid, 100000); assert.equal(buy.order.log[0].by, 'админка');
  const no = await call('admStatus', { token, n: 20, st: 'no', reason: 'передумал' });
  assert.equal(no.order.log.length, 2); assert.equal(no.order.log[1].from, 'buy'); assert.equal(no.order.log[1].reason, 'передумал');
  const pay = await call('admPay', { token, n: 20, pay: 'Click' });
  assert.equal(pay.order.pay, 'Click');
  assert.equal(JSON.parse(await env.STORE.get('order:20')).status, 'no');
});

test('пауза приёма видна сайту', async () => {
  const { W, env, call, owner } = await setup(); const token = await owner();
  const state = async () => (await (await W.fetch(new Request('https://w.example/status'), env, {})).json()).paused;
  assert.equal(await state(), false);
  await call('admPause', { token, on: true }); assert.equal(await state(), true);
  await call('admPause', { token, on: false }); assert.equal(await state(), false);
});
