// А36 (10.12): «🔎 Найти игру» находил не то объявление. Проверка на снимке реального каталога канала (test/fixtures/chindex.json).
// Нейросеть подменена: 1) «умная» — даёт официальное название; 2) «глупая» — повторяет как сказал (как при сбое ИИ).
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { loadWorker, makeEnv, ctx } from './helpers.mjs';
const W = await loadWorker();
const here = path.dirname(fileURLToPath(import.meta.url));
const CH = fs.readFileSync(path.join(here, 'fixtures', 'chindex.json'), 'utf8');
const SMART = {
  'GTA 5': 'Grand Theft Auto V', 'GTA 6': 'Grand Theft Auto VI', 'ГТА 5': 'Grand Theft Auto V', 'FC 26': 'EA Sports FC 26', 'фифа 26': 'EA Sports FC 26',
  'God of War': 'God of War', 'God of War Ragnarok': 'God of War Ragnarök', 'Человек-паук 2': "Marvel's Spider-Man 2", 'Spider-Man': "Marvel's Spider-Man",
  'Mafia': 'Mafia', 'RDR 2': 'Red Dead Redemption 2', 'Uncharted': 'Uncharted', 'It Takes Two': 'It Takes Two',
};
async function find(q, smart) {
  const env = makeEnv(); await env.STORE.put('tgpost:chindex', CH); await env.STORE.put('tgpost:supindex', '[]'); await env.STORE.put('tgpost:testkey', 'k');
  env.AI = { run: async (m, o) => { const c = o.messages[0].content; const s = (c.match(/Текст: «([^»]*)»/) || [])[1];
    if (s === undefined) return { response: '[0]' };
    const off = smart ? SMART[s] || s : s; return { response: JSON.stringify([{ said: s, official: off, ru: '', series: !/\d/.test(off) }]) }; } };
  const r = await W.fetch(new Request(`https://x/tgpost/findtest?key=k&q=${encodeURIComponent(q)}`), env, ctx);
  return (await r.json())[0];
}
const ids = (a) => (a || []).map((x) => Number(x.split(':')[0]));
// [запрос, ждём одно объявление id] или [запрос, null, ждём список id]
const CASES = [
  ['GTA 5', 374], ['ГТА 5', 374], ['гта5', 374], ['GTA V', 374], ['GTA 6', 1276],
  ['FC 26', 301], ['FIFA 26', 301], ['фифа 26', 301],
  ['God of War', 581], ['God of War Ragnarok', 580], ['год оф вар рагнарек', 580],
  ['Человек-паук 2', 196], ['Spider-Man 2', 196], ['Spider-Man', 1366], ['человек паук', 1366],
  ['RDR 2', 772], ['рдр2', 772], ['It Takes Two', 180],
  ['Mafia', null, [762, 318]], ['мафия', null, [762, 318]], ['Uncharted', null, [92, 1369]], ['анчартед', null, [92, 1369]],
  ['гта', null, [1276, 374, 531]],
];
for (const smart of [true, false]) for (const [q, one, list] of CASES) test(`${smart ? 'ИИ' : 'без ИИ'}: «${q}»`, async () => {
  const r = await find(q, smart);
  if (one) { assert.deepEqual(ids(r.posts), [one], JSON.stringify(r)); assert.equal(r.choices, undefined); }
  else { assert.deepEqual(ids(r.posts), []); assert.deepEqual(ids(r.choices), list, JSON.stringify(r)); }
});
test('новость «Сегодня GTA исполнилось 29 лет» не считается объявлением', async () => {
  const r = await find('гта', true);
  assert.ok(!ids(r.choices).includes(1315));
});
