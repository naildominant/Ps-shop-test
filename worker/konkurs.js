/**
 * Новогодний конкурс PS SHOP (psshop.uz/konkurs). Правила: PS-Shop/Конкурс-НГ-2027/ПРАВИЛА.md.
 * Данные лежат в том же Durable Object «Auth» (ключи ng:*). Наружу только номер, имя и аватарка.
 * Ссылки-приглашения и счёт приглашённых присылает скрипт ps-shop-autopost tools/konkurs_ng.py (POST /konkurs/sync).
 * Честность: в freeze фиксируется список и его sha256, случайное число берётся из drand-раунда, которого ещё не было.
 */
const CHANNEL = '@psshopgo';
const NEED = 10, FIRST_NO = 1001, RESERVES = 5, RECHECK = 20, TELL = 15;
export const PRIZES = ['DualSense фиолетовый', 'GTA 6 Ultimate', 'PS Plus Deluxe на 1 месяц', 'Игра Mafia 2', 'Ваучер 50% на одну игру (до 300\u00a0000 сум)'];
// drand quicknet: открытый источник случайных чисел, новый раунд каждые 3 секунды
const DRAND = { hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', genesis: 1692803367, period: 3 };
export const conf = (env) => ({
  start: Date.parse(env.NG_START || '2026-12-31T12:00:00+05:00'),
  freeze: Date.parse(env.NG_FREEZE || '2027-01-05T20:50:00+05:00'), // приём закрыт, список фиксируется
  draw: Date.parse(env.NG_DRAW || '2027-01-05T21:00:00+05:00'),
});
const LATE = 7 * 60000; // если скрипт подсчёта молчит, список фиксируется сам через 7 минут после конца приёма
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
export const roundAt = (ms) => Math.floor((ms / 1000 - DRAND.genesis) / DRAND.period) + 1;
const cleanInsta = (s) => { const m = String(s || '').trim().replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/[/?].*$/, '').match(/^@?([A-Za-z0-9._]{2,30})$/); return m ? m[1].toLowerCase() : ''; };
const cleanName = (s) => String(s || '').replace(/https?:\/\/\S+|t\.me\/\S+|@\S+/gi, '').replace(/\s+/g, ' ').trim().slice(0, 25);

/* ---------- честный розыгрыш: любой может повторить по опубликованным данным ---------- */
export const listText = (pool, fill) => `участники:${pool.join(',')}\nдобор:${fill.map(([no, n]) => `${no}=${n}`).join(',')}`;
export async function pick(randomness, pool, fill, prizes = PRIZES.length, reserves = RESERVES) {
  const left = [...pool], order = [];
  const total = prizes + reserves;
  for (let k = 0; order.length < total && left.length; k++) {
    const n = BigInt('0x' + hex(await sha(`${randomness}:${k}`)));
    order.push(left.splice(Number(n % BigInt(left.length)), 1)[0]);
  }
  for (const [no] of fill) { if (order.length >= total) break; order.push(no); } // добор: кто пригласил больше всех
  return { winners: order.slice(0, prizes).map((no, i) => ({ no, prize: PRIZES[i] })), reserves: order.slice(prizes) };
}

// Тест владельца: отдельная запись ng:test. В участники, на колесо, в счётчики и итоги она не попадает никак.
async function ngTest(db, d, a, tgId, now) {
  let t = (await db.get('ng:test')) || { since: now };
  if (d.a === 'who') return { tgId, joined: !!t.no, subAt: t.subAt || 0, sub: t.sub ?? null, photo: !!t.no };
  if (d.a === 'reset') { await db.put('ng:test', { since: now }); return { ok: true }; }
  if (d.a === 'join') {
    const insta = cleanInsta(d.insta);
    if (d.insta && !insta) return { error: 'invalid_insta' };
    if (!t.no) {
      if (d.consent !== true) return { error: 'no_consent' };
      t = { since: t.since, tgId, no: 'ТЕСТ', name: cleanName(d.profile?.name) || cleanName(a.name) || 'Тест', insta, sub: null, subAt: 0, grp: null, inv: 0, noava: 0, check: 0, link: '' };
    } else if (insta) t.insta = insta;
    await db.put('ng:test', t);
  }
  if (!t.no) return { test: true, joined: false, open: true, name: a.name, sub: typeof d.sub === 'boolean' ? d.sub : null };
  if (typeof d.sub === 'boolean') { t.sub = d.sub; t.subAt = now; await db.put('ng:test', t); }
  return { test: true, joined: true, no: t.no, name: t.name, ph: false, insta: t.insta, sub: t.sub, grp: t.grp, inv: t.inv, noava: t.noava, check: t.check, link: t.link, need: NEED };
}

