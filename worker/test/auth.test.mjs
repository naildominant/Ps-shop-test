// Аккаунты: пароль, Telegram, Face ID (passkey), права владельца. Номера и имена выдуманные.
import test from 'node:test'; import assert from 'node:assert/strict'; import crypto from 'node:crypto';
import { loadWorker, makeEnv, mockTelegram, post, ctx, OWNER, BUYER, signInit } from './helpers.mjs';
import { Auth } from '../auth.js';

class Mem {
  m = new Map();
  async get(k) { const v = this.m.get(k); return v === undefined ? undefined : structuredClone(v); }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async delete(k) { this.m.delete(k); }
  async list({ prefix = '', limit = 1000 } = {}) { return new Map([...this.m].filter(([k]) => k.startsWith(prefix)).slice(0, limit)); }
}
const W = await loadWorker();
function world() {
  const env = makeEnv({ ADMIN_URL: 'https://admin.test/#sayt' });
  const obj = new Auth({ storage: new Mem() }, env);
  env.AUTH = { idFromName: (n) => n, get: () => ({ fetch: (u, i) => obj.fetch(new Request(u, i)) }) };
  const tg = mockTelegram();
  const call = async (op, body, origin = 'https://psshop.uz') => { const r = await W.fetch(post(`/auth/${op}`, body, { Origin: origin }), env, ctx); return { status: r.status, ...(await r.json()) }; };
  const bot = async (update) => { await env.STORE.put('orderbot:secret', 's'); return W.fetch(post('/orderbot', update, { 'X-Telegram-Bot-Api-Secret-Token': 's' }), env, ctx); };
  const chat = (id) => ({ id, type: 'private' });
  const tgLogin = async (id, phone, extra = {}) => {
    const s = await call('tgStart', { lang: 'ru', ...extra });
    assert.match(s.url, /start=in_/);
    await bot({ message: { chat: chat(id), from: { id, first_name: 'Тест', username: 'test_user1' }, text: `/start in_${s.code}` } });
    await bot({ message: { chat: chat(id), from: { id, first_name: 'Тест', username: 'test_user1' }, contact: { user_id: id, phone_number: phone } } });
    await bot({ callback_query: { id: 'q', from: { id }, data: `lg:${s.code}:${s.num}`, message: { chat: chat(id), message_id: 1 } } });
    return call('tgPoll', { code: s.code, poll: s.poll });
  };
  return { env, tg, call, bot, tgLogin, chat };
}
const REG = (extra = {}) => ({ name: 'Тест Клиент', phone: '900000011', password: 'secret12', console: 'PS5', consent: true, lang: 'ru', ...extra });

test('регистрация и вход по паролю: телефон или почта, без согласия нельзя, чужой сайт нельзя', async () => {
  const w = world();
  try {
    assert.equal((await w.call('register', REG({ consent: false }))).error, 'no_consent');
    assert.equal((await w.call('register', REG({ password: '1' }))).error, 'weak_pass');
    assert.equal((await w.call('register', REG(), 'https://evil.test')).status, 403);
    const r = await w.call('register', REG({ email: 'Test@Example.com' }));
    assert.ok(r.token); assert.equal(r.me.phone, '+998900000011'); assert.equal(r.me.admin, false);
    assert.equal((await w.call('register', REG())).error, 'exists_phone');
    assert.ok((await w.call('login', { login: '+998 90 000 00 11', password: 'secret12' })).token);
    assert.ok((await w.call('login', { login: 'test@example.com', password: 'secret12' })).token);
    assert.equal((await w.call('login', { login: '900000011', password: 'nope-nope' })).error, 'bad_login');
    assert.equal((await w.call('me', { token: r.token })).me.name, 'Тест Клиент');
    await w.call('logout', { token: r.token });
    assert.equal((await w.call('me', { token: r.token })).status, 401);
    for (let i = 0; i < 6; i++) await w.call('login', { login: '900000011', password: 'nope-nope' });
    assert.equal((await w.call('login', { login: '900000011', password: 'secret12' })).status, 429, 'подбор пароля останавливается');
  } finally { w.tg.restore(); }
});

