/* Кабинет Prime: цены, себестоимость, склад, курьеры, задачи, клиенты. Живёт в том же Durable Object, что и вход
 * (записи сразу видны всем, в отличие от KV). Ничего не удаляется: курьер и клиент отключаются, история остаётся. */
const EMPTY = () => ({ items: {}, couriers: [], deliveries: {}, sales: {}, tasks: [], clients: [], log: [], seq: 0 });
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
const whole = (v, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
const itemId = (v) => (/^prime:[a-z0-9-]{1,60}$/.test(String(v || '')) ? String(v) : '');

export async function primeLoad(db) { return (await db.get('prime')) || EMPTY(); }
const save = async (db, p) => { p.log = p.log.slice(-500); await db.put('prime', p); };

// Цены для сборки сайта: только то, что и так видно покупателю.
export async function primePrices(db) {
  const p = await primeLoad(db); const out = {};
  for (const [id, x] of Object.entries(p.items)) if (x.from || x.variants) out[id] = { ...(x.from ? { from: x.from } : {}), ...(x.variants ? { variants: x.variants } : {}) };
  return out;
}

// Продажа списывает остаток, отмена возвращает. Повторный вызов по той же заявке ничего не меняет.
export async function primeSale(db, { n, sold, items }, by) {
  const p = await primeLoad(db); const key = String(n);
  if (sold && !p.sales[key]) {
    const taken = [];
    for (const id of items || []) {
      const x = p.items[itemId(id)];
      if (x && Number.isInteger(x.stock)) { x.stock -= 1; taken.push(id); }
    }
    if (!taken.length) return false;
    p.sales[key] = taken;
    p.log.push({ t: Date.now(), by, what: 'sale', n: Number(n), ids: taken });
  } else if (!sold && p.sales[key]) {
    for (const id of p.sales[key]) if (p.items[id] && Number.isInteger(p.items[id].stock)) p.items[id].stock += 1;
    p.log.push({ t: Date.now(), by, what: 'unsale', n: Number(n), ids: p.sales[key] });
    delete p.sales[key];
  } else return false;
  await save(db, p); return true;
}

export async function primeAct(db, d, by, fail) {
  const p = await primeLoad(db);
  const log = (what, extra) => p.log.push({ t: Date.now(), by, what, ...extra });
  const item = () => { const id = itemId(d.id) || fail('bad'); p.items[id] = p.items[id] || {}; return [id, p.items[id]]; };
  const acts = {
    get() { return false; },
    price() {
      const [id, x] = item(); const from = whole(d.from, 1, 100000) ?? fail('bad_sum'); const variant = clean(d.variant, 60);
      const was = variant ? x.variants?.[variant] : x.from;
      if (variant) x.variants = { ...(x.variants || {}), [variant]: from }; else x.from = from;
      log('price', { id, variant, was: was || whole(d.was, 1, 100000), now: from });
    },
    cost() { const [id, x] = item(); const cost = whole(d.cost, 0, 100000) ?? fail('bad_sum'); log('cost', { id, was: x.cost ?? null, now: cost }); x.cost = cost; },
    stockIn() {
      const [id, x] = item(); const qty = whole(d.qty, 1, 100000) ?? fail('bad_sum');
      const was = Number.isInteger(x.stock) ? x.stock : null; x.stock = (was || 0) + qty; log('in', { id, qty, was, now: x.stock });
    },
    stockSet() { const [id, x] = item(); const qty = whole(d.qty, 0, 100000) ?? fail('bad_sum'); log('stock', { id, was: x.stock ?? null, now: qty }); x.stock = qty; },
    courierAdd() {
      const name = clean(d.name, 40); const phone = clean(d.phone, 20); if (name.length < 2) fail('invalid_name');
      p.couriers.push({ id: ++p.seq, name, phone, on: true }); log('courier', { name });
    },
    courierOn() { const c = p.couriers.find((x) => x.id === Number(d.cid)) || fail('bad'); c.on = !!d.on; log('courier', { name: c.name, on: c.on }); },
    delivery() {
      const n = whole(d.n, 1, 1e7) ?? fail('bad'); const st = ['', 'assigned', 'way', 'done'].includes(d.status) ? d.status : fail('bad');
      const c = d.cid ? p.couriers.find((x) => x.id === Number(d.cid)) || fail('bad') : null;
      p.deliveries[n] = { cid: c ? c.id : 0, status: st, t: Date.now() }; log('delivery', { n, courier: c ? c.name : '', status: st });
    },
    taskAdd() { const text = clean(d.text, 300); if (text.length < 3) fail('bad'); p.tasks.push({ id: ++p.seq, t: Date.now(), text, by, done: 0 }); },
    taskDone() { const t = p.tasks.find((x) => x.id === Number(d.tid)) || fail('bad'); t.done = d.done ? Date.now() : 0; },
    clientAdd() {
      const name = clean(d.name, 60); const phone = clean(d.phone, 20); if (name.length < 2) fail('invalid_name'); if (phone.replace(/\D/g, '').length < 7) fail('invalid_phone');
      p.clients.push({ id: ++p.seq, t: Date.now(), name, phone, interest: clean(d.interest, 200), note: clean(d.note, 300), by }); log('client', { name });
    },
  };
  if (!Object.prototype.hasOwnProperty.call(acts, d.act)) fail('bad');
  if (acts[d.act]() !== false) await save(db, p);
  return p;
}
