// Подмены для проверки конкурса на компьютере: Durable Object в памяти, Telegram и drand без сети.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
export async function fakeDO(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psa-'));
  for (const f of ['auth.js', 'prime.js', 'konkurs.js']) fs.copyFileSync(path.join(here, '..', f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  const { Auth } = await import(path.join(dir, 'auth.js'));
  const m = new Map();
  const storage = {
    async get(k) { const v = m.get(k); return v === undefined ? undefined : structuredClone(v); },
    async put(k, v) { m.set(k, structuredClone(v)); }, async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) { return new Map([...m].filter(([k]) => k.startsWith(prefix)).sort().map(([k, v]) => [k, structuredClone(v)])); },
  };
  const auth = new Auth({ storage }, env);
  env.AUTH = { idFromName: () => 'main', get: () => ({ fetch: (u, init) => auth.fetch(new Request(u, init)) }) };
  return { storage, op: async (op, d) => (await auth.fetch(new Request('https://auth/', { method: 'POST', body: JSON.stringify({ op, d, owner: env.CHAT_ID, ip: '1' }) }))).json(), auth };
}
// вход «через Telegram»: те же шаги, что проходит человек на сайте
export async function login({ op }, tgId, name) {
  const s = await op('tgStart', {});
  await op('botStart', { code: s.code, tgId });
  await op('botContact', { tgId, userId: tgId, phone: `+99890${String(tgId).padStart(7, '0').slice(-7)}`, first: name });
  await op('botPick', { code: s.code, num: s.num, tgId });
  return (await op('tgPoll', { code: s.code, poll: s.poll })).token;
}
export function fakeOutside({ users = {}, members = [], avatar = null, randomness = '5f'.repeat(32) } = {}) {
  const real = globalThis.fetch, drand = [];
  const ok = (result) => new Response(JSON.stringify({ ok: true, result }));
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.drand.sh/')) { const round = Number(u.split('/').pop()); drand.push(round); return new Response(JSON.stringify({ round, randomness })); }
    if (u.startsWith('https://api.telegram.org/file/')) return avatar ? new Response(avatar(u.split('/').pop())) : new Response('', { status: 404 });
    if (!u.startsWith('https://api.telegram.org/')) return real(url, init);
    const method = u.split('/').pop(), b = JSON.parse(init.body);
    if (method === 'getChatMember') return ok({ status: members.includes(String(b.user_id)) ? 'member' : 'left' });
    if (method === 'getChat') return ok({ first_name: users[b.chat_id] || 'Участник' });
    if (method === 'getUserProfilePhotos') return ok({ photos: avatar ? [[{ file_id: `f${b.user_id}` }]] : [] });
    if (method === 'getFile') return ok({ file_path: b.file_id });
    return ok({});
  };
  return { drand, restore() { globalThis.fetch = real; } };
}