/* ---------- часть внутри Durable Object ---------- */
const people = async (db) => [...(await db.list({ prefix: 'ng:p:' })).values()].sort((a, b) => a.no - b.no);
const meta = async (db) => (await db.get('ng:meta')) || { staff: [], syncAt: 0, freeze: null, result: null };
// trial: проба Наиля (ссылка konkurs_proba): видит всё как участник, но в счётчики, список и на колесо не попадает
const isStaff = (p, m, owner) => p.trial === true || p.tgId === String(owner) || m.staff.includes(p.tgId);
const eligible = (p) => p.sub === true && !!p.insta && p.inv >= NEED;
const pub = (p) => ({ no: p.no, name: p.name, ph: !!p.photo });

// что видит участник: одно и то же на сайте и в боте
const view = (p, m, owner) => {
  const win = m.result?.winners.find((w) => w.no === p.no);
  return { joined: true, no: p.no, name: p.name, ph: !!p.photo, insta: p.insta, sub: p.sub, grp: p.grp ?? null, inv: p.inv, noava: p.noava, check: p.check, link: p.link, need: NEED, staff: !p.trial && isStaff(p, m, owner), trial: !!p.trial, syncAt: m.syncAt, prize: win?.prize || '', reserve: !!m.result?.reserves.includes(p.no) };
};
async function addPerson(db, tgId, d, fallback, insta, now, trial = false) {
  const seq = trial ? 'ng:tseq' : 'ng:seq', no = (await db.get(seq)) || (trial ? 9001 : FIRST_NO);
  await db.put(seq, no + 1);
  const p = { no, tgId, name: cleanName(d.profile?.name) || cleanName(fallback) || `Участник ${no}`, photo: d.profile?.photo || '', insta, sub: null, subAt: 0, inv: 0, noava: 0, check: 0, link: '', joined: now, told: 0, toldAt: now, ...(trial ? { trial } : {}) };
  await db.put(`ng:p:${tgId}`, p);
  return p;
}
// Бот участника: tgId подтверждён самим Telegram, сюда попадаем только из обработчика бота.
async function ngBot(self, d, m, c, now, owner) {
  const db = self.db, tgId = String(d.tgId), open = now >= c.start && now < c.freeze && !m.freeze;
  let p = await db.get(`ng:p:${tgId}`);
  if (p) {
    if (typeof d.sub === 'boolean') { p.sub = d.sub; p.subAt = now; }
    if (d.profile?.photo && !p.photo) p.photo = d.profile.photo;
    await db.put(`ng:p:${tgId}`, p);
    return { ...view(p, m, owner), open };
  }
  const wait = await db.get(`ng:w:${tgId}`), trial = d.trial === true || (!!d.phone && !!wait?.trial);
  if (!trial && isStaff({ tgId }, m, owner)) return { staff: true, joined: false };
  if (!d.join || !open) return { joined: false, open };
  let a = await self.byIndex('t', tgId), sync;
  if (!a?.verified) { // на сайте ещё не зарегистрирован: нужен свой номер, как при обычном входе
    if (!d.phone) { await db.put(`ng:w:${tgId}`, { until: now + 86400000, trial }); return { joined: false, open, phone: true }; }
    if (!wait || (wait.until || wait) < now) return { joined: false, open, ignore: true };
    if (String(d.userId) !== tgId) return { joined: false, open, phone: true };
    a = await self.verifiedAccount(tgId, d.phone, d.first, d.nick ? `@${d.nick}` : '');
    await db.delete(`ng:w:${tgId}`);
    sync = self.syncOf(a, { lang: 'ru' }, { owner });
  }
  p = await addPerson(db, tgId, d, a.name, '', now, trial);
  if (typeof d.sub === 'boolean') { p.sub = d.sub; p.subAt = now; await db.put(`ng:p:${tgId}`, p); }
  return { ...view(p, m, owner), open, fresh: true, sync };
}