test('права владельца: только Telegram Наиля, ни номер, ни пароль их не дают', async () => {
  const w = world();
  try {
    // чужой заранее завёл аккаунт на номер владельца
    const squat = await w.call('register', REG({ phone: '900000001', password: 'attacker1' }));
    assert.equal(squat.me.admin, false);
    assert.equal((await w.call('admin', { token: squat.token })).status, 401);
    const me = await w.tgLogin(OWNER, '998900000001');
    assert.equal(me.me.admin, true); assert.equal(me.me.eco, 'https://admin.test/#sayt'); assert.equal(me.me.hasPass, false, 'чужой пароль снят');
    assert.equal((await w.call('me', { token: squat.token })).status, 401, 'чужой вход отключён');
    assert.equal((await w.call('login', { login: '900000001', password: 'attacker1' })).error, 'bad_login');
    // владелец сам задал пароль: по паролю он обычный клиент
    await w.call('password', { token: me.token, password: 'owner-pass-1' });
    const pw = await w.call('login', { login: '900000001', password: 'owner-pass-1' });
    assert.equal(pw.me.admin, false); assert.equal(pw.me.eco, undefined);
    assert.equal((await w.call('pkRegStart', { token: pw.token })).error, 'need_tg', 'по паролю ключ владельцу не добавить');
    const buyer = await w.tgLogin(BUYER, '998900000022');
    assert.equal(buyer.me.admin, false);
    assert.equal((await w.call('admin', { token: buyer.token })).status, 401);
  } finally { w.tg.restore(); }
});

test('Telegram: чужое число и чужой контакт не проходят; мини-приложение узнаёт владельца по подписи', async () => {
  const w = world();
  try {
    const s = await w.call('tgStart', {});
    await w.bot({ message: { chat: w.chat(BUYER), from: { id: BUYER }, text: `/start in_${s.code}` } });
    await w.bot({ message: { chat: w.chat(BUYER), from: { id: BUYER }, contact: { user_id: 555, phone_number: '998900000001' } } });
    assert.equal((await w.call('tgPoll', { code: s.code, poll: s.poll })).wait, true);
    await w.bot({ message: { chat: w.chat(BUYER), from: { id: BUYER }, contact: { user_id: BUYER, phone_number: '998900000033' } } });
    await w.bot({ callback_query: { id: 'q', from: { id: BUYER }, data: `lg:${s.code}:${s.num === 10 ? 11 : 10}`, message: { chat: w.chat(BUYER), message_id: 1 } } });
    assert.equal((await w.call('tgPoll', { code: s.code, poll: s.poll })).expired, true);
    assert.equal((await w.call('tgPoll', { code: s.code, poll: 'x' })).expired, true);
    assert.equal((await w.call('tgApp', { initData: signInit({ id: OWNER, first_name: 'N' }) })).need, true);
    const r = await w.call('register', REG({ phone: '900000044', password: '', initData: signInit({ id: OWNER, first_name: 'N' }) }));
    assert.equal(r.me.admin, true);
    assert.equal((await w.call('tgApp', { initData: signInit({ id: OWNER, first_name: 'N' }) })).me.admin, true);
    assert.equal((await w.call('tgApp', { initData: 'user=%7B%22id%22%3A1000001%7D&hash=00' })).status, 401);
  } finally { w.tg.restore(); }
});

test('Face ID / отпечаток: ключ добавляется после входа и пускает без пароля', async () => {
  const w = world();
  try {
    const r = await w.call('register', REG());
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64url');
    const credId = crypto.randomBytes(16);
    const rp = crypto.createHash('sha256').update('psshop.uz').digest();
    const cd = (type, challenge, origin = 'https://psshop.uz') => Buffer.from(JSON.stringify({ type, challenge, origin }));
    const st = await w.call('pkRegStart', { token: r.token });
    const ad = Buffer.concat([rp, Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 16]), credId]);
    const add = await w.call('pkRegFinish', { token: r.token, id: credId.toString('base64url'), key: spki, alg: -7, client: cd('webauthn.create', st.challenge).toString('base64url'), auth: ad.toString('base64url') });
    assert.equal(add.me.keys, 1);
    const sign = async (origin) => {
      const s = await w.call('pkLoginStart', {});
      const client = cd('webauthn.get', s.challenge, origin); const auth = Buffer.concat([rp, Buffer.from([5, 0, 0, 0, 0])]);
      const sig = crypto.sign('sha256', Buffer.concat([auth, crypto.createHash('sha256').update(client).digest()]), privateKey);
      return w.call('pkLoginFinish', { id: credId.toString('base64url'), client: client.toString('base64url'), auth: auth.toString('base64url'), sig: sig.toString('base64url') });
    };
    const ok = await sign('https://psshop.uz');
    assert.ok(ok.token); assert.equal(ok.me.via, 'key'); assert.equal(ok.me.admin, false);
    assert.equal((await sign('https://evil.test')).error, 'device');
  } finally { w.tg.restore(); }
});
