/* Новогодний конкурс PS SHOP: вход (тот же, что на сайте), мой номер и колесо. Сервер: worker/konkurs.js */
(() => {
  const API = window.NG.api, TGD = typeof window.PS_TG === 'string' ? window.PS_TG : '';
  const $ = (s) => document.querySelector(s);
  const TEST = new URLSearchParams(location.search).get('test') === '1'; // проверка владельцем, сервер пускает только его
  let real = null; // настоящее состояние, пока крутится пробное колесо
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
    if (r.token) { keep(r); store.set('ps.tgl', null); return loadMe(true); }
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
  async function loadMe(check = false) {
    if (!acc().token && TGD) { const r = await post('/auth/tgApp', { initData: TGD }); if (r.token) keep(r); }
    if (!acc().token) { my = null; return renderMe(); }
    const r = await post('/konkurs/me', { token: acc().token, check, test: TEST });
    if (r.error === 'auth') { store.set('ps.me', {}); my = null; }
    else if (r.error !== 'net' || !my?.joined) my = r; // нет связи: оставляем то, что уже видно
    renderMe();
  }

  /* ---------- мои шаги: кнопка и честный статус ---------- */
  const IG = 'https://www.instagram.com/psshop.uz/', CH = 'https://t.me/psshopgo', GR = 'https://t.me/psshopprime';
  const status = (kind, text) => `<p class="st ${kind}">${esc(text)}</p>`;
  const link = (href, text, main, act = '') => `<a class="btn ${main ? 'main' : ''}" href="${esc(href)}" target="_blank" rel="noopener" ${act ? `data-a="${act}"` : ''}>${text}</a>`;
  const step = (n, title, done, body, mark) => `<li class="step ${done ? 'done' : ''}" id="step${n}"><h3><i>${done ? mark || '✓' : n}</i>${title}</h3>${body}</li>`;
  function renderMe(error = '') {
    const cur = real || st;
    if (TEST) testBar();
    const box = $('#me'); const p = pending();
    const typed = $('#insta')?.value;
    const err = error ? `<p class="err" role="alert">${esc(error)}</p>` : '';
    const logged = !!my && !my.error, joined = !!my?.joined;
    const soon = cur && now() < cur.start, frozen = !TEST && cur && (cur.phase === 'frozen' || cur.phase === 'done');
    const need = cur?.need || 10, inv = joined ? my.inv : 0;
    const subOk = logged && my.sub === true, instaOk = joined && !!my.insta, grpOk = joined && my.grp !== false && inv >= need;
    const done = [joined, subOk, instaOk, grpOk].filter(Boolean).length;

    // 1. вход и номер
    let one;
    if (joined) one = `<div class="who">${ava(my)}<div><p class="muted">Ваш номер участника</p><p class="no">${my.no}</p><p>${esc(my.name)}</p></div></div>`;
    else if (p) one = `<p>Откройте бота, отправьте свой номер телефона и нажмите это число:</p><p class="num">${esc(p.num)}</p>${link(p.url, 'Открыть Telegram', true)}<p class="muted">Потом вернитесь сюда, вход пройдёт сам.</p><button class="btn" data-a="cancel">Отмена</button>`;
    else if (!logged) one = `<button class="btn main" data-a="tg">Войти через Telegram</button><p class="muted">Входя, вы соглашаетесь на <a href="/ru/privacy/">обработку персональных данных</a>.</p>`;
    else if (my.open) one = `${status('ok', 'Вы вошли')}<button class="btn main" data-a="join">Получить номер участника</button><p class="muted">Нажимая, вы соглашаетесь с <a href="#rules">правилами</a>: имя, аватарка и номер будут видны на колесе.</p>`;
    else one = `${status('ok', 'Вы вошли')}<p class="muted">${soon ? 'Номер участника выдаётся с 31 декабря, 12:00.' : 'Приём участников закончен.'}</p>`;

    // 2. канал: проверяет бот
    const two = (!logged ? status('', 'Проверим после входа') : my.sub === true ? status('ok', 'Вы подписаны') : my.sub === false ? status('bad', 'Вы ещё не подписаны') : status('wait', 'Проверяется'))
      + link(CH, subOk ? 'Открыть канал' : 'Подписаться на @psshopgo', logged && !subOk)
      + (logged && !subOk ? '<button class="btn" data-a="check">Проверить подписку</button>' : '');

    // 3. Instagram: проверить сами не можем, поэтому «подписан» не пишем
    const opened = store.get('ng.ig', false);
    const three = status(instaOk ? 'wait' : '', instaOk ? `Ник ${my.insta} записан. Подписку проверим у победителей` : opened ? 'Открыто. Проверим у победителей' : 'Подпишитесь, проверим у победителей')
      + link(IG, 'Открыть Instagram @psshop.uz', !opened && !instaOk, 'ig')
      + '<p class="muted">PS SHOP и PS SHOP Prime в одном профиле.</p>'
      + (joined && !frozen ? `<form id="nick"><label for="insta">Ваш ник в Instagram</label><input type="text" id="insta" name="insta" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="например ali_uz" value="${esc(typed ?? my.insta ?? '')}"><button class="btn ${instaOk ? '' : 'main'}" type="submit">${instaOk ? 'Изменить ник' : 'Сохранить ник'}</button></form>`
        : joined ? '' : '<p class="muted">Ник напишете после получения номера.</p>');

    // 4. группа и приглашения: коротко, без объяснений про ссылку
    let four = joined ? (my.grp === true ? status('ok', 'Вы в группе') : my.grp === false ? status('bad', 'Сначала вступите в группу') : status('wait', 'Проверяем')) : status('', 'Сначала получите номер');
    four += link(GR, my?.grp === true ? 'Открыть группу' : 'Вступить в группу', joined && my.grp !== true);
    if (joined) {
      four += `<p class="count-inv"><span>Приглашено</span><b class="${inv >= need ? 'ok' : 'wait'}">${inv} из ${need}</b></p><div class="bar"><i style="width:${Math.min(100, inv / need * 100)}%"></i></div>`;
      if (my.noava) four += `<p class="muted">Без аватарки не считаются: ${my.noava}</p>`;
      if (my.check) four += `<p class="muted">На проверке: ${my.check}</p>`;
      if (!frozen) four += (my.link ? `<button class="btn main" data-a="copy">Скопировать ссылку</button>${link(`https://t.me/share/url?url=${encodeURIComponent(my.link)}&text=${encodeURIComponent('Вступай в группу PS SHOP Prime')}`, 'Поделиться')}`
        : '<p class="st wait">Ссылка готовится, до 10 минут</p>') + '<p class="muted">Друзей, которых вы сами добавили в группу, тоже считаем. Нужна аватарка. Новый друг появляется в счёте через 5–10 минут.</p><button class="btn" data-a="check">Обновить счёт</button>';
    }

    let verdict = '';
    if (my?.trial) verdict = 'Это проба: в конкурс и на колесо вы не попадаете.';
    else if (my?.staff) verdict = 'Команда PS SHOP в конкурсе не участвует.';
    else if (TEST) verdict = done === 4 ? 'Всё сделано. Тест пройден.' : '';
    else if (joined && cur?.phase === 'done' && !showRunning()) verdict = my.prize ? `Поздравляем! Ваш приз: ${my.prize}. Напишите нам в течение 48 часов.` : my.reserve ? 'Вы в запасных. Если победитель не ответит, приз перейдёт дальше.' : 'В этот раз без приза. Вам скидка 10% на одну игру до 12 января.';
    else if (joined && frozen && cur.people) verdict = cur.people.some((x) => x.no === my.no) ? 'Вы в списке колеса.' : 'Список зафиксирован, вы в него не попали. Вам скидка 10% на одну игру до 12 января.';
    else if (done === 4) verdict = 'Всё сделано. Вы на колесе.';
    const left = joined && inv < need ? ` Осталось пригласить: ${need - inv}.` : '';
    const todo = joined && !frozen && !TEST ? [!subOk && 'подписаться на канал', !instaOk && 'написать ник Instagram', my.grp === false && 'вступить в группу Prime', inv < need && `пригласить ещё ${need - inv}`].filter(Boolean) : [];
    const follow = joined && !TEST ? `${todo.length ? `<p><b>Осталось:</b> ${esc(todo.join(', '))}.</p>` : ''}${link('https://t.me/psshop_zayavki_bot?start=konkurs', 'Следить за прогрессом в боте', false)}` : '';
    box.innerHTML = `<div class="progress"><h2>Сделано ${done} из 4</h2><div class="bar"><i style="width:${done * 25}%"></i></div><p class="muted">${done === 4 ? 'Все шаги пройдены.' : 'Пройдите все шаги, чтобы попасть на колесо.'}${todo.length ? '' : left}</p>${follow}</div>
      ${verdict ? `<p class="verdict ${done === 4 || my.prize ? 'yes' : ''}">${esc(verdict)}</p>` : ''}${my?.error === 'net' ? `<p class="err">${errText('net')}</p>` : ''}${err}
      <ol class="todo">${step(1, joined ? 'Вы участвуете' : 'Войти через Telegram', joined, one)}${step(2, 'Канал @psshopgo', subOk, two)}${step(3, 'Instagram', instaOk, three, '…')}${step(4, `Пригласите ${need} участников в группу Prime`, grpOk, four)}</ol>`;
  }
  /* ---------- тест владельца ---------- */
  function testBar() {
    let bar = $('#test-bar');
    if (!bar) {
      bar = document.createElement('section'); bar.id = 'test-bar'; bar.className = 'card test';
      $('#show').before(bar);
      bar.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-t]'); if (!b) return;
        if (b.dataset.t === 'wheel') { b.disabled = true; await demoWheel(); b.disabled = false; }
        else if (b.dataset.t === 'stop') location.reload();
        else { b.disabled = true; const r = await post('/konkurs/reset', { token: acc().token, test: true }); if (r.ok) { store.set('ng.ig', false); location.reload(); } else { b.textContent = 'Не получилось, попробуйте ещё'; b.disabled = false; } }
      });
    }
    const owner = !!my && !my.error;
    const html = my?.error === 'not_owner' ? '<h2>Тестовый режим</h2><p>Он только для владельца.</p><a class="btn" href="/konkurs/">Обычная страница</a>'
      : `<h2>Тестовый режим</h2><p class="muted">Это видите только вы. На настоящий конкурс и колесо не влияет.</p>${owner ? `<button class="btn main" data-t="${real ? 'stop' : 'wheel'}">${real ? 'Закончить пробное колесо' : 'Пробное колесо'}</button><button class="btn" data-t="reset">Начать тест заново</button>` : '<p class="muted">Сначала войдите в шаге 1.</p>'}<a class="btn" href="/konkurs/">Выйти из теста</a>`;
    if (bar.dataset.h !== html) { bar.dataset.h = html; bar.innerHTML = html; }
  }
  // крутится только в этом телефоне: ничего не отправляет и не сохраняет
  async function demoWheel() {
    const r = await post('/auth/admKonkurs', { token: acc().token });
    if (!r.ok) return renderMe('Не получилось взять список. Войдите в админку ещё раз.');
    const list = r.rows.filter((x) => !x.staff).map((x) => ({ no: x.no, name: x.name, ph: false }));
    const fake = ['Алишер', 'Дина', 'Тимур', 'Саида', 'Руслан', 'Мадина', 'Бобур', 'Камила'];
    for (let i = 0; list.length < 8; i++) list.push({ no: 9001 + i, name: `${fake[i]} (тест)`, ph: false });
    const left = list.map((p) => p.no), order = [];
    while (order.length < 10 && left.length) order.push(left.splice(crypto.getRandomValues(new Uint32Array(1))[0] % left.length, 1)[0]);
    clearTimeout(stTimer);
    real = st; SPIN = 5000; HOLD = 3000; INTRO = 1000;
    st = { ...real, phase: 'done', people: list, total: list.length, freeze: null, draw: now() - 2000, result: { at: now() - 2500, winners: order.slice(0, 5).map((no, i) => ({ no, prize: `Проба. ${real.prizes[i]}` })), reserves: order.slice(5) } };
    revealed = -1; shownKey = ''; dirty = true; note(); fair(); testBar();
    $('#wheel-box').scrollIntoView({ behavior: 'smooth' });
  }
  async function join(insta) {
    const r = await post('/konkurs/join', { token: acc().token, insta, consent: true, test: TEST });
    if (r.joined) { my = r; if ($('#insta')) $('#insta').value = r.insta; renderMe(); return loadState(); }
    renderMe(errText(r.error));
  }
  $('#me').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'tg') { b.disabled = true; tgBegin(); }
    else if (a === 'cancel') { clearTimeout(tgTimer); store.set('ps.tgl', null); renderMe(); }
    else if (a === 'join') { b.disabled = true; join(''); }
    else if (a === 'copy') { try { await navigator.clipboard.writeText(my.link); b.textContent = 'Скопировано'; } catch { b.insertAdjacentHTML('afterend', `<p class="link">${esc(my.link)}</p>`); b.textContent = 'Скопируйте ссылку ниже'; } }
    else if (a === 'check') { b.disabled = true; b.textContent = 'Проверяем…'; await loadMe(true); }
    else if (a === 'ig') { store.set('ng.ig', true); setTimeout(renderMe, 500); }
  });
  $('#me').addEventListener('submit', async (e) => {
    e.preventDefault();
    const insta = $('#insta').value.trim();
    if (!insta) return renderMe(errText('invalid_insta'));
    e.target.querySelector('button').disabled = true;
    await join(insta);
  });

  /* ---------- колесо ---------- */
  // Эфир: считается от времени розыгрыша, поэтому у всех одно и то же. От 5-го приза к главному.
  let SPIN = 20000, HOLD = 10000, INTRO = 10000;
  const showStart = () => Math.max(st.draw + INTRO, st.result ? st.result.at + 3000 : 0);
  const order = () => [...st.result.winners].reverse();
  const showRunning = () => st?.phase === 'done' && now() < showStart() + (SPIN + HOLD) * st.result.winners.length && now() >= st.draw;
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
      const STEP = SPIN + HOLD, w = order(), k = Math.min(w.length - 1, Math.max(0, Math.floor(t / STEP))), inStep = t - k * STEP;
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
    const live = st.result && now() >= st.draw && now() < showStart() + (SPIN + HOLD) * st.result.winners.length;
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
    const r = st.result && now() >= showStart() + (SPIN + HOLD) * st.result.winners.length ? st.result : null;
    $('#fair-body').innerHTML = `<p>Список зафиксирован ${new Date(f.at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' })} (Ташкент). Его отпечаток SHA-256:</p><pre>${esc(f.hash)}</pre><p>Сам список (только номера):</p><pre>${esc(f.text)}</pre>
      <p>Случайное число: раунд ${f.round} источника <a href="https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/${f.round}" target="_blank" rel="noopener">drand quicknet</a>.</p>
      ${r ? `<pre>${esc(r.randomness)}</pre>` : ''}<p>Правило: для k = 0, 1, 2… считаем SHA-256 от строки «число:k», берём остаток от деления на количество оставшихся участников, этот участник выбывает из списка и занимает следующее место. Первый выбранный получает главный приз. Если участников меньше пяти, остаток призов идёт по «добору» (номер=приглашённые).</p>`;
  }
  function note() {
    const n = $('#wheel-note'), c = (st.people || []).length;
    if (real) { n.textContent = 'ПРОБНОЕ КОЛЕСО. Это не розыгрыш, видите только вы.'; return; }
    n.textContent = st.phase === 'done' ? (showRunning() ? 'Идёт прямой эфир. Все видят одно и то же.' : now() < st.draw ? '' : 'Розыгрыш состоялся.')
      : st.phase === 'frozen' ? (now() < st.draw ? `Список зафиксирован: ${c} на колесе из ${st.total} участников.` : 'Ждём случайное число, это несколько секунд.')
        : c ? `Участников: ${st.total}. На колесе (выполнили все условия): ${c}.` : `Участников: ${st.total}. На колесе пока пусто: первым будет тот, кто выполнит все условия.`;
  }
  function countdown() {
    if (!st || real) return;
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
    if (real) return;
    try {
      const sent = Date.now(); const r = await (await fetch(`${API}/konkurs/state`, { cache: 'no-store' })).json();
      skew = r.now - (sent + Date.now()) / 2;
      if (real) return;
      const phase = st?.phase; st = r; dirty = true; revealed = -1; note(); fair(); countdown();
      if (phase && phase !== r.phase) renderMe();
    } catch { $('#wheel-note').textContent = errText('net'); }
    const left = st ? st.draw - now() : 0;
    // перед эфиром спрашиваем часто, в остальное время редко
    stTimer = setTimeout(loadState, st && st.phase !== 'done' && left < 15 * 60000 ? 4000 : 60000);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') return; if (pending()) tgPoll(); else { loadState(); if (acc().token) loadMe(true); } });
  setInterval(() => { countdown(); if (st?.result) { note(); fair(); } }, 1000);
  // пока человек печатает ник, страницу под ним не перерисовываем
  setInterval(() => { if (my?.joined && st && (st.phase === 'open') && document.visibilityState === 'visible' && document.activeElement?.id !== 'insta') loadMe(); }, 60000);
  loadState().then(() => { if (pending()) { renderMe(); tgPoll(); } else loadMe(); requestAnimationFrame(frame); });
})();