async function doFreeze(db, m, c, now, owner) {
  if (m.freeze) return m;
  const all = (await people(db)).filter((p) => !isStaff(p, m, owner));
  const pool = all.filter(eligible).map((p) => p.no);
  const fill = pool.length >= PRIZES.length ? [] : all.filter((p) => p.sub === true && !!p.insta && p.inv > 0 && p.inv < NEED)
    .sort((a, b) => b.inv - a.inv || a.no - b.no).map((p) => [p.no, p.inv]);
  const text = listText(pool, fill);
  const show = new Set([...pool, ...fill.map((x) => x[0])]);
  m.freeze = { at: now, pool, fill, text, hash: hex(await sha(text)), round: Math.max(roundAt(c.draw) + 1, roundAt(now) + 3), people: all.filter((p) => show.has(p.no)).map(pub), total: all.length };
  await db.put('ng:meta', m);
  return m;
}

export async function ngAct(self, d, req) {
  const db = self.db, c = d.conf, now = Date.now(), owner = req.owner;
  let m = await meta(db);
  if (d.a === 'public') {
    if (!m.freeze && now >= c.freeze + LATE) m = await doFreeze(db, m, c, now, owner);
    const out = { now, start: c.start, freezeAt: c.freeze, draw: c.draw, prizes: PRIZES, need: NEED, syncAt: m.syncAt };
    if (m.freeze) {
      const { at, hash, round, text, people: list, pool, fill, total } = m.freeze;
      return { ...out, phase: m.result ? 'done' : 'frozen', total, people: list, freeze: { at, hash, round, text, pool: pool.length, fill: fill.length }, result: m.result };
    }
    const all = (await people(db)).filter((p) => !isStaff(p, m, owner));
    return { ...out, phase: now < c.start ? 'soon' : now < c.freeze ? 'open' : 'closing', total: all.length, people: all.filter(eligible).map(pub) };
  }
  if (d.a === 'result') { // случайное число пришло: считаем один раз
    if (!m.freeze || now < c.draw) return {};
    if (!m.result && d.round === m.freeze.round && /^[0-9a-f]{64}$/.test(d.randomness || '')) {
      const r = await pick(d.randomness, m.freeze.pool, m.freeze.fill);
      m.result = { randomness: d.randomness, round: d.round, at: now, ...r };
      await db.put('ng:meta', m);
    }
    return { result: m.result };
  }
  if (d.a === 'ids') { const p = (await people(db)).find((x) => x.no === d.no); return { photo: p?.photo || '' }; }
  if (d.a === 'sync') {
    m.staff = Array.isArray(d.staff) && d.staff.length ? d.staff.map(String) : m.staff;
    const counted = d.counts && typeof d.counts === 'object', tell = [];
    for (const p of await people(db)) {
      let ch = false;
      const link = d.links?.[p.tgId];
      if (link && /^https:\/\/t\.me\/\+[\w-]{5,40}$/.test(link) && link !== p.link) { p.link = link; p.linkNew = true; ch = true; }
      const s = d.subs?.[p.tgId];
      if (s) { p.sub = s.sub; p.subAt = now; ch = true; }
      const g = d.group?.[p.tgId];
      if (typeof g === 'boolean' && g !== p.grp) { p.grp = g; ch = true; }
      if (!m.freeze && counted) { const [ok, noava, check] = d.counts[p.tgId] || [0, 0, 0]; if (ok !== p.inv || noava !== p.noava || check !== p.check) { p.inv = ok; p.noava = noava; p.check = check; ch = true; } }
      // сообщение в бот: появилась ссылка, прибавились друзья (не чаще раза в полчаса) или набралось 10
      if (counted && !m.freeze && now < c.freeze && (p.trial || !isStaff(p, m, owner))) {
        if (p.told === undefined) { p.told = p.inv; p.toldAt = 0; ch = true; }
        const up = p.inv > p.told, full = p.inv >= NEED, was = p.told >= NEED;
        const why = p.linkNew && p.link ? 'link' : full !== was ? (full ? 'full' : 'lost') : up && now - (p.toldAt || 0) > 30 * 60000 ? 'up' : '';
        if (why && tell.length < TELL) { p.told = p.inv; p.toldAt = now; delete p.linkNew; ch = true; tell.push({ tg: p.tgId, why, ...view(p, m, owner) }); }
        else if (p.inv < p.told && !was) { p.told = p.inv; ch = true; }
      }
      if (ch) await db.put(`ng:p:${p.tgId}`, p);
    }
    if (counted) m.syncAt = now;
    let t = await db.get('ng:test');
    const x = d.tst;
    if (t?.no && x && x.since === t.since) { // счёт теста: только если после него не начинали заново
      Object.assign(t, { inv: Number(x.inv) || 0, noava: Number(x.noava) || 0, check: Number(x.check) || 0, grp: !!x.grp });
      if (/^https:\/\/t\.me\/\+[\w-]{5,40}$/.test(x.link || '')) t.link = x.link;
      await db.put('ng:test', t);
    }
    await db.put('ng:meta', m);
    const all = await people(db);
    // в конце приёма подписку на канал проверяем у всех заново
    const stale = all.filter((p) => (now >= c.freeze ? (p.subAt || 0) < c.freeze : p.sub !== true && now - (p.subAt || 0) > 10 * 60000));
    if (d.freeze && now >= c.freeze && !stale.length) m = await doFreeze(db, m, c, now, owner);
    return { ok: true, participants: all.map((p) => ({ tg: p.tgId, no: p.no, link: p.link || '' })), stale: stale.map((p) => p.tgId), frozen: !!m.freeze, result: m.result, tell, test: t?.no ? { tg: t.tgId, link: t.link || '', since: t.since } : null };
  }
  if (d.a === 'bot') return ngBot(self, d, m, c, now, owner);
  if (d.a === 'cards') { // разовая рассылка участникам: каждому один раз на метку key
    const rows = [];
    for (const p of await people(db)) {
      if ((!p.trial && isStaff(p, m, owner)) || p.cards?.includes(d.key)) continue;
      if (d.no && p.no !== d.no) continue;
      if (rows.length >= TELL) break;
      if (d.mark) { p.cards = [...(p.cards || []), d.key]; p.told = p.inv; p.toldAt = now; delete p.linkNew; await db.put(`ng:p:${p.tgId}`, p); }
      rows.push({ tg: p.tgId, ...view(p, m, owner) });
    }
    return { rows };
  }
  if (d.a === 'list') { // раздел «Конкурс» в админке, только чтение; права проверяет worker.js (только владелец)
    const rows = [];
    for (const p of await people(db)) {
      const uid = await db.get(`t:${p.tgId}`); const acc = uid ? await db.get(`a:${uid}`) : null;
      const staff = isStaff(p, m, owner);
      rows.push({ no: p.no, name: p.name, tg: acc?.tg || '', insta: p.insta, sub: p.sub, grp: p.grp ?? null, inv: p.inv, noava: p.noava, check: p.check, joined: p.joined, staff, done: !staff && eligible(p) });
    }
    return { ok: true, need: NEED, syncAt: m.syncAt, total: rows.filter((r) => !r.staff).length, done: rows.filter((r) => r.done).length, rows };
  }
  // дальше только для вошедшего на сайт
  const { a, s } = await self.who(d.token);
  if (!a.tgId || !a.verified || s.via === 'pw') return { error: 'need_tg' };
  const tgId = String(a.tgId), key = `ng:p:${tgId}`;
  if (d.test === true) return self.isAdmin(a, s.via, { owner }) ? ngTest(db, d, a, tgId, now) : { error: 'not_owner' };
  let p = await db.get(key), fresh = false;
  if (d.a === 'who') return { tgId, joined: !!p, subAt: p?.subAt || 0, sub: p?.sub ?? null, photo: !!p?.photo };
  if (d.a === 'join') {
    const insta = cleanInsta(d.insta);
    if (d.insta && !insta) return { error: 'invalid_insta' }; // ник можно сохранить позже, отдельным шагом
    if (!p) {
      if (now < c.start) return { error: 'soon' };
      if (now >= c.freeze || m.freeze) return { error: 'closed' };
      if (d.consent !== true) return { error: 'no_consent' };
      if (isStaff({ tgId }, m, owner)) return { error: 'staff' };
      p = await addPerson(db, tgId, d, a.name, insta, now);
      fresh = true;
    } else if (insta) p.insta = insta;
    await db.put(key, p);
  }
  if (!p) return { joined: false, open: now >= c.start && now < c.freeze && !m.freeze, name: a.name, sub: typeof d.sub === 'boolean' ? d.sub : null };
  if (typeof d.sub === 'boolean') { p.sub = d.sub; p.subAt = now; await db.put(key, p); }
  if (d.profile?.photo && !p.photo) { p.photo = d.profile.photo; await db.put(key, p); }
  return { ...view(p, m, owner), ...(fresh ? { fresh, tg: tgId } : {}) };
}

