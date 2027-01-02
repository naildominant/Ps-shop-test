/**
 * Аккаунты покупателей psshop.uz: пароль (телефон или почта), Telegram, Face ID / отпечаток (passkey).
 * Durable Object «Auth»: одна копия на весь мир, поэтому вход из бота виден сайту сразу (KV так не умеет).
 * Права владельца даёт только Telegram-аккаунт Наиля (CHAT_ID). Номер телефона и пароль их не дают.
 * Наружу ничего не шлёт: письма боту возвращает списком send, строку для таблицы — полем sync.
 */
const DAY = 86400000;
const SES_DAYS = 180, ADMIN_DAYS = 30, CODE_MS = 10 * 60000, ITER = 100000;
const enc = new TextEncoder();
const b64 = (u8) => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(String(s || '').replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const rnd = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
const randInt = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const sha = async (x) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof x === 'string' ? enc.encode(x) : x));
const same = (a, b) => { a = String(a || ''); b = String(b || ''); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return !d; };
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 60);
const cleanMail = (s) => String(s || '').trim().toLowerCase().slice(0, 100);
const mailOk = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
const tgNick = (x) => { const m = String(x || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').match(/^@?([a-zA-Z][a-zA-Z0-9_]{4,31})$/); return m ? `@${m[1]}` : ''; };
const conOk = (c) => c === 'PS4' || c === 'PS5';

async function passHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: ITER }, key, 256));
}
// подпись ES256 приходит в DER, а WebCrypto ждёт r||s по 32 байта
function derToRaw(der) {
  const out = new Uint8Array(64);
  let i = 2 + (der[1] & 0x80 ? der[1] & 0x7f : 0);
  for (const off of [0, 32]) {
    if (der[i] !== 2) throw new Error('sig');
    const len = der[i + 1]; let v = der.slice(i + 2, i + 2 + len); i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    out.set(v, off + 32 - v.length);
  }
  return out;
}
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

const TXT = {
  ru: {
    contact: 'Вход на psshop.uz\n\nНажмите кнопку ниже, чтобы подтвердить свой номер. Отправляя номер, вы соглашаетесь на обработку персональных данных: https://psshop.uz/ru/privacy/',
    contactBtn: '📱 Отправить мой номер', got: 'Номер получен ✅',
    pick: 'Вход на psshop.uz\n\nКакое число сейчас показано на сайте? Если вы не входили на сайт, ничего не нажимайте.',
    done: '✅ Вы вошли. Вернитесь на сайт psshop.uz.', wrong: '❌ Число не то. Вернитесь на сайт и начните вход заново.',
    old: 'Ссылка входа устарела. Вернитесь на сайт и нажмите «Войти через Telegram» ещё раз.', own: 'Нужен ваш собственный номер: нажмите кнопку «Отправить мой номер».',
  },
  uz: {
    contact: 'psshop.uz saytiga kirish\n\nRaqamingizni tasdiqlash uchun pastdagi tugmani bosing. Raqam yuborib, shaxsiy ma’lumotlarni qayta ishlashga rozilik bildirasiz: https://psshop.uz/privacy/',
    contactBtn: '📱 Raqamimni yuborish', got: 'Raqam qabul qilindi ✅',
    pick: 'psshop.uz saytiga kirish\n\nSaytda hozir qaysi son ko‘rsatilgan? Agar saytga kirmayotgan bo‘lsangiz, hech narsani bosmang.',
    done: '✅ Kirdingiz. psshop.uz saytiga qayting.', wrong: '❌ Son noto‘g‘ri. Saytga qaytib, kirishni qaytadan boshlang.',
    old: 'Kirish havolasi eskirgan. Saytga qaytib, «Telegram orqali kirish» tugmasini yana bosing.', own: 'O‘zingizning raqamingiz kerak: «Raqamimni yuborish» tugmasini bosing.',
  },
};
const say = (chat_id, text, reply_markup) => ({ method: 'sendMessage', payload: { chat_id, text, disable_web_page_preview: true, ...(reply_markup ? { reply_markup } : {}) } });

