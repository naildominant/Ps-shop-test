import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, mockTelegram, post, OWNER } from './helpers.mjs';
import { Auth } from '../auth.js';

// Все данные выдуманные.
async function setup() {
  const W = await loadWorker(); const db = new Map();
  const mem = { get: async (k) => structuredClone(db.get(k)), put: async (k, v) => { db.set(k, structuredClone(v)); }, delete: async (k) => { db.delete(k); }, list: async ({ prefix = '' }) => new Map([...db].filter(([k]) => k.startsWith(prefix))) };
  const env = makeEnv({ ALLOWED: 'https://psshop.uz', SHEET_URL: 'https://sheet.test/x' });
  const obj = new Auth({ storage: mem }, env);
  env.AUTH = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }) };
  mockTelegram(); const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => (String(u).startsWith('https://sheet.test') ? new Response(JSON.stringify({ ok: true, lists: { ps: [{ 'Имя': 'ТЕСТ ИГРЫ' }], prime: [{ 'Имя': 'ТЕСТ ПРАЙМ' }] }, visits: { x: 1 } })) : f(u, i));
  const call = async (op, body) => { const r = await W.fetch(post(`/auth/${op}`, body, { Origin: 'https://psshop.uz' }), env, { waitUntil() {} }); return { status: r.status, ...(await r.json()) }; };
  const session = async (id, extra) => { const a = { id, name: 'Тест', phone: `+99890000000${id.length}`, email: '', tg: '', console: '', pass: null, keys: [], tgId: '', verified: true, gen: 1, ...extra }; await mem.put(`a:${id}`, a); await mem.put(`p:${a.phone}`, id); return obj.session(a, 'tg', { owner: env.CHAT_ID }); };
  const owner = await session('o', { tgId: String(OWNER), phone: '+998900000009' });
  const rus = await session('rus', { tgId: '555', phone: '+998900000008' });
  const rec = (prime) => ({ row: [Date.now(), 'ТЕСТ', '+998900000001', '', 'x', 0], name: 'ТЕСТ', contact: '+998900000001', total: 0, items: [{ title: prime ? 'PRIME · PS5' : 'Игра', option: '', price: 0, ...(prime ? { id: 'prime:ps5-slim-disc' } : {}) }], html: 'x', ...(prime ? { prime: 1 } : {}) });
  await env.STORE.put('order:20', JSON.stringify(rec(false))); await env.STORE.put('order:21', JSON.stringify(rec(true))); await env.STORE.put('order:seq', '21');
  return { W, env, call, owner, rus };
}

test('Руслан видит только Prime и ничего чужого не может менять', async () => {
  const { call, owner, rus } = await setup();
  assert.equal((await call('admin', { token: rus })).status, 401); // доступ ещё не выдан
  assert.equal((await call('staffGrant', { token: rus, phone: '+998900000008' })).status, 401);
  assert.equal((await call('staffGrant', { token: owner, phone: '+998901234567' })).error, 'no_account');
  assert.equal((await call('staffGrant', { token: owner, phone: '+998900000008' })).staff.length, 1);
  const d = await call('admin', { token: rus });
  assert.equal(d.role, 'prime'); assert.equal(d.lists.ps.length, 0); assert.equal(d.lists.prime.length, 1);
  assert.deepEqual(d.orders.map((o) => o.n), [21]); assert.equal(d.visits, undefined); assert.equal(d.stats, undefined);
  assert.equal((await call('admStatus', { token: rus, n: 20, st: 'buy', sum: 5 })).status, 401);
  assert.equal((await call('admPay', { token: rus, n: 20, pay: 'Click' })).status, 401);
  assert.equal((await call('admPause', { token: rus, on: true })).status, 401);
  assert.equal((await call('staffList', { token: rus })).status, 401);
  await call('staffRevoke', { token: owner, phone: '+998900000008' });
  assert.equal((await call('admin', { token: rus })).status, 401);
});

test('склад: приход, продажа списывает, отмена возвращает', async () => {
  const { W, env, call, owner } = await setup(); const id = 'prime:ps5-slim-disc';
  assert.equal((await call('prime', { token: 'x'.repeat(30), act: 'get' })).status, 401);
  assert.equal((await call('prime', { token: owner, act: 'stockIn', id, qty: 3 })).prime.items[id].stock, 3);
  await call('admStatus', { token: owner, n: 21, st: 'buy', sum: 500 });
  assert.equal((await call('prime', { token: owner, act: 'get' })).prime.items[id].stock, 2);
  await call('admStatus', { token: owner, n: 21, st: 'buy', sum: 500 });
  assert.equal((await call('prime', { token: owner, act: 'get' })).prime.items[id].stock, 2);
  await call('admStatus', { token: owner, n: 21, st: 'no', reason: 'передумал' });
  assert.equal((await call('prime', { token: owner, act: 'get' })).prime.items[id].stock, 3);
  await call('prime', { token: owner, act: 'price', id, from: 999 });
  await call('prime', { token: owner, act: 'cost', id, cost: 700 });
  const pub = await (await W.fetch(new Request('https://w.example/prime/prices'), env, {})).json();
  assert.deepEqual(pub.items, { [id]: { from: 999 } }); // ни остатков, ни себестоимости наружу
});

test('убранные заявки не показываются в кабинете, сами записи остаются', async () => {
  const { env, call, owner } = await setup();
  await env.STORE.put('oa:hidden', '[20]');
  assert.deepEqual((await call('admin', { token: owner })).orders.map((o) => o.n), [21]);
  assert.ok(await env.STORE.get('order:20'));
});

test('история из переписки видна владельцу, Руслану нет; статус у неё не меняется', async () => {
  const { env, call, owner, rus } = await setup();
  await env.STORE.put('oa:hist', JSON.stringify({ v: 1,
    orders: [{ n: -1, no: 'А1', t: Date.now() - 1000, name: 'Тест', contact: '+998900000007', items: [['Игра', 'PS5', 100000, '']], total: 100000, st: 'buy', paid: 0, prime: 0, hist: 1, ck: 'tg1' }],
    clients: [{ 'Имя': 'Тест', 'Телефон': '+998900000007', 'Заявок': 1, 'Куплено заявок': 1, 'Сумма покупок, uzs': 100000, 'Ключ': 'tg1' }] }));
  const d = await call('admin', { token: owner });
  assert.ok(d.orders.some((o) => o.n === -1));
  assert.ok(d.lists.ps.some((c) => c['Ключ'] === 'tg1' && c['Куплено заявок'] === 1));
  await call('staffGrant', { token: owner, phone: '+998900000008' });
  const r = await call('admin', { token: rus });
  assert.ok(!r.orders.some((o) => o.n === -1)); assert.equal(r.lists.ps.length, 0);
  assert.equal((await call('admStatus', { token: owner, n: -1, st: 'no', reason: 'проверка' })).error, 'no_order');
});