/* ---------- часть снаружи: Telegram и drand ---------- */
const bot = async (token, method, body) => {
  if (!token) return { ok: false };
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  return r ? r.json().catch(() => ({ ok: false })) : { ok: false };
};
// подписка на канал: отвечает бот, который в канале админ; если ни один не админ, вернём null («проверяется»)
async function subscribed(tokens, tgId) {
  for (const t of tokens) {
    const r = await bot(t, 'getChatMember', { chat_id: CHANNEL, user_id: Number(tgId) });
    if (!r.ok) continue;
    const x = r.result;
    return ['creator', 'administrator', 'member'].includes(x.status) || (x.status === 'restricted' && !!x.is_member);
  }
  return null;
}
async function profile(env, tgId) {
  const [chat, ph] = await Promise.all([bot(env.BOT_TOKEN, 'getChat', { chat_id: Number(tgId) }), bot(env.BOT_TOKEN, 'getUserProfilePhotos', { user_id: Number(tgId), limit: 1 })]);
  return { name: chat.ok ? [chat.result.first_name, chat.result.last_name].filter(Boolean).join(' ') : '', photo: ph.ok ? ph.result.photos?.[0]?.[0]?.file_id || '' : '' };
}

/* ---------- бот участника (@psshop_zayavki_bot) ---------- */
const PAGE = 'https://psshop.uz/konkurs/';
const H = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const HEAD = { fresh: '🎉 <b>Вы участвуете в конкурсе PS SHOP!</b>', link: '🔗 <b>Ваша личная ссылка готова</b>', up: '👥 <b>У вас новые приглашённые</b>', full: '🏆 <b>10 друзей засчитано!</b>', lost: '⚠️ <b>Кто-то из друзей вышел из группы</b>' };
export function card(v, why = '') {
  const left = Math.max(0, v.need - v.inv), full = Math.min(v.need, v.inv);
  const todo = [];
  if (v.sub !== true) todo.push('подписаться на канал @psshopgo');
  if (!v.insta) todo.push('подписаться на Instagram @psshop.uz и написать свой ник на странице конкурса');
  if (v.grp === false) todo.push('вступить в группу @psshopprime');
  if (left) todo.push(`пригласить в группу ещё ${left}`);
  const text = [
    HEAD[why] || '🎁 <b>Вы участвуете в конкурсе PS SHOP</b>',
    ...(v.trial ? ['🧪 Это проба: в конкурс и на колесо вы не попадаете'] : []), `Ваш номер: <b>${v.no}</b>`, '',
    `${v.sub === true ? '✅' : v.sub === false ? '❌' : '⏳'} Канал @psshopgo`,
    v.insta ? `✅ Instagram: ник ${H(v.insta)}` : '❌ Instagram: нет вашего ника',
    `${v.grp === true ? '✅' : v.grp === false ? '❌' : '⏳'} Группа @psshopprime`,
    `${left ? '❌' : '✅'} Приглашено: <b>${v.inv} из ${v.need}</b>`,
    '🟩'.repeat(full) + '⬜'.repeat(v.need - full),
    ...(v.check ? [`На проверке: ${v.check}`] : []), ...(v.noava ? [`Без аватарки, не считаются: ${v.noava}`] : []), '',
    ...(todo.length ? ['<b>Осталось:</b>', ...todo.map((x) => `• ${x}`)] : ['<b>Всё сделано, вы на колесе!</b> Друзья должны остаться в группе до розыгрыша.']), '',
    ...(v.link ? [`Ваша ссылка для друзей:\n${H(v.link)}`, 'Можно и самому добавить друзей в группу, они тоже считаются.', '⏱ Новый друг появляется в счёте через 5–10 минут.'] : left ? ['Личную ссылку для друзей пришлю сюда в течение 10 минут.'] : []), '',
    '📆 Участвовать можно до 5 января, 20:50. Колесо в 21:00.',
  ].join('\n').replace(/\n{3,}/g, '\n\n');
  const kb = [];
  if (v.link) kb.push([{ text: '📤 Пригласить друзей', url: `https://t.me/share/url?url=${encodeURIComponent(v.link)}&text=${encodeURIComponent('Вступай в группу PS SHOP Prime')}` }]);
  const go = [];
  if (v.sub !== true) go.push({ text: 'Канал', url: 'https://t.me/psshopgo' });
  if (v.grp !== true) go.push({ text: 'Группа', url: 'https://t.me/psshopprime' });
  if (!v.insta) go.push({ text: 'Instagram', url: 'https://www.instagram.com/psshop.uz/' });
  if (go.length) kb.push(go);
  kb.push([{ text: v.insta ? '🎡 Страница конкурса' : '✍️ Написать ник Instagram', web_app: { url: PAGE } }], [{ text: '🔄 Обновить', callback_data: 'ng:me' }]);
  return { text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } };
}
const plain = (text, kb) => ({ text, parse_mode: 'HTML', disable_web_page_preview: true, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) });
const INVITE = `🎁 <b>Новогодний конкурс PS SHOP</b>

Разыгрываем 5 призов:
1. Фиолетовый DualSense
2. GTA 6 Ultimate
3. PS Plus Deluxe на 1 месяц
4. Игра Mafia 2
5. Ваучер 50% на одну игру

Что нужно: подписаться на канал и Instagram, вступить в группу Prime и пригласить туда 10 друзей. Я покажу, что сделано и сколько осталось.

📆 Колесо 5 января в 21:00.

Нажимая «Участвовать», вы соглашаетесь с <a href="${PAGE}#rules">правилами</a>: имя, аватарка и номер будут видны на колесе.`;
const botScreen = (r, trial) => (r.joined ? card(r, r.fresh ? 'fresh' : '') : r.staff ? plain('Команда PS SHOP в конкурсе не участвует.')
  : !r.open ? plain('Приём участников закончен. Колесо 5 января в 21:00.', [[{ text: '🎡 Страница конкурса', web_app: { url: PAGE } }]])
    : plain((trial ? '🧪 Проба, в конкурсе не засчитывается\n\n' : '') + INVITE, [[{ text: '✅ Участвовать', callback_data: trial ? 'ng:proba' : 'ng:join' }], [{ text: '🎡 Страница конкурса', web_app: { url: PAGE } }]]));
