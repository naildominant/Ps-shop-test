/* PS SHOP — поведение страниц. Без библиотек. */
(() => {
  'use strict';
  const PS = window.PS || {};
  const B = PS.base || ''; // путь сайта: '' на psshop.uz, '/Ps-shop-test' на github.io
  const UZ = document.documentElement.lang === 'uz'; // узбекская версия сайта
  const P = B + (UZ ? '' : '/ru'); // узбекский — в корне сайта, русский — в /ru/
  const T = (ru, uz) => (UZ ? uz : ru);
  const CUR = UZ ? 'so‘m' : 'сум'; // валюта на экране (в JSON-LD остаётся UZS)
  const TGD = typeof window.PS_TG === 'string' ? window.PS_TG : ''; // initData, только если сайт открыт внутри Telegram (см. TG_BOOT в build.py)
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => Number(n).toLocaleString('ru-RU').replace(/\s/g, ' ');
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* приватный режим */ } },
  };
  let vlog = null; // журнал визита (заполняется ниже, в блоке «посещения»)
  const track = (name, params) => { try { vlog && vlog(name, params); window.psTrack && window.psTrack(name, params); } catch { /* */ } };

  /* ---------- уведомление ---------- */
  let toastT;
  function toast(msg) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 2200);
  }

  /* ---------- анимации ---------- */
  const MOTION = matchMedia('(prefers-reduced-motion: no-preference)').matches;
  if (MOTION) {
    // обложки проявляются после загрузки (уже загруженные показываем сразу)
    const shown = (im) => im.classList.add('is-loaded');
    document.addEventListener('load', (e) => { if (e.target.tagName === 'IMG') shown(e.target); }, true);
    document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') shown(e.target); }, true);
    const sweep = () => $$('img:not(.is-loaded)').forEach((im) => { if (im.complete) shown(im); });
    sweep();
    document.documentElement.classList.add('img-fade');
    // страховка: если событие загрузки потерялось, при прокрутке и через пару секунд показываем всё загруженное
    let sw = 0; addEventListener('scroll', () => { if (!sw) sw = setTimeout(() => { sw = 0; sweep(); }, 400); }, { passive: true });
    setTimeout(sweep, 2500);
    // шапка плотнее, когда страница прокручена
    const top = $('.top');
    if (top) { let on = null; const upd = () => { const v = scrollY > 8; if (v !== on) { on = v; top.classList.toggle('is-scrolled', v); } }; addEventListener('scroll', upd, { passive: true }); upd(); }
  }
  // перезапуск короткой анимации (класс снимается и ставится снова)
  const play = (el, cls) => { if (!MOTION || !el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); const done = (e) => { if (e.target !== el) return; el.classList.remove(cls); el.removeEventListener('animationend', done); }; el.addEventListener('animationend', done); };
  // порядковый номер ребёнка → задержка «волной»
  const stagger = (box, max = 12) => { if (box) [...box.children].forEach((c, i) => c.style.setProperty('--i', Math.min(i, max))); };
  // блоки ниже первого экрана появляются при прокрутке; то, что видно сразу, не прячем
  const revealIO = MOTION && 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
    es.filter((e) => e.isIntersecting).forEach((e, n) => {
      e.target.style.setProperty('--d', `${Math.min(n, 4) * 80}ms`);
      e.target.classList.add('rv-in'); revealIO.unobserve(e.target);
    });
  }, { rootMargin: '0px 0px -10% 0px' }) : null;
  function reveal(root = document) {
    if (!revealIO) return;
    $$('main .sec, main .perks, main .glass:not(.timer-cell):not(.hero *), .foot-in', root).forEach((el) => {
      if (el.classList.contains('rv') || el.closest('.rv')) return;
      if (el.getBoundingClientRect().top < innerHeight * 0.92) return;
      $$('.shelf, .xs-grid, .steps, .rent-list', el).forEach((b) => stagger(b));
      if (el.matches('.perks')) stagger(el);
      el.classList.add('rv'); revealIO.observe(el);
    });
  }
  // страховка: при быстрой прокрутке всё, что уже выше низа экрана, показываем сразу
  if (revealIO) {
    let rq = 0;
    addEventListener('scroll', () => {
      if (rq) return;
      rq = requestAnimationFrame(() => {
        rq = 0;
        $$('.rv:not(.rv-in)').forEach((el) => { if (el.getBoundingClientRect().top < innerHeight) { el.classList.add('rv-in'); revealIO.unobserve(el); } });
      });
    }, { passive: true });
  }

  /* ---------- каталог (данные) ---------- */
  let CATALOG = null;
  let catalogP = null;
  function loadCatalog() {
    if (!catalogP) {
      catalogP = fetch(`${B}/static/catalog.json`).then((r) => r.json()).then((rows) => {
        CATALOG = rows; CATALOG.byId = Object.fromEntries(rows.map((r) => [r.id, r])); return CATALOG;
      });
    }
    return catalogP;
  }

  /* ---------- корзина ---------- */
  // 18.12 две корзины: на страницах Prime (консоли и аксессуары) своя корзина 'ps.cart.prime', на остальных — игры и подписки 'ps.cart'.
  const IS_PRIME = document.body.dataset.page === 'prime';
  const MGR = IS_PRIME ? 'https://t.me/para_dise08' : PS.manager; // 18.12: заявки Prime ведёт Руслан
  const isPrimeId = (id) => String(id).startsWith('prime:');
  const CART_KEY = IS_PRIME ? 'ps.cart.prime' : 'ps.cart';
  { // перенос: Prime-товары, положенные раньше в общую корзину, переезжают в корзину Prime (игры не трогаем)
    const old = store.get('ps.cart', []);
    if (Array.isArray(old) && old.some((i) => isPrimeId(i.id))) {
      const pc = store.get('ps.cart.prime', []);
      old.filter((i) => isPrimeId(i.id) && !pc.some((x) => x.id === i.id && x.opt === i.opt)).forEach((i) => pc.push(i));
      store.set('ps.cart.prime', pc); store.set('ps.cart', old.filter((i) => !isPrimeId(i.id)));
    }
  }
  let cart = store.get(CART_KEY, []).filter((i) => isPrimeId(i.id) === IS_PRIME);
  const keyOf = (i) => `${i.id}|${i.opt}`;
  const has = (id, opt) => cart.some((i) => i.id === id && i.opt === opt);
  // Приставка покупателя (окно при входе): 'PS4' | 'PS5' | '' (закрыл без выбора) | null (ещё не спрашивали)
  let myCon = store.get('ps.console', null);
  const isCon = (c) => c === 'PS4' || c === 'PS5';
  const chosen = () => (isCon(myCon) ? myCon : '');
  // у зарегистрированного приставка из регистрации главнее
  { const me = store.get('ps.me', {}); if (!IS_PRIME && me.reg && isCon(me.console) && me.console !== myCon) { myCon = me.console; store.set('ps.console', myCon); } }
  const known = () => !!(store.get('ps.me', {}).reg && chosen()); // зарегистрирован и приставка известна: не спрашиваем
  // сменил приставку: запоминаем и в регистрации, чтобы не расходились
  function keepCon(c) {
    const me = store.get('ps.me', {});
    if (IS_PRIME || !isCon(c) || !me.reg || me.console === c) return;
    store.set('ps.me', { ...me, console: c });
    if (me.token && PS.api) api('update', { ...extra(), token: me.token, console: c });
  }
  let tgAuto = null; // автовход в мини-приложении Telegram: окно ждёт его
  const isAuto = (b) => b.matches('.card-add:not(.pc-add), [data-auto]'); // «+» без выбора платформы на месте
  // Какую версию класть: opt — ключ варианта, missing — приставка, на которой этой игры нет
  function verFor(id, opt) {
    const c = chosen(); const g = CATALOG && CATALOG.byId[id];
    if (!c || !g || g.k) return { opt }; // подписки и товары Prime от приставки не зависят
    if (g.o.some((x) => x[0] === c)) return { opt: c };
    return g.pl.includes(c) ? { opt } : { opt, missing: c };
  }
  const effOpt = (b) => (isAuto(b) ? verFor(b.dataset.add, b.dataset.opt).opt : b.dataset.opt);
  function info(i) {
    const g = CATALOG && CATALOG.byId[i.id];
    if (!g) return null;
    const o = g.o.find((x) => x[0] === i.opt) || g.o[0];
    // Prime (консоли и аксессуары): цена «от $N» в долларах, в сумму в сумах не входит; точную цену подтверждает менеджер
    if (g.k === 'prime') return { prime: true, title: UZ ? g.tu : g.t, opt: (UZ ? o[3] : o[2]) || '', usd: o[1], price: 0, cover: o[4] ? B + o[4] : null, href: `${P}/prime/${g.id.slice(6)}/${o[0] && o[4] && o[4].includes('/th/') ? `#${o[0]}` : ''}` };
    const old = g.od && g.od[o[0]] > o[1] ? g.od[o[0]] : 0; // старая цена: то же поле, что и на карточках
    return { title: g.t, opt: o[0], price: o[1], old, pl: g.pl, cover: g.k === 'sub' ? null : `${B}/static/covers/sm/${g.id}.webp`, href: g.k === 'sub' ? `${P}/subscriptions/` : `${P}/game/${g.id}/` };
  }
  function save() {
    if (CATALOG) cart = cart.filter((i) => info(i));
    store.set(CART_KEY, cart);
    const c = $('#cart-count');
    if (c) { c.textContent = cart.length; c.hidden = !cart.length; }
    $$('[data-add]').forEach(syncBtn);
  }
  function syncBtn(b) {
    const on = has(b.dataset.add, effOpt(b));
    b.classList.toggle('is-in', on);
    if (b.classList.contains('card-add')) {
      b.innerHTML = on ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    } else if (b.dataset.label) b.textContent = on ? T('В корзине', 'Savatda') : (b.dataset.label === 'В корзину' ? T('В корзину', 'Savatga') : b.dataset.label);
  }
  function add(id, opt, quiet) {
    if (isPrimeId(id) !== IS_PRIME) { // товар из другой корзины (на всякий случай): кладём туда, текущую не трогаем
      const k = isPrimeId(id) ? 'ps.cart.prime' : 'ps.cart'; const other = store.get(k, []);
      if (other.some((i) => i.id === id && i.opt === opt)) return false;
      other.push({ id, opt }); store.set(k, other); if (!quiet) toast(T('Добавлено в корзину', 'Savatga qo‘shildi')); return true;
    }
    if (has(id, opt)) return false;
    cart.push({ id, opt }); save();
    play($('#cart-count'), 'bump'); play($('#cart-open'), 'bump');
    track('add_to_cart', { game: id, option: opt });
    visit.mark('add');
    if (PS.api) { try { fetch(`${PS.api}/event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ type: 'add', id }) }).catch(() => {}); } catch { /* */ } }
    if (!quiet) loadCatalog().then(() => { const x = info({ id, opt }); const n = x && (x.opt === 'PS4' || x.opt === 'PS5') ? `${x.title} (${x.opt})` : x?.title; toast(x ? T(`${n} в корзине`, `${n} savatda`) : T('Добавлено в корзину', 'Savatga qo‘shildi')); });
    return true;
  }

  // «+» / «В корзину» / «Оформить»: кладём версию под приставку, а если такой нет — говорим об этом
  function buy(t) {
    const order = !t.matches('[data-add]'); const id = order ? t.dataset.order : t.dataset.add;
    const run = () => {
      const v = verFor(id, t.dataset.opt); const opt = !order && isAuto(t) ? v.opt : t.dataset.opt;
      const put = () => {
        if (order) { add(id, opt, true); openCart(); track('order_click', { game: id }); }
        else if (add(id, opt)) play(t, 'pop'); else openCart();
      };
      if (v.missing && !has(id, opt)) askOther(CATALOG.byId[id].t, v.missing, put); else put();
    };
    if (chosen() && !isPrimeId(id) && !CATALOG) loadCatalog().then(run, run); else run();
  }
  function popup(cls, html) {
    const d = document.createElement('dialog');
    const forced = cls === 'pop-con'; // окно выбора приставки без крестика
    d.className = `pop ${cls}`; d.innerHTML = `<div class="pop-box">${forced ? '' : `<button type="button" class="icon-btn pop-x" data-x aria-label="${T('Закрыть', 'Yopish')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`}${html}</div>`;
    if (forced) d.setAttribute('closedby', 'none');
    document.body.appendChild(d);
    if (forced) { // касание в момент появления не засчитывается; мимо окна — ничего не происходит
      const t0 = performance.now(); const early = () => performance.now() - t0 < 700;
      d.addEventListener('click', (e) => { if (early()) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
      d.addEventListener('cancel', (e) => e.preventDefault());
    }
    d.addEventListener('click', (e) => { if ((e.target === d && !forced) || e.target.closest('[data-x]')) d.close(); });
    d.addEventListener('close', () => { d.remove(); if (!$('#cart').classList.contains('is-open')) document.body.style.overflow = ''; });
    d.showModal(); document.body.style.overflow = 'hidden';
    return d;
  }
  function askOther(title, missing, put) {
    const other = missing === 'PS4' ? 'PS5' : 'PS4';
    const d = popup('pop-miss', `<h2>${T(`Этой игры нет на ${missing}`, `Bu o‘yin ${missing} uchun yo‘q`)}</h2>
      <p><b>${esc(title)}</b> ${T(`есть только для ${other}.`, `faqat ${other} uchun mavjud.`)}</p>
      <button type="button" class="btn btn-main btn-block" data-yes>${T(`Всё равно добавить версию ${other}`, `Baribir ${other} versiyasini qo‘shish`)}</button>
      <button type="button" class="btn btn-block" data-x>${T('Не добавлять', 'Qo‘shmaslik')}</button>`);
    $('[data-yes]', d).addEventListener('click', () => { d.close(); put(); });
  }
  // Сменили приставку: игры в корзине, у которых есть такая версия, переходят на неё
  function switchCart(c) {
    let n = 0;
    cart = cart.reduce((out, i) => {
      let it = i; const g = CATALOG.byId[i.id];
      if ((i.opt === 'PS4' || i.opt === 'PS5') && i.opt !== c && g && g.o.some((x) => x[0] === c)) { it = { id: i.id, opt: c }; n += 1; }
      if (!out.some((x) => x.id === it.id && x.opt === it.opt)) out.push(it);
      return out;
    }, []);
    return n;
  }
  function setCon(c) {
    const changed = c !== chosen();
    myCon = c; store.set('ps.console', c);
    keepCon(c);
    footCon();
    loadCatalog().then(() => {
      if (c && changed && !IS_PRIME && switchCart(c)) toast(T(`Корзина обновлена под ${c}`, `Savat ${c} uchun yangilandi`));
      save(); pickOnPage();
      if (drawer.classList.contains('is-open') && $('#order, .cart-empty', drawer)) renderCart();
    }).catch(() => {});
  }
  // Только вопрос на двух языках и два ответа. Закрыть без ответа нельзя (владелец 25.12).
  let answered = false;
  function askCon(manual) {
    if ($('dialog.pop-con') || (answered && manual !== true)) return;
    const q = [['uz', 'Sizda PS4 yoki PS5?'], ['ru', 'У вас PS4 или PS5?']];
    if (!UZ) q.reverse(); // сверху язык страницы
    const d = popup('pop-con', `<h2 tabindex="-1" autofocus>${q.map(([l, t]) => `<span lang="${l}">${t}</span>`).join('')}</h2>
      <div class="pop-two">${['PS4', 'PS5'].map((c) => `<button type="button" data-pickcon="${c}">${c}</button>`).join('')}</div>`);
    let done = false;
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pickcon]'); if (!b || done) return;
      done = true; answered = true; b.classList.add('is-picked');
      const c = b.dataset.pickcon; setCon(c); track('console_choose', { console: c });
      try { sessionStorage.setItem('ps.asked', '1'); } catch { /* приватный режим */ }
      setTimeout(() => d.close(), 380); // успеть увидеть, что выбрано
    });
    d.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.preventDefault(); });
    d.addEventListener('close', () => { if (!done && !known()) askCon(true); }); // системное «назад» и подобное: без ответа не пускаем
  }
  // Окно при каждом открытии сайта и обновлении страницы; при переходах внутри одного захода не повторяем
  function needAsk() {
    if (IS_PRIME || known()) return false;
    if (performance.getEntriesByType?.('navigation')[0]?.type === 'reload') return true;
    const inside = document.referrer.startsWith(`${location.origin}/`);
    try { return !inside || !sessionStorage.getItem('ps.asked'); } catch { return !inside; }
  }
  function footCon() {
    let b = $('#foot-con');
    if (!b) {
      const ul = $('.foot-in ul'); if (!ul || IS_PRIME) return;
      const li = document.createElement('li'); li.innerHTML = '<button type="button" id="foot-con" data-con></button>';
      ul.appendChild(li); b = li.firstChild;
    }
    b.textContent = chosen() ? T(`Моя приставка: ${chosen()}`, `Mening konsolim: ${chosen()}`) : T('Выбрать приставку', 'Konsolni tanlash');
  }
  function pickOnPage() { // на странице игры сразу отмечаем вариант под приставку
    const b = chosen() && $(`.opts .opt[data-key="${chosen()}"]`);
    if (b && b.getAttribute('aria-checked') !== 'true') b.click();
  }
  const conLine = () => (IS_PRIME ? '' : `<p class="cart-con">${chosen() ? `${T('Ваша приставка', 'Konsolingiz')}: <b>${chosen()}</b>` : T('Приставка не выбрана', 'Konsol tanlanmagan')} <button type="button" data-con>${chosen() ? T('Изменить', 'O‘zgartirish') : T('Выбрать', 'Tanlash')}</button></p>`);

  const drawer = $('#cart'); const scrim = $('#scrim');
  function openCart() {
    loadCatalog().then(() => { save(); renderCart(); });
    drawer.classList.add('is-open', 'opening'); setTimeout(() => drawer.classList.remove('opening'), 1200); drawer.setAttribute('aria-hidden', 'false'); drawer.removeAttribute('inert');
    scrim.hidden = false; document.body.style.overflow = 'hidden';
    tgNav();
    track('cart_open');
    setTimeout(() => drawer.querySelector('[data-close-cart]').focus(), 50);
  }
  function closeCart() {
    drawer.classList.remove('is-open'); drawer.setAttribute('aria-hidden', 'true'); drawer.setAttribute('inert', '');
    scrim.hidden = true; document.body.style.overflow = '';
    tgNav();
  }
  const total = () => cart.reduce((s, i) => s + (info(i)?.price || 0), 0);
  const fullTotal = () => cart.reduce((s, i) => { const x = info(i); return s + (x?.old || x?.price || 0); }, 0); // без скидки
  const usdFrom = (n) => T(`от $${n}`, `$${n} dan`);
  const primeSum = () => cart.reduce((s, i) => { const x = info(i); if (x?.prime) { s.n++; s.usd += x.usd; } return s; }, { n: 0, usd: 0 });

  function renderCart() {
    queueMicrotask(() => { showPause(); checkPause(); });
    const body = $('#cart-body');
    if (!cart.length) {
      body.innerHTML = `${conLine()}<div class="cart-empty"><p>${T('В корзине пока пусто', 'Savat hozircha bo‘sh')}</p>${IS_PRIME ? `<a class="btn btn-main" href="${P}/prime/">${T('Смотреть консоли и аксессуары', 'Konsollar va aksessuarlarni ko‘rish')}</a>` : `<a class="btn btn-main" href="${P}/catalog/">${T('Открыть каталог', 'Katalogni ochish')}</a>`}</div>`;
      return;
    }
    const me0 = store.get('ps.me', {}); const tgu = tgUser();
    // №255: регистрация один раз на устройстве. Раньше было одно поле «телефон или Telegram» — старое значение раскладываем по двум.
    const old = String(me0.contact || '');
    const me = { ...me0, name: me0.name || tgu.name || '', phone: me0.phone || (checkPhone(old).ok ? old : ''), tg: me0.tg || (old.startsWith('@') ? old : tgu.contact) || '' }; // из Telegram — только если своё ещё не вводили; человек может поправить
    const lines = cart.map((i) => {
      const x = info(i);
      return `<div class="line${x.prime ? ' line-prime' : ''}"><a href="${x.href}">${x.cover ? `<img src="${x.cover}" alt="" width="54" height="72" loading="lazy">` : '<span class="ph">PS+</span>'}</a>
        <div>${x.prime ? '<i class="line-tag">PRIME</i>' : ''}<b>${esc(x.title)}</b>${x.opt ? `<span>${esc(x.opt)}</span><br>` : ''}${chosen() && x.pl?.length && !x.pl.includes(chosen()) ? `<em class="line-warn">${T(`Не для ${chosen()}`, `${chosen()} uchun emas`)}</em><br>` : ''}<button class="line-rm" data-rm="${esc(keyOf(i))}">${T('Убрать', 'Olib tashlash')}</button></div>
        <div class="line-price">${x.prime ? usdFrom(x.usd) : `${x.old ? `<s>${money(x.old)}</s>` : ''}${money(x.price)} ${CUR}`}</div></div>`;
    }).join('');
    const pr = primeSum(); const games = cart.length - pr.n;
    const plats = cart.map((i) => info(i).opt).filter((o) => o === 'PS4' || o === 'PS5');
    const guess = chosen() || me.console || (plats.length && plats.every((o) => o === 'PS4') ? 'PS4' : plats.some((o) => o === 'PS4') ? '' : plats.length ? 'PS5' : '');
    body.innerHTML = `${conLine()}${lines}
      ${games ? `<div class="total"><span>${pr.n ? T('Итого за игры и подписки', 'O‘yinlar va obunalar uchun jami') : T('Итого', 'Jami')}</span><b class="num">${fullTotal() > total() ? `<s>${money(fullTotal())}</s> ` : ''}${money(total())} ${CUR}</b></div>` : ''}
      ${pr.n ? `<div class="total total-prime"><span>${T('Консоли и аксессуары', 'Konsollar va aksessuarlar')}</span><b class="num">${usdFrom(pr.usd)}</b></div>
      <p class="hint prime-hint">${T('Цены консолей и аксессуаров указаны «от» в долларах. Точную цену и наличие подтвердит менеджер.', 'Konsollar va aksessuarlar narxi dollarda «dan» deb ko‘rsatilgan. Aniq narx va mavjudligini menejer tasdiqlaydi.')}</p>` : ''}
      ${!IS_PRIME && cart.some((i) => !info(i).prime && CATALOG.byId[i.id].k !== 'sub') ? `<p class="buy-deal cart-deal"><b>${T('От 2 игр делаем скидку', '2 ta o‘yindan chegirma qilamiz')}</b> <a href="${P}/catalog/" data-pick>${T('Выбрать ещё игру', 'Yana o‘yin tanlash')}</a></p>` : ''}
      ${PS.api && !me0.token ? `<div class="form" id="order-gate">
        <p class="hint">${T('Чтобы отправить заказ, зарегистрируйтесь или войдите. Это один раз.', 'Buyurtma yuborish uchun ro‘yxatdan o‘ting yoki kiring. Bu bir marta.')}</p>
        <button type="button" class="btn btn-main btn-block" data-auth-order>${T('Оформить заказ', 'Buyurtma berish')}</button>
      </div>` : `<form class="form" id="order" novalidate>
        ${me.reg && me.phone ? `<p class="hint">${T('Ваши данные уже заполнены. Проверьте и оформите заказ.', 'Ma’lumotlaringiz to‘ldirilgan. Tekshirib, buyurtma bering.')}</p>` : ''}
        <div class="field"><label for="o-name">${T('Имя', 'Ism')}</label><input id="o-name" name="name" autocomplete="given-name" required value="${esc(me.name || '')}"></div>
        <div class="field"><label for="o-contact">${T('Телефон', 'Telefon')}</label><input id="o-contact" name="contact" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123 45 67" required value="${esc(me.phone || '')}"></div>
        <div class="field"><label for="o-tg">Telegram <span class="hint">${T('(по желанию)', '(ixtiyoriy)')}</span></label><input id="o-tg" name="tg" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="@username" value="${esc(me.tg || '')}"></div>
        ${IS_PRIME ? '' : `<div class="field"><fieldset><legend>${T('Консоль', 'Konsol')}</legend><div class="seg">
          <label><input type="radio" name="console" value="PS4" ${guess === 'PS4' ? 'checked' : ''}><span>PS4</span></label>
          <label><input type="radio" name="console" value="PS5" ${guess === 'PS5' ? 'checked' : ''}><span>PS5</span></label>
        </div></fieldset></div>`}
        <div class="hp" aria-hidden="true"><label for="o-site">Сайт</label><input id="o-site" name="website" tabindex="-1" autocomplete="off"></div>
        <p class="err" id="o-err" hidden></p>
        <button class="btn btn-main btn-block" type="submit">${T('Оформить заказ', 'Buyurtma berish')}</button>
        <p class="hint">${T('Имя, телефон и просмотренные игры сохраняем, чтобы оформить заказ и подобрать вам предложения.', 'Buyurtmani rasmiylashtirish va sizga takliflar tanlash uchun ism, telefon va ko‘rilgan o‘yinlarni saqlaymiz.')}</p>
        <p class="hint">${T('Заявка сразу придёт нам, а наш Telegram-бот пришлёт вам подтверждение. Мы свяжемся с вами и обсудим оплату.', 'Ariza darhol bizga keladi, Telegram-botimiz esa sizga tasdiq yuboradi. Biz siz bilan bog‘lanamiz va to‘lovni kelishib olamiz.')}</p>
      </form>`}`;
    stagger(body);
    const f = $('#order'); if (!f) return;
    f.addEventListener('focusin', () => track('form_start'), { once: true });
  }

  function orderText(d) {
    const lines = cart.map((i, n) => { const x = info(i); return x.prime ? `${n + 1}. PRIME · ${x.title}${x.opt ? ` (${x.opt})` : ''} — ${usdFrom(x.usd)}` : `${n + 1}. ${x.title} (${x.opt}) — ${money(x.price)} ${CUR}`; });
    const pr = primeSum(); const games = cart.length - pr.n;
    const sums = [...(games ? [`${T('Итого', 'Jami')}${pr.n ? T(' за игры и подписки', ' (o‘yinlar va obunalar)') : ''}: ${money(total())} ${CUR}`] : []),
      ...(pr.n ? [`${T('Консоли и аксессуары', 'Konsollar va aksessuarlar')}: ${usdFrom(pr.usd)}, ${T('точную цену подтвердит менеджер', 'aniq narxni menejer tasdiqlaydi')}`] : [])];
    return [T('Здравствуйте! Хочу оформить заказ с сайта PS SHOP:', 'Assalomu alaykum! PS SHOP saytidan buyurtma bermoqchiman:'), '', ...lines, '', ...sums,
      ...(IS_PRIME ? [] : [`${T('Консоль', 'Konsol')}: ${d.console}`]), `${T('Имя', 'Ism')}: ${d.name}`, `${T('Телефон', 'Telefon')}: ${d.contact}`, ...(d.tg ? [`Telegram: ${d.tg}`] : [])].join('\n');
  }
  // Телефон обязателен. Узбекский номер: +998 и ровно 9 цифр (можно без +998 или с 8 в начале).
  // Возвращает { ok, value, why }: value — номер в виде +998 90 123 45 67.
  function checkPhone(raw) {
    const s = String(raw || '').trim();
    if (!s) return { ok: false, why: 'empty' };
    if (/[a-zA-Zа-яА-Я@]/.test(s)) return { ok: false, why: 'phone' };
    let d = s.replace(/\D/g, '');
    const plus = s.startsWith('+');
    if (!plus && d.length === 10 && d.startsWith('8')) d = d.slice(1);
    if (!plus && d.length === 9) d = `998${d}`;
    if (d.startsWith('998')) {
      if (d.length !== 12) return { ok: false, why: d.length < 12 ? 'short' : 'long' };
      return { ok: true, value: `+998 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10)}` };
    }
    if (plus && d.length >= 10 && d.length <= 15) return { ok: true, value: `+${d}` }; // номер другой страны
    return { ok: false, why: d.length < 9 ? 'short' : 'phone' };
  }
  // Telegram по желанию: @username или ссылка t.me/username
  function checkTg(raw) {
    const s = String(raw || '').trim().replace(/^(https?:\/\/)?(t\.me\/)/i, '');
    if (!s) return { ok: true, value: '' };
    return /^@?[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(s) ? { ok: true, value: s.startsWith('@') ? s : `@${s}` } : { ok: false };
  }
  let sending = false;
  // приём заказов приостановлен владельцем
  let paused = false; let pausedAt = 0;
  async function checkPause() {
    if (!PS.api || Date.now() - pausedAt < 30000) return paused;
    pausedAt = Date.now();
    try { paused = !!(await (await fetch(`${PS.api}/status`, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined })).json()).paused; } catch { /* не узнали: заказ не блокируем */ }
    showPause(); return paused;
  }
  function showPause() {
    const box = $('#order, #order-gate'); if (!box) return;
    let note = $('.paused', box);
    if (paused && !note) {
      note = document.createElement('p'); note.className = 'err paused'; note.setAttribute('role', 'alert');
      note.innerHTML = `${T('Приём заказов временно приостановлен. Напишите менеджеру:', 'Buyurtma qabul qilish vaqtincha to‘xtatilgan. Menejerga yozing:')} <a href="${MGR}" target="_blank" rel="noopener">Telegram</a>`;
      box.prepend(note);
    } else if (!paused) note?.remove();
    const b = $('button[type=submit], [data-auth-order]', box); if (b) b.disabled = paused;
  }
  async function submitOrder(f) {
    if (await checkPause()) return;
    const d = Object.fromEntries(new FormData(f).entries());
    Object.keys(d).forEach((k) => { d[k] = String(d[k] || '').trim(); });
    const err = $('#o-err'); const bad = [];
    $$('input', f).forEach((i) => i.removeAttribute('aria-invalid'));
    if (d.name.length < 2) bad.push(['#o-name', T('Напишите имя', 'Ismingizni yozing')]);
    const c = checkPhone(d.contact); const t = checkTg(d.tg);
    if (c.ok) { d.contact = c.value; $('#o-contact').value = c.value; }
    else if (c.why === 'short') bad.push(['#o-contact', T('Номер неполный: после +998 нужно 9 цифр, например +998 90 123 45 67', 'Raqam to‘liq emas: +998 dan keyin 9 ta raqam kerak, masalan +998 90 123 45 67')]);
    else if (c.why === 'long') bad.push(['#o-contact', T('В номере лишние цифры: после +998 нужно 9 цифр, например +998 90 123 45 67', 'Raqamda ortiqcha raqamlar bor: +998 dan keyin 9 ta raqam kerak, masalan +998 90 123 45 67')]);
    else bad.push(['#o-contact', T('Укажите номер телефона, например +998 90 123 45 67', 'Telefon raqamingizni kiriting, masalan +998 90 123 45 67')]);
    if (t.ok) { d.tg = t.value; $('#o-tg').value = t.value; }
    else bad.push(['#o-tg', T('Проверьте Telegram: @username латиницей (или оставьте поле пустым)', 'Telegramni tekshiring: @username lotin harflarida (yoki bo‘sh qoldiring)')]);
    if (!IS_PRIME && !d.console) bad.push([null, T('Выберите консоль: PS4 или PS5', 'Konsolni tanlang: PS4 yoki PS5')]);
    if (bad.length) {
      bad.forEach(([s]) => s && $(s).setAttribute('aria-invalid', 'true'));
      err.textContent = bad.map((b) => b[1]).join('. '); err.hidden = false;
      (bad[0][0] ? $(bad[0][0]) : $('input[name=console]', f)).focus();
      return;
    }
    err.hidden = true;
    if (d.website) return; // ловушка для ботов
    keepCon(d.console);
    store.set('ps.me', { ...store.get('ps.me', {}), name: d.name, contact: d.contact, phone: d.contact, tg: d.tg, reg: 1, ...(IS_PRIME ? {} : { console: d.console }) });
    $('#me-open')?.classList.add('is-reg');
    if (!IS_PRIME && chosen() && d.console !== chosen()) { myCon = d.console; store.set('ps.console', myCon); footCon(); } // поправил приставку в заявке
    const text = orderText(d);
    const items = cart.map((i) => { const x = info(i); return x.prime ? { id: i.id, title: `PRIME · ${x.title}`, option: `${x.opt ? `${x.opt}, ` : ''}${usdFrom(x.usd)}`.slice(0, 40), price: 0 } : { id: i.id, title: x.title, option: x.opt, price: x.price }; });
    track('order_submit', { total: total(), items: items.length });
    visit.mark('order', total());
    const code = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
    let url = `${MGR}?text=${encodeURIComponent(text)}`;
    let linked = false; // true: сервер проверил подпись Telegram и сам прислал подтверждение в бота
    let viaManager = false; // true: сервер не ответил, заказ уходит менеджеру текстом
    if (PS.api) {
      url = `${PS.bot}?start=${code}`;
      const payload = { name: d.name, contact: d.contact, tg: d.tg, ...(IS_PRIME ? { usd: primeSum().usd } : { console: d.console }), items, total: total(), page: location.pathname, lang: UZ ? 'uz' : 'ru', vid: store.get('ps.vid', ''), code, website: d.website };
      if (TGD) { // внутри Telegram: ждём ответ, чтобы знать, связала ли заявка с покупателем (двойное нажатие закрыто)
        if (sending) return; sending = true;
        const btn = $('button[type=submit]', f); if (btn) btn.disabled = true;
        try {
          const r = await fetch(`${PS.api}/order`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined, body: JSON.stringify({ ...payload, initData: TGD }) });
          const j = await r.json().catch(() => ({}));
          linked = !!(j && j.ok && j.linked);
        } catch { /* старый путь: бот по ссылке */ }
        sending = false;
      } else {
        // 05.12: заявка потерялась — запрос «в фоне» не дошёл, а сайт показал «принята». Теперь ждём ответа сервера:
        // text/plain (без предварительного запроса браузера), до 2 попыток, потом sendBeacon. Сервер не принял → отправляем к менеджеру с текстом заказа.
        if (sending) return; sending = true;
        const btn = $('button[type=submit]', f); if (btn) btn.disabled = true;
        const body = JSON.stringify(payload);
        const send = () => fetch(`${PS.api}/order`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, keepalive: true, signal: AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined, body })
          .then((r) => r.json().then((j) => !!(j && j.ok)).catch(() => r.ok)).catch(() => false);
        let ok = await send();
        if (!ok) ok = await send();
        if (!ok) {
          try { navigator.sendBeacon?.(`${PS.api}/order`, new Blob([body], { type: 'text/plain;charset=utf-8' })); } catch { /* */ }
          url = `${MGR}?text=${encodeURIComponent(text)}`; viaManager = true; track('order_fail');
        }
        sending = false; if (btn) btn.disabled = false;
      }
    }
    try { navigator.clipboard?.writeText(text).catch(() => {}); } catch { /* */ }
    if (linked) {
      $('#cart-body').innerHTML = `<div class="done"><h3>${T('Заявка принята', 'Ariza qabul qilindi')}</h3>
        <p>${T('Подтверждение уже пришло вам в бота. Мы свяжемся с вами.', 'Tasdiq botga yuborildi. Biz siz bilan bog‘lanamiz.')}</p>
        <button class="btn btn-main btn-block" type="button" id="tg-close">${T('Вернуться в бот', 'Botga qaytish')}</button></div>`;
      cart = []; save(); track('tg_linked');
      const W = window.Telegram?.WebApp; const back = () => { try { W.close(); } catch { location.href = PS.bot; } };
      $('#tg-close')?.addEventListener('click', back); setTimeout(back, 3500);
      return;
    }
    if (viaManager) {
      $('#cart-body').innerHTML = `<div class="done"><h3>${T('Отправьте заказ менеджеру', 'Buyurtmani menejerga yuboring')}</h3>
        <p>${T('Сейчас откроется чат с менеджером в Telegram, текст заказа уже вставлен. Нажмите «Отправить».', 'Hozir Telegramda menejer bilan chat ochiladi, buyurtma matni tayyor. «Yuborish» tugmasini bosing.')}</p>
        <a class="btn btn-main btn-block" href="${url}" target="_blank" rel="noopener" data-track="tg_after_order">${T('Написать менеджеру', 'Menejerga yozish')}</a></div>`;
      cart = []; save();
      setTimeout(() => { location.href = url; }, 900);
      return;
    }
    $('#cart-body').innerHTML = `<div class="done"><h3>${T('Заявка принята', 'Ariza qabul qilindi')}</h3>
      <p>${T('Сейчас откроется наш Telegram-бот. Нажмите в нём «Старт»: бот пришлёт подтверждение заказа, а потом сообщит, когда заказ выполнен.', 'Hozir Telegram-botimiz ochiladi. Unda «Start» tugmasini bosing: bot buyurtma tasdig‘ini yuboradi, keyin buyurtma bajarilganini xabar qiladi.')}</p>
      <a class="btn btn-main btn-block" href="${url}" target="_blank" rel="noopener" data-track="tg_after_order">${T('Получить подтверждение', 'Tasdiqni olish')}</a>
      <p class="hint">${T('Мы свяжемся с вами. Написать нам можно прямо из бота.', 'Biz siz bilan bog‘lanamiz. Botdan ham yozishingiz mumkin.')}</p></div>`;
    cart = []; save();
    track('tg_redirect');
    setTimeout(() => { const W = window.Telegram?.WebApp; if (TGD && W?.openTelegramLink && url.startsWith('https://t.me/')) W.openTelegramLink(url); else location.href = url; }, 900);
  }

  /* ---------- окно «список игр» подписки: свежий файл при каждом открытии ---------- */
  const sg = $('#sub-games');
  if (sg) {
    const NAMES = {
      monthly: [T('Игры месяца', 'Oy o‘yinlari'), T('Раздают в этом месяце. Игра остаётся у вас, пока действует подписка.', 'Shu oyda beriladi. Obuna amal qilguncha o‘yin sizda qoladi.')],
      catalog: [T('Каталог игр', 'O‘yinlar katalogi'), T('Полные версии игр для PS4 и PS5.', 'PS4 va PS5 uchun to‘liq o‘yinlar.')],
      classics: [T('Классика', 'Klassika'), T('Игры прошлых поколений PlayStation.', 'PlayStation’ning oldingi avlod o‘yinlari.')],
      trials: [T('Пробные версии', 'Sinov versiyalari'), T('Можно поиграть ограниченное время до покупки.', 'Sotib olishdan oldin cheklangan vaqt o‘ynash mumkin.')],
      ea: ['EA Play', T('Полные версии игр по подписке EA Play.', 'EA Play obunasi bo‘yicha to‘liq o‘yinlar.')],
    };
    const q = $('#sg-q'); const body = $('#sg-body'); const tabs = $('#sg-tabs');
    const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
    let lists = []; let data = null; let tab = ''; let opener = null; let turn = 0;
    const draw = () => {
      const n = norm(q.value);
      const parts = lists.filter((k) => data[k] && (!tab || tab === k)).map((k) => [k, data[k].games.filter((g) => !n || norm(g[0]).includes(n))]).filter(([, g]) => g.length);
      body.innerHTML = parts.length ? parts.map(([k, games]) => `<section><h3>${NAMES[k][0]} <span>${games.length}</span></h3><p>${NAMES[k][1]}</p><ul class="${k === 'trials' ? 'sg-text' : 'sg-grid'}">${games.map(([t, i, p]) => (k === 'trials' ? `<li>${esc(t)}</li>`
        : `<li><span class="sg-pic">${i ? `<img src="https://image.api.playstation.com/${esc(i)}?w=240&amp;thumb=false" alt="" width="240" height="240" loading="lazy" decoding="async">` : ''}</span><b>${esc(t)}</b><small>${esc(p.replace(' ', ', '))}</small></li>`)).join('')}</ul></section>`).join('')
        : `<p class="sg-none">${T('В этой подписке такой игры нет', 'Bu obunada bunday o‘yin yo‘q')}</p>`;
      body.scrollTop = 0;
    };
    const open = async (b) => {
      const my = ++turn; opener = b; lists = b.dataset.lists.split(' '); tab = ''; q.value = '';
      $('#sg-title').textContent = b.dataset.name; $('#sg-meta').textContent = ''; tabs.innerHTML = '';
      body.innerHTML = `<p class="sg-none">${T('Загружаем список', 'Ro‘yxat yuklanmoqda')}</p>`;
      sg.showModal(); document.documentElement.classList.add('sg-open'); body.focus({ preventScroll: true });
      history.pushState({ sg: 1 }, ''); track('sub_games', { sub: b.dataset.name });
      try {
        const r = await fetch(`${B}/static/sub-games.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status);
        const d = await r.json(); if (my !== turn || !sg.open) return;
        data = d; lists = lists.filter((k) => d[k]);
        const at = lists.map((k) => d[k].at).sort()[0].split('-').reverse().join('.');
        const total = lists.reduce((s, k) => s + (k === 'trials' ? 0 : d[k].games.length), 0);
        const tr = lists.includes('trials') ? d.trials.games.length : 0;
        $('#sg-meta').textContent = T(`Игр: ${total}${tr ? `, пробных версий: ${tr}` : ''}. По данным PlayStation на ${at}`, `O‘yinlar: ${total}${tr ? `, sinov versiyalari: ${tr}` : ''}. PlayStation ma’lumoti, ${at}`);
        if (lists.length > 1) tabs.innerHTML = [['', T('Все', 'Barchasi')], ...lists.map((k) => [k, NAMES[k][0]])].map(([k, t]) => `<button type="button" data-k="${k}" aria-pressed="${!k}">${t}</button>`).join('');
        draw();
      } catch { if (my === turn) body.innerHTML = `<p class="sg-none">${T('Список не загрузился. Проверьте интернет и откройте ещё раз.', 'Ro‘yxat yuklanmadi. Internetni tekshirib, qayta oching.')}</p>`; }
    };
    $$('[data-lists]').forEach((b) => b.addEventListener('click', () => open(b)));
    q.addEventListener('input', () => data && draw());
    tabs.addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.k; $$('button', tabs).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); draw(); });
    sg.addEventListener('click', (e) => { if (e.target === sg || e.target.closest('[data-sg-close]')) sg.close(); });
    // «Назад» на телефоне закрывает окно, а не уходит со страницы
    sg.addEventListener('close', () => { turn++; document.documentElement.classList.remove('sg-open'); if (history.state?.sg) history.back(); opener?.focus({ preventScroll: true }); });
    addEventListener('popstate', () => { if (sg.open) sg.close(); });
  }

  /* ---------- события ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-add],[data-order],[data-rm],[data-close-cart],[data-pick],[data-con],.opt,[data-track],[data-f]');
    if (!t) return;
    if (t.matches('[data-add],[data-order]')) { e.preventDefault(); buy(t); }
    else if (t.matches('[data-con]')) askCon(true);
    else if (t.matches('[data-rm]')) { const it = cart.find((i) => keyOf(i) === t.dataset.rm); cart = cart.filter((i) => keyOf(i) !== t.dataset.rm); save(); renderCart(); if (it) track('remove', { game: it.id }); }
    else if (t.matches('[data-close-cart]')) closeCart();
    else if (t.matches('[data-pick]')) { if (document.body.dataset.page === 'catalog') { e.preventDefault(); closeCart(); $('#list').scrollIntoView(); } }
    else if (t.matches('.opt')) {
      $$('.opt').forEach((b) => b.setAttribute('aria-checked', String(b === t)));
      $('#buy-price').innerHTML = `${t.dataset.old ? `<s>${money(t.dataset.old)}</s>` : ''}<span class="grad-text">${money(t.dataset.price)}</span><small>${CUR}</small>`;
      $$('.buy [data-opt]').forEach((b) => { b.dataset.opt = t.dataset.key; if (b.dataset.add) syncBtn(b); });
    } else if (t.matches('[data-track]')) track(t.dataset.track);
  });
  // Prime: кнопка «В корзину» берёт выбранный цвет, дизайн или вариант
  function primeOpt(b) {
    const box = b.closest('.pcard, .pi-info'); const on = box && box.querySelector('.pc-dot.is-on, .pc-var.is-on');
    if (on) b.dataset.opt = on.classList.contains('pc-var') ? on.dataset.name : on.dataset.id;
    syncBtn(b);
  }
  const primeSync = () => $$('[data-add^="prime:"]').forEach(primeOpt);
  document.addEventListener('click', (e) => { if (e.target.closest('.pc-dot, .pc-var')) primeSync(); });
  primeSync();
  // Prime: жёлтая кнопка «Связаться с менеджером» открывает меню Telegram / Позвонить
  const mgrFab = $('#mgr-fab'); const mgrMenu = $('#mgr-menu');
  if (mgrFab && mgrMenu) {
    const mgrSet = (on) => { mgrMenu.hidden = !on; mgrFab.setAttribute('aria-expanded', on); };
    mgrFab.addEventListener('click', () => mgrSet(mgrMenu.hidden));
    mgrMenu.addEventListener('click', (e) => { if (e.target.closest('a')) setTimeout(() => mgrSet(false), 0); });
    document.addEventListener('click', (e) => { if (!mgrMenu.hidden && !e.target.closest('#mgr')) mgrSet(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mgrMenu.hidden) { mgrSet(false); mgrFab.focus(); } });
    $('#chat-fab')?.addEventListener('click', () => mgrSet(false));
  }
  $('#cart-open')?.addEventListener('click', openCart);
  /* ---------- аккаунт: вход, регистрация, кабинет ---------- */
  // Проверяет всё сервер (worker/auth.js). Права владельца даёт только его Telegram, не номер и не пароль.
  const PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.3-4 4.2-5.5 7.5-5.5s6.2 1.5 7.5 5.5"/></svg>';
  const acc = () => store.get('ps.me', {});
  const authed = () => !!acc().token;
  const POLICY = `${P}/privacy/`;
  const CAN_KEY = !!(window.PublicKeyCredential && navigator.credentials && window.AuthenticatorAttestationResponse?.prototype.getPublicKey);
  const meBtn = (() => {
    const cart0 = $('#cart-open'); if (!cart0 || !PS.api) return null;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn me-open'; b.id = 'me-open';
    b.setAttribute('aria-label', T('Войти или открыть кабинет', 'Kirish yoki kabinet')); b.innerHTML = PERSON;
    cart0.before(b); b.addEventListener('click', () => openProfile());
    b.classList.toggle('is-reg', authed());
    return b;
  })();
  const ERR = {
    invalid_name: T('Напишите имя', 'Ismingizni yozing'),
    invalid_phone: T('Укажите номер телефона полностью, например +998 90 123 45 67', 'Telefon raqamingizni to‘liq kiriting, masalan +998 90 123 45 67'),
    invalid_email: T('Проверьте почту', 'Pochtani tekshiring'),
    invalid_tg: T('Проверьте Telegram: @username латиницей (или оставьте пустым)', 'Telegramni tekshiring: @username lotin harflarida (yoki bo‘sh qoldiring)'),
    weak_pass: T('Пароль: не меньше 6 знаков', 'Parol: kamida 6 ta belgi'),
    no_console: T('Выберите консоль: PS4 или PS5', 'Konsolni tanlang: PS4 yoki PS5'),
    no_consent: T('Отметьте согласие на обработку персональных данных', 'Shaxsiy ma’lumotlarni qayta ishlashga rozilikni belgilang'),
    exists_phone: T('На этот номер уже есть аккаунт. Нажмите «Вход» или войдите через Telegram.', 'Bu raqamda akkaunt bor. «Kirish»ni bosing yoki Telegram orqali kiring.'),
    exists_email: T('На эту почту уже есть аккаунт', 'Bu pochtada akkaunt bor'),
    bad_login: T('Неверный телефон, почта или пароль', 'Telefon, pochta yoki parol noto‘g‘ri'),
    old_pass: T('Старый пароль неверный', 'Eski parol noto‘g‘ri'),
    too_many: T('Слишком много попыток. Подождите 15 минут.', 'Urinishlar juda ko‘p. 15 daqiqa kuting.'),
    unknown_key: T('Этот отпечаток или Face ID ещё не подключён. Войдите паролем или через Telegram.', 'Bu barmoq izi yoki Face ID hali ulanmagan. Parol yoki Telegram orqali kiring.'),
    device: T('Не удалось проверить устройство. Попробуйте ещё раз.', 'Qurilmani tekshirib bo‘lmadi. Qayta urinib ko‘ring.'),
    need_tg: T('Чтобы подключить Face ID, войдите через Telegram', 'Face ID ulash uchun Telegram orqali kiring'),
    auth: T('Войдите заново', 'Qayta kiring'),
    net: T('Нет связи. Проверьте интернет и попробуйте ещё раз.', 'Aloqa yo‘q. Internetni tekshirib, qayta urinib ko‘ring.'),
  };
  const errText = (code) => ERR[code] || ERR.net;
  async function api(op, data) {
    try {
      // text/plain: запрос без предварительной проверки браузера, проходит и во встроенных браузерах
      const r = await fetch(`${PS.api}/auth/${op}`, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined, body: JSON.stringify(data) });
      return await r.json();
    } catch { return { error: 'net' }; }
  }
  const extra = () => ({ lang: UZ ? 'uz' : 'ru', prime: IS_PRIME, vid: String(store.get('ps.vid', '') || '') });
  function forget() {
    store.set('ps.me', {}); meBtn?.classList.remove('is-reg');
    if (drawer.classList.contains('is-open') && $('#order', drawer)) renderCart();
  }
  function apply(res) {
    const u = res.me; if (!u) return;
    const was = acc(); const token = res.token || was.token;
    store.set('ps.me', { token, reg: 1, name: u.name, phone: u.phone, contact: u.phone, tg: u.tg, email: u.email, console: u.console || was.console || '', via: u.via, admin: u.admin, role: u.role || '', eco: u.eco || '', hasPass: u.hasPass, keys: u.keys, tgLinked: u.tgLinked });
    meBtn?.classList.add('is-reg');
    if (IS_PRIME) return;
    if (isCon(u.console)) { if (u.console !== chosen()) setCon(u.console); }
    else if (chosen()) { store.set('ps.me', { ...acc(), console: '' }); keepCon(chosen()); } // в аккаунте приставки нет: берём выбранную
    if (known()) $('dialog.pop-con')?.close();
  }
  async function refresh() {
    const t = acc().token; if (!t) return false;
    const r = await api('me', { token: t });
    if (r.me) { apply(r); return true; }
    if (r.error === 'auth') forget();
    return false;
  }
  // вход прошёл во время оформления заказа: сразу отправляем заказ
  function resumeOrder() {
    openCart();
    loadCatalog().then(() => { renderCart(); setTimeout(() => $('#order')?.requestSubmit(), 500); }).catch(() => {});
  }
  function signedIn(res, order) {
    apply(res); store.set('ps.tgl', null);
    $('dialog.pop-me')?.close();
    toast(T('Вы вошли', 'Kirdingiz'));
    if (order && cart.length) resumeOrder();
  }

  /* вход через Telegram: бот спрашивает номер и число с экрана */
  let tgTimer = 0;
  const tgPending = () => { const p = store.get('ps.tgl', null); return p && p.until > Date.now() ? p : null; };
  async function tgPoll() {
    clearTimeout(tgTimer);
    const p = tgPending(); if (!p) return;
    const r = await api('tgPoll', { code: p.code, poll: p.poll });
    if (!tgPending()) return;
    if (r.token) return signedIn(r, p.order);
    if (r.expired) {
      store.set('ps.tgl', null);
      const e = $('.pop-me .err'); if (e) { e.textContent = T('Вход не подтверждён. Начните ещё раз.', 'Kirish tasdiqlanmadi. Qaytadan boshlang.'); e.hidden = false; }
      return;
    }
    tgTimer = setTimeout(tgPoll, 2500);
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && tgPending()) tgPoll(); });

  /* Face ID / отпечаток (passkey) */
  const u8 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  function openProfile(opt = {}) {
    let d = $('dialog.pop-me');
    if (!d) d = popup('pop-me', '<div class="me-in"></div>');
    const box = $('.me-in', d); const order = !!opt.order; let busy = false;
    const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path class="off" d="M4 4l16 16"/></svg>';
    const field = (id, label, attrs, value = '') => {
      const input = `<input id="${id}" ${attrs} value="${esc(value)}">`;
      // у пароля кнопка «показать»
      return `<div class="field"><label for="${id}">${label}</label>${attrs.includes('type="password"') ? `<div class="pw">${input}<button type="button" data-a="eye" aria-pressed="false" aria-label="${T('Показать пароль', 'Parolni ko‘rsatish')}">${EYE}</button></div>` : input}</div>`;
    };
    const conField = (con) => (IS_PRIME ? '' : `<div class="field"><fieldset><legend>${T('Консоль', 'Konsol')}</legend><div class="seg">${['PS4', 'PS5'].map((c) => `<label><input type="radio" name="console" value="${c}" ${con === c ? 'checked' : ''}><span>${c}</span></label>`).join('')}</div></fieldset></div>`);
    const errBox = '<p class="err" role="alert" hidden></p>';
    const fail = (code) => { const e = $('.err', box); if (e) { e.textContent = errText(code); e.hidden = false; } };
    const values = (f) => Object.fromEntries(new FormData(f).entries());
    const onForm = (fn) => {
      const f = $('form', box);
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); if (busy) return; busy = true;
        const btn = $('button[type=submit]', f); btn.disabled = true; $('.err', f).hidden = true;
        try { await fn(values(f), f); } finally { busy = false; btn.disabled = false; }
      });
    };
    // Telegram и Face ID под обеими формами
    const others = (withKey) => (TGD ? '' : `<p class="me-or">${T('или', 'yoki')}</p>
      ${withKey && CAN_KEY ? `<button type="button" class="btn btn-block me-alt" data-a="key">${T('Войти по Face ID или отпечатку', 'Face ID yoki barmoq izi bilan kirish')}</button>` : ''}
      <button type="button" class="btn btn-block me-alt" data-a="tg">${T('Войти через Telegram', 'Telegram orqali kirish')}</button>
      <p class="hint">${T('Входя через Telegram, вы соглашаетесь на', 'Telegram orqali kirib, siz')} <a href="${POLICY}" target="_blank" rel="noopener">${T('обработку персональных данных', 'shaxsiy ma’lumotlarni qayta ishlashga')}</a>${T('.', ' rozilik bildirasiz.')}</p>`);
    let keyStart = null;
    const views = {
      login() {
        const had = acc().phone || '';
        box.innerHTML = `<h2>${T('Вход', 'Kirish')}</h2>${order ? `<p>${T('Войдите, чтобы отправить заказ.', 'Buyurtma yuborish uchun kiring.')}</p>` : ''}
          <form class="form" novalidate>
            ${field('p-login', T('Телефон или почта', 'Telefon yoki pochta'), 'name="login" autocomplete="username webauthn"', had)}
            ${field('p-pass', T('Пароль', 'Parol'), 'name="password" type="password" autocomplete="current-password"')}
            ${errBox}
            <button class="btn btn-main btn-block" type="submit">${T('Войти', 'Kirish')}</button>
          </form>
          <p class="hint">${T('Забыли пароль? Войдите через Telegram и задайте новый.', 'Parolni unutdingizmi? Telegram orqali kirib, yangisini qo‘ying.')}</p>
          ${others(true)}
          <button type="button" class="link-quiet me-switch" data-a="reg">${T('Нет аккаунта? Зарегистрироваться', 'Akkaunt yo‘qmi? Ro‘yxatdan o‘tish')}</button>`;
        onForm(async (v) => { const r = await api('login', v); if (r.token) signedIn(r, order); else fail(r.error); });
        if (CAN_KEY && !TGD) keyStart = api('pkLoginStart', {}).then((r) => (keyStart.value = r));
      },
      reg() {
        const me = acc(); const tgu = tgUser();
        box.innerHTML = `<h2>${T('Регистрация', 'Ro‘yxatdan o‘tish')}</h2>${order ? `<p>${T('Один раз, и заказ отправится.', 'Bir marta, va buyurtma yuboriladi.')}</p>` : ''}
          <form class="form" novalidate>
            ${field('p-name', T('Имя', 'Ism'), 'name="name" autocomplete="given-name"', me.name || tgu.name || '')}
            ${field('p-phone', T('Телефон', 'Telefon'), 'name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123 45 67"', me.phone || '')}
            ${field('p-mail', `${T('Почта', 'Pochta')} <span class="hint">${T('(по желанию)', '(ixtiyoriy)')}</span>`, 'name="email" type="email" autocomplete="email" autocapitalize="none"', me.email || '')}
            ${TGD ? '' : field('p-newpass', T('Придумайте пароль', 'Parol o‘ylab toping'), 'name="password" type="password" autocomplete="new-password" placeholder="' + T('не меньше 6 знаков', 'kamida 6 ta belgi') + '"')}
            ${conField(chosen() || me.console)}
            <label class="me-agree"><input type="checkbox" name="consent" value="1"><span>${T('Я согласен на', 'Men')} <a href="${POLICY}" target="_blank" rel="noopener">${T('обработку персональных данных', 'shaxsiy ma’lumotlarim qayta ishlanishiga')}</a>${T('', ' roziman')}</span></label>
            <div class="hp" aria-hidden="true"><input name="website" tabindex="-1" autocomplete="off"></div>
            ${errBox}
            <button class="btn btn-main btn-block" type="submit">${T('Зарегистрироваться', 'Ro‘yxatdan o‘tish')}</button>
          </form>
          ${others(false)}
          <button type="button" class="link-quiet me-switch" data-a="login">${T('Уже есть аккаунт? Войти', 'Akkaunt bormi? Kirish')}</button>`;
        onForm(async (v) => {
          const c = checkPhone(v.phone);
          if (!c.ok) return fail('invalid_phone');
          const r = await api('register', { ...extra(), name: v.name, phone: c.value, email: v.email || '', password: v.password || '', console: v.console || '', consent: v.consent === '1', website: v.website || '', tg: tgu.contact || '', initData: TGD });
          if (r.token) signedIn(r, order); else fail(r.error);
        });
      },
      tg() {
        const p = tgPending(); if (!p) return views.login();
        box.innerHTML = `<h2>${T('Вход через Telegram', 'Telegram orqali kirish')}</h2>
          <p>${T('Откройте бота, отправьте свой номер и нажмите это число:', 'Botni oching, raqamingizni yuboring va shu sonni bosing:')}</p>
          <p class="me-num">${p.num}</p>
          <a class="btn btn-main btn-block" href="${esc(p.url)}" target="_blank" rel="noopener">${T('Открыть Telegram', 'Telegramni ochish')}</a>
          <p class="hint">${T('Потом вернитесь сюда, вход пройдёт сам.', 'So‘ng shu yerga qayting, kirish o‘zi bo‘ladi.')}</p>${errBox}
          <button type="button" class="link-quiet me-switch" data-a="back">${T('Отмена', 'Bekor qilish')}</button>`;
        tgPoll();
      },
      me() {
        const me = acc();
        box.innerHTML = `<h2>${T('Мой кабинет', 'Mening kabinetim')}</h2>
          ${me.admin || me.role === 'prime' ? `<button type="button" class="btn btn-main btn-block" data-a="admin">${T('Админка', 'Admin panel')}</button>${/^https:\/\//.test(me.eco) ? `<a class="btn btn-block me-alt" href="${esc(me.eco)}" target="_blank" rel="noopener">${T('Открыть Экосистему', 'Ekotizimni ochish')}</a>` : ''}` : ''}
          <form class="form" novalidate>
            <p class="me-phone">${esc(me.phone)}</p>
            ${field('p-name', T('Имя', 'Ism'), 'name="name" autocomplete="given-name"', me.name)}
            ${field('p-mail', T('Почта', 'Pochta'), 'name="email" type="email" autocapitalize="none"', me.email)}
            ${field('p-tg', 'Telegram', 'name="tg" autocapitalize="none" spellcheck="false" placeholder="@username"', me.tg)}
            ${conField(me.console || chosen())}
            ${errBox}
            <button class="btn btn-main btn-block" type="submit">${T('Сохранить', 'Saqlash')}</button>
          </form>
          ${CAN_KEY && !TGD ? `<button type="button" class="btn btn-block me-alt" data-a="addkey">${me.keys ? T('Добавить ещё Face ID или отпечаток', 'Yana Face ID yoki barmoq izi qo‘shish') : T('Подключить Face ID или отпечаток', 'Face ID yoki barmoq izini ulash')}</button>` : ''}
          <button type="button" class="btn btn-block me-alt" data-a="pass">${me.hasPass ? T('Сменить пароль', 'Parolni almashtirish') : T('Задать пароль', 'Parol qo‘yish')}</button>
          ${me.tgLinked || TGD ? '' : `<button type="button" class="btn btn-block me-alt" data-a="link">${T('Привязать Telegram', 'Telegramni ulash')}</button>`}
          <button type="button" class="link-quiet me-switch" data-a="out">${T('Выйти', 'Chiqish')}</button>`;
        onForm(async (v) => {
          const t = checkTg(v.tg); if (!t.ok) return fail('invalid_tg');
          const r = await api('update', { ...extra(), token: me.token, name: v.name, email: v.email, tg: t.value, console: v.console || '' });
          if (r.me) { apply(r); d.close(); toast(T('Сохранено', 'Saqlandi')); } else fail(r.error);
        });
        const note = document.createElement('p'); note.className = 'err'; note.hidden = true; box.append(note);
        if (CAN_KEY && !TGD) keyStart = api('pkRegStart', { token: me.token }).then((r) => (keyStart.value = r));
      },
      pass() {
        const me = acc(); const needOld = me.hasPass && me.via === 'pw';
        box.innerHTML = `<h2>${T('Пароль', 'Parol')}</h2><form class="form" novalidate>
          ${needOld ? field('p-old', T('Старый пароль', 'Eski parol'), 'name="old" type="password" autocomplete="current-password"') : ''}
          ${field('p-newpass', T('Новый пароль', 'Yangi parol'), 'name="password" type="password" autocomplete="new-password"')}
          ${errBox}<button class="btn btn-main btn-block" type="submit">${T('Сохранить', 'Saqlash')}</button></form>
          <button type="button" class="link-quiet me-switch" data-a="back">${T('Назад', 'Orqaga')}</button>`;
        onForm(async (v) => { const r = await api('password', { token: me.token, password: v.password, old: v.old || '' }); if (r.me) { apply(r); toast(T('Пароль сохранён', 'Parol saqlandi')); views.me(); } else fail(r.error); });
      },
    };
    async function tgBegin(link) {
      const r = await api('tgStart', { ...extra(), console: chosen(), token: link ? acc().token : '' });
      if (!r.code) return fail(r.error);
      store.set('ps.tgl', { code: r.code, poll: r.poll, num: r.num, url: r.url, order, until: Date.now() + 9 * 60000 });
      views.tg();
    }
    async function keyLogin() {
      let s = keyStart && keyStart.value; if (!s) s = await keyStart;
      if (!s || !s.challenge) return fail(s?.error);
      let c; try { c = await navigator.credentials.get({ publicKey: { challenge: u8(s.challenge), rpId: 'psshop.uz', userVerification: 'required', timeout: 60000 } }); } catch { keyStart = api('pkLoginStart', {}).then((r) => (keyStart.value = r)); return fail('device'); }
      const r = await api('pkLoginFinish', { id: b64u(c.rawId), client: b64u(c.response.clientDataJSON), auth: b64u(c.response.authenticatorData), sig: b64u(c.response.signature) });
      if (r.token) signedIn(r, order); else fail(r.error);
    }
    async function keyAdd() {
      let s = keyStart && keyStart.value; if (!s) s = await keyStart;
      const note = box.lastElementChild; const bad = (code) => { note.textContent = errText(code); note.hidden = false; };
      if (!s || !s.challenge) return bad(s?.error);
      let c;
      try {
        c = await navigator.credentials.create({ publicKey: { challenge: u8(s.challenge), rp: { id: 'psshop.uz', name: 'PS SHOP' }, user: { id: u8(s.userId), name: s.name, displayName: s.display },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], excludeCredentials: s.exclude.map((id) => ({ type: 'public-key', id: u8(id) })),
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, attestation: 'none', timeout: 60000 } });
      } catch { return views.me(); }
      const res = c.response;
      const r = await api('pkRegFinish', { token: acc().token, id: b64u(c.rawId), key: b64u(res.getPublicKey()), alg: res.getPublicKeyAlgorithm(), client: b64u(res.clientDataJSON), auth: b64u(res.getAuthenticatorData()) });
      if (r.me) { apply(r); toast(T('Подключено. Теперь можно входить без пароля.', 'Ulandi. Endi parolsiz kirish mumkin.')); views.me(); } else bad(r.error);
    }
    box.onclick = (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const a = b.dataset.a;
      if (a === 'eye') {
        const i = b.previousElementSibling; const show = i.type === 'password';
        i.type = show ? 'text' : 'password'; b.setAttribute('aria-pressed', String(show));
      }
      else if (a === 'reg' || a === 'login' || a === 'pass') views[a]();
      else if (a === 'back') { clearTimeout(tgTimer); store.set('ps.tgl', null); if (authed()) views.me(); else views.login(); }
      else if (a === 'tg') tgBegin(false);
      else if (a === 'link') tgBegin(true);
      else if (a === 'key') keyLogin();
      else if (a === 'addkey') keyAdd();
      else if (a === 'admin') location.assign(`${PS.base || ''}/admin/`);
      else if (a === 'out') { api('logout', { token: acc().token }); forget(); d.close(); toast(T('Вы вышли', 'Chiqdingiz')); }
    };
    if (opt.view) views[opt.view]();
    else if (tgPending()) views.tg();
    else if (authed()) { views.me(); const t = acc().admin; const me0role = acc().role; refresh().then((ok) => { if (!d.open) return; if (!ok && !authed()) views.login(); else if (acc().admin !== t || me0role !== acc().role) views.me(); }); }
    else if (TGD) { views.reg(); api('tgApp', { initData: TGD }).then((r) => { if (r.token && d.open) signedIn(r, order); }); }
    else views[order && !acc().phone ? 'reg' : 'login']();
  }

  $('#cart-body')?.addEventListener('click', (e) => { if (e.target.closest('[data-auth-order]')) { track('form_start'); openProfile({ order: true }); } });
  if (PS.api) {
    if (tgPending()) tgPoll();
    else if (TGD && !authed()) tgAuto = api('tgApp', { initData: TGD }).then((r) => { if (r.token) { apply(r); if (drawer.classList.contains('is-open')) renderCart(); } });
  }

  /* согласие на cookie */
  if (!store.get('ps.cookie', '')) {
    const c = document.createElement('div'); c.className = 'cookie glass'; c.setAttribute('role', 'region'); c.setAttribute('aria-label', 'Cookie');
    c.innerHTML = `<p>${T('Мы используем cookie и память браузера, чтобы сайт работал и чтобы понимать, что вам интересно.', 'Sayt ishlashi va sizga nima qiziqligini bilish uchun cookie va brauzer xotirasidan foydalanamiz.')} <a href="${POLICY}">${T('Подробнее', 'Batafsil')}</a></p>
      <div><button type="button" class="btn btn-main" data-c="all">${T('Принять', 'Qabul qilish')}</button><button type="button" class="btn me-alt" data-c="min">${T('Только необходимые', 'Faqat zarurlari')}</button></div>`;
    c.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (b) { store.set('ps.cookie', b.dataset.c); c.remove(); } });
    document.body.appendChild(c);
  }

  scrim?.addEventListener('click', closeCart);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawer.classList.contains('is-open') && !$('dialog.pop[open]')) closeCart(); });
  $('#cart-body')?.addEventListener('submit', (e) => { if (e.target.id === 'order') { e.preventDefault(); submitOrder(e.target); } });
  document.addEventListener('click', (e) => { const a = e.target.closest('a[href^="https://t.me/"]'); if (a) track('tg_click', { href: a.getAttribute('href').split('?')[0] }); });

  /* поиск в шапке (на телефоне раскрывается) */
  const so = $('#search-open');
  so?.addEventListener('click', () => {
    const s = $('#search'); const open = !s.classList.contains('is-open');
    s.classList.toggle('is-open', open); so.setAttribute('aria-expanded', String(open)); if (open) $('#search-q').focus();
  });

  /* ---------- геймпад: наклон за мышкой ---------- */
  const pad = $('#pad .pad-tilt');
  if (pad && matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) {
    let raf = 0;
    window.addEventListener('pointermove', (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const x = e.clientX / innerWidth - 0.5; const y = e.clientY / innerHeight - 0.5;
        pad.style.transform = `rotateY(${x * 28}deg) rotateX(${-y * 22}deg) translateZ(0)`;
      });
    }, { passive: true });
  }

  /* ---------- геймпад: подбросить по нажатию ---------- */
  const padBtn = $('#pad');
  if (padBtn) {
    // Вибрация: Android — через navigator.vibrate (ритм под анимацию),
    // iPhone (iOS 18+) — лёгкий системный «тик» от скрытого переключателя.
    // iPhone (iOS 18+): нажатие на системный переключатель даёт тактильный «тик».
    // Переключатель создаём прямо в обработчике нажатия, кликаем и сразу убираем.
    const iosTick = () => {
      const label = document.createElement('label');
      label.ariaHidden = 'true';
      label.style.display = 'none';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.setAttribute('switch', '');
      label.appendChild(input);
      document.head.appendChild(label);
      label.click();
      document.head.removeChild(label);
    };
    const buzz = () => {
      try {
        if (navigator.vibrate) navigator.vibrate([18, 520, 40, 120, 25]);
        else { iosTick(); }
      } catch { /* вибрация недоступна — просто анимация */ }
    };
    padBtn.addEventListener('click', () => {
      if (padBtn.classList.contains('is-flying')) return;
      buzz();
      $('#pad-hint')?.classList.add('is-gone');
      padBtn.classList.add('is-flying'); track('gamepad_toss');
      setTimeout(() => padBtn.classList.remove('is-flying'), 1300);
    });
  }

  /* ---------- таймер GTA 6 ---------- */
  const timer = $('#timer');
  if (timer) {
    const to = new Date(timer.dataset.to).getTime();
    const cells = Object.fromEntries($$('[data-u]', timer).map((b) => [b.dataset.u, b]));
    const pad = (n) => String(n).padStart(2, '0');
    const tick = () => {
      let s = Math.max(0, Math.floor((to - Date.now()) / 1000));
      if (s === 0) { timer.hidden = true; $('#timer-done').hidden = false; return false; }
      const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); s -= h * 3600; const m = Math.floor(s / 60); s -= m * 60;
      cells.d.textContent = d; cells.h.textContent = pad(h); cells.m.textContent = pad(m); cells.s.textContent = pad(s);
      return true;
    };
    if (tick()) { const iv = setInterval(() => { if (!tick()) clearInterval(iv); }, 1000); }
  }

  /* ---------- поиск: алиасы + опечатки ---------- */
  const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[’'`‘ʻ]/g, '').replace(/[^a-z0-9а-я]+/g, ' ').trim();
  function dist(a, b, max) { // расстояние Дамерау-Левенштейна с ранним выходом
    if (Math.abs(a.length - b.length) > max) return max + 1;
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
      let rowMin = Infinity;
      for (let j = 1; j <= b.length; j++) {
        const c = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        rowMin = Math.min(rowMin, d[i][j]);
      }
      if (rowMin > max) return max + 1;
    }
    return d[a.length][b.length];
  }
  const typo = (t, w) => { const max = w.length >= 7 ? 2 : w.length >= 4 ? 1 : 0; return max > 0 && (dist(t.slice(0, w.length), w, max) <= max || dist(t, w, max) <= max); };
  function matcher(q, fuzzy) {
    const words = norm(q).split(' ').filter(Boolean);
    return (g) => {
      if (!g._tok) g._tok = norm(g.s).split(' ');
      return words.every((w) => g._tok.some((t) => t.startsWith(w) || (fuzzy && typo(t, w))));
    };
  }
  // Сначала точные совпадения; исправление опечаток — только если точных нет
  const searchList = (list, q) => { const exact = list.filter(matcher(q, false)); return exact.length ? exact : list.filter(matcher(q, true)); };

  /* ---------- страница каталога ---------- */
  if (document.body.dataset.page === 'catalog') {
    const grid = $('#grid'); const found = $('#found'); const empty = $('#empty'); const more = $('#more'); const sortSel = $('#sort');
    const params = new URLSearchParams(location.search);
    let f = params.get('f') || ''; let sort = params.get('sort') || 'new'; let q = params.get('q') || ''; let limit = 48;
    sortSel.value = sort; $('#search-q').value = q;
    const plural = (n) => { if (UZ) return 'ta o‘yin'; const m = n % 10, h = n % 100; return m === 1 && h !== 11 ? 'игра' : m >= 2 && m <= 4 && (h < 10 || h >= 20) ? 'игры' : 'игр'; };
    const card = (g) => {
      const o = (g.d && g.o.find((x) => x[0] === g.d)) || g.o.reduce((b, x) => (x[1] <= b[1] ? x : b), g.o[0]);
      const tags = [g.f.includes('sale') && `<span class="tag tag-sale">${T('Акция', 'Aksiya')}</span>`, g.f.includes('pre') && `<span class="tag tag-pre">${T('Предзаказ', 'Oldindan buyurtma')}</span>`, g.f.includes('hit') && `<span class="tag tag-hit">${T('Хит', 'Xit')}</span>`,
        g.f.includes('new') && !g.f.includes('pre') && `<span class="tag tag-new">${T('Новинка', 'Yangi')}</span>`].filter(Boolean).slice(0, 2).join('');
      const multi = new Set(g.o.map((x) => x[1])).size > 1;
      const from = multi && !UZ ? '<span class="from">от</span>' : '';
      return `<article class="card"><div class="card-media"><a class="card-img" href="${P}/game/${g.id}/"><img src="${B}/static/covers/sm/${g.id}.webp" alt="${esc(g.t)}" width="300" height="400" loading="lazy" decoding="async"></a>
        <div class="card-tags">${tags}</div>${g.ps ? `<span class="card-plus" tabindex="0" data-tip="PS Plus: ${g.ps}" aria-label="PS Plus: ${g.ps}"></span>` : ''}<button class="card-add" data-add="${g.id}" data-opt="${esc(o[0])}" aria-label="${T('В корзину', 'Savatga')}: ${esc(g.t)}"></button></div>
        <div class="card-body"><span class="card-meta">${g.pl.join(' / ')}</span><a class="card-title" href="${P}/game/${g.id}/">${esc(g.t)}</a>
        <div class="price">${from}${g.od && g.od[o[0]] ? `<s>${money(g.od[o[0]])}</s>` : ''}${money(g.m)}<small>${CUR}${multi && UZ ? ' dan' : ''}</small></div></div></article>`;
    };
    const FILTER = { '': () => true, ps5: (g) => g.pl.includes('PS5'), ps4: (g) => g.pl.includes('PS4') };
    function render() {
      let list = CATALOG.filter((g) => !g.k).filter(FILTER[f] || ((g) => g.f.includes(f)));
      if (q) list = searchList(list, q);
      if (sort === 'price') list = [...list].sort((a, b) => a.m - b.m);
      else if (sort === 'price-desc') list = [...list].sort((a, b) => b.m - a.m);
      else if (sort === 'az') list = [...list].sort((a, b) => a.t.localeCompare(b.t, 'ru'));
      found.textContent = q ? T(`По запросу «${q}»: ${list.length} ${plural(list.length)}`, `«${q}» bo‘yicha: ${list.length} ${plural(list.length)}`) : `${list.length} ${plural(list.length)}`;
      grid.innerHTML = list.slice(0, limit).map(card).join('');
      stagger(grid, 16); grid.classList.remove('swap'); void grid.offsetWidth; grid.classList.add('swap');
      empty.hidden = list.length > 0;
      if (!list.length) {
        $('#empty-tg').href = `${PS.manager}?text=${encodeURIComponent(T(`Здравствуйте! Ищу игру: ${q || ''}`, `Assalomu alaykum! O‘yin qidiryapman: ${q || ''}`))}`;
        track('not_found', { q });
      }
      more.hidden = list.length <= limit;
      $$('[data-f]').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.f === f)));
      { const d = $('#chips details'); if (d) { const on = d.querySelector('[data-f][aria-pressed="true"]'); d.querySelector('summary span').textContent = on ? on.textContent : T('Фильтр', 'Filtr'); d.classList.toggle('is-on', !!on); } }
      $$('[data-add]', grid).forEach(syncBtn);
      const p = new URLSearchParams(); if (q) p.set('q', q); if (f) p.set('f', f); if (sort !== 'new') p.set('sort', sort);
      history.replaceState(null, '', `${P}/catalog/${p.toString() ? `?${p}` : ''}`);
    }
    loadCatalog().then(render);
    document.addEventListener('click', (e) => { const d = $('#chips details'); if (d && d.open && !d.contains(e.target)) d.open = false; });
    $('#chips').addEventListener('click', (e) => { const c = e.target.closest('[data-f]'); if (!c) return; if (c.closest('details')) c.closest('details').open = false; f = c.dataset.f; limit = 48; render(); track('filter', { f: c.textContent.trim() }); });
    sortSel.addEventListener('change', () => { sort = sortSel.value; render(); track('sort', { s: sortSel.selectedOptions[0]?.textContent.trim() }); });
    more.addEventListener('click', () => { limit += 48; render(); });
    let st;
    $('#search-q').addEventListener('input', (e) => { clearTimeout(st); st = setTimeout(() => { q = e.target.value.trim(); limit = 48; render(); if (q) track('search', { q }); }, 250); });
    $('#search').addEventListener('submit', (e) => { e.preventDefault(); });
  }


  /* ---------- чат-помощник ---------- */
  const chatBox = $('#chat'); const chatFab = $('#chat-fab');
  if (chatBox && chatFab) {
    const log = $('#chat-log'); const chips = $('#chat-chips'); const input = $('#chat-input');
    const QUICK = UZ ? ['Qanday sotib olaman?', 'Qanday o‘rnataman?', 'Kafolat', 'GTA 6 qancha turadi?', 'PS Plus', 'PS5 ijarasi', 'To‘lov', 'Menejerga yozish']
      : ['Как купить?', 'Как установить?', 'Гарантия', 'Сколько стоит GTA 6?', 'PS Plus', 'Аренда PS5', 'Оплата', 'Написать менеджеру'];
    if (PS.rent === false) QUICK.splice(5, 1); // аренда выключена (data/services.json, rent.active)
    const tgLink = (text) => `${PS.manager}?text=${encodeURIComponent(text)}`;
    const tgA = (text, label) => `<a href="${tgLink(text)}" target="_blank" rel="noopener" data-track="chat_to_tg">${label}</a>`;
    let opened = false;
    const say = (html, who = 'bot') => {
      const el = document.createElement('div'); el.className = `msg msg-${who}`; el.innerHTML = html; log.appendChild(el);
      log.scrollTop = log.scrollHeight; return el;
    };
    const bot = (html, extra) => {
      const t = say('…', 'bot'); t.classList.add('msg-typing');
      setTimeout(() => {
        t.remove(); say(html);
        if (extra) { const box = document.createElement('div'); box.style.display = 'contents'; box.innerHTML = extra; log.appendChild(box); $$('[data-add]', box).forEach(syncBtn); }
        log.scrollTop = log.scrollHeight;
      }, 380);
    };
    const showChips = () => { chips.innerHTML = QUICK.map((q) => `<button type="button" data-chip="${esc(q)}">${esc(q)}</button>`).join(''); };
    const open = () => {
      chatBox.hidden = false; chatFab.hidden = true; chatFab.setAttribute('aria-expanded', 'true');
      if (!opened) { opened = true; bot(T('Привет! Я помощник PS SHOP 👋\nНапишите название игры, и я покажу цену. Или выберите вопрос ниже.', 'Salom! Men PS SHOP yordamchisiman 👋\nO‘yin nomini yozing, narxini ko‘rsataman. Yoki quyidagi savollardan birini tanlang.')); showChips(); loadCatalog(); }
      track('chat_open');
      if (matchMedia('(min-width: 761px)').matches) setTimeout(() => input.focus(), 60);
    };
    const close = () => { chatBox.hidden = true; chatFab.hidden = false; chatFab.setAttribute('aria-expanded', 'false'); };
    chatFab.addEventListener('click', open);
    $('#chat-close').addEventListener('click', close);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !chatBox.hidden) close(); });
    const mini = (g) => {
      const o = g.o.reduce((b, x) => (x[1] <= b[1] ? x : b), g.o[0]);
      return `<div class="mini"><a href="${P}/game/${g.id}/"><img src="${B}/static/covers/sm/${g.id}.webp" alt="" width="46" height="61"></a>
        <div><b>${esc(g.t)}</b><span>${g.o.map((x) => `${esc(x[0])}: ${money(x[1])} ${CUR}`).join(' · ')}</span></div>
        <button class="btn btn-main" data-auto data-add="${g.id}" data-opt="${esc(o[0])}" data-label="${T('В корзину', 'Savatga')}">${T('В корзину', 'Savatga')}</button></div>`;
    };
    const answer = async (raw) => {
      const q = norm(raw); const words = q.split(' ');
      const has = (...w) => w.some((x) => (x.length <= 3 ? words.includes(x) : q.includes(x)));
      track('chat_question', { q: raw.slice(0, 80) });
      if (has('менеджер', 'оператор', 'связат', 'позвон', 'живой', 'написать', 'наиль', 'menejer', 'yozish', 'nail', 'boglan', 'aloqa')) {
        return bot(T(`Конечно! Наиль на связи 24/7: ${tgA('Здравствуйте! Пишу с сайта PS SHOP.', 'написать в Telegram')}`, `Albatta! Nail 24/7 aloqada: ${tgA('Assalomu alaykum! PS SHOP saytidan yozyapman.', 'Telegramga yozish')}`));
      }
      if (has('установ', 'скача', 'загруз', 'как играть', 'аккаунт', 'войти', 'ornat', 'yukla', 'akkaunt', 'kirish')) {
        return bot(T(`Всё просто: после оплаты мы присылаем логин и пароль, вы добавляете нового пользователя на PlayStation, заходите в Библиотеку и устанавливаете игру. Пришлём подробную инструкцию и поможем на каждом шаге.\n<a href="${P}/install/">Как происходит установка</a>`, `Hammasi oddiy: to‘lovdan keyin login va parol yuboramiz, siz PlayStation ga yangi foydalanuvchi qo‘shasiz, Kutubxonaga kirib o‘yinni o‘rnatasiz. Batafsil yo‘riqnoma yuboramiz va har bir qadamda yordam beramiz.\n<a href="${P}/install/">O‘rnatish qanday bo‘ladi</a>`));
      }
      if (has('как купить', 'как заказ', 'как оформ', 'купить', 'заказ', 'оформ', 'sotib', 'buyurtma', 'qanday olaman', 'xarid')) {
        return bot(T('1. Добавьте игру в корзину и выберите PS4 или PS5.\n2. Нажмите «Оформить заказ» и оставьте имя и телефон (Telegram по желанию).\n3. Вы перейдёте к нам в Telegram с готовым текстом заказа, а мы подключим игру дистанционно.', '1. O‘yinni savatga qo‘shing va PS4 yoki PS5 ni tanlang.\n2. «Buyurtma berish» ni bosing, ism va telefoningizni qoldiring (Telegram ixtiyoriy).\n3. Tayyor buyurtma matni bilan Telegramda bizga o‘tasiz, biz o‘yinni masofadan ulab beramiz.'));
      }
      if (has('гарант', 'обман', 'безопас', 'надеж', 'вернут', 'возврат', 'отзыв', 'kafolat', 'aldash', 'xavfsiz', 'ishonch', 'qaytar', 'fikr')) {
        return bot(T(`Даём гарантию работоспособности, замены или возврата и безопасности аккаунта. Работаем более 3 лет, на связи 24/7 и после покупки.\n<a href="${P}/reviews/">Отзывы клиентов</a>`, `Ishlashi, almashtirish yoki pulni qaytarish va akkaunt xavfsizligiga kafolat beramiz. 3 yildan ortiq ishlayapmiz, xariddan keyin ham 24/7 aloqadamiz.\n<a href="${P}/reviews/">Mijozlar fikrlari</a>`));
      }
      if (has('оплат', 'карт', 'click', 'payme', 'uzcard', 'humo', 'перевод', 'налич', 'предоплат', 'tolov', 'tola', 'karta', 'naqd', 'pul')) {
        return bot(T(`Оплату обсудим в Telegram при оформлении заказа: ${tgA('Здравствуйте! Подскажите, как оплатить заказ?', 'спросить про оплату')}`, `To‘lovni buyurtma paytida Telegramda kelishamiz: ${tgA('Assalomu alaykum! Buyurtmani qanday to‘lasam bo‘ladi?', 'to‘lov haqida so‘rash')}`));
      }
      if (has('аренд', 'прокат', 'напрокат', 'арендовать', 'ijara', 'ijaraga', 'prokat')) {
        if (PS.rent === false) return bot(T(`В аренду сейчас нет к сожалению.\n<a href="${P}/catalog/">Каталог игр</a>`, `Afsuski, hozircha ijaraga yo‘q.\n<a href="${P}/catalog/">O‘yinlar katalogi</a>`));
        return bot(T(`Аренда PS5 в Ташкенте: от 200 000 ${CUR} в сутки при аренде на 7 дней, сутки — 300 000 ${CUR}. Привезём, установим и настроим.\n<a href="${P}/rent/">Все цены на аренду</a> · ${tgA('Здравствуйте! Хочу арендовать PS5.', 'забронировать')}`, `Toshkentda PS5 ijarasi: 7 kunlik ijarada sutkasiga 200 000 ${CUR} dan, 1 sutka — 300 000 ${CUR}. Olib kelamiz, o‘rnatib, sozlab beramiz.\n<a href="${P}/rent/">Ijaraning barcha narxlari</a> · ${tgA('Assalomu alaykum! PS5 ijaraga olmoqchiman.', 'band qilish')}`));
      }
      if (has('ps plus', 'psplus', 'пс плюс', 'плюс', 'подписк', 'ea play', 'еа плей', 'essential', 'extra', 'deluxe', 'premium', 'obuna', 'plus')) {
        return bot(T(`PS Plus на 12 месяцев: Essential — 629 000, Extra — 979 000, Deluxe (Premium) — 1 268 000 ${CUR}. Есть варианты на 1 и 3 месяца и EA Play.\n<a href="${P}/subscriptions/">Выбрать подписку</a>`, `12 oylik PS Plus: Essential — 629 000, Extra — 979 000, Deluxe (Premium) — 1 268 000 ${CUR}. 1 va 3 oylik variantlar hamda EA Play ham bor.\n<a href="${P}/subscriptions/">Obunani tanlash</a>`));
      }
      if (has('чистк', 'почист', 'аксессуар', 'джойстик', 'геймпад', 'гарнитур', 'tozala', 'aksessuar', 'joystik', 'geympad')) {
        return bot(T(`Чистку консоли и аксессуары подберём индивидуально: ${tgA('Здравствуйте! Интересует чистка консоли или аксессуары.', 'узнать цену в Telegram')}`, `Konsolni tozalash va aksessuarlarni alohida kelishamiz: ${tgA('Assalomu alaykum! Konsolni tozalash yoki aksessuarlar qiziqtiradi.', 'narxini Telegramda bilish')}`));
      }
      if (has('привет', 'здравств', 'салам', 'добрый', 'hello', 'assalom', 'salom') && words.length <= 3) {
        return bot(T('Привет! Какую игру ищете? Напишите название, например «FC 26» или «человек паук».', 'Salom! Qaysi o‘yinni qidiryapsiz? Nomini yozing, masalan «FC 26» yoki «spider man».'));
      }
      await loadCatalog();
      const STOP = new Set(['сколько', 'стоит', 'стоят', 'цена', 'цену', 'есть', 'ли', 'у', 'вас', 'игра', 'игру', 'игры', 'хочу', 'на', 'для', 'ps5', 'ps4', 'пс5', 'пс4', 'а', 'и', 'в', 'подскажите', 'пожалуйста', 'какая', 'наличии', 'нужна', 'нужен', 'qancha', 'turadi', 'narxi', 'narx', 'bormi', 'bor', 'uchun', 'oyin', 'kerak', 'iltimos', 'necha']);
      const w = words.filter((x) => x && !STOP.has(x));
      if (w.length) {
        const list = searchList(CATALOG.filter((g) => !g.k), w.join(' '));
        if (list.length) {
          const top = list.slice(0, 4);
          return bot(top.length === 1 ? T('Нашёл:', 'Topdim:') : T(`Вот что нашлось (${list.length}):`, `Mana nimalar topildi (${list.length}):`),
            top.map(mini).join('') + (list.length > 4 ? `<a class="btn btn-sm" href="${P}/catalog/?q=${encodeURIComponent(w.join(' '))}" style="align-self:flex-start">${T('Показать все', 'Hammasini ko‘rsatish')}</a>` : ''));
        }
      }
      track('chat_not_found', { q: raw.slice(0, 80) });
      return bot(T(`Не нашёл такой игры на сайте, но Наиль найдёт её за 10 минут: ${tgA(`Здравствуйте! Ищу игру: ${raw}`, 'написать в Telegram')}`, `Saytda bunday o‘yinni topmadim, lekin Nail uni 10 daqiqada topadi: ${tgA(`Assalomu alaykum! O‘yin qidiryapman: ${raw}`, 'Telegramga yozish')}`));
    };
    const ask = (text) => { text = text.trim(); if (!text) return; say(esc(text), 'me'); answer(text); };
    chips.addEventListener('click', (e) => { const b = e.target.closest('[data-chip]'); if (b) ask(b.dataset.chip); });
    $('#chat-form').addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); input.value = ''; });
  }

  /* ---------- язык ---------- */
  const langBtn = $('#lang-btn');
  langBtn?.addEventListener('click', () => { store.set('ps.lang2', UZ ? 'ru' : 'uz'); track('lang_switch', { to: UZ ? 'ru' : 'uz' }); });

  /* ---------- Telegram: сайт как мини-приложение (только если открыт из Telegram) ---------- */
  function tgUser() { // имя и @username из подписанных данных Telegram (для подстановки в форму; доверять им нельзя, проверяет воркер)
    try {
      const u = JSON.parse(new URLSearchParams(TGD).get('user') || '{}');
      return { name: [u.first_name, u.last_name].filter(Boolean).join(' ').slice(0, 60), contact: u.username ? `@${u.username}` : '' };
    } catch { return { name: '', contact: '' }; }
  }
  function tgNav() { // системная «Назад»: закрывает корзину, а на внутренних страницах ведёт назад
    const BB = window.Telegram?.WebApp?.BackButton; if (!BB) return;
    const home = /^\/(ru\/?)?(catalog\/?)?$/.test(location.pathname); // каталог = вход из бота: стрелка закрывает приложение, а не уводит на главную
    (drawer?.classList.contains('is-open') || !home) ? BB.show() : BB.hide();
  }
  function tgInit() {
    const W = window.Telegram?.WebApp; if (!W || W.__ps) return; W.__ps = 1;
    try { W.ready(); W.expand(); W.setHeaderColor?.('#07061a'); W.setBackgroundColor?.('#07061a'); W.disableVerticalSwipes?.(); } catch { /* старый Telegram */ }
    try {
      W.BackButton.onClick(() => {
        if (drawer?.classList.contains('is-open')) closeCart();
        else if (history.length > 1) history.back();
        else location.href = `${P}/`;
      });
    } catch { /* */ }
    tgNav(); addEventListener('pageshow', tgNav);
  }
  if (TGD) { if (window.Telegram?.WebApp) tgInit(); else document.addEventListener('ps-tg', tgInit, { once: true }); }

  /* ---------- посещения -> CRM-таблица ---------- */
  // Один визит = одна строка в таблице «Посетители»: случайный номер посетителя, откуда пришёл, путь по страницам,
  // поиски, вопросы в чат, корзина, заказ. Имени и телефона здесь нет; если посетитель оставил заявку, сервер по этому
  // номеру добавляет просмотренные игры и поиски в его строку в листе «Клиенты» (об этом написано у кнопки заказа).
  const visit = (() => {
    const bot = navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(navigator.userAgent);
    if (bot || !PS.api) return { mark() {} };
    const rnd = () => Math.random().toString(36).slice(2, 10);
    const now = Date.now();
    let vid = store.get('ps.vid', null);
    if (!vid) { vid = rnd(); store.set('ps.vid', vid); }
    let s = store.get('ps.sess', null);
    if (!s || !s.ev || now - s.last > 30 * 60 * 1000) { // новый визит, если не заходил 30 минут
      const n = (store.get('ps.vnum', 0) || 0) + 1; store.set('ps.vnum', n);
      const q = new URLSearchParams(location.search);
      let ref = ''; try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch { /* */ }
      if (ref === location.hostname) ref = '';
      s = { id: rnd(), start: now, n, isNew: n === 1, land: location.pathname, ref, utm: q.get('utm_source') || '', camp: q.get('utm_campaign') || '',
            pages: 0, games: [], adds: 0, order: false, total: 0, ev: [] };
    }
    const save = () => store.set('ps.sess', s);
    const NAMES = { home: 'Главная', catalog: 'Каталог', subs: 'Подписки', rent: 'Аренда PS5', install: 'Установка', reviews: 'Отзывы', about: 'О нас', promos: 'Акции' };
    const pg = document.body.dataset.page || '';
    const h1 = $('h1')?.textContent.trim() || '';
    const title = pg === 'game' ? h1 : (NAMES[pg] || h1 || location.pathname);
    const sec = () => Math.round((Date.now() - s.start) / 1000);
    const log = (k, v) => {
      const last = s.ev[s.ev.length - 1];
      // поиск по буквам («ф», «фи», «фифа») записываем одним словом
      if (k === 'search' && last && last.k === 'search' && (v.startsWith(last.v) || last.v.startsWith(v))) { last.v = v; return; }
      if (s.ev.length < 120) s.ev.push({ t: sec(), k, v: String(v ?? '').slice(0, 80) });
      save();
    };
    const gameTitle = (id) => {
      const el = document.querySelector(`[data-add="${CSS.escape(id)}"],[data-order="${CSS.escape(id)}"]`);
      const t = el?.closest('.card')?.querySelector('.card-title')?.textContent || (pg === 'game' ? h1 : '');
      return (t || id).trim();
    };
    vlog = (name, p = {}) => {
      const map = {
        add_to_cart: () => log('add', gameTitle(p.game) + (p.option ? ` (${p.option})` : '')),
        remove: () => log('rm', gameTitle(p.game)),
        cart_open: () => log('cart'), form_start: () => log('form'), order_submit: () => log('order', p.total),
        tg_click: () => log('tg', p.href), tg_redirect: () => log('tg', 'менеджер после заказа'),
        search: () => log('search', p.q), not_found: () => log('notfound', p.q),
        chat_open: () => log('chat_open'), chat_question: () => log('chat', p.q),
        lang_switch: () => log('lang', p.to), gamepad_toss: () => log('pad'),
        filter: () => log('filter', p.f), sort: () => log('sort', p.s), gameplay: () => log('video'),
      };
      map[name]?.();
    };
    s.pages += 1; s.last = now;
    if (pg === 'game' && h1 && !s.games.includes(h1)) s.games.push(h1);
    log('page', title);
    const pageEv = s.ev[s.ev.length - 1];
    let depth = 0;
    addEventListener('scroll', () => {
      const h = document.documentElement.scrollHeight - innerHeight;
      const d = h > 0 ? Math.min(100, Math.round(scrollY / h * 100)) : 100;
      if (d > depth) { depth = d; pageEv.d = d; }
    }, { passive: true });
    save();
    let sent = '';
    const send = () => {
      s.last = Date.now(); save();
      const ua = navigator.userAgent;
      const body = JSON.stringify({ sid: s.id, vid, n: s.n, isNew: s.isNew, start: s.start, dur: sec(),
        land: s.land, ref: s.ref, utm: s.utm, camp: s.camp, pages: s.pages, games: s.games.slice(0, 15), adds: s.adds,
        order: s.order, total: s.total, lang: UZ ? 'uz' : 'ru', mobile: matchMedia('(pointer:coarse)').matches,
        os: (/iPhone|iPad/.test(ua) && 'iOS') || (/Android/.test(ua) && 'Android') || (/Windows/.test(ua) && 'Windows') || (/Mac/.test(ua) && 'Mac') || 'другое',
        tg: /Telegram/i.test(ua) || typeof window.TelegramWebview !== 'undefined', ig: /Instagram/i.test(ua),
        scr: `${screen.width}x${screen.height}`, ev: s.ev });
      if (body === sent || store.get('ps.cookie', '') === 'min') return; sent = body;
      try { navigator.sendBeacon(`${PS.api}/visit`, new Blob([body], { type: 'text/plain' })); } catch { /* */ }
    };
    addEventListener('pagehide', send);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
    return { mark(k, v) { if (k === 'add') s.adds += 1; if (k === 'order') { s.order = true; s.total = v || 0; } save(); if (k === 'order') setTimeout(send, 50); } };
  })();

  /* старт */
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  if (cart.length || chosen()) loadCatalog().then(save); else save();
  $$('[data-add]').forEach(syncBtn);
  footCon(); pickOnPage();
  if (needAsk()) { // мягко: ждём, пока страница загрузится, и ещё чуть-чуть
    const ask = () => { if (!known()) askCon(); };
    const later = () => setTimeout(ask, 600);
    Promise.race([tgAuto, new Promise((r) => setTimeout(r, tgAuto ? 3000 : 0))]).then(() => {
      if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });
      setTimeout(ask, 2000); // медленная загрузка: не ждём все картинки
    });
  }
  reveal();

  /* ---------- живые мелочи: наклон карточек, полёт в корзину ---------- */
  if (MOTION) {
    if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
      let cur = null; let raf = 0; let ev = null;
      const drop = () => { if (cur) { cur.classList.remove('is-tilt'); cur = null; } };
      document.addEventListener('pointermove', (e) => {
        ev = e;
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const media = ev.target.closest && ev.target.closest('.card-media');
          const box = media && media.querySelector('.card-img');
          if (box !== cur) drop();
          if (!box) return;
          cur = box;
          const r = media.getBoundingClientRect();
          const x = (ev.clientX - r.left) / r.width; const y = (ev.clientY - r.top) / r.height;
          box.style.setProperty('--rx', `${(0.5 - y) * 12}deg`);
          box.style.setProperty('--ry', `${(x - 0.5) * 14}deg`);
          box.style.setProperty('--gx', `${x * 100}%`);
          box.style.setProperty('--gy', `${y * 100}%`);
          box.classList.add('is-tilt');
        });
      }, { passive: true });
      document.documentElement.addEventListener('pointerleave', drop);
    }
    const SIGNS = [['△', '#4fe3b0'], ['○', '#ff6b7d'], ['✕', '#7cb0ff'], ['□', '#ff93d6']];
    const burst = (x, y) => {
      for (let i = 0; i < 8; i++) {
        const [ch, color] = SIGNS[i % 4];
        const s = document.createElement('span');
        s.className = 'fx'; s.textContent = ch; s.style.color = color; s.setAttribute('aria-hidden', 'true');
        document.body.appendChild(s);
        const a = (i / 8) * Math.PI * 2; const d = 38 + Math.random() * 26;
        s.animate([
          { transform: `translate(${x - 7}px, ${y - 9}px) scale(.4)`, opacity: 1 },
          { transform: `translate(${x - 7 + Math.cos(a) * d}px, ${y - 9 + Math.sin(a) * d}px) scale(1.1) rotate(${i % 2 ? 160 : -160}deg)`, opacity: 0 },
        ], { duration: 650, easing: 'cubic-bezier(.2,.7,.3,1)' }).onfinish = () => s.remove();
      }
    };
    const fly = (img) => {
      const cart = $('#cart-open');
      if (!img || !cart) return;
      const a = img.getBoundingClientRect(); const b = cart.getBoundingClientRect();
      if (!a.width || !b.width) return;
      const c = document.createElement('img');
      c.src = img.currentSrc || img.src; c.alt = ''; c.className = 'fx';
      c.style.width = `${a.width}px`; c.style.height = `${a.height}px`;
      document.body.appendChild(c);
      const dx = b.left + b.width / 2 - a.width / 2; const dy = b.top + b.height / 2 - a.height / 2;
      c.animate([
        { transform: `translate(${a.left}px, ${a.top}px) scale(1)`, opacity: 0.95 },
        { transform: `translate(${(a.left + dx) / 2}px, ${Math.min(a.top, dy) - 60}px) scale(.55) rotate(-10deg)`, opacity: 0.95, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(.08) rotate(14deg)`, opacity: 0.3 },
      ], { duration: 750, easing: 'cubic-bezier(.45,.05,.35,1)' }).onfinish = () => c.remove();
    };
    // до обработчика корзины: видно, добавляют игру или она уже там
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-add]');
      if (!b || b.classList.contains('is-in')) return;
      const r = b.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2);
      const card = b.closest('.card');
      if (card) fly(card.querySelector('.card-img img'));
    }, true);
  }
})();