import { primeAct, primePrices, primeSale } from './prime.js';
import { ngAct } from './konkurs.js';

export class Auth {
  constructor(state, env) { this.db = state.storage; this.env = env; }

  async fetch(req) {
    const m = await req.json();
    let out;
    try {
      const fn = Object.prototype.hasOwnProperty.call(this.ops, m.op) && this.ops[m.op];
      out = fn ? await fn.call(this, m.d || {}, m) : { error: 'unknown' };
    } catch (e) { out = { error: e && e.code ? e.code : 'server' }; if (!(e && e.code)) console.log('auth', m.op, String(e && e.message)); }
    return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
  }

  fail(code) { const e = new Error(code); e.code = code; throw e; }
  async limit(key, max, ms) {
    const now = Date.now(); let r = await this.db.get(`r:${key}`);
    if (!r || r.until < now) r = { n: 0, until: now + ms };
    if (r.n >= max) this.fail('too_many');
    r.n++; await this.db.put(`r:${key}`, r);
  }
  async acc(uid) { return uid ? this.db.get(`a:${uid}`) : null; }
  async byIndex(kind, value) { return value ? this.acc(await this.db.get(`${kind}:${value}`)) : null; }
  async save(a) { await this.db.put(`a:${a.id}`, a); }
  isAdmin(a, via, m) { return !!m.owner && String(a.tgId || '') === String(m.owner) && via !== 'pw'; }
  // 'owner' — всё; 'prime' — только кабинет Prime (выдаёт владелец аккаунту, подтверждённому в Telegram); '' — покупатель
  roleOf(a, via, m) { return this.isAdmin(a, via, m) ? 'owner' : a.role === 'prime' && a.verified ? 'prime' : ''; }
  async owner(d, m) { const { a, s } = await this.who(d.token); if (!this.isAdmin(a, s.via, m)) this.fail('auth'); return a; }
  async staff() {
    const list = await this.db.list({ prefix: 'a:' });
    return [...list.values()].filter((a) => a.role === 'prime').map((a) => ({ name: a.name, phone: a.phone }));
  }
  me(a, via, m) {
    return { name: a.name, phone: a.phone, email: a.email || '', tg: a.tg || '', console: a.console || '', tgLinked: !!a.tgId, verified: !!a.verified, hasPass: !!a.pass, keys: a.keys.length, via, admin: this.isAdmin(a, via, m), role: this.roleOf(a, via, m) };
  }
  async session(a, via, m) {
    const token = rnd(32); const days = this.isAdmin(a, via, m) ? ADMIN_DAYS : SES_DAYS;
    await this.db.put(`s:${b64(await sha(token))}`, { uid: a.id, via, gen: a.gen, exp: Date.now() + days * DAY });
    return token;
  }
  async who(token) {
    if (typeof token !== 'string' || token.length < 20) this.fail('auth');
    const key = `s:${b64(await sha(token))}`; const s = await this.db.get(key);
    const a = s && s.exp > Date.now() ? await this.acc(s.uid) : null;
    if (!a || a.gen !== s.gen) { if (s) await this.db.delete(key); this.fail('auth'); }
    return { a, s, key };
  }
  // строка для таблицы «Клиенты»; владельца не пишем; неподтверждённый номер не переписывает сохранённое
  syncOf(a, d, m) {
    if (m.owner && String(a.tgId || '') === String(m.owner)) return undefined;
    const prime = !!d.prime;
    return { list: prime ? 'prime' : 'ps', phone: a.phone, vid: String(d.vid || '').slice(0, 12), name: a.name, tg: a.tg || '', console: prime ? '' : a.console || '', lang: d.lang === 'uz' ? 'uz' : 'ru', soft: !a.verified };
  }
  async create(x) {
    const a = { id: rnd(12), name: '', phone: '', email: '', tg: '', console: '', pass: null, keys: [], tgId: '', verified: false, gen: 1, created: Date.now(), consent: Date.now(), ...x };
    await this.save(a);
    await this.db.put(`p:${a.phone}`, a.id);
    if (a.email) await this.db.put(`e:${a.email}`, a.id);
    if (a.tgId) await this.db.put(`t:${a.tgId}`, a.id);
    return a;
  }
  async dropKeys(a) { for (const k of a.keys) await this.db.delete(`k:${k.id}`); a.keys = []; }
  // Telegram подтвердил номер: он главнее пароля, заведённого кем угодно на этот номер без подтверждения
  async verifiedAccount(tgId, phone, name, nick) {
    let a = await this.byIndex('t', tgId);
    if (a) {
      if (phone && a.phone !== phone && !(await this.db.get(`p:${phone}`))) { await this.db.delete(`p:${a.phone}`); a.phone = phone; await this.db.put(`p:${phone}`, a.id); }
      if (phone && a.phone === phone) a.verified = true;
    } else {
      a = await this.byIndex('p', phone);
      if (!a) return this.create({ phone, name: cleanName(name) || phone, tg: nick, tgId, verified: true });
      if (a.tgId) await this.db.delete(`t:${a.tgId}`);
      if (a.pass || a.keys.length || a.tgId) { a.pass = null; await this.dropKeys(a); a.gen++; }
      if (a.email) { await this.db.delete(`e:${a.email}`); a.email = ''; }
      a.tgId = tgId; a.verified = true;
      await this.db.put(`t:${tgId}`, a.id);
    }
    if (nick) a.tg = nick;
    await this.save(a);
    return a;
  }
  async challenge(kind, uid) {
    const c = rnd(32);
    await this.db.put(`c:${c}`, { kind, uid: uid || '', exp: Date.now() + 3 * 60000 });
    return c;
  }
  // общая проверка ответа устройства: наш вопрос, наш адрес, наш сайт, человек подтверждён
  async checkDevice(d, type, kind) {
    const cd = unb64(d.client); const o = JSON.parse(new TextDecoder().decode(cd));
    const key = `c:${o.challenge}`; const ch = await this.db.get(key); await this.db.delete(key);
    const origins = String(this.env.ALLOWED || '').split(',').map((x) => x.trim());
    if (!ch || ch.kind !== kind || ch.exp < Date.now() || o.type !== type || !origins.includes(o.origin) || o.crossOrigin === true) this.fail('device');
    const ad = unb64(d.auth); const rp = await sha('psshop.uz');
    if (ad.length < 37 || !same(b64(ad.slice(0, 32)), b64(rp)) || (ad[32] & 5) !== 5) this.fail('device');
    return { ch, ad, signed: concat(ad, await sha(cd)) };
  }
  async sweep(prefix) {
    const now = Date.now();
    for (const [k, v] of await this.db.list({ prefix, limit: 100 })) if (v.exp < now) await this.db.delete(k);
  }
  async pickMessage(chat, code, rec) {
    const nums = [rec.num];
    while (nums.length < 3) { const n = 10 + randInt(90); if (!nums.includes(n)) nums.push(n); }
    nums.sort((x, y) => x - y);
    return say(chat, TXT[rec.lang].pick, { inline_keyboard: [nums.map((n) => ({ text: String(n), callback_data: `lg:${code}:${n}` }))] });
  }

