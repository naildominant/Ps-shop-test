/* Админ-панель /admin. На странице нет никаких данных: всё приходит с сервера только после входа владельца. */
(() => {
  'use strict';
  const PS = window.PS || {};
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* приватный режим */ } },
  };
  const me = () => store.get('ps.me', {});
  const app = $('#app');

  const ICON = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-3.5 3-5.5 6.5-5.5s6 2 6.5 5.5M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.8.8 2.8 2.6 3 5.2"/>',
    logout: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
    wallet: '<path d="M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h12v3"/><path d="M16 13.5h.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check: '<path d="m5 13 4 4L19 7"/>',
    box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M14 9l2 2"/>',
    truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="18" r="1.6"/><circle cx="17" cy="18" r="1.6"/>',
    chart: '<path d="M4 4v16h16M8 16v-5M12 16V8M16 16v-3"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  };
  const icon = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ''}</svg>`;

  const ST = { '': ['Новая', 'warn'], wait: ['В обработке', 'warn'], buy: ['Купил', 'ok'], disc: ['Купил со скидкой', 'ok'], no: ['Отказался', 'bad'] };
  const PAYS = ['Наличные', 'Карта', 'Click', 'Payme', 'Другое'];
  const COLORS = ['#7c5cff', '#38bdf8', '#c562f5', '#f0b35b', '#6b6580', '#2e9b5c'];
  const ERR = {
    auth: 'Войдите заново', net: 'Нет связи. Проверьте интернет и повторите.', server: 'Сервер не ответил. Повторите через минуту.',
    no_account: 'Аккаунта с этим номером нет: человек сначала входит на psshop.uz через Telegram', invalid_name: 'Напишите имя', invalid_phone: 'Напишите номер телефона полностью',
    no_order: 'Заявка не найдена', no_reason: 'Напишите причину отмены', bad_sum: 'Укажите сумму', too_many: 'Слишком много попыток. Подождите 15 минут.',
    unknown_key: 'Этот отпечаток или Face ID ещё не подключён. Войдите через Telegram.', device: 'Не удалось проверить устройство. Попробуйте ещё раз.',
  };
  const errText = (c) => ERR[c] || ERR.server;

  async function api(op, body) {
    try {
      const r = await fetch(`${PS.api}/auth/${op}`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined, body: JSON.stringify(body) });
      return await r.json();
    } catch { return { error: 'net' }; }
  }

  /* ---------- числа и даты (время Ташкента) ---------- */
  const TZ = 5 * 3600000, DAY = 86400000;
  const num = (x) => Math.round(Number(x) || 0).toLocaleString('ru-RU');
  const money = (x) => (cab === 'prime' ? `$${num(x)}` : `${num(x)} сум`);
  const short = (x) => (x >= 1e6 ? `${(x / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн` : x >= 1e3 ? `${Math.round(x / 1e3)} тыс` : num(x));
  const day0 = (t) => Math.floor((t + TZ) / DAY) * DAY - TZ;
  const fmt = (t, o) => (t ? new Date(t).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', ...o }) : '');
  const when = (t) => fmt(t, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const date = (t) => fmt(t, { day: 'numeric', month: 'long' });
  const iso = (t) => new Date(t + TZ).toISOString().slice(0, 10);
  const parseDate = (v) => {
    if (!v) return 0;
    if (typeof v === 'number') return v;
    const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(v);
    return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) - TZ : Date.parse(v) || 0;
  };

  /* ---------- расчёты ---------- */
  const paid = (o) => (o.prime ? (o.st === 'buy' ? o.paidUsd || 0 : 0) : o.st === 'disc' ? o.paid : o.st === 'buy' ? (o.paid || o.total) : 0);
  const sold = (o) => o.st === 'buy' || o.st === 'disc';
  const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-9) || String(s || '');
  function metrics(list, from, to) {
    const xs = list.filter((o) => o.t >= from && o.t < to);
    const ok = xs.filter(sold);
    const revenue = xs.reduce((s, o) => s + paid(o), 0);
    const priced = ok.filter((o) => paid(o) > 0).length; // у прошлых продаж цена известна не всегда
    return { xs, revenue, orders: xs.length, bought: ok.length,
      clients: new Set(xs.map((o) => o.ck || phoneKey(o.contact))).size, avg: priced ? revenue / priced : 0, priced,
      items: ok.reduce((s, o) => s + o.items.length, 0), refused: xs.filter((o) => o.st === 'no').length };
  }
  const PERIODS = { today: 'Сегодня', yest: 'Вчера', d7: '7 дней', d30: '30 дней' };
  function ranges(p) {
    const now = Date.now(), t0 = day0(now);
    const len = p === 'd7' ? 7 : p === 'd30' ? 30 : 1;
    const from = p === 'yest' ? t0 - DAY : t0 - (len - 1) * DAY;
    const to = p === 'yest' ? t0 : now + 60000;
    const shift = (days) => [from - days * DAY, to - days * DAY];
    return { from, to, len, cmp: len === 1 ? [[p === 'today' ? 'Вчера' : 'Позавчера', ...shift(1)], ['Неделю назад', ...shift(7)]] : [[`Прошлые ${len} дней`, ...shift(len)]] };
  }
  const delta = (cur, old, invert) => {
    if (!old) return '<em>нет</em>';
    const v = Math.round(((cur - old) / old) * 100);
    return `<em class="${!v ? '' : (v > 0) !== !!invert ? 'up' : 'down'}">${v > 0 ? '+' : ''}${v} %</em>`;
  };

  /* ---------- состояние ---------- */
  let data = null; let period = 'today';
  let cab = 'ps'; let room = null; let goods = []; // room — данные кабинета Prime, goods — его позиции из каталога сайта
  const orders = () => data.orders.filter((o) => (cab === 'prime' ? o.prime : !o.prime));
  const isOwner = () => data.role === 'owner';
  const filters = { q: '', st: 'all', pay: 'all', from: '', to: '' };
  const clFilter = { list: 'ps', q: '', stage: '', reg: '' };
  let flash = '';

  /* ---------- вход ---------- */
  let tgTimer = 0;
  const u8 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function guest(inner) {
    document.body.className = 'guest';
    app.innerHTML = `<main><section class="card login"><div class="logo"><img src="${PS.base}/static/img/icon-192.png" alt=""><span>PS SHOP</span></div>${inner}</section></main>`;
  }
  function loginView(error) {
    clearTimeout(tgTimer);
    const key = window.PublicKeyCredential && navigator.credentials;
    guest(`<h1>Вход в кабинет</h1>${error ? `<div class="err">${esc(error)}</div>` : ''}
      <button type="button" class="wide" data-a="tg">Войти через Telegram</button>
      ${key ? '<button type="button" class="wide sec" data-a="key">Войти по Face ID или отпечатку</button>' : ''}
      <p class="muted">Открывается только для владельца и сотрудников магазина.</p>`);
    let start = key ? api('pkLoginStart', {}).then((r) => (start.value = r)) : null;
    app.onclick = async (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      if (b.dataset.a === 'tg') return tgBegin();
      let s = start && start.value; if (!s) s = await start;
      if (!s?.challenge) return loginView(errText(s?.error));
      let c;
      try { c = await navigator.credentials.get({ publicKey: { challenge: u8(s.challenge), rpId: 'psshop.uz', userVerification: 'required', timeout: 60000 } }); } catch { return loginView(ERR.device); }
      const r = await api('pkLoginFinish', { id: b64u(c.rawId), client: b64u(c.response.clientDataJSON), auth: b64u(c.response.authenticatorData), sig: b64u(c.response.signature) });
      if (r.token) signedIn(r); else loginView(errText(r.error));
    };
  }
  async function tgBegin() {
    const r = await api('tgStart', { lang: 'ru', prime: false, vid: '' });
    if (!r.code) return loginView(errText(r.error));
    const until = Date.now() + 9 * 60000;
    guest(`<h1>Вход через Telegram</h1><p>Откройте бота, отправьте свой номер и нажмите это число:</p><div class="code">${esc(r.num)}</div>
      <a class="btn wide" href="${esc(r.url)}" target="_blank" rel="noopener">Открыть Telegram</a>
      <p class="muted">Потом вернитесь на эту страницу, вход пройдёт сам.</p><button type="button" class="wide sec" data-a="back">Отмена</button>`);
    app.onclick = (e) => { if (e.target.closest('[data-a=back]')) loginView(); };
    const poll = async () => {
      clearTimeout(tgTimer);
      const p = await api('tgPoll', { code: r.code, poll: r.poll });
      if (!$('.code', app)) return;
      if (p.token) return signedIn(p);
      if (p.expired || Date.now() > until) return loginView('Вход не подтверждён. Начните ещё раз.');
      tgTimer = setTimeout(poll, 2500);
    };
    document.onvisibilitychange = () => { if (document.visibilityState === 'visible' && $('.code', app)) poll(); };
    tgTimer = setTimeout(poll, 2500);
  }
  function signedIn(r) {
    const u = r.me; const was = me();
    store.set('ps.me', { ...was, token: r.token, reg: 1, name: u.name, phone: u.phone, contact: u.phone, tg: u.tg, email: u.email, console: u.console || was.console || '', via: u.via, admin: u.admin });
    load();
  }
  function logout() {
    api('logout', { token: me().token });
    store.set('ps.me', {}); data = null; kon = null; loginView();
  }

  async function catalog() {
    try { return (await (await fetch(`${PS.base}/static/catalog.json`, { cache: 'no-cache' })).json()).filter((x) => x.k === 'prime'); } catch { return []; }
  }
  async function load(quiet) {
    if (!me().token) return loginView();
    if (!quiet) guest('<p>Загружаю…</p>');
    const [r, p, cat] = await Promise.all([api('admin', { token: me().token }), api('prime', { token: me().token, act: 'get' }), catalog()]);
    if (r.lists) {
      data = r; data.orders = r.orders || []; room = p.prime || null; goods = cat;
      cab = data.role === 'owner' ? (store.get('adm.cab', 'ps') === 'prime' ? 'prime' : 'ps') : 'prime';
      return render();
    }
    if (r.error === 'auth') {
      if (quiet) return loginView('Войдите заново');
      return loginView(me().name ? 'У этого аккаунта нет доступа к кабинету.' : '');
    }
    guest(`<div class="err">${esc(errText(r.error))}</div><button type="button" class="wide" data-a="again">Повторить</button>`);
    app.onclick = (e) => { if (e.target.closest('[data-a=again]')) load(); };
  }

  /* ---------- каркас ---------- */
  const NAVS = {
    ps: [['summary', 'home', 'Сводка'], ['orders', 'receipt', 'Заказы'], ['clients', 'users', 'Клиенты'], ['konkurs', 'star', 'Конкурс'], ['access', 'key', 'Доступ']],
    prime: [['summary', 'home', 'Сводка'], ['orders', 'receipt', 'Заказы'], ['items', 'box', 'Позиции и склад'], ['couriers', 'truck', 'Курьеры'], ['stats', 'chart', 'Аналитика'], ['clients', 'users', 'Клиенты'], ['tasks', 'check', 'Задачи'], ['log', 'clock', 'Журнал']],
  };
  const route = () => (location.hash.replace(/^#\/?/, '') || 'summary').split('/');
  function render() {
    if (!data) return;
    const [page, id] = route();
    const NAV = NAVS[cab];
    const cur = NAV.some(([p]) => p === page) ? page : 'summary';
    const views = { summary: summaryView, orders: () => (id ? orderView(id) : ordersView()), clients: () => clientsView(id), access: accessView, konkurs: konkursView, items: itemsView, couriers: couriersView, stats: statsView, tasks: tasksView, log: logView };
    const html = cab === 'prime' && !room ? '<div class="err">Данные кабинета Prime не загрузились. Обновите страницу.</div>' : views[cur]();
    document.body.className = 'app';
    app.innerHTML = `<aside class="side"><a class="brand" href="#summary"><img src="${PS.base}/static/img/icon-192.png" alt=""><span>${cab === 'prime' ? 'PRIME' : 'PS SHOP'}</span></a>
      ${isOwner() ? `<div class="cabs">${[['ps', 'PS SHOP'], ['prime', 'Prime']].map(([k, t]) => `<button type="button" data-cab="${k}" class="${k === cab ? 'on' : ''}" title="Кабинет ${t}" aria-label="Кабинет ${t}"><b class="l">${t}</b><b class="s">${k === 'ps' ? 'PS' : 'Pr'}</b></button>`).join('')}</div>` : ''}
      <nav>${NAV.map(([p, i, t]) => `<a href="#${p}" class="${p === cur ? 'on' : ''}" title="${t}" aria-label="${t}">${icon(i)}<span>${t}</span></a>`).join('')}</nav>
      <div class="foot"><b>${cab === 'prime' ? 'PS Shop Prime' : 'PS SHOP'} · Ташкент</b>${fmt(Date.now(), { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <button type="button" class="out" data-a="out" title="Выйти" aria-label="Выйти">${icon('logout')}<span>Выйти</span></button></aside>
      <main>${flash ? `<div class="msg">${esc(flash)}</div>` : ''}${html}</main>`;
    flash = '';
    app.onclick = onClick; app.oninput = onInput; app.onchange = onInput; app.onsubmit = onSubmit;
  }

  /* ---------- сводка ---------- */
  function spark(values) {
    const max = Math.max(1, ...values);
    const pt = values.map((v, i) => `${(i * 100) / (values.length - 1)} ${28 - (v / max) * 26}`);
    return `<div class="spark" title="За последние 14 дней"><svg viewBox="0 0 100 30" preserveAspectRatio="none"><path d="M${pt.join(' L')}"/></svg><u style="top:${((28 - (values.at(-1) / max) * 26) / 30) * 100}%"></u></div>`;
  }
  function bars(rows) {
    const total = rows.reduce((s, r) => s + r[1], 0);
    if (!total) return '';
    return `<div class="paybar">${rows.map((r, i) => `<i style="flex:${r[1]};background:${COLORS[i % COLORS.length]}" title="${esc(r[0])}"></i>`).join('')}</div>
      <div class="pays">${rows.map((r, i) => `<div><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(r[0])}<b>${esc(r[2])}</b>${Math.round((r[1] / total) * 100)} %</div>`).join('')}</div>`;
  }
  function summaryView() {
    const all = orders(); const isP = cab === 'prime'; const now = Date.now(), t0 = day0(now);
    const R = ranges(period); const cur = metrics(all, R.from, R.to);
    const cmps = R.cmp.map(([label, a, b]) => [label, metrics(all, a, b)]);
    const days = Array.from({ length: 14 }, (_, i) => { const a = t0 - (13 - i) * DAY; return [a, metrics(all, a, a + DAY)]; });

    // график: по часам за день, по дням за 7 и 30
    const hourly = R.len === 1;
    const step = hourly ? 3600000 : DAY; const n = hourly ? 24 : R.len;
    const prevShift = R.len * DAY;
    const cols = Array.from({ length: n }, (_, i) => {
      const a = R.from + i * step; const c = metrics(all, a, a + step); const p = metrics(all, a - prevShift, a - prevShift + step);
      return { a: c.revenue, b: p.revenue, n: c.orders, tip: hourly ? `${i}:00` : date(a), label: hourly ? (i % 3 ? '' : i) : fmt(a, { day: 'numeric', month: 'numeric' }) };
    });
    const max = Math.max(1, ...cols.map((c) => Math.max(c.a, c.b)));
    const withSales = cols.filter((c) => c.a);

    const clientDates = data.lists[cab].map((c) => parseDate(c['Дата регистрации'])).filter(Boolean);
    const newIn = (a, b) => clientDates.filter((t) => t >= a && t < b).length;
    const KPI = [
      ['receipt', 'Заявки', 'orders', 'Все заявки с сайта'],
      ['check', 'Куплено', 'bought', 'Отмечены «Купил»', false, true],
      ['users', 'Клиенты', 'clients', 'Кто оставил заявку'],
      ['wallet', 'Средний чек', 'avg', 'По купленным с известной ценой', true],
      ['star', 'Новые клиенты', 'fresh', 'Первый раз в базе'],
      ['box', 'Продано товаров', 'items', 'В купленных заявках'],
      ['x', 'Отмены', 'refused', 'Отмечены «Отказался»'],
    ];
    cur.fresh = newIn(R.from, R.to);
    cmps.forEach(([, m], i) => { m.fresh = newIn(R.cmp[i][1], R.cmp[i][2]); });
    days.forEach(([a, m]) => { m.fresh = newIn(a, a + DAY); });

    const top = new Map();
    for (const o of cur.xs) if (o.st !== 'no') for (const [title, opt, price] of o.items) {
      const k = `${title}|${opt}`; const x = top.get(k) || { title, opt, qty: 0, sum: 0 };
      x.qty++; x.sum += price || 0; top.set(k, x); // у Prime цена позиции в заявке не хранится
    }
    let profit = 0; let costed = 0; let soldItems = 0;
    if (isP) for (const o of cur.xs.filter((x) => x.st === 'buy')) {
      soldItems += o.items.length;
      const costs = o.items.map((i) => room.items[i[3]]?.cost);
      if (o.items.length && costs.every((c) => Number.isFinite(c))) { costed += o.items.length; profit += (o.paidUsd || 0) - costs.reduce((a, c) => a + c, 0); }
    }
    const topList = [...top.values()].sort((a, b) => b.qty - a.qty || b.sum - a.sum).slice(0, 8);
    const topMax = Math.max(1, ...topList.map((x) => x.qty));

    const payMap = new Map();
    for (const o of cur.xs.filter(sold)) { const k = o.pay || 'Не отмечено'; payMap.set(k, (payMap.get(k) || 0) + paid(o)); }
    const payRows = [...payMap].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, money(v)]);
    const srcRows = ((!isP && data.visits?.sources) || []).slice(0, 6).map(([k, v]) => [k, Number(v), `${num(v)}`]);
    const active = all.filter((o) => !o.st || o.st === 'wait').slice(0, 30);
    const note = PERIODS[period].toLowerCase();

    return `<div class="top"><div class="h"><h1>${isP ? 'Prime' : 'PS SHOP'} в цифрах</h1><div class="sub">${R.len === 1 ? date(R.from) : `${date(R.from)} — ${date(now)}`}</div></div>
      ${isP ? '' : data.paused ? '<span class="pill"><i class="dot red"></i>Приём приостановлен</span>' : '<span class="pill"><i class="dot green"></i>Сайт принимает заказы</span>'}
      <a class="pill" href="#orders"><i class="dot ${active.length ? 'amber' : ''}"></i>Ждут ответа <small>${active.length}</small></a>
      <div class="seg">${Object.entries(PERIODS).map(([k, v]) => `<button type="button" data-period="${k}" class="${k === period ? 'on' : ''}">${v}</button>`).join('')}</div>
      ${isP ? '' : `<button type="button" data-a="pause" class="${data.paused ? '' : 'sec'}">${data.paused ? 'Возобновить приём' : 'Приостановить приём'}</button>`}</div>
    <div class="hero">
      <section class="rev"><div class="ttl"><span class="c">${icon('wallet')}</span>Выручка</div>
        <div class="big">${isP ? money(cur.revenue) : `${num(cur.revenue)} <small>сум</small>`}</div>
        <div class="note">Только по отмеченным «Купил», по дате заявки</div>
        ${cur.bought > cur.priced ? `<div class="note">Цена известна у ${cur.priced} из ${cur.bought} купленных, остальные в выручку отдельно не посчитаны</div>` : ''}
        ${cmps.map(([label, m]) => `<div class="cmp"><span>${label}</span><b>${money(m.revenue)}</b>${delta(cur.revenue, m.revenue)}</div>`).join('')}
        <div class="gp"><div class="ttl">Валовая прибыль</div>${costed ? `<div class="v">${money(profit)}</div><div class="note">По ${costed} из ${soldItems} проданных позиций</div>` : `<div class="note">Нет данных: ${isP ? 'укажите себестоимость в «Позиции и склад»' : 'закупочные цены ещё не внесены'}.</div>`}</div>
        <div class="minibars" title="Выручка за последние 14 дней">${days.map(([a, m]) => `<i style="height:${(m.revenue * 100) / Math.max(1, ...days.map(([, x]) => x.revenue))}%" title="${date(a)}: ${money(m.revenue)}"></i>`).join('')}</div>
      </section>
      <section class="dark"><div class="ttl"><span class="c">${icon('clock')}</span>${hourly ? 'Выручка по часам' : 'Выручка по дням'}<b>${money(cur.revenue)}</b></div>
        <div class="chart"><div class="gl" style="top:0"><span>${short(max > 1 ? max : 0)}</span></div><div class="gl" style="top:95px"><span>${short(max > 1 ? max / 2 : 0)}</span></div>
          <div class="cols">${cols.map((c) => `<div class="col"><i class="${c.a ? '' : 'z'}" style="height:${(c.a * 100) / max}%"></i><i class="b ${c.b ? '' : 'z'}" style="height:${(c.b * 100) / max}%"></i><div class="tip"><u>${c.tip}</u>● ${money(c.a)}${c.n ? ` · ${c.n} зак.` : ''}<br>○ ${money(c.b)}</div></div>`).join('')}</div>
          <div class="xl">${cols.map((c) => `<span>${c.label}</span>`).join('')}</div></div>
        <div class="legend"><span><i></i>${PERIODS[period]}</span><span><i class="b"></i>Период раньше</span></div>
        ${withSales.length ? `<div class="trio"><div>Больше всего<b>${money(Math.max(...withSales.map((c) => c.a)))}</b>${withSales.reduce((a, c) => (c.a > a.a ? c : a)).tip}</div>
          <div>Меньше всего<b>${money(Math.min(...withSales.map((c) => c.a)))}</b>${withSales.reduce((a, c) => (c.a < a.a ? c : a)).tip}</div>
          <div>В среднем<b>${money(cur.revenue / withSales.length)}</b>${hourly ? 'в час' : 'в день'}, когда были продажи</div></div>` : ''}
      </section>
    </div>
    <div class="kpis">${KPI.map(([i, title, key, sub, isMoney, hi]) => `<section class="kpi ${hi ? 'hi' : ''}"><div class="ttl"><span class="c">${icon(i)}</span>${title}</div>
      <div class="v">${isMoney && isP ? money(cur[key]) : `${num(cur[key])}${isMoney ? ' <small>сум</small>' : ''}`}</div><div class="s">${sub}</div>${spark(days.map(([, m]) => m[key]))}
      ${cmps.map(([label, m]) => `<div class="cmp"><span>${label}</span><b>${isMoney ? money(m[key]) : num(m[key])}</b>${delta(cur[key], m[key], key === 'refused')}</div>`).join('')}</section>`).join('')}</div>
    <div class="two">
      <section class="card"><h2>Топ товаров</h2><div class="muted">Что заказывают чаще всего · ${note}</div>
        ${topList.map((x, i) => `<div class="dish"><span class="n">${i + 1}</span><span class="ph"></span><div class="nm">${esc(x.title)}<small>${esc(x.opt)}</small></div><div class="q">${x.qty}<small>шт.</small></div>${isP ? '' : `<div class="q r">${num(x.sum)}<small>сум</small></div>`}<i class="bar" style="width:${(x.qty * 100) / topMax}%"></i></div>`).join('') || '<div class="empty">За этот период заказов не было</div>'}
      </section>
      <section class="card"><h2>Чем платят</h2><div class="muted">Доля выручки по способам оплаты</div>${bars(payRows) || '<div class="empty">За этот период покупок не было</div>'}</section>
    </div>
    ${isP ? '' : `<section class="card"><h2>Откуда приходят на сайт</h2><div class="muted">Посетители, не заказы</div>${bars(srcRows) || '<div class="empty">Данных пока нет</div>'}</section>`}
    <h2>Активные заказы (${active.length})</h2>${orderTable(active, 'Активных заказов нет')}`;
  }

  /* ---------- заказы ---------- */
  const tag = (st) => `<span class="tag ${(ST[st] || ST[''])[1]}">${(ST[st] || ST[''])[0]}</span>`;
  const sumOf = (o) => (o.prime ? (o.paidUsd ? `$${num(o.paidUsd)}` : o.usd ? `от $${num(o.usd)}` : 'Prime') : o.hist && !o.total ? '—' : money(o.st === 'disc' ? o.paid : o.total));
  function orderTable(list, empty) {
    return `<table><tr><th>№</th><th>Время</th><th>Клиент</th><th>Тип</th><th>Сумма</th><th>Оплата</th><th>Статус</th></tr>
      ${list.map((o) => `<tr><td><a href="#orders/${o.n}">${esc(o.no)}</a></td><td>${when(o.t)}</td><td>${esc(o.name)}<br><span class="muted">${esc(o.contact)}</span></td><td>${o.prime ? 'Prime' : esc(o.console || 'PS')}</td><td>${sumOf(o)}</td><td>${esc(o.pay || '—')}</td><td>${tag(o.st)}</td></tr>`).join('') || `<tr><td colspan="7" class="muted">${empty}</td></tr>`}</table>`;
  }
  function found() {
    const q = filters.q.trim().toLowerCase(); const digits = q.replace(/\D/g, '');
    return orders().filter((o) => {
      if (filters.st !== 'all' && (o.st || 'new') !== filters.st) return false;
      if (filters.pay !== 'all' && (o.pay || 'none') !== filters.pay) return false;
      if (filters.from && iso(o.t) < filters.from) return false;
      if (filters.to && iso(o.t) > filters.to) return false;
      if (!q) return true;
      return o.name.toLowerCase().includes(q) || String(o.no).toLowerCase().includes(q) || (digits.length >= 3 && o.contact.replace(/\D/g, '').includes(digits));
    });
  }
  function ordersView() {
    const list = found();
    const opt = (v, t, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`;
    return `<h1>Заказы <span class="muted" id="count">(${list.length})</span></h1>
      <div class="filters"><input type="search" data-f="q" placeholder="Номер, телефон, имя" value="${esc(filters.q)}" aria-label="Поиск">
        <select data-f="st" aria-label="Статус">${opt('all', 'Все статусы', filters.st)}${opt('new', 'Новая', filters.st)}${['wait', 'buy', 'disc', 'no'].map((k) => opt(k, ST[k][0], filters.st)).join('')}</select>
        <select data-f="pay" aria-label="Оплата">${opt('all', 'Любая оплата', filters.pay)}${opt('none', 'Не отмечена', filters.pay)}${PAYS.map((p) => opt(p, p, filters.pay)).join('')}</select>
        <input type="date" data-f="from" value="${filters.from}" aria-label="С даты"><input type="date" data-f="to" value="${filters.to}" aria-label="По дату">
        <button type="button" class="sec" data-a="refresh">Обновить</button></div>
      <div id="rows">${orderTable(list, 'Ничего не найдено')}</div>`;
  }
  function orderView(id) {
    const o = orders().find((x) => String(x.n) === String(id));
    if (!o) return '<a href="#orders">← Заказы</a><div class="empty">Заявка не найдена</div>';
    const phone = o.contact.replace(/[^\d+]/g, '');
    const log = (o.log || []).slice().reverse().map((l) => `<tr><td>${when(l.t)}</td><td>${esc(l.by)}</td><td>${'pay' in l ? `Оплата: ${esc(l.was || 'не отмечена')} → ${esc(l.pay || 'не отмечена')}` : `${(ST[l.from] || ST[''])[0]} → ${(ST[l.st] || ST[''])[0]}${l.reason ? `. Причина: ${esc(l.reason)}` : ''}`}</td></tr>`).join('');
    return `<a href="#orders">← Заказы</a><h1>Заказ №${esc(o.no)} · ${tag(o.st)}</h1>
      <section class="card"><h2>${esc(o.name || 'Без имени')}</h2><p>${phone.length >= 7 ? `<a href="tel:${phone}">${esc(o.contact)}</a>` : esc(o.contact)}</p><p class="muted">${o.prime ? 'Prime' : esc(o.console)} · ${when(o.t)}</p>
        <table class="items"><tr><th>Товар</th><th>Цена</th></tr>${o.items.map(([t, v, p]) => `<tr><td>${esc(t)}${v ? `<br><span class="muted">${esc(v)}</span>` : ''}</td><td>${p ? money(p) : '—'}</td></tr>`).join('')}<tr><td><b>Итого</b></td><td><b>${sumOf(o)}</b></td></tr></table>
        ${o.hist ? histNote(o) + '</section>' : `<label for="pay">Чем оплатил</label><select id="pay" data-pay="${o.n}"><option value="">Не отмечено</option>${PAYS.map((p) => `<option ${p === o.pay ? 'selected' : ''}>${p}</option>`).join('')}</select></section>
      <section class="card"><h2>Статус</h2><div class="filters">${['wait', 'buy', 'disc', 'no'].filter((k) => k !== 'disc' || !o.prime).map((k) => `<button type="button" class="${k === 'no' ? 'bad' : k === o.st ? '' : 'sec'}" data-st="${k}" data-n="${o.n}">${ST[k][0]}</button>`).join('')}</div>
        <p class="muted">${o.cl ? 'Клиент есть в боте: при смене статуса ему придёт сообщение, как из бота заявок.' : 'Клиента нет в боте: сообщение ему не придёт.'}</p></section>
      ${o.prime ? deliveryCard(o) : ''}
      <section class="card"><h2>История</h2>${log ? `<table><tr><th>Когда</th><th>Где</th><th>Что изменилось</th></tr>${log}</table>` : '<div class="empty">Изменений пока не было</div>'}</section>`}`;
  }
  // прошлая продажа из переписки: статус не меняется, показываем откуда цена и сколько стоила у поставщика
  const histNote = (o) => `<p class="muted">Прошлая продажа, восстановлена из переписки.${o.guess ? ' Клиент определён по визиту в этот день, не по логину: проверьте.' : ''} Цена: ${esc(o.src || 'не найдена')}.${o.costUsdt || o.costRub ? ` Себестоимость у поставщика: ${[o.costUsdt ? `${Number(o.costUsdt).toLocaleString('ru-RU')} USDT` : '', o.costRub ? `${num(o.costRub)} RUB` : ''].filter(Boolean).join(' ≈ ')}.` : ''}</p>`;

  /* ---------- клиенты ---------- */
  // зарегистрировался — лид; есть хоть одна купленная заявка — клиент
  const stage = (c) => (Number(c['Куплено заявок']) > 0 ? 'client' : 'lead');
  const STAGE = { lead: 'Лид', client: 'Клиент' };
  const stageTag = (c) => `<span class="tag ${stage(c)}">${STAGE[stage(c)]}</span>`;
  const regTag = (c) => (c.reg ? ' <span class="tag reg">Зарегистрирован</span>' : '');
  const byReg = (c, k) => !k || (k === 'yes') === !!c.reg;
  function clientRows() {
    const q = clFilter.q.trim().toLowerCase(); const digits = q.replace(/\D/g, '');
    return data.lists[clFilter.list].map((c, i) => [c, i]).filter(([c]) => !clFilter.stage || stage(c) === clFilter.stage).filter(([c]) => byReg(c, clFilter.reg)).filter(([c]) => !q || String(c['Имя']).toLowerCase().includes(q) || String(c['Telegram']).toLowerCase().includes(q) || (digits.length >= 3 && String(c['Телефон']).replace(/\D/g, '').includes(digits)))
      .sort((a, b) => parseDate(b[0]['Дата регистрации']) - parseDate(a[0]['Дата регистрации']));
  }
  const bought = (c) => (clFilter.list === 'prime' ? `$${num(c['Сумма покупок, $'])}` : money(c['Сумма покупок, uzs']));
  function clientTable() {
    clFilter.list = cab;
    const rows = clientRows();
    return `<table><tr><th>Имя</th><th>Статус</th><th>Телефон</th><th>Telegram</th>${clFilter.list === 'ps' ? '<th>Консоль</th>' : ''}<th>Заявок</th><th>Куплено</th><th>Сумма</th><th>Регистрация</th><th>Был на сайте</th></tr>
      ${rows.slice(0, 500).map(([c, i]) => `<tr><td><a href="#clients/${clFilter.list}-${i}">${esc(c['Имя'] || 'Без имени')}</a></td><td>${stageTag(c)}${regTag(c)}</td><td>${esc(c['Телефон'])}</td><td>${esc(c['Telegram'])}</td>${clFilter.list === 'ps' ? `<td>${esc(c['PlayStation'])}</td>` : ''}<td>${num(c['Заявок'])}</td><td>${num(c['Куплено заявок'])}</td><td>${bought(c)}</td><td>${when(parseDate(c['Дата регистрации']))}</td><td>${when(parseDate(c['Последний визит']))}</td></tr>`).join('') || '<tr><td colspan="10" class="muted">Никого не найдено</td></tr>'}</table>`;
  }
  function clientsView(id) {
    if (id) {
      const [list, i] = id.split('-'); const c = list === cab && data.lists[list]?.[Number(i)];
      if (c) {
        const skip = ['Имя', 'Номера посетителя', 'reg', 'Ключ'];
        return `<a href="#clients">← Клиенты</a><h1>${esc(c['Имя'] || 'Без имени')} ${stageTag(c)}${regTag(c)}</h1><section class="card"><table>${Object.entries(c).filter(([k, v]) => !skip.includes(k) && v !== '' && v != null).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${/^(Дата регистрации|Последний визит)$/.test(k) ? when(parseDate(v)) : esc(v)}</td></tr>`).join('')}</table></section>
          <h2>Заказы клиента</h2>${orderTable(orders().filter((o) => (c['Ключ'] && o.ck === c['Ключ']) || (c['Телефон'] && phoneKey(o.contact) === phoneKey(c['Телефон']))), 'Заказов нет')}`;
      }
    }
    clFilter.list = cab;
    return `<h1>Клиенты <span class="muted">(${data.lists[cab].length})</span></h1>${cab === 'prime' && room ? addedClients() : ''}<div class="filters">
      <div class="seg">${[['', 'Все'], ['lead', 'Лиды'], ['client', 'Клиенты']].map(([k, t]) => `<button type="button" data-stage="${k}" class="${k === clFilter.stage ? 'on' : ''}">${t} · ${data.lists[cab].filter((c) => !k || stage(c) === k).length}</button>`).join('')}</div>
      <div class="seg">${[['', 'Все'], ['yes', 'Зарегистрированы'], ['no', 'Без регистрации']].map(([k, t]) => `<button type="button" data-reg="${k}" class="${k === clFilter.reg ? 'on' : ''}">${t} · ${data.lists[cab].filter((c) => byReg(c, k)).length}</button>`).join('')}</div>
      <input type="search" data-c="q" placeholder="Имя, телефон, Telegram" value="${esc(clFilter.q)}" aria-label="Поиск клиента"></div><div id="rows">${clientTable()}</div>`;
  }

  /* ---------- действия ---------- */
  function ask(title, text, fields, yes, bad) {
    return new Promise((done) => {
      const d = document.createElement('dialog'); d.className = 'ask';
      d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(text)}</p>${fields.map((f) => `<label for="f-${f.name}">${esc(f.label)}</label><input id="f-${f.name}" name="${f.name}" ${f.type === 'number' ? 'type="number" inputmode="numeric" min="1"' : 'maxlength="200"'} required value="${esc(f.value || '')}">`).join('')}
        <div class="filters"><button class="${bad ? 'bad' : ''}" value="yes">${esc(yes)}</button><button class="sec" value="no" formnovalidate>Не менять</button></div></form>`;
      d.addEventListener('close', () => { const ok = d.returnValue === 'yes'; const v = Object.fromEntries(new FormData($('form', d))); d.remove(); done(ok ? v : null); });
      document.body.appendChild(d); d.showModal();
    });
  }
  let busy = false;
  async function act(op, body) {
    if (busy) return; busy = true;
    const r = await api(op, { token: me().token, ...body });
    busy = false;
    if (r.ok) {
      if (r.prime) room = r.prime;
      if (r.staff) data.staff = r.staff;
      if (r.order) { const i = data.orders.findIndex((o) => o.n === r.order.n); if (i >= 0) data.orders[i] = r.order; }
      if (op === 'admPause') data.paused = r.paused;
      flash = r.note || 'Сохранено';
    } else if (r.error === 'auth') return loginView(ERR.auth);
    else flash = `Не получилось: ${errText(r.error)}`;
    render(); scrollTo(0, 0);
  }
  async function setStatus(n, st) {
    const o = data.orders.find((x) => x.n === n); if (!o) return;
    const fields = st === 'no' ? [{ name: 'reason', label: 'Причина отмены' }] : st === 'disc' ? [{ name: 'sum', label: 'За сколько купил, сум', type: 'number' }] : st === 'buy' && o.prime ? [{ name: 'sum', label: 'За сколько купил, $', type: 'number', value: o.usd || '' }] : [];
    const warn = [o.cl ? 'Клиенту придёт сообщение в боте.' : '', st === 'no' && sold(o) ? 'Заявка была отмечена купленной: деньги, если нужно, верните сами.' : ''].filter(Boolean).join(' ');
    const v = await ask(`№${o.no}: ${ST[st][0]}?`, warn || 'Статус изменится в боте, таблице и здесь.', fields, 'Да, изменить', st === 'no');
    if (v) act('admStatus', { n, st, ...v });
  }
  async function onClick(e) {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.cab) { cab = b.dataset.cab; store.set('adm.cab', cab); location.hash = 'summary'; render(); }
    else if (b.dataset.prime) primeClick(b);
    else if (b.dataset.revoke) {
      if (await ask('Закрыть доступ?', 'Человек сразу выйдет из кабинета Prime.', [], 'Закрыть', true)) act('staffRevoke', { phone: b.dataset.revoke });
    }
    else if (b.dataset.reg !== undefined) { clFilter.reg = b.dataset.reg; render(); }
    else if (b.dataset.stage !== undefined) { clFilter.stage = b.dataset.stage; render(); }
    else if (b.dataset.period) { period = b.dataset.period; render(); }
    else if (b.dataset.st) setStatus(Number(b.dataset.n), b.dataset.st);
    else if (b.dataset.a === 'out') logout();
    else if (b.dataset.a === 'refresh') { b.disabled = true; load(true); }
    else if (b.dataset.a === 'konkurs') { b.disabled = true; konLoad(); }
    else if (b.dataset.a === 'pause') {
      const on = !data.paused;
      const v = await ask(on ? 'Приостановить приём заказов?' : 'Возобновить приём заказов?', on ? 'Покупатели увидят на сайте, что заказы временно не принимаются.' : 'Покупатели снова смогут отправлять заказы.', [], on ? 'Приостановить' : 'Возобновить', on);
      if (v) act('admPause', { on });
    }
  }
  function onInput(e) {
    const t = e.target;
    if (t.id === 'kon-q') { konQ = t.value; $('#kon-list').innerHTML = konRows(); return; }
    if (t.dataset.f) {
      filters[t.dataset.f] = t.value; const list = found();
      $('#rows').innerHTML = orderTable(list, 'Ничего не найдено'); $('#count').textContent = `(${list.length})`;
    } else if (t.dataset.c) { clFilter.q = t.value; $('#rows').innerHTML = clientTable(); }
    else if (t.dataset.pay && e.type === 'change') act('admPay', { n: Number(t.dataset.pay), pay: t.value });
    else if (t.dataset.done && e.type === 'change') act('prime', { act: 'taskDone', tid: Number(t.dataset.done), done: t.checked });
    else if (t.dataset.delivery && e.type === 'change') {
      const n = t.dataset.delivery;
      const cid = Number($('[data-delivery-courier]').value); const st = $('[data-delivery-status]').value;
      act('prime', { act: 'delivery', n: Number(n), cid, status: cid && !st ? 'assigned' : st });
    }
  }

  async function onSubmit(e) {
    const f = e.target; if (!f.dataset.form) return;
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    if (f.dataset.form === 'staff') {
      if (await ask('Дать доступ?', `Владелец номера ${v.phone} увидит весь кабинет Prime.`, [], 'Дать доступ')) act('staffGrant', { phone: v.phone });
    } else act('prime', { act: f.dataset.form, ...v });
  }
  const NUMS = {
    price: ['Цена на сайте, $', 'from'], cost: ['Себестоимость, $', 'cost'], stockIn: ['Сколько пришло, штук', 'qty'], stockSet: ['Сколько сейчас на складе, штук', 'qty'],
  };
  async function primeClick(b) {
    const kind = b.dataset.prime;
    if (kind === 'courier') return act('prime', { act: 'courierOn', cid: Number(b.dataset.cid), on: b.dataset.on === '1' });
    const [label, field] = NUMS[kind];
    const v = await ask(b.dataset.name, kind === 'price' ? 'Новая цена появится на сайте после ночного обновления каталога, к утру.' : '', [{ name: field, label, type: 'number', value: b.dataset.value }], 'Сохранить');
    if (v) act('prime', { act: kind, id: b.dataset.id, variant: b.dataset.variant || '', was: b.dataset.value, ...v });
  }

  /* ---------- кабинет Prime ---------- */
  const goodName = (id) => goods.find((g) => g.id === id)?.t || id;
  const stockOf = (id) => (Number.isInteger(room.items[id]?.stock) ? room.items[id].stock : null);
  function itemsView() {
    const btn = (kind, g, text, value, variant = '') => `<button type="button" class="sec" data-prime="${kind}" data-id="${g.id}" data-variant="${esc(variant)}" data-value="${value ?? ''}" data-name="${esc(g.t + (variant ? `, ${variant}` : ''))}">${text}</button>`;
    const rows = goods.map((g) => {
      const x = room.items[g.id] || {}; const stock = stockOf(g.id);
      // цены по вариантам; у цветов и одиночных позиций цена одна
      const variants = g.o.filter((o) => o[0] && o[0] === o[2] && new Set(g.o.map((z) => z[1])).size > 1);
      const price = variants.length ? variants.map((o) => `${esc(o[2])}: ${btn('price', g, `$${num(x.variants?.[o[2]] || o[1])}`, x.variants?.[o[2]] || o[1], o[2])}`).join('<br>') : btn('price', g, `$${num(x.from || g.m)}`, x.from || g.m);
      return `<tr><td>${esc(g.t)}</td><td>${price}</td><td>${btn('cost', g, Number.isFinite(x.cost) ? `$${num(x.cost)}` : 'указать', x.cost)}</td>
        <td>${stock === null ? '<span class="muted">не указан</span>' : `<b class="${stock <= 0 ? 'low' : ''}">${stock}</b>`}</td><td class="acts">${btn('stockIn', g, 'Приход', '')} ${btn('stockSet', g, 'Исправить', stock ?? '')}</td></tr>`;
    }).join('');
    return `<h1>Позиции и склад <span class="muted">(${goods.length})</span></h1><p class="muted">Остаток уменьшается сам, когда заявку отмечают «Купил», и возвращается при отмене. Позиции с неуказанным остатком не списываются.</p>
      <table><tr><th>Позиция</th><th>Цена</th><th>Себестоимость</th><th>Остаток</th><th>Склад</th></tr>${rows || '<tr><td colspan="5" class="muted">Каталог не загрузился</td></tr>'}</table>`;
  }
  const DL = { '': 'Не назначена', assigned: 'Назначен курьер', way: 'В пути', done: 'Доставлено' };
  function deliveryCard(o) {
    if (!room) return '';
    const d = room.deliveries[o.n] || { cid: 0, status: '' };
    return `<section class="card"><h2>Доставка</h2><div class="filters">
      <select data-delivery="${o.n}" data-delivery-courier aria-label="Курьер"><option value="0">Курьер не выбран</option>${room.couriers.filter((c) => c.on || c.id === d.cid).map((c) => `<option value="${c.id}" ${c.id === d.cid ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select data-delivery="${o.n}" data-delivery-status aria-label="Статус доставки">${Object.entries(DL).map(([k, t]) => `<option value="${k}" ${k === d.status ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      ${room.couriers.length ? '' : '<p class="muted">Сначала добавьте курьера в разделе «Курьеры».</p>'}</section>`;
  }
  function couriersView() {
    const active = orders().filter((o) => ['assigned', 'way'].includes(room.deliveries[o.n]?.status));
    const nameOf = (id) => room.couriers.find((c) => c.id === id)?.name || '—';
    return `<h1>Курьеры</h1><form class="filters" data-form="courierAdd"><input name="name" placeholder="Имя курьера" required maxlength="40" aria-label="Имя курьера"><input name="phone" type="tel" placeholder="Телефон" maxlength="20" aria-label="Телефон курьера"><button>Добавить</button></form>
      <table><tr><th>Имя</th><th>Телефон</th><th>Доставил</th><th>Сейчас</th><th></th></tr>${room.couriers.map((c) => {
        const mine = Object.values(room.deliveries).filter((d) => d.cid === c.id);
        return `<tr><td>${esc(c.name)}${c.on ? '' : ' <span class="tag">отключён</span>'}</td><td>${esc(c.phone)}</td><td>${mine.filter((d) => d.status === 'done').length}</td><td>${mine.filter((d) => ['assigned', 'way'].includes(d.status)).length}</td><td><button type="button" class="sec" data-prime="courier" data-cid="${c.id}" data-on="${c.on ? 0 : 1}">${c.on ? 'Отключить' : 'Включить'}</button></td></tr>`;
      }).join('') || '<tr><td colspan="5" class="muted">Курьеров пока нет</td></tr>'}</table>
      <h2>Доставки в работе (${active.length})</h2><table><tr><th>№</th><th>Клиент</th><th>Курьер</th><th>Статус</th></tr>${active.map((o) => `<tr><td><a href="#orders/${o.n}">${esc(o.no)}</a></td><td>${esc(o.name)}<br><span class="muted">${esc(o.contact)}</span></td><td>${esc(nameOf(room.deliveries[o.n].cid))}</td><td>${DL[room.deliveries[o.n].status]}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Нет</td></tr>'}</table>`;
  }
  function statsView() {
    const list = orders(); const clients = data.lists.prime;
    const has = (text, name) => String(text || '').toLowerCase().includes(name.toLowerCase());
    const rows = goods.map((g) => {
      const mine = list.filter((o) => o.items.some((i) => i[3] === g.id || i[0].replace(/^PRIME · /, '') === g.t));
      const fans = clients.filter((c) => ['Смотрел', 'Клал в корзину и не купил', 'Что заказывал', 'Искал'].some((k) => has(c[k], g.t))).length + room.clients.filter((c) => has(c.interest, g.t)).length;
      return { g, asked: mine.length, sold: mine.filter((o) => o.st === 'buy').length, no: mine.filter((o) => o.st === 'no').length, fans };
    }).sort((a, b) => b.sold - a.sold || b.asked - a.asked || b.fans - a.fans);
    return `<h1>Аналитика по позициям</h1><p class="muted">По заявкам и базе клиентов Prime за всё время.</p>
      <table><tr><th>Позиция</th><th>Заявок</th><th>Куплено</th><th>Отказов</th><th>Интересовались</th><th>Остаток</th></tr>${rows.map((r) => `<tr><td>${esc(r.g.t)}</td><td>${r.asked}</td><td>${r.sold}</td><td>${r.no}</td><td>${r.fans}</td><td>${stockOf(r.g.id) ?? '—'}</td></tr>`).join('')}</table>`;
  }
  function addedClients() {
    return `<section class="card"><h2>Добавить клиента</h2><form class="filters" data-form="clientAdd"><input name="name" placeholder="Имя" required maxlength="60" aria-label="Имя клиента"><input name="phone" type="tel" placeholder="Телефон" required maxlength="20" aria-label="Телефон клиента">
      <select name="interest" aria-label="Чем интересовался"><option value="">Чем интересовался</option>${goods.map((g) => `<option>${esc(g.t)}</option>`).join('')}</select><input name="note" placeholder="Заметка" maxlength="300" aria-label="Заметка"><button>Добавить</button></form>
      ${room.clients.length ? `<table><tr><th>Имя</th><th>Телефон</th><th>Интерес</th><th>Заметка</th><th>Добавлен</th></tr>${room.clients.slice().reverse().map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(c.interest)}</td><td>${esc(c.note)}</td><td>${when(c.t)}</td></tr>`).join('')}</table>` : ''}</section>`;
  }
  function tasksView() {
    const list = room.tasks.slice().sort((a, b) => !!a.done - !!b.done || b.t - a.t);
    return `<h1>Задачи</h1><form class="filters" data-form="taskAdd"><input name="text" placeholder="${isOwner() ? 'Задача для Руслана' : 'Моя задача'}" required maxlength="300" aria-label="Новая задача" class="grow"><button>Добавить</button></form>
      <section class="card">${list.map((t) => `<label class="task ${t.done ? 'ready' : ''}"><input type="checkbox" data-done="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}<small>${t.by === 'owner' ? 'от Наиля' : 'Руслан'} · ${when(t.t)}</small></span></label>`).join('') || '<div class="empty">Задач пока нет</div>'}</section>`;
  }
  function logView() {
    const who = (b) => (b === 'owner' ? 'Наиль' : b === 'prime' ? 'Руслан' : 'бот заявок');
    const noOf = (n) => data.orders.find((o) => o.n === n)?.no || n;
    const text = (l) => {
      const n = l.id ? esc(goodName(l.id)) + (l.variant ? `, ${esc(l.variant)}` : '') : '';
      const was = (v) => (v === null || v === undefined ? 'не было' : v);
      if (l.what === 'price') return `Цена «${n}»: $${was(l.was)} → $${l.now}`;
      if (l.what === 'cost') return `Себестоимость «${n}»: ${was(l.was)} → $${l.now}`;
      if (l.what === 'in') return `Приход «${n}»: +${l.qty}, стало ${l.now}`;
      if (l.what === 'stock') return `Остаток «${n}»: ${was(l.was)} → ${l.now}`;
      if (l.what === 'sale' || l.what === 'unsale') return `${l.what === 'sale' ? 'Списано со склада' : 'Возвращено на склад'} по заказу №${noOf(l.n)}: ${l.ids.map((i) => esc(goodName(i))).join(', ')}`;
      if (l.what === 'courier') return `Курьер ${esc(l.name)}${'on' in l ? (l.on ? ' включён' : ' отключён') : ' добавлен'}`;
      if (l.what === 'delivery') return `Доставка заказа №${noOf(l.n)}: ${DL[l.status]}${l.courier ? `, ${esc(l.courier)}` : ''}`;
      return `Добавлен клиент ${esc(l.name)}`;
    };
    return `<h1>Журнал</h1><table><tr><th>Когда</th><th>Кто</th><th>Что изменилось</th></tr>${room.log.slice().reverse().map((l) => `<tr><td>${when(l.t)}</td><td>${who(l.by)}</td><td>${text(l)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">Изменений пока не было</td></tr>'}</table>`;
  }

  /* ---------- новогодний конкурс (только владелец, только просмотр) ---------- */
  let kon = null; let konQ = ''; let konBusy = false;
  async function konLoad() {
    if (konBusy) return; konBusy = true;
    const r = await api('admKonkurs', { token: me().token });
    konBusy = false;
    if (r.error === 'auth') return loginView(ERR.auth);
    kon = r.ok ? r : { error: r.error };
    render();
  }
  const yesNo = (v, t) => `<span class="tag ${v === true ? 'ok' : v === false ? 'bad' : 'warn'}">${t} ${v === true ? 'да' : v === false ? 'нет' : 'проверяется'}</span>`;
  // команда не участвует → вниз; выполнил всё → наверх; дальше по приглашённым, потом по остальным шагам
  const konRank = (x) => (x.staff ? -1e9 : 0) + (x.done ? 1e6 : 0) + (x.inv || 0) * 10 + (x.sub === true) + (x.grp === true) + (x.insta ? 1 : 0);
  function konRows() {
    const q = konQ.trim().toLowerCase().replace(/^[@№]/, '');
    const list = kon.rows.filter((x) => !q || [String(x.no), x.name, x.tg, x.insta].some((v) => String(v || '').toLowerCase().replace(/^@/, '').includes(q))).reverse().sort((a, b) => konRank(b) - konRank(a)); // от лучшего к худшему, при равенстве новые выше
    return list.map((x) => {
      const nick = String(x.tg || '').replace(/^@/, '');
      return `<section class="card kon"><div class="kon-h"><b>№${x.no}</b><span>${esc(x.name)}</span><span class="tag ${x.done ? 'ok' : ''}">${x.staff ? 'команда' : x.done ? 'всё выполнил' : 'не всё'}</span></div>
        <p>Telegram: ${nick ? `<a href="https://t.me/${esc(nick)}" target="_blank" rel="noopener">@${esc(nick)}</a>` : '<span class="muted">ника нет</span>'}<br>Instagram: ${x.insta ? `<a href="https://www.instagram.com/${esc(x.insta)}/" target="_blank" rel="noopener">${esc(x.insta)}</a>` : '<span class="muted">не написал</span>'}</p>
        <p>${yesNo(x.sub, 'Канал:')} ${yesNo(x.grp, 'Группа:')} <span class="tag ${x.inv >= kon.need ? 'ok' : 'warn'}">Приглашено ${x.inv} из ${kon.need}</span></p>
        ${x.noava || x.check ? `<p class="muted">Не засчитаны: без аватарки ${x.noava}, на проверке ${x.check}</p>` : ''}
        <p class="muted">Вошёл ${when(x.joined)}</p></section>`;
    }).join('') || `<div class="empty">${kon.rows.length ? 'Никого не нашли' : 'Участников пока нет'}</div>`;
  }
  function konkursView() {
    if (!kon) { konLoad(); return '<h1>Конкурс</h1><p class="muted">Загружаю…</p>'; }
    if (kon.error) return `<h1>Конкурс</h1><div class="err">${esc(errText(kon.error))}</div><button type="button" class="sec" data-a="konkurs">Повторить</button>`;
    return `<h1>Конкурс <span class="muted">(${kon.total})</span></h1>
      <p>Всего участников: <b>${kon.total}</b>. Выполнили всё: <b>${kon.done}</b>.</p>
      <section class="card"><a class="btn" href="${PS.base}/konkurs/?test=1">Проверить самому (тест)</a><p class="muted">Шаги участника и пробное колесо. На настоящий конкурс не влияет.</p></section>
      <div class="filters"><input type="search" id="kon-q" placeholder="Номер, имя или ник" value="${esc(konQ)}" aria-label="Поиск участника" autocapitalize="none"><button type="button" class="sec" data-a="konkurs">Обновить</button></div>
      <p class="muted">Только просмотр. Группу и приглашённых считаем раз в 5 минут${kon.syncAt ? `, последний раз ${when(kon.syncAt)}` : ''}.</p>
      <div id="kon-list">${konRows()}</div>`;
  }

  /* ---------- доступ (только владелец) ---------- */
  function accessView() {
    if (!data.staff) api('staffList', { token: me().token }).then((r) => { data.staff = r.staff || []; render(); });
    return `<h1>Доступ</h1><section class="card"><h2>Кабинет Prime (Руслан)</h2>
      <p class="muted">Сначала человек сам входит на psshop.uz через Telegram (значок человека вверху). Потом впишите сюда его номер. Увидит только Prime. Пароль он задаёт сам в своём кабинете на сайте.</p>
      <form class="filters" data-form="staff"><input name="phone" type="tel" placeholder="+998 __ ___ __ __" required aria-label="Телефон сотрудника"><button>Дать доступ</button></form>
      <table><tr><th>Имя</th><th>Телефон</th><th></th></tr>${(data.staff || []).map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.phone)}</td><td><button type="button" class="sec" data-revoke="${esc(x.phone)}">Закрыть доступ</button></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Пока доступ только у вас</td></tr>'}</table></section>`;
  }

  addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
  load();
})();