// обработчик бота: true, если сообщение или кнопка про конкурс
export async function konkursBot(env, u, { authCall, postToken, saveClient, normPhone }) {
  const q = u.callback_query, msg = u.message, from = (q || msg)?.from;
  const chat = (q ? q.message : msg)?.chat;
  if (!from || chat?.type !== 'private') return false;
  const op = q ? /^ng:(me|join|proba)$/.exec(q.data || '')?.[1] : msg.contact ? 'phone' : /^(\/start\s+konkurs(_proba)?|\/konkurs(@\w+)?|конкурс)\s*$/i.test((msg.text || '').trim()) ? 'start' : '';
  if (!op) return false;
  const call = (d) => authCall(env, 'ng', { conf: conf(env), a: 'bot', tgId: from.id, ...d });
  const send = (body) => bot(env.BOT_TOKEN, 'sendMessage', { chat_id: chat.id, ...body });
  const sub = await subscribed([await postToken(env), env.BOT_TOKEN].filter(Boolean), from.id);
  const d = sub === null ? {} : { sub };
  const trial = op === 'proba' || (op === 'start' && /konkurs_proba/.test(msg.text));
  if (trial) d.trial = true;
  if (op === 'join' || op === 'proba' || op === 'phone') Object.assign(d, { join: true, profile: await profile(env, from.id) });
  if (op === 'phone') Object.assign(d, { userId: msg.contact.user_id, phone: normPhone(`+${String(msg.contact.phone_number || '').replace(/\D/g, '')}`), first: from.first_name, nick: from.username });
  const r = await call(d);
  if (r.error) { if (q) await bot(env.BOT_TOKEN, 'answerCallbackQuery', { callback_query_id: q.id, text: 'Не получилось, попробуйте ещё раз', show_alert: true }); return op !== 'phone'; }
  if (op === 'phone' && (r.ignore || (r.joined && !r.fresh) || r.staff || !r.open)) return false;
  if (r.sync) await saveClient(env, r.sync).catch(() => {});
  if (r.phone) {
    await send({ ...plain('Остался один шаг: подтвердите свой номер кнопкой внизу 👇\n\nТак вы регистрируетесь на psshop.uz. Номер никому не показываем. Отправляя его, вы соглашаетесь на <a href="https://psshop.uz/ru/privacy/">обработку персональных данных</a>.'),
      reply_markup: { keyboard: [[{ text: '📱 Отправить мой номер', request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
  } else if (op === 'me' && r.joined) {
    await bot(env.BOT_TOKEN, 'editMessageText', { chat_id: chat.id, message_id: q.message.message_id, ...card(r) });
  } else {
    if (op === 'phone') await send({ text: 'Номер получен ✅', reply_markup: { remove_keyboard: true } });
    await send(botScreen(r, trial));
  }
  if (q) await bot(env.BOT_TOKEN, 'answerCallbackQuery', { callback_query_id: q.id, text: op === 'me' ? 'Обновлено. Приглашённых считаю раз в 5 минут' : '' });
  return true;
}

const PROMO = '<b>Жми кнопку для участия</b> 👇';
// пост с живыми цифрами (Наиль 1.01): сколько участвует и 5 призов на всех
export const chancePost = (total) => `🎁 <b>НОВОГОДНИЙ КОНКУРС PS SHOP</b>

🏆 Победителей: <b>${PRIZES.length}</b>
👥 Сейчас участвует: <b>${total}</b>
🎯 Шанс выиграть: <b>${String(Math.min(100, Math.round(PRIZES.length / Math.max(total, 1) * 1000) / 10)).replace('.', ',')}%</b>

🔄 Выиграл игру, а она уже есть? Обменяем на другую такой же цены или дешевле.

📆 Колесо 5 января в 21:00.

<b>Участвуй</b> 👇`;
export async function handleKonkurs(req, env, h, { authCall, agentAuth, postToken }) {
  const url = new URL(req.url), op = url.pathname.slice('/konkurs/'.length), c = conf(env);
  const out = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h } });
  const call = (d) => authCall(env, 'ng', { conf: c, ...d });
  const tokens = async () => [await postToken(env), env.BOT_TOKEN].filter(Boolean);

  if (req.method === 'GET' && op === 'state') {
    const s = await call({ a: 'public' });
    if (s.phase === 'frozen' && s.now >= c.draw) {
      const r = await fetch(`https://api.drand.sh/${DRAND.hash}/public/${s.freeze.round}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r?.randomness) { const got = await call({ a: 'result', round: Number(r.round), randomness: r.randomness }); if (got.result) { s.result = got.result; s.phase = 'done'; } }
    }
    return out(s);
  }
  const ava = /^ava\/(\d{4,7})$/.exec(op);
  if (req.method === 'GET' && ava) {
    const { photo } = await call({ a: 'ids', no: Number(ava[1]) });
    const f = photo ? await bot(env.BOT_TOKEN, 'getFile', { file_id: photo }) : null;
    const img = f?.ok ? await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${f.result.file_path}`) : null;
    if (!img?.ok) return new Response(null, { status: 404, headers: h });
    return new Response(img.body, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' } });
  }
  if (req.method !== 'POST') return out({ error: 'not_found' }, 404);
  let d;
  try { const t = await req.text(); if (t.length > (op === 'sync' ? 400000 : 2000)) throw 0; d = JSON.parse(t || '{}'); if (!d || typeof d !== 'object') throw 0; } catch { return out({ error: 'bad' }, 400); }

  if (op === 'sync') {
    if (!(await agentAuth(req, env))) return out({ error: 'forbidden' }, 403);
    const data = { a: 'sync', staff: d.staff, links: d.links, counts: d.counts, group: d.group, tst: d.tst, freeze: d.freeze === true };
    let r = await call(data);
    const first = r;
    if (r.stale?.length) {
      const t = await tokens(), subs = {};
      for (const tg of r.stale.slice(0, RECHECK)) { const sub = await subscribed(t, tg); if (sub !== null) subs[tg] = { sub }; }
      if (Object.keys(subs).length) r = await call({ a: 'sync', subs, freeze: data.freeze });
    }
    for (const { tg, why, ...v } of first.tell || []) await bot(env.BOT_TOKEN, 'sendMessage', { chat_id: Number(tg), ...card(v, why) });
    return out({ ...r, tell: (first.tell || []).length, stale: r.stale?.length || 0 });
  }
  if (op === 'cards') { // рассылка «что у вас осталось» текущим участникам, зовёт только наш скрипт
    if (!(await agentAuth(req, env))) return out({ error: 'forbidden' }, 403);
    if (!/^[a-z0-9-]{3,30}$/.test(d.key || '')) return out({ error: 'bad' }, 400);
    const { rows = [] } = await call({ a: 'cards', key: d.key, no: Number(d.no) || 0, mark: d.send === true });
    const res = [];
    for (const { tg, ...v } of rows) {
      const r = d.send === true ? await bot(env.BOT_TOKEN, 'sendMessage', { chat_id: Number(tg), ...card(v) }) : null;
      res.push({ no: v.no, inv: v.inv, sub: v.sub, insta: !!v.insta, grp: v.grp, link: !!v.link, sent: r ? !!r.ok : null, err: r && !r.ok ? String(r.description || '').slice(0, 80) : '' });
    }
    return out({ ok: true, rows: res });
  }
  if (op === 'promo') { // образец рассылки с кнопкой: бот присылает его только владельцу, дальше пересылает наш скрипт
    if (!(await agentAuth(req, env))) return out({ error: 'forbidden' }, 403);
    const r = await bot(env.BOT_TOKEN, 'sendPhoto', { chat_id: env.CHAT_ID, photo: `https://psshop.uz/static/img/ng-lichka.jpg?v=${String(d.v || 1).replace(/\W/g, '')}`, caption: d.post === true ? chancePost((await call({ a: 'public' })).total) : PROMO, parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [[{ text: '🎁 УЧАСТВОВАТЬ', url: 'https://t.me/psshop_zayavki_bot?start=konkurs' }]] } });
    return out({ ok: !!r.ok, id: r.result?.message_id || 0, err: r.ok ? '' : String(r.description || '').slice(0, 120) });
  }
  const allowed = (env.ALLOWED || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!allowed.includes(req.headers.get('Origin') || '') || !['me', 'join', 'reset'].includes(op)) return out({ error: 'forbidden' }, 403);
  const token = d.token, test = d.test === true;
  if (op === 'reset' && !test) return out({ error: 'forbidden' }, 403);
  const who = await call({ a: 'who', token, test });
  if (who.error) return out({ error: who.error }, who.error === 'auth' ? 401 : 400);
  if (op === 'reset') { const r = await call({ a: 'reset', token, test }); return out(r, r.error ? 400 : 200); }
  const extra = {};
  // подписку проверяем при регистрации и не чаще раза в 30 секунд; по кнопке «Проверить» и возврату на страницу сразу
  if (op === 'join' || !who.joined || Date.now() - who.subAt > (d.check === true ? 3000 : 30000)) {
    const sub = await subscribed(await tokens(), who.tgId);
    if (sub !== null) extra.sub = sub;
  }
  if (!who.photo && (op === 'join' || who.joined)) extra.profile = await profile(env, who.tgId);
  const r = await call({ a: op === 'join' ? 'join' : 'me', token, test, insta: d.insta, consent: d.consent === true, ...extra });
  const { fresh, tg, ...pubR } = r;
  if (fresh) await bot(env.BOT_TOKEN, 'sendMessage', { chat_id: Number(tg), ...card(pubR, 'fresh') }); // подтверждение участия в бот
  return out(pubR, r.error === 'auth' ? 401 : r.error ? 400 : 200);
}