  ops = {
    async register(d, m) {
      await this.limit(`reg:${m.ip}`, 10, 3600000);
      const name = cleanName(d.name), phone = d.phone, email = cleanMail(d.email), password = String(d.password || '');
      const tgu = m.tgUser || null;
      if (name.length < 2) this.fail('invalid_name');
      if (!phone) this.fail('invalid_phone');
      if (email && !mailOk(email)) this.fail('invalid_email');
      if ((!tgu || password) && (password.length < 6 || password.length > 100)) this.fail('weak_pass');
      if (!d.prime && !conOk(d.console)) this.fail('no_console');
      if (d.consent !== true) this.fail('no_consent');
      let pass = null;
      if (password) { const salt = rnd(16); pass = { salt, hash: await passHash(password, salt) }; }
      // после этой строки только обращения к базе: два одновременных запроса не заведут два аккаунта на номер
      if (await this.db.get(`p:${phone}`)) this.fail('exists_phone');
      if (email && await this.db.get(`e:${email}`)) this.fail('exists_email');
      const tgId = tgu && !(await this.db.get(`t:${tgu.id}`)) ? String(tgu.id) : '';
      const a = await this.create({ name, phone, email, pass, tgId, tg: tgNick(d.tg), console: d.prime ? '' : d.console });
      const via = tgId ? 'app' : 'pw';
      return { token: await this.session(a, via, m), me: this.me(a, via, m), sync: this.syncOf(a, d, m) };
    },
    async login(d, m) {
      const login = d.phone || cleanMail(d.login), password = String(d.password || '');
      await this.limit(`ip:${m.ip}`, 30, 15 * 60000);
      if (!login || !password || password.length > 100) this.fail('bad_login');
      await this.limit(`login:${login}`, 6, 15 * 60000);
      const a = await this.byIndex(d.phone ? 'p' : 'e', login);
      const hash = await passHash(password, a?.pass?.salt || 'AAAAAAAAAAAAAAAAAAAAAA');
      if (!a?.pass || !same(hash, a.pass.hash)) this.fail('bad_login');
      await this.db.delete(`r:login:${login}`);
      return { token: await this.session(a, 'pw', m), me: this.me(a, 'pw', m) };
    },
    async me(d, m) { const { a, s } = await this.who(d.token); return { me: this.me(a, s.via, m) }; },
    async update(d, m) {
      const { a, s } = await this.who(d.token);
      if (d.name !== undefined) { const n = cleanName(d.name); if (n.length < 2) this.fail('invalid_name'); a.name = n; }
      if (d.tg !== undefined) a.tg = tgNick(d.tg);
      if (conOk(d.console)) a.console = d.console;
      if (d.email !== undefined) {
        const e = cleanMail(d.email);
        if (e && !mailOk(e)) this.fail('invalid_email');
        if (e !== a.email) {
          if (e && await this.db.get(`e:${e}`)) this.fail('exists_email');
          if (a.email) await this.db.delete(`e:${a.email}`);
          a.email = e; if (e) await this.db.put(`e:${e}`, a.id);
        }
      }
      await this.save(a);
      return { me: this.me(a, s.via, m), sync: this.syncOf(a, d, m) };
    },
    async password(d, m) {
      const { a, s } = await this.who(d.token);
      const password = String(d.password || '');
      if (password.length < 6 || password.length > 100) this.fail('weak_pass');
      if (s.via === 'pw' && a.pass) {
        await this.limit(`old:${a.id}`, 6, 15 * 60000);
        if (!same(await passHash(String(d.old || ''), a.pass.salt), a.pass.hash)) this.fail('old_pass');
      }
      const salt = rnd(16); a.pass = { salt, hash: await passHash(password, salt) };
      await this.save(a);
      return { me: this.me(a, s.via, m) };
    },
    async logout(d) { const { key } = await this.who(d.token); await this.db.delete(key); return { ok: true }; },
    async admin(d, m) { const { a, s } = await this.who(d.token); const role = this.roleOf(a, s.via, m); if (!role) this.fail('auth'); return { ok: true, role, name: a.name }; },
    async prime(d, m) {
      const { a, s } = await this.who(d.token); const role = this.roleOf(a, s.via, m); if (!role) this.fail('auth');
      return { ok: true, prime: await primeAct(this.db, d, role, (c) => this.fail(c)) };
    },
    // новогодний конкурс: снаружи доступен только через /konkurs/* (worker/konkurs.js)
    async ng(d, m) { return ngAct(this, d, m); },
    // цены для сборки сайта и списание со склада: зовёт только сам воркер, из браузера этих действий нет
    // кто создал аккаунт на сайте (для админки): зовёт только сам воркер, из браузера этого действия нет
    async registered(d, m) {
      const list = await this.db.list({ prefix: 'a:' });
      return { accounts: [...list.values()].filter((a) => !m.owner || String(a.tgId || '') !== String(m.owner)).map((a) => ({ phone: a.phone, name: a.name, tg: a.tg || '', console: a.console || '', created: a.created || 0 })) };
    },
    async primePrices() { return { items: await primePrices(this.db) }; },
    async primeSale(d) { return { changed: await primeSale(this.db, d, d.by || 'owner') }; },
    async staffList(d, m) { await this.owner(d, m); return { ok: true, staff: await this.staff() }; },
    async staffGrant(d, m) {
      await this.owner(d, m);
      const a = await this.byIndex('p', d.phone);
      if (!a || !a.verified) this.fail('no_account');
      a.role = 'prime'; await this.save(a);
      return { ok: true, staff: await this.staff() };
    },
    async staffRevoke(d, m) {
      await this.owner(d, m);
      const a = await this.byIndex('p', d.phone);
      if (a) { a.role = ''; a.gen++; await this.save(a); }
      return { ok: true, staff: await this.staff() };
    },

    async tgApp(d, m) {
      if (!m.tgUser) this.fail('auth');
      const a = await this.byIndex('t', String(m.tgUser.id));
      if (!a) return { need: true };
      return { token: await this.session(a, 'app', m), me: this.me(a, 'app', m) };
    },
    async tgStart(d, m) {
      await this.limit(`tg:${m.ip}`, 20, 10 * 60000);
      await this.sweep('l:');
      let link = '';
      if (d.token) link = (await this.who(d.token)).a.id;
      const code = rnd(12).replace(/[-_]/g, 'x'), poll = rnd(24), num = 10 + randInt(90);
      await this.db.put(`l:${code}`, { poll, num, link, lang: d.lang === 'uz' ? 'uz' : 'ru', prime: !!d.prime, vid: String(d.vid || '').slice(0, 12), console: conOk(d.console) ? d.console : '', exp: Date.now() + CODE_MS });
      return { code, poll, num };
    },
    async tgPoll(d, m) {
      const key = `l:${String(d.code || '')}`; const rec = await this.db.get(key);
      if (!rec || rec.exp < Date.now() || !same(rec.poll, d.poll)) return { expired: true };
      if (!rec.uid) return { wait: true };
      const a = await this.acc(rec.uid);
      await this.db.delete(key);
      if (!a) return { expired: true };
      return { token: await this.session(a, 'tg', m), me: this.me(a, 'tg', m), sync: this.syncOf(a, rec, m) };
    },
    async botStart(d) {
      const rec = await this.db.get(`l:${d.code}`); const tgId = String(d.tgId);
      if (!rec || rec.exp < Date.now() || rec.uid || (rec.tgId && rec.tgId !== tgId)) return { send: [say(d.tgId, TXT[d.lang === 'uz' ? 'uz' : 'ru'].old)] };
      rec.tgId = tgId; await this.db.put(`l:${d.code}`, rec);
      const a = await this.byIndex('t', tgId);
      if (a && a.verified) return { send: [await this.pickMessage(d.tgId, d.code, rec)] };
      await this.db.put(`w:${tgId}`, d.code);
      return { send: [say(d.tgId, TXT[rec.lang].contact, { keyboard: [[{ text: TXT[rec.lang].contactBtn, request_contact: true }]], resize_keyboard: true, one_time_keyboard: true })] };
    },
    async botContact(d) {
      const tgId = String(d.tgId); const code = await this.db.get(`w:${tgId}`);
      const rec = code && await this.db.get(`l:${code}`);
      if (!rec || rec.exp < Date.now() || rec.tgId !== tgId) return { handled: false };
      const t = TXT[rec.lang];
      if (String(d.userId) !== tgId || !d.phone) return { handled: true, send: [say(d.tgId, t.own)] };
      rec.phone = d.phone; rec.first = cleanName(d.first); rec.nick = tgNick(d.nick);
      await this.db.put(`l:${code}`, rec); await this.db.delete(`w:${tgId}`);
      return { handled: true, send: [say(d.tgId, t.got, { remove_keyboard: true }), await this.pickMessage(d.tgId, code, rec)] };
    },
    async botPick(d) {
      const key = `l:${d.code}`; const rec = await this.db.get(key); const tgId = String(d.tgId);
      if (!rec || rec.exp < Date.now() || rec.uid || rec.tgId !== tgId) return { text: TXT.ru.old };
      const t = TXT[rec.lang];
      if (Number(d.num) !== rec.num) { await this.db.delete(key); return { text: t.wrong }; }
      let a;
      if (rec.link) { // человек уже вошёл на сайте и привязывает Telegram: пароль и ключи остаются
        a = await this.acc(rec.link);
        const other = await this.byIndex('t', tgId);
        if (other && a && other.id !== a.id) { other.tgId = ''; await this.save(other); }
        if (a) { if (a.tgId) await this.db.delete(`t:${a.tgId}`); a.tgId = tgId; if (rec.phone === a.phone) a.verified = true; if (rec.nick) a.tg = rec.nick; await this.save(a); await this.db.put(`t:${tgId}`, a.id); }
      } else a = await this.verifiedAccount(tgId, rec.phone || (await this.byIndex('t', tgId))?.phone, rec.first, rec.nick);
      if (!a) { await this.db.delete(key); return { text: t.old }; }
      if (rec.console && !a.console) { a.console = rec.console; await this.save(a); }
      rec.uid = a.id; await this.db.put(key, rec);
      return { text: t.done };
    },

    async pkRegStart(d, m) {
      const { a, s } = await this.who(d.token);
      if (m.owner && String(a.tgId || '') === String(m.owner) && s.via === 'pw') this.fail('need_tg');
      await this.sweep('c:');
      return { challenge: await this.challenge('new', a.id), userId: b64(enc.encode(a.id)), name: a.phone, display: a.name, exclude: a.keys.map((k) => k.id) };
    },
    async pkRegFinish(d, m) {
      const { a, s } = await this.who(d.token);
      if (m.owner && String(a.tgId || '') === String(m.owner) && s.via === 'pw') this.fail('need_tg');
      const { ch, ad } = await this.checkDevice(d, 'webauthn.create', 'new');
      if (ch.uid !== a.id || !(ad[32] & 64) || ![-7, -257].includes(d.alg)) this.fail('device');
      const id = b64(ad.slice(55, 55 + ((ad[53] << 8) | ad[54])));
      if (id !== d.id || String(d.key || '').length > 800 || (await this.db.get(`k:${id}`))) this.fail('device');
      await this.importKey(d.key, d.alg);
      a.keys = [...a.keys.slice(-9), { id, key: d.key, alg: d.alg }];
      await this.save(a); await this.db.put(`k:${id}`, a.id);
      return { me: this.me(a, s.via, m) };
    },
    async pkLoginStart(d, m) {
      await this.limit(`pk:${m.ip}`, 40, 10 * 60000);
      await this.sweep('c:');
      return { challenge: await this.challenge('get') };
    },
    async pkLoginFinish(d, m) {
      const { signed } = await this.checkDevice(d, 'webauthn.get', 'get');
      const a = await this.byIndex('k', String(d.id || ''));
      const k = a && a.keys.find((x) => x.id === d.id);
      if (!k) this.fail('unknown_key');
      let sig = unb64(d.sig); if (k.alg === -7) sig = derToRaw(sig);
      const ok = await crypto.subtle.verify(k.alg === -7 ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', await this.importKey(k.key, k.alg), sig, signed);
      if (!ok) this.fail('device');
      return { token: await this.session(a, 'key', m), me: this.me(a, 'key', m) };
    },
  };

  importKey(spki, alg) {
    return crypto.subtle.importKey('spki', unb64(spki), alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  }
}
