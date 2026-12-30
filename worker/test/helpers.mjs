// Общие помощники тестов: копия worker.js как модуль, память вместо KV, подмена fetch (Telegram не вызывается).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_TOKEN = '123456:TEST-not-a-real-token-for-unit-tests';
export const OWNER = 1000001, BUYER = 2000002;
export async function loadWorker(file = path.join(here, '..', 'worker.js')) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psw-')); const f = path.join(dir, 'w.mjs');
  fs.copyFileSync(file, f); for (const m of ['auth.js', 'prime.js', 'konkurs.js']) fs.copyFileSync(path.join(path.dirname(file), m), path.join(dir, m)); fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}'); return (await import(f + '?' + Math.random())).default;
}
export class KV {
  constructor() { this.m = new Map(); this.gets = 0; this.puts = 0; }
  async get(k) { this.gets++; return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v) { this.puts++; this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '' } = {}) { return { keys: [...this.m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
}
export function makeEnv(extra = {}) {
  return { BOT_TOKEN: FAKE_TOKEN, CHAT_ID: String(OWNER), ALLOWED: 'https://psshop.uz', STORE: new KV(), ...extra };
}
// подпись как у Telegram
export function signInit(user, { token = FAKE_TOKEN, authDate = Math.floor(Date.now() / 1000), extra = {} } = {}) {
  const p = { auth_date: String(authDate), query_id: 'AAtest', user: JSON.stringify(user), ...extra };
  const dcs = Object.keys(p).sort().map((k) => `${k}=${p[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update(dcs).digest('hex');
  return new URLSearchParams({ ...p, hash }).toString();
}
// Telegram-заглушка: пишет все вызовы, ничего не шлёт наружу
export function mockTelegram({ failSendTo = [] } = {}) {
  const calls = []; const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith('https://api.telegram.org/')) throw new Error('внешний запрос в тесте: ' + u);
    const method = u.split('/').pop(); const body = JSON.parse(init.body); calls.push({ method, body });
    if (method === 'sendMessage' && failSendTo.includes(body.chat_id)) return new Response(JSON.stringify({ ok: false, description: 'Forbidden: bot was blocked' }));
    return new Response(JSON.stringify({ ok: true, result: { message_id: 500 + calls.length } }));
  };
  return { calls, restore() { globalThis.fetch = real; }, sent: (chat) => calls.filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === String(chat)) };
}
export const post = (path_, body, headers = {}) => new Request('https://psshop.psshop.workers.dev' + path_, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
export const get = (path_) => new Request('https://psshop.psshop.workers.dev' + path_);
export const ctx = { waitUntil() {} };
export const ORDER = (extra = {}) => ({ name: 'Тест Тестов', contact: '@test_user', console: 'PS5', items: [{ id: 'g1', title: 'Игра Один', option: 'PS5', price: 300000 }, { id: 'g2', title: 'Игра Два', option: 'PS5', price: 200000 }], total: 500000, lang: 'ru', code: 'abcdefgh1234', ...extra });
