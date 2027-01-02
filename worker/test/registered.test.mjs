import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWorker, makeEnv, mockTelegram, post, OWNER } from './helpers.mjs';
import { Auth } from '../auth.js';

// Все данные выдуманные.
test('админка отмечает зарегистрированных и не теряет тех, кого нет в таблице', async () => {
  const W = await loadWorker(); const db = new Map();
  const mem = { get: async (k) => structuredClone(db.get(k)), put: async (k, v) => { db.set(k, structuredClone(v)); }, delete: async (k) => { db.delete(k); }, list: async ({ prefix = '' }) => new Map([...db].filter(([k]) => k.startsWith(prefix))) };
  const env = makeEnv({ ALLOWED: 'https://psshop.uz', SHEET_URL: 'https://sheet.test/x' });
  const obj = new Auth({ storage: mem }, env);
  env.AUTH = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }) };
  mockTelegram(); const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => (String(u).startsWith('https://sheet.test') ? new Response(JSON.stringify({ ok: true, lists: { ps: [{ 'Имя': 'ТЕСТ Аккаунт', 'Телефон': '+998 90 000 00 01' }, { 'Имя': 'ТЕСТ Заявка', 'Телефон': '+998 90 000 00 02' }], prime: [] } })) : f(u, i));
  const session = async (id, extra) => { const a = { id, name: 'ТЕСТ ' + id, phone: '', email: '', tg: '', console: 'PS5', pass: null, keys: [], tgId: '', verified: true, gen: 1, created: 1, ...extra }; await mem.put(`a:${id}`, a); return obj.session(a, 'tg', { owner: env.CHAT_ID }); };
  const owner = await session('o', { tgId: String(OWNER), phone: '+998900000009' });
  await session('a', { phone: '+998900000001' });
  await session('b', { phone: '+998900000003' });
  const rus = await session('r', { tgId: '555', phone: '+998900000008', role: 'prime' });
  const call = async (token) => (await W.fetch(post('/auth/admin', { token }, { Origin: 'https://psshop.uz' }), env, { waitUntil() {} })).json();
  const d = await call(owner);
  const by = Object.fromEntries(d.lists.ps.map((c) => [c['Телефон'].replace(/\D/g, ''), !!c.reg]));
  assert.deepEqual(by, { 998900000001: true, 998900000002: false, 998900000003: true, 998900000008: true });
  const p = await call(rus);
  assert.equal(p.lists.ps.length, 0); assert.equal(p.lists.prime.length, 0);
});
