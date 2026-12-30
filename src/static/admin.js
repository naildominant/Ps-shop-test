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
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  };
  const icon = (n) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON[n] || ''}</svg>`;

  const ST = { '': ['Новая', 'warn'], wait: ['В обработке', 'warn'], buy: ['Купил', 'ok'], disc: ['Купил со скидкой', 'ok'], no: ['Отказался', 'bad'] };
  const PAYS = ['Наличные', 'Карта', 'Click', 'Payme', 'Другое'];
  const COLORS = ['#7c5cff', '#38bdf8', '#c562f5', '#f0b35b', '#6b6580', '#2e9b5c'];
  const ERR = {
    auth: 'Войдите заново', net: 'Нет связи. Проверьте интернет и повторите.', server: 'Сервер не ответил. Повторите через минуту.',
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
  const money = (x) => `${num(x)} сум`;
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
  const paid = (o) => (o.prime ? 0 : o.st === 'disc' ? o.paid : o.st === 'buy' ? (o.paid || o.total) : 0);
  const sold = (o) => o.st === 'buy' || o.st === 'disc';
  const phoneKey = (s) => String(s || '').replace(/\D/g, '').slice(-9) || String(s || '');
  function metrics(list, from, to) {
    const xs = list.filter((o) => o.t >= from && o.t < to);
    const ok = xs.filter(sold); const ok2 = ok.filter((o) => !o.prime);
    const revenue = xs.reduce((s, o) => s + paid(o), 0);
    return { xs, revenue, usd: ok.reduce((s, o) => s + (o.paidUsd || 0), 0), orders: xs.length, bought: ok.length,
      clients: new Set(xs.map((o) => phoneKey(o.contact))).size, avg: ok2.length ? revenue / ok2.length : 0,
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
  const filters = { q: '', st: 'all', pay: 'all', from: '', to: '' };
  const clFilter = { list: 'ps', q: '' };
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
      <p class="muted">Открывается только для владельца магазина.</p>`);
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
    store.set('ps.me', {}); data = null; loginView();
  }

  async function load(quiet) {
    if (!me().token) return loginView();
    if (!quiet) guest('<p>Загружаю…</p>');
    const r = await api('admin', { token: me().token });
    if (r.lists) { data = r; data.orders = r.orders || []; return render(); }
    if (r.error === 'auth') {
      if (quiet) return loginView('Войдите заново');
      return loginView(me().name ? 'Этот вход не открывает кабинет. Войдите через Telegram владельца.' : '');
    }
    guest(`<div class="err">${esc(errText(r.error))}</div><button type="button" class="wide" data-a="again">Повторить</button>`);
    app.onclick = (e) => { if (e.target.closest('[data-a=again]')) load(); };
  }

  /* ---------- каркас ---------- */
  const NAV = [['summary', 'home', 'Сводка'], ['orders', 'receipt', 'Заказы'], ['clients', 'users', 'Клиенты']];
  const route = () => (location.hash.replace(/^#\/?/, '') || 'summary').split('/');
  function render() {
    if (!data) return;
    const [page, id] = route();
    const cur = NAV.some(([p]) => p === page) ? page : 'summary';
    const html = cur === 'orders' ? (id ? orderView(id) : ordersView()) : cur === 'clients' ? clientsView(id) : summaryView();
    document.body.className = 'app';
    app.innerHTML = `<aside class="side"><a class="brand" href="#summary"><img src="${PS.base}/static/img/icon-192.png" alt=""><span>PS SHOP</span></a>
      <nav>${NAV.map(([p, i, t]) => `<a href="#${p}" class="${p === cur ? 'on' : ''}" title="${t}" aria-label="${t}">${icon(i)}<span>${t}</span></a>`).join('')}</nav>
      <div class="foot"><b>PS SHOP · Ташкент</b>${fmt(Date.now(), { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <button type="button" class="out" data-a="out" title="Выйти" aria-label="Выйти">${icon('logout')}<span>Выйти</span></button></aside>
      <main>${flash ? `<div class="msg">${esc(flash)}</div>` : ''}${html}</main>`;
    flash = '';
    app.onclick = onClick; app.oninput = onInput; app.onchange = onInput;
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
    const all = data.orders; const now = Date.now(), t0 = day0(now);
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

    const clientDates = [...data.lists.ps, ...data.lists.prime].map((c) => parseDate(c['Дата регистрации'])).filter(Boolean);
    const newIn = (a, b) => clientDates.filter((t) => t >= a && t < b).length;
    const KPI = [
      ['receipt', 'Заявки', 'orders', 'Все заявки с сайта'],
      ['check', 'Куплено', 'bought', 'Отмечены «Купил»', false, true],
      ['users', 'Клиенты', 'clients', 'Кто оставил заявку'],
      ['wallet', 'Средний чек', 'avg', 'По купленным', true],
      ['star', 'Новые клиенты', 'fresh', 'Первый раз в базе'],
      ['box', 'Продано товаров', 'items', 'В купленных заявках'],
      ['x', 'Отмены', 'refused', 'Отмечены «Отказался»'],
      ['wallet', 'Prime, $', 'usd', 'Купленные товары Prime'],
    ];
    cur.fresh = newIn(R.from, R.to);
    cmps.forEach(([, m], i) => { m.fresh = newIn(R.cmp[i][1], R.cmp[i][2]); });
    days.forEach(([a, m]) => { m.fresh = newIn(a, a + DAY); });

    const top = new Map();
    for (const o of cur.xs) if (o.st !== 'no') for (const [title, opt, price] of o.items) {
      const k = `${title}|${opt}`; const x = top.get(k) || { title, opt, qty: 0, sum: 0 };
      x.qty++; x.sum += price || 0; top.set(k, x);
    }
    const topList = [...top.values()].sort((a, b) => b.qty - a.qty || b.sum - a.sum).slice(0, 8);
    const topMax = Math.max(1, ...topList.map((x) => x.qty));

    const payMap = new Map();
    for (const o of cur.xs.filter((x) => sold(x) && !x.prime)) { const k = o.pay || 'Не отмечено'; payMap.set(k, (payMap.get(k) || 0) + paid(o)); }
    const payRows = [...payMap].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, money(v)]);
    const srcRows = (data.visits?.sources || []).slice(0, 6).map(([k, v]) => [k, Number(v), `${num(v)}`]);
    const active = all.filter((o) => !o.st || o.st === 'wait').slice(0, 30);
    const note = PERIODS[period].toLowerCase();

    return `<div class="top"><div class="h"><h1>PS SHOP в цифрах</h1><div class="sub">${R.len === 1 ? date(R.from) : `${date(R.from)} — ${date(now)}`}</div></div>
      ${data.paused ? '<span class="pill"><i class="dot red"></i>Приём приостановлен</span>' : '<span class="pill"><i class="dot green"></i>Сайт принимает заказы</span>'}
      <a class="pill" href="#orders"><i class="dot ${active.length ? 'amber' : ''}"></i>Ждут ответа <small>${active.length}</small></a>
      <div class="seg">${Object.entries(PERIODS).map(([k, v]) => `<button type="button" data-period="${k}" class="${k === period ? 'on' : ''}">${v}</button>`).join('')}</div>
      <button type="button" data-a="pause" class="${data.paused ? '' : 'sec'}">${data.paused ? 'Возобновить приём' : 'Приостановить приём'}</button></div>
    <div class="hero">
      <section class="rev"><div class="ttl"><span class="c">${icon('wallet')}</span>Выручка</div>
        <div class="big">${num(cur.revenue)} <small>сум</small></div>
        <div class="note">Только по отмеченным «Купил», по дате заявки</div>
        ${cmps.map(([label, m]) => `<div class="cmp"><span>${label}</span><b>${money(m.revenue)}</b>${delta(cur.revenue, m.revenue)}</div>`).join('')}
        <div class="gp"><div class="ttl">Валовая прибыль</div><div class="note">Нет данных: закупочные цены ещё не внесены.</div></div>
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
      <div class="v">${num(cur[key])}${isMoney ? ' <small>сум</small>' : ''}</div><div class="s">${sub}</div>${spark(days.map(([, m]) => m[key]))}
      ${cmps.map(([label, m]) => `<div class="cmp"><span>${label}</span><b>${isMoney ? money(m[key]) : num(m[key])}</b>${delta(cur[key], m[key], key === 'refused')}</div>`).join('')}</section>`).join('')}</div>
    <div class="two">
      <section class="card"><h2>Топ товаров</h2><div class="muted">Что заказывают чаще всего · ${note}</div>
        ${topList.map((x, i) => `<div class="dish"><span class="n">${i + 1}</span><span class="ph"></span><div class="nm">${esc(x.title)}<small>${esc(x.opt)}</small></div><div class="q">${x.qty}<small>шт.</small></div><div class="q r">${num(x.sum)}<small>сум</small></div><i class="bar" style="width:${(x.qty * 100) / topMax}%"></i></div>`).join('') || '<div class="empty">За этот период заказов не было</div>'}
      </section>
      <section class="card"><h2>Чем платят</h2><div class="muted">Доля выручки по способам оплаты</div>${bars(payRows) || '<div class="empty">За этот период покупок не было</div>'}</section>
    </div>
    <section class="card"><h2>Откуда приходят на сайт</h2><div class="muted">Посетители, не заказы</div>${bars(srcRows) || '<div class="empty">Данных пока нет</div>'}</section>
    <h2>Активные заказы (${active.length})</h2>${orderTable(active, 'Активных заказов нет')}`;
  }

  /* ---------- заказы ---------- */
  const tag = (st) => `<span class="tag ${(ST[st] || ST[''])[1]}">${(ST[st] || ST[''])[0]}</span>`;
  const sumOf = (o) => (o.prime ? (o.paidUsd ? `$${num(o.paidUsd)}` : o.usd ? `от $${num(o.usd)}` : 'Prime') : money(o.st === 'disc' ? o.paid : o.total));
  function orderTable(list, empty) {
    return `<table><tr><th>№</th><th>Время</th><th>Клиент</th><th>Тип</th><th>Сумма</th><th>Оплата</th><th>Статус</th></tr>
      ${list.map((o) => `<tr><td><a href="#orders/${o.n}">${esc(o.no)}</a></td><td>${when(o.t)}</td><td>${esc(o.name)}<br><span class="muted">${esc(o.contact)}</span></td><td>${o.prime ? 'Prime' : esc(o.console || 'PS')}</td><td>${sumOf(o)}</td><td>${esc(o.pay || '—')}</td><td>${tag(o.st)}</td></tr>`).join('') || `<tr><td colspan="7" class="muted">${empty}</td></tr>`}</table>`;
  }
  function found() {
    const q = filters.q.trim().toLowerCase(); const digits = q.replace(/\D/g, '');
    return data.orders.filter((o) => {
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
    const o = data.orders.find((x) => String(x.n) === String(id));
    if (!o) return '<a href="#orders">← Заказы</a><div class="empty">Заявка не найдена</div>';
    const phone = o.contact.replace(/[^\d+]/g, '');
    const log = (o.log || []).slice().reverse().map((l) => `<tr><td>${when(l.t)}</td><td>${esc(l.by)}</td><td>${'pay' in l ? `Оплата: ${esc(l.was || 'не отмечена')} → ${esc(l.pay || 'не отмечена')}` : `${(ST[l.from] || ST[''])[0]} → ${(ST[l.st] || ST[''])[0]}${l.reason ? `. Причина: ${esc(l.reason)}` : ''}`}</td></tr>`).join('');
    return `<a href="#orders">← Заказы</a><h1>Заказ №${esc(o.no)} · ${tag(o.st)}</h1>
      <section class="card"><h2>${esc(o.name || 'Без имени')}</h2><p>${phone.length >= 7 ? `<a href="tel:${phone}">${esc(o.contact)}</a>` : esc(o.contact)}</p><p class="muted">${o.prime ? 'Prime' : esc(o.console)} · ${when(o.t)}</p>
        <table class="items"><tr><th>Товар</th><th>Цена</th></tr>${o.items.map(([t, v, p]) => `<tr><td>${esc(t)}${v ? `<br><span class="muted">${esc(v)}</span>` : ''}</td><td>${p ? money(p) : '—'}</td></tr>`).join('')}<tr><td><b>Итого</b></td><td><b>${sumOf(o)}</b></td></tr></table>
        <label for="pay">Чем оплатил</label><select id="pay" data-pay="${o.n}"><option value="">Не отмечено</option>${PAYS.map((p) => `<option ${p === o.pay ? 'selected' : ''}>${p}</option>`).join('')}</select></section>
      <section class="card"><h2>Статус</h2><div class="filters">${['wait', 'buy', 'disc', 'no'].filter((k) => k !== 'disc' || !o.prime).map((k) => `<button type="button" class="${k === 'no' ? 'bad' : k === o.st ? '' : 'sec'}" data-st="${k}" data-n="${o.n}">${ST[k][0]}</button>`).join('')}</div>
        <p class="muted">${o.cl ? 'Клиент есть в боте: при смене статуса ему придёт сообщение, как из бота заявок.' : 'Клиента нет в боте: сообщение ему не придёт.'}</p></section>
      <section class="card"><h2>История</h2>${log ? `<table><tr><th>Когда</th><th>Где</th><th>Что изменилось</th></tr>${log}</table>` : '<div class="empty">Изменений пока не было</div>'}</section>`;
  }

  /* ---------- клиенты ---------- */
  function clientRows() {
    const q = clFilter.q.trim().toLowerCase(); const digits = q.replace(/\D/g, '');
    return data.lists[clFilter.list].map((c, i) => [c, i]).filter(([c]) => !q || String(c['Имя']).toLowerCase().includes(q) || String(c['Telegram']).toLowerCase().includes(q) || (digits.length >= 3 && String(c['Телефон']).replace(/\D/g, '').includes(digits)))
      .sort((a, b) => parseDate(b[0]['Последний визит']) - parseDate(a[0]['Последний визит']));
  }
  const bought = (c) => (clFilter.list === 'prime' ? `$${num(c['Сумма покупок, $'])}` : money(c['Сумма покупок, uzs']));
  function clientTable() {
    const rows = clientRows();
    return `<table><tr><th>Имя</th><th>Телефон</th><th>Telegram</th>${clFilter.list === 'ps' ? '<th>Консоль</th>' : ''}<th>Заявок</th><th>Куплено</th><th>Сумма</th><th>Был на сайте</th></tr>
      ${rows.slice(0, 500).map(([c, i]) => `<tr><td><a href="#clients/${clFilter.list}-${i}">${esc(c['Имя'] || 'Без имени')}</a></td><td>${esc(c['Телефон'])}</td><td>${esc(c['Telegram'])}</td>${clFilter.list === 'ps' ? `<td>${esc(c['PlayStation'])}</td>` : ''}<td>${num(c['Заявок'])}</td><td>${num(c['Куплено заявок'])}</td><td>${bought(c)}</td><td>${when(parseDate(c['Последний визит']))}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Никого не найдено</td></tr>'}</table>`;
  }
  function clientsView(id) {
    if (id) {
      const [list, i] = id.split('-'); const c = data.lists[list]?.[Number(i)];
      if (c) {
        const skip = ['Имя', 'Номера посетителя'];
        return `<a href="#clients">← Клиенты</a><h1>${esc(c['Имя'] || 'Без имени')}</h1><section class="card"><table>${Object.entries(c).filter(([k, v]) => !skip.includes(k) && v !== '' && v != null).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${/^(Дата регистрации|Последний визит)$/.test(k) ? when(parseDate(v)) : esc(v)}</td></tr>`).join('')}</table></section>
          <h2>Заказы клиента</h2>${orderTable(data.orders.filter((o) => phoneKey(o.contact) === phoneKey(c['Телефон'])), 'Заказов нет')}`;
      }
    }
    return `<h1>Клиенты</h1><div class="filters"><div class="seg">${[['ps', 'PS SHOP'], ['prime', 'Prime']].map(([k, t]) => `<button type="button" data-list="${k}" class="${k === clFilter.list ? 'on' : ''}">${t} · ${data.lists[k].length}</button>`).join('')}</div>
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
    if (b.dataset.period) { period = b.dataset.period; render(); }
    else if (b.dataset.list) { clFilter.list = b.dataset.list; render(); }
    else if (b.dataset.st) setStatus(Number(b.dataset.n), b.dataset.st);
    else if (b.dataset.a === 'out') logout();
    else if (b.dataset.a === 'refresh') { b.disabled = true; load(true); }
    else if (b.dataset.a === 'pause') {
      const on = !data.paused;
      const v = await ask(on ? 'Приостановить приём заказов?' : 'Возобновить приём заказов?', on ? 'Покупатели увидят на сайте, что заказы временно не принимаются.' : 'Покупатели снова смогут отправлять заказы.', [], on ? 'Приостановить' : 'Возобновить', on);
      if (v) act('admPause', { on });
    }
  }
  function onInput(e) {
    const t = e.target;
    if (t.dataset.f) {
      filters[t.dataset.f] = t.value; const list = found();
      $('#rows').innerHTML = orderTable(list, 'Ничего не найдено'); $('#count').textContent = `(${list.length})`;
    } else if (t.dataset.c) { clFilter.q = t.value; $('#rows').innerHTML = clientTable(); }
    else if (t.dataset.pay && e.type === 'change') act('admPay', { n: Number(t.dataset.pay), pay: t.value });
  }

  addEventListener('hashchange', () => { render(); scrollTo(0, 0); });
  load();
})();
