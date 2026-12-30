/* Новогодний конкурс PS SHOP: вход (тот же, что на сайте), мой номер и колесо. Сервер: worker/konkurs.js */
(() => {
  const API = window.NG.api, TGD = typeof window.PS_TG === 'string' ? window.PS_TG : '';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* приватный режим */ } },
  };
  const acc = () => store.get('ps.me', {}) || {};
  const post = async (path, data) => {
    try { return await (await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data) })).json(); }
    catch { return { error: 'net' }; }
  };
  const ERR = { invalid_insta: 'Напишите ник Instagram латиницей, например psshop.uz', no_consent: 'Поставьте галочку согласия.', closed: 'Приём участников закончен.', soon: 'Конкурс ещё не начался.', staff: 'Команда PS SHOP в конкурсе не участвует.', too_many: 'Слишком много попыток. Подождите 10 минут.', net: 'Нет связи. Проверьте интернет и попробуйте ещё раз.' };
  const errText = (c) => ERR[c] || ERR.net;
  let st = null, my = null, skew = 0;
  const now = () => Date.now() + skew;
  const avaUrl = (no) => `${API}/konkurs/ava/${no}`;
  const ava = (p) => `<span class="ava">${esc((p.name || '?').slice(0, 1).toUpperCase())}${p.ph ? `<img src="${avaUrl(p.no)}" alt="" onerror="this.remove()">` : ''}</span>`;

  /* ---------- вход через Telegram ---------- */
  let tgTimer = 0;
  const pending = () => { const p = store.get('ps.tgl', null); return p && p.until > Date.now() ? p : null; };
  function keep(res) {
    const u = res.me; if (!u) return;
    store.set('ps.me', { ...acc(), token: res.token || acc().token, reg: 1, name: u.name, phone: u.phone, contact: u.phone, tg: u.tg, email: u.email, console: u.console || acc().console || '', via: u.via, tgLinked: u.tgLinked });
  }
  async function tgPoll() {
    clearTimeout(tgTimer);
    const p = pending(); if (!p) return;
    const r = await post('/auth/tgPoll', { code: p.code, poll: p.poll });
    if (r.token) { keep(r); store.set('ps.tgl', null); return loadMe(); }
    if (r.expired) { store.set('ps.tgl', null); return renderMe('Вход не подтверждён. Начните ещё раз.'); }
    tgTimer = setTimeout(tgPoll, 2500);
  }
  async function tgBegin() {
    // вошли по паролю: бот привяжет Telegram к этому же аккаунту
    const r = await post('/auth/tgStart', { lang: 'ru', token: my?.error === 'need_tg' ? acc().token : '' });
    if (!r.code) return renderMe(errText(r.error));
    store.set('ps.tgl', { code: r.code, poll: r.poll, num: r.num, url: r.url, order: false, until: Date.now() + 9 * 60000 });
    renderMe(); tgPoll();
  }
  async function loadMe() {
    if (!acc().token && TGD) { const r = await post('/auth/tgApp', { initData: TGD }); if (r.token) keep(r); }
    if (!acc().token) { my = null; return renderMe(); }
    const r = await post('/konkurs/me', { token: acc().token });
    if (r.error === 'auth') { store.set('ps.me', {}); my = null; } else my = r;
    renderMe();
  }

  /* ---------- мой номер и мой статус ---------- */
  function renderMe(error = '') {
    const box = $('#me'); const p = pending();
    const err = error ? `<p class="err" role="alert">${esc(error)}</p>` : '';
    if (p) {
      box.innerHTML = `<h2>Вход через Telegram</h2><p>Откройте бота, отправьте свой номер телефона и нажмите это число:</p><p class="num">${esc(p.num)}</p>
        <a class="btn main" href="${esc(p.url)}" target="_blank" rel="noopener">Открыть Telegram</a><p class="muted">Потом вернитесь сюда, вход пройдёт сам.</p><button class="btn" data-a="cancel">Отмена</button>`;
      return;
    }
    if (!my || my.error === 'need_tg' || my.error === 'net') {
      box.innerHTML = `<h2>Участвовать</h2><p>Войдите через Telegram и получите свой номер участника. Имя и аватарка подтянутся из Telegram.</p>${my?.error === 'net' ? `<p class="err">${errText('net')}</p>` : ''}${err}
        <button class="btn main" data-a="tg">Войти через Telegram</button><p class="muted">Входя, вы соглашаетесь на <a href="/ru/privacy/">обработку персональных данных</a>.</p>`;
      return;
    }
    if (!my.joined) {
      const soon = st && now() < st.start;
      box.innerHTML = my.open ? `<h2>Вы вошли. Остался один шаг</h2><form id="join"><label for="insta">Ваш ник в Instagram</label><input type="text" id="insta" name="insta" autocapitalize="none" autocomplete="off" placeholder="например psshop.uz">
        <label class="agree"><input type="checkbox" id="agree"><span>Согласен с <a href="#rules">правилами</a>: моё имя, аватарка и номер участника видны на колесе.</span></label>${err}<button class="btn main" type="submit">Получить номер участника</button></form>`
        : `<h2>${soon ? 'Скоро старт' : 'Приём участников закончен'}</h2><p>${soon ? 'Регистрация откроется 31 декабря в 12:00 по Ташкенту.' : 'Следите за колесом ниже.'}</p>`;
      return;
    }
    const need = my.need, inv = my.inv, frozen = st && (st.phase === 'frozen' || st.phase === 'done');
    const good = my.sub === true && inv >= need && !my.staff;
    const sub = my.sub === true ? '<b class="ok">есть</b>' : my.sub === false ? '<b class="no-ok">не подписаны</b>' : '<b class="wait">проверяется</b>';
    let verdict = good ? 'Все условия выполнены. Вы на колесе.' : my.sub === false ? 'Подпишитесь на канал @psshopgo, без этого не участвуете.' : inv < need ? `Осталось пригласить ${need - inv} из ${need}.` : 'Проверяем подписку на канал.';
    if (my.staff) verdict = 'Команда PS SHOP в конкурсе не участвует.';
    if (frozen && st.people) { const on = st.people.some((x) => x.no === my.no); verdict = on ? 'Вы в списке колеса.' : 'Список зафиксирован, вы в него не попали. Вам скидка 10% на одну игру до 12 января.'; }
    if (st?.phase === 'done' && !showRunning()) verdict = my.prize ? `Поздравляем! Ваш приз: ${my.prize}. Напишите нам в течение 48 часов.` : my.reserve ? 'Вы в запасных. Если победитель не ответит, приз перейдёт дальше.' : 'В этот раз без приза. Вам скидка 10% на одну игру до 12 января.';
    box.innerHTML = `<div class="who">${ava(my)}<div><p class="muted">Ваш номер участника</p><p class="no">${my.no}</p><p>${esc(my.name)}</p></div></div>
      <p class="verdict ${good ? 'yes' : ''}">${esc(verdict)}</p>
      <ul class="checks">
        <li><span>Канал @psshopgo</span>${sub}</li>
        <li><span>Приглашено в @psshopprime</span><b class="${inv >= need ? 'ok' : 'wait'}">${inv} из ${need}</b></li>
        ${my.noava ? `<li><span>Без аватарки, не считаются</span><b class="no-ok">${my.noava}</b></li>` : ''}
        ${my.check ? `<li><span>На ручной проверке</span><b class="wait">${my.check}</b></li>` : ''}
        <li><span>Instagram: ${esc(my.insta)}</span><b class="wait">проверим у победителей</b></li>
      </ul><div class="bar"><i style="width:${Math.min(100, inv / need * 100)}%"></i></div>
      ${frozen ? '' : (my.link ? `<p class="muted">Ваша личная ссылка в группу. Отправьте её друзьям:</p><p class="link">${esc(my.link)}</p>
        <button class="btn main" data-a="copy">Скопировать ссылку</button><a class="btn" href="https://t.me/share/url?url=${encodeURIComponent(my.link)}&text=${encodeURIComponent('Вступай в группу PS SHOP Prime')}" target="_blank" rel="noopener">Отправить в Telegram</a>`
        : '<p class="verdict">Личная ссылка готовится, обычно до 10 минут. Эта страница обновится сама.</p>')}
      ${frozen ? '' : `${my.sub === true ? '' : '<a class="btn" href="https://t.me/psshopgo" target="_blank" rel="noopener">Открыть канал</a>'}<button class="btn" data-a="refresh">Обновить статус</button>`}
      <p class="muted">Счётчик приглашённых обновляется раз в 5 минут.</p>${err}`;
  }
  $('#me').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'tg') tgBegin();
    else if (a === 'cancel') { clearTimeout(tgTimer); store.set('ps.tgl', null); renderMe(); }
    else if (a === 'copy') { try { await navigator.clipboard.writeText(my.link); b.textContent = 'Скопировано'; } catch { b.textContent = 'Выделите ссылку и скопируйте'; } }
    else if (a === 'refresh') { b.disabled = true; await loadMe(); }
  });
  $('#me').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true;
    const insta = $('#insta').value, consent = $('#agree').checked;
    const r = await post('/konkurs/join', { token: acc().token, insta, consent });
    if (r.joined) { my = r; renderMe(); return loadState(); }
    renderMe(errText(r.error)); if ($('#insta')) $('#insta').value = insta;
  });

  /* ---------- колесо ---------- */
  // Эфир: считается от времени розыгрыша, поэтому у всех одно и то же. От 5-го приза к главному.
  const SPIN = 20000, HOLD = 10000, STEP = SPIN + HOLD, INTRO = 10000;
  const showStart = () => Math.max(st.draw + INTRO, st.result ? st.result.at + 3000 : 0);
  const order = () => [...st.result.winners].reverse();
  const showRunning = () => st?.phase === 'done' && now() < showStart() + STEP * st.result.winners.length && now() >= st.draw;
  const imgs = new Map();
  function img(p) {
    if (!p.ph) return null;
    let i = imgs.get(p.no);
    if (!i) { i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => { dirty = true; }; i.src = avaUrl(p.no); imgs.set(p.no, i); }
    return i.complete && i.naturalWidth ? i : null;
  }
  const COLORS = ['#3a2a9e', '#7a2fc4', '#1c6ea8', '#5a3bd6'];
  let dirty = true, lastAngle = null, lastKey = '';
  function draw(list, angle) {
    const cv = $('#wheel'), g = cv.getContext('2d'), R = 400, n = Math.max(list.length, 1), a = 2 * Math.PI / n;
    g.clearRect(0, 0, 800, 800); g.save(); g.translate(R, R); g.rotate(angle);
    for (let i = 0; i < n; i++) {
      const p = list[i];
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R - 8, i * a, (i + 1) * a); g.closePath();
      g.fillStyle = COLORS[(i === n - 1 && n % 4 === 1) ? 1 : i % 4]; g.fill();
      if (n <= 80) { g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 2; g.stroke(); }
      if (!p || n > 80) continue;
      g.save(); g.rotate((i + .5) * a); g.fillStyle = '#fff'; g.textBaseline = 'middle';
      const r = Math.min(34, (R - 70) * a * .42);
      if (n <= 24) { // аватарка у края, имя и номер к центру
        const x = R - 20 - r, pic = img(p);
        g.save(); g.beginPath(); g.arc(x, 0, r, 0, 7); g.clip();
        if (pic) g.drawImage(pic, x - r, -r, r * 2, r * 2);
        else { g.fillStyle = '#ffd36b'; g.fill(); g.fillStyle = '#1b1240'; g.textAlign = 'center'; g.font = `800 ${r}px Manrope,sans-serif`; g.fillText((p.name || '?').slice(0, 1).toUpperCase(), x, 0); }
        g.restore(); g.textAlign = 'right';
        const tx = x - r - 12, fs = n <= 10 ? 28 : 22;
        g.font = `700 ${fs}px Manrope,sans-serif`; g.fillText((p.name || '').slice(0, 13), tx, n <= 16 ? -fs * .55 : 0);
        if (n <= 16) { g.font = `600 ${fs - 4}px Manrope,sans-serif`; g.fillStyle = '#ffd36b'; g.fillText(`№ ${p.no}`, tx, fs * .65); }
      } else { g.textAlign = 'right'; g.font = `700 ${n <= 45 ? 22 : 14}px Manrope,sans-serif`; g.fillText(String(p.no), R - 22, 0); }
      g.restore();
    }
    g.restore();
    g.beginPath(); g.arc(R, R, 46, 0, 7); g.fillStyle = '#0e0c2a'; g.fill(); g.lineWidth = 6; g.strokeStyle = '#ffd36b'; g.stroke();
    g.beginPath(); g.arc(R, R, R - 6, 0, 7); g.lineWidth = 8; g.stroke();
  }
  const rest = (list, no) => { const i = list.findIndex((p) => p.no === no); return i < 0 ? 0 : -Math.PI / 2 - (i + .5) * (2 * Math.PI / list.length); };
  let revealed = -1;
  function frame() {
    requestAnimationFrame(frame);
    if (!st) return;
    let list = st.people || [], angle = 0, key = 'idle', shown = 0;
    const t = st.phase === 'done' ? now() - showStart() : -1;
    if (st.phase === 'done' && now() >= st.draw && st.result.winners.length) {
      const w = order(), k = Math.min(w.length - 1, Math.max(0, Math.floor(t / STEP))), inStep = t - k * STEP;
      const out = new Set(w.slice(0, k).map((x) => x.no));
      list = list.filter((p) => !out.has(p.no));
      const target = rest(list, w[k].no);
      const x = t >= w.length * STEP ? 1 : Math.min(1, Math.max(0, inStep / SPIN));
      angle = target - (1 - x) ** 3 * Math.PI * 2 * 14;
      shown = t < 0 ? 0 : Math.min(w.length, k + (inStep >= SPIN ? 1 : 0));
      key = `${k}`;
      show(t, k, x >= 1, w[k]);
    } else if (st.phase === 'done') show(-1);
    else { angle = list.length ? (now() / 9000) % (Math.PI * 2) : 0; }
    if (shown !== revealed) { revealed = shown; winners(shown); }
    if (dirty || angle !== lastAngle || key !== lastKey) { draw(list, angle); dirty = false; lastAngle = angle; lastKey = key; }
  }
  let shownKey = '';
  function show(t, k, stopped, w) {
    const box = $('#show');
    const live = st.result && now() >= st.draw && now() < showStart() + STEP * st.result.winners.length;
    const key = !live ? 'off' : t < 0 ? 'intro' : `${k}:${stopped}`;
    if (key === shownKey) return;
    const was = shownKey; shownKey = key;
    box.hidden = key === 'off';
    if (key === 'off') { if (was && was !== 'off') renderMe(); return; }
    if (key === 'intro') { box.innerHTML = '<p><b>Прямой эфир: начинаем розыгрыш</b></p>'; return; }
    const p = st.people.find((x) => x.no === w.no) || { no: w.no, name: '' };
    box.innerHTML = stopped ? `<p class="muted">${esc(w.prize)}</p>${ava(p)}<p><b>${esc(p.name)}</b></p><p>№ ${p.no}${my?.no === p.no ? '. Это вы!' : ''}</p>` : `<p class="muted">Разыгрываем</p><p><b>${esc(w.prize)}</b></p>`;
  }
  function winners(count) {
    const box = $('#winners');
    if (!st.result || !count) { box.innerHTML = ''; return; }
    const rows = order().slice(0, count).reverse().map((w) => { const p = st.people.find((x) => x.no === w.no) || { no: w.no, name: '' }; return `<li>${ava(p)}<div><b>${esc(w.prize)}</b><small>${esc(p.name)}, № ${p.no}</small></div></li>`; });
    const all = count === st.result.winners.length;
    box.innerHTML = `<ol>${rows.join('')}</ol>${all && st.result.reserves.length ? `<p class="muted">Запасные по очереди: ${st.result.reserves.map((n) => `№ ${n}`).join(', ')}</p>` : ''}`;
  }
  function fair() {
    const f = st.freeze; $('#fair').hidden = !f; if (!f) return;
    const r = st.result && now() >= showStart() + STEP * st.result.winners.length ? st.result : null;
    $('#fair-body').innerHTML = `<p>Список зафиксирован ${new Date(f.at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' })} (Ташкент). Его отпечаток SHA-256:</p><pre>${esc(f.hash)}</pre><p>Сам список (только номера):</p><pre>${esc(f.text)}</pre>
      <p>Случайное число: раунд ${f.round} источника <a href="https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/${f.round}" target="_blank" rel="noopener">drand quicknet</a>.</p>
      ${r ? `<pre>${esc(r.randomness)}</pre>` : ''}<p>Правило: для k = 0, 1, 2… считаем SHA-256 от строки «число:k», берём остаток от деления на количество оставшихся участников, этот участник выбывает из списка и занимает следующее место. Первый выбранный получает главный приз. Если участников меньше пяти, остаток призов идёт по «добору» (номер=приглашённые).</p>`;
  }
  function note() {
    const n = $('#wheel-note'), c = (st.people || []).length;
    n.textContent = st.phase === 'done' ? (showRunning() ? 'Идёт прямой эфир. Все видят одно и то же.' : now() < st.draw ? '' : 'Розыгрыш состоялся.')
      : st.phase === 'frozen' ? (now() < st.draw ? `Список зафиксирован: ${c} на колесе из ${st.total} участников.` : 'Ждём случайное число, это несколько секунд.')
        : c ? `Участников: ${st.total}. На колесе (выполнили все условия): ${c}.` : `Участников: ${st.total}. На колесе пока пусто: первым будет тот, кто выполнит все условия.`;
  }
  function countdown() {
    if (!st) return;
    const t = now(), target = t < st.start ? st.start : t < st.draw ? st.draw : 0;
    $('#count').hidden = !target;
    if (!target) return;
    $('#count-label').textContent = target === st.start ? 'До старта' : 'До колеса';
    let s = Math.floor((target - t) / 1000);
    const parts = [[Math.floor(s / 86400), 'дней'], [Math.floor(s % 86400 / 3600), 'часов'], [Math.floor(s % 3600 / 60), 'минут'], [s % 60, 'секунд']];
    $('#count-digits').innerHTML = parts.map(([v, l]) => `<span><b>${String(v).padStart(2, '0')}</b>${l}</span>`).join('');
  }
  let stTimer = 0;
  async function loadState() {
    clearTimeout(stTimer);
    try {
      const sent = Date.now(); const r = await (await fetch(`${API}/konkurs/state`, { cache: 'no-store' })).json();
      skew = r.now - (sent + Date.now()) / 2;
      const phase = st?.phase; st = r; dirty = true; revealed = -1; note(); fair(); countdown();
      if (phase && phase !== r.phase) renderMe();
    } catch { $('#wheel-note').textContent = errText('net'); }
    const left = st ? st.draw - now() : 0;
    // перед эфиром спрашиваем часто, в остальное время редко
    stTimer = setTimeout(loadState, st && st.phase !== 'done' && left < 15 * 60000 ? 4000 : 60000);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (pending()) tgPoll(); else { loadState(); if (acc().token) loadMe(); } });
  setInterval(() => { countdown(); if (st?.result) { note(); fair(); } }, 1000);
  setInterval(() => { if (my?.joined && st && (st.phase === 'open') && document.visibilityState === 'visible') loadMe(); }, 60000);
  loadState().then(() => { if (pending()) { renderMe(); tgPoll(); } else loadMe(); requestAnimationFrame(frame); });
})();
