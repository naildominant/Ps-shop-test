// Новогодний конкурс: node test/konkurs.test.mjs (Telegram и drand подменены, наружу ничего не уходит)
import test from 'node:test'; import assert from 'node:assert/strict';
import { loadWorker, KV, makeEnv, ctx, OWNER } from './helpers.mjs';
import { fakeDO, fakeOutside, login } from './konkurs-fake.mjs';
import { pick, listText, roundAt } from '../konkurs.js';

const ORIGIN = 'https://psshop.uz', AGENT = 'agent-test-token';
const iso = (ms) => new Date(Date.now() + ms).toISOString();

async function setup() {
  const worker = await loadWorker();
  const env = makeEnv({ NG_START: iso(-3600000), NG_FREEZE: iso(3600000), NG_DRAW: iso(4200000) });
  await env.STORE.put('tgpost:gh', AGENT);
  const auth = await fakeDO(env);
  const call = async (path, body, headers = {}) => {
    const r = await worker.fetch(new Request('https://w.test' + path, body ? { method: 'POST', headers: { Origin: ORIGIN, ...headers }, body: JSON.stringify(body) } : {}), env, ctx);
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const sync = (body) => call('/konkurs/sync', body, { Authorization: `Bearer ${AGENT}` });
  return { env, auth, call, sync };
}
const users = { 11: 'Алишер', 12: 'Дина @hack t.me/x', 13: 'Тимур', [OWNER]: 'Наиль' };

test('регистрация: только через Telegram, один номер на человека, имя без ссылок', async () => {
  const out = fakeOutside({ users, members: ['11', '13'] });
  try {
    const { auth, call } = await setup();
    const a = await login(auth, 11, users[11]), b = await login(auth, 12, users[12]);
    assert.equal((await call('/konkurs/join', { token: a, insta: 'не то', consent: true })).data.error, 'invalid_insta');
    assert.equal((await call('/konkurs/join', { token: a, insta: 'ali' })).data.error, 'no_consent');
    const r = (await call('/konkurs/join', { token: a, insta: '@Ali.uz', consent: true })).data;
    assert.deepEqual([r.no, r.insta, r.sub, r.inv], [1001, 'ali.uz', true, 0]);
    assert.equal((await call('/konkurs/join', { token: a, insta: 'ali2', consent: true })).data.no, 1001);
    const d = (await call('/konkurs/join', { token: b, insta: 'dina', consent: true })).data;
    assert.deepEqual([d.no, d.sub, d.name], [1002, false, 'Дина']);
    assert.equal((await call('/konkurs/me', { token: 'x'.repeat(30) })).status, 401);
    assert.equal((await call('/konkurs/join', { token: a, insta: 'ali', consent: true }, { Origin: 'https://evil.test' })).status, 403);
    const pw = await auth.op('register', { name: 'Пароль', phone: '+998901112233', password: 'secret123', console: 'PS5', consent: true });
    assert.equal((await call('/konkurs/me', { token: pw.token })).data.error, 'need_tg');
    const pub = (await call('/konkurs/state')).data;
    assert.equal(pub.total, 2);
    assert.ok(!JSON.stringify(pub).match(/998|"tg|@/), 'наружу нет телефонов, tg id и @');
  } finally { out.restore(); }
});

test('подсчёт, фиксация списка и колесо', async () => {
  const out = fakeOutside({ users, members: ['11', '12', '13', String(OWNER)] });
  try {
    const { env, auth, call, sync } = await setup();
    for (const id of [11, 12, 13, OWNER]) await call('/konkurs/join', { token: await login(auth, id, users[id]), insta: 'n' + id, consent: true });
    assert.equal((await call('/konkurs/sync', {})).status, 403);
    assert.equal((await sync({})).data.participants.length, 3, 'владельца не регистрируем');
    await sync({ links: { 11: 'https://t.me/+AbCdEf12345', 12: 'http://evil' }, counts: { 11: [12, 1, 0], 12: [3, 0, 0], 13: [7, 0, 0], [OWNER]: [99, 0, 0] } });
    let s = (await call('/konkurs/state')).data;
    assert.deepEqual(s.people.map((p) => p.no), [1001], 'владелец не участвует');
    assert.equal(s.freeze, undefined);
    env.NG_FREEZE = iso(-1000); env.NG_DRAW = iso(60000);
    assert.equal((await call('/konkurs/join', { token: await login(auth, 14, 'Поздний'), insta: 'late', consent: true })).data.error, 'closed');
    const f = (await sync({ counts: { 11: [12, 1, 0], 12: [3, 0, 0], 13: [7, 0, 0] }, freeze: true })).data;
    assert.equal(f.frozen, true);
    await sync({ counts: { 12: [50, 0, 0] } }); // после фиксации счёт не меняется
    s = (await call('/konkurs/state')).data;
    assert.equal(s.freeze.text, listText([1001], [[1003, 7], [1002, 3]]));
    assert.equal(s.result, null);
    assert.equal(out.drand.length, 0, 'до времени колеса случайное число не берём');
    env.NG_DRAW = iso(-1000);
    s = (await call('/konkurs/state')).data;
    assert.equal(s.phase, 'done');
    assert.deepEqual(s.result.winners.map((w) => w.no), [1001, 1003, 1002], 'сначала выполнившие, потом добор');
    assert.equal(out.drand[0], s.freeze.round);
    const again = (await call('/konkurs/state')).data;
    assert.deepEqual(again.result, s.result);
    assert.equal(out.drand.length, 1);
  } finally { out.restore(); }
});

test('розыгрыш повторяется по тем же данным, без повторов', async () => {
  const pool = Array.from({ length: 40 }, (_, i) => 1001 + i), r = 'ab'.repeat(32);
  const a = await pick(r, pool, []), b = await pick(r, pool, []);
  assert.deepEqual(a, b);
  assert.equal(new Set([...a.winners.map((w) => w.no), ...a.reserves]).size, 10);
  assert.notDeepEqual((await pick('cd'.repeat(32), pool, [])).winners, a.winners);
  assert.deepEqual(await pick(r, [], []), { winners: [], reserves: [] });
  assert.equal(roundAt(1692803367000), 1);
});

test('номер без ника, ник отдельным шагом, статус группы от скрипта, проверка канала по кнопке', async () => {
  const out = fakeOutside({ users, members: [] });
  try {
    const { auth, call, sync } = await setup();
    const t = await login(auth, 11, users[11]);
    assert.equal((await call('/konkurs/me', { token: t })).data.sub, false, 'канал виден ещё до номера');
    let r = (await call('/konkurs/join', { token: t, consent: true })).data;
    assert.deepEqual([r.joined, r.insta, r.grp], [true, '', null]);
    await sync({ counts: { 11: [10, 0, 0] }, group: { 11: true }, subs: {} });
    assert.equal((await call('/konkurs/me', { token: t })).data.grp, true);
    assert.equal((await call('/konkurs/state')).data.people.length, 0, 'без ника Instagram на колесо не попадает');
    r = (await call('/konkurs/join', { token: t, insta: '@ali.uz', consent: true })).data;
    assert.deepEqual([r.insta, r.no], ['ali.uz', 1001]);
  } finally { out.restore(); }
});

test('список участников: только владелец, без входа и чужим не отдаётся', async () => {
  const out = fakeOutside({ users, members: ['11'] });
  try {
    const { auth, call, sync } = await setup();
    const t = await login(auth, 11, users[11]);
    await call('/konkurs/join', { token: t, insta: 'ali', consent: true });
    await sync({ counts: { 11: [4, 1, 0] }, group: { 11: true } });
    const list = (token) => call('/auth/admKonkurs', { token });
    for (const bad of [undefined, 'x'.repeat(40), t]) { const r = await list(bad); assert.equal(r.status, 401); assert.equal(r.data.rows, undefined); }
    const pw = await auth.op('register', { name: 'Пароль', phone: '+998901112233', password: 'secret123', console: 'PS5', consent: true });
    assert.equal((await list(pw.token)).status, 401);
    const boss = await login(auth, OWNER, 'Наиль');
    assert.equal((await call('/auth/admKonkurs', { token: boss }, { Origin: 'https://evil.test' })).status, 403);
    const r = (await list(boss)).data;
    assert.deepEqual([r.total, r.done, r.rows[0].no, r.rows[0].insta, r.rows[0].sub, r.rows[0].grp, r.rows[0].inv, r.rows[0].noava], [1, 0, 1001, 'ali', true, true, 4, 1]);
    assert.ok(!JSON.stringify(r).includes('998'), 'телефонов в списке нет');
    assert.ok(!JSON.stringify((await call('/konkurs/state')).data).includes('ali'), 'ник Instagram наружу не виден');
    assert.equal((await call('/konkurs/list')).status, 404);
  } finally { out.restore(); }
});

test('тест владельца: только он, отдельно от участников и колеса, сброс не трогает чужих', async () => {
  const out = fakeOutside({ users, members: ['11', String(OWNER)] });
  try {
    const { env, auth, call, sync } = await setup();
    const u = await login(auth, 11, users[11]), boss = await login(auth, OWNER, 'Наиль');
    await call('/konkurs/join', { token: u, insta: 'ali', consent: true });
    for (const [path, body] of [['me', {}], ['join', { insta: 'x', consent: true }], ['reset', {}]]) assert.ok((await call('/konkurs/' + path, { token: u, test: true, ...body })).data.error, path);
    assert.equal((await call('/konkurs/me', { test: true })).status, 401);
    assert.equal((await call('/konkurs/reset', { token: boss })).status, 403);
    assert.equal((await call('/konkurs/join', { token: boss, insta: 'boss', consent: true })).data.error, 'staff', 'без теста владелец по-прежнему не участвует');
    const j = (await call('/konkurs/join', { token: boss, test: true, consent: true })).data;
    assert.deepEqual([j.test, j.no, j.sub, j.inv], [true, 'ТЕСТ', true, 0]);
    let s = (await sync({})).data;
    assert.equal(s.participants.length, 1); assert.equal(s.test.tg, String(OWNER));
    await sync({ tst: { since: s.test.since, link: 'https://t.me/+TestAbc123', inv: 12, noava: 0, check: 0, grp: true } });
    await call('/konkurs/join', { token: boss, test: true, insta: 'boss', consent: true });
    const me = (await call('/konkurs/me', { token: boss, test: true })).data;
    assert.deepEqual([me.inv, me.grp, me.link, me.insta], [12, true, 'https://t.me/+TestAbc123', 'boss']);
    const pub = (await call('/konkurs/state')).data;
    assert.deepEqual([pub.total, pub.people.length], [1, 0]);
    const adm = (await call('/auth/admKonkurs', { token: boss })).data;
    assert.deepEqual([adm.total, adm.done, adm.rows.length], [1, 0, 1]);
    assert.equal((await call('/konkurs/reset', { token: boss, test: true })).data.ok, true);
    assert.equal((await call('/konkurs/me', { token: boss, test: true })).data.joined, false);
    await sync({ tst: { since: s.test.since, inv: 12, grp: true } }); // старый счёт после сброса не возвращается
    assert.equal((await call('/konkurs/join', { token: boss, test: true, consent: true })).data.inv, 0);
    assert.equal((await call('/konkurs/me', { token: u })).data.no, 1001);
    env.NG_FREEZE = iso(-1000);
    await sync({ counts: { 11: [3, 0, 0] }, freeze: true });
    s = (await call('/konkurs/state')).data;
    assert.equal(s.total, 1); assert.ok(!s.freeze.text.includes('ТЕСТ'));
  } finally { out.restore(); }
});

test('бот: участие в одно нажатие, прогресс, сообщения без спама', async () => {
  const out = fakeOutside({ users: { ...users, 21: 'Новый' }, members: ['11', '21'] });
  const sent = []; const f0 = globalThis.fetch;
  globalThis.fetch = (u, i) => { const m = String(u).split('/').pop(); if (/sendMessage|editMessageText|answerCallbackQuery/.test(m)) sent.push({ m, ...JSON.parse(i.body) }); return f0(u, i); };
  try {
    const { env, auth, call, sync } = await setup();
    await env.STORE.put('orderbot:secret', 'sec');
    const worker = await loadWorker();
    const upd = async (x) => { sent.length = 0; const r = await worker.fetch(new Request('https://w.test/orderbot', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': 'sec' }, body: JSON.stringify(x) }), env, ctx); assert.equal(r.status, 200); return [...sent]; };
    const from = { id: 21, first_name: 'Новый', username: 'novyi_21' }, chat = { id: 21, type: 'private' };
    const btn = (data) => upd({ callback_query: { id: 'q', from, data, message: { message_id: 5, chat } } });
    const contact = (user_id) => upd({ message: { from, chat, contact: { user_id, phone_number: '998901234567' } } });
    let s = await upd({ message: { from, chat, text: '/start konkurs' } });
    assert.match(s[0].text, /5 призов/); assert.equal(s[0].reply_markup.inline_keyboard[0][0].callback_data, 'ng:join');
    s = await btn('go:konkurs'); assert.ok(s.some((x) => x.m === 'answerCallbackQuery')); assert.ok(s.some((x) => x.m === 'sendMessage' && /5 призов/.test(x.text)), 'кнопка «Конкурс» из приветствия');
    s = await btn('ng:join'); assert.ok(s[0].reply_markup.keyboard[0][0].request_contact);
    s = await contact(99); assert.ok(!s.some((x) => /Вы участвуете/.test(x.text || '')), 'чужой номер не подходит');
    s = await contact(21); assert.ok(s.some((x) => /Вы участвуете/.test(x.text) && /0 из 10/.test(x.text)));
    s = await btn('ng:me'); assert.equal(s[0].m, 'editMessageText');
    // сайт: новый участник получает подтверждение в бот, в ответ сайту лишнее не уходит
    sent.length = 0;
    const j = (await call('/konkurs/join', { token: await login(auth, 11, users[11]), insta: 'ali', consent: true })).data;
    assert.equal(j.tg, undefined); assert.equal(sent.filter((x) => x.chat_id === 11 && /Вы участвуете/.test(x.text)).length, 1);
    const tick = async (n) => { sent.length = 0; await sync({ links: { 11: 'https://t.me/+AbCdEf12345' }, counts: { 11: [n, 0, 0] }, group: { 11: true, 21: false } }); return sent.filter((x) => x.chat_id === 11).map((x) => x.text); };
    let t = await tick(0); assert.match(t[0], /ссылка готова/); assert.equal((await tick(0)).length, 0);
    assert.equal((await tick(3)).length, 0, 'не чаще раза в полчаса');
    t = await tick(10); assert.match(t[0], /10 друзей засчитано/); assert.match(t[0], /Всё сделано/); assert.equal((await tick(10)).length, 0);
    t = await tick(9); assert.match(t[0], /вышел/);
    // проба Наиля: всё как у участника, но в счёт и список не идёт
    const before = (await call('/konkurs/state')).data.total;
    from.id = 31; chat.id = 31;
    s = await upd({ message: { from, chat, text: '/start konkurs_proba' } }); assert.match(s[0].text, /Проба/); assert.equal(s[0].reply_markup.inline_keyboard[0][0].callback_data, 'ng:proba');
    await btn('ng:proba'); s = await upd({ message: { from, chat, contact: { user_id: 31, phone_number: '998907654321' } } });
    assert.ok(s.some((x) => /Это проба/.test(x.text) && /9001/.test(x.text)));
    sent.length = 0; await sync({ links: { 31: 'https://t.me/+ProbaLink123' }, counts: { 11: [9, 0, 0], 31: [12, 0, 0] } });
    assert.ok(sent.some((x) => x.chat_id === 31 && /Приглашено: <b>12 из 10/.test(x.text)));
    const pub = (await call('/konkurs/state')).data; assert.equal(pub.total, before); assert.ok(!pub.people.some((x) => x.no === 9001), 'проба не на колесе');
    // рассылка участникам: только наш скрипт, каждому один раз
    assert.equal((await call('/konkurs/cards', { key: 'test-1', send: true })).status, 403);
    const cards = (b) => call('/konkurs/cards', b, { Authorization: `Bearer ${AGENT}` });
    sent.length = 0; assert.equal((await cards({ key: 'test-1' })).data.rows.length, 3); assert.equal(sent.length, 0, 'без send только список');
    assert.equal((await cards({ key: 'test-1', send: true })).data.rows.filter((r) => r.sent).length, 3);
    assert.equal((await cards({ key: 'test-1', send: true })).data.rows.length, 0);
    env.NG_FREEZE = iso(-1000);
    const fr = (await sync({ counts: { 11: [12, 0, 0], 31: [12, 0, 0] }, freeze: true })).data; assert.equal(fr.frozen, true);
    assert.equal((await call('/konkurs/state')).data.freeze.text, listText([1002], []), 'в списке колеса пробы нет');
  } finally { globalThis.fetch = f0; out.restore(); }
});
