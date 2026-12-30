// PS SHOP — база клиентов. Второй файл того же проекта Apps Script («Clients.gs»).
// Строку клиента каждый раз собираем заново из листов «Заявки» и «Посетители», поэтому дублей нет и ничего не теряется.
// Подключение: в doPost после проверки ключа одна строка:  if (d.op) return clientsOp_(d);
// Листы: «Клиенты» (PS SHOP) и «Клиенты Prime» — не смешиваются. Один клиент = один телефон.

const CL_SHEET = { ps: 'Клиенты', prime: 'Клиенты Prime' };
const CL_HEAD = {
  ps: ['Дата регистрации', 'Имя', 'Телефон', 'Telegram', 'PlayStation', 'Язык', 'Заявок', 'Куплено заявок', 'Сумма покупок, uzs', 'Что заказывал', 'Смотрел игры', 'Искал', 'Клал в корзину и не купил', 'Последний визит', 'Источник', 'Номера посетителя'],
  prime: ['Дата регистрации', 'Имя', 'Телефон', 'Telegram', 'Язык', 'Заявок', 'Куплено заявок', 'Сумма покупок, $', 'Что заказывал', 'Смотрел', 'Искал', 'Клал в корзину и не купил', 'Последний визит', 'Источник', 'Номера посетителя'],
};
const CL_MAX = 60; // столько последних позиций держим в ячейке

function clientsOp_(d) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const book = SpreadsheetApp.openById(SHEET_ID);
    if (d.op === 'client') clientBuild_(book, clData_(book), d.list === 'prime' ? 'prime' : 'ps', d);
    else if (d.op === 'backfill') clientBackfill_(book);
    else if (d.op === 'read') return ContentService.createTextOutput(JSON.stringify(clientRead_(book))).setMimeType(ContentService.MimeType.JSON);
    else return ContentService.createTextOutput('unknown op');
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput('ok');
}

// Телефон в одном виде: только цифры, узбекские номера с 998. Пусто = это не телефон (например @username).
function clPhone_(s) {
  s = String(s || '').trim();
  if (/[a-zA-Zа-яА-Я@]/.test(s)) return '';
  let d = s.replace(/\D/g, '');
  const plus = s.charAt(0) === '+';
  if (!plus && d.length === 10 && d.charAt(0) === '8') d = d.slice(1);
  if (!plus && d.length === 9) d = '998' + d;
  return d.length >= 10 && d.length <= 15 ? d : '';
}
function clShow_(d) {
  return d.indexOf('998') === 0 && d.length === 12 ? '+998 ' + d.slice(3, 5) + ' ' + d.slice(5, 8) + ' ' + d.slice(8, 10) + ' ' + d.slice(10) : '+' + d;
}
// Лист как список объектов «название колонки -> значение»
function clRows_(book, name) {
  const sh = book.getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const all = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  return all.slice(1).map(function (r, i) {
    const o = { _row: i + 2 };
    all[0].forEach(function (h, k) { if (h) o[h] = r[k]; });
    return o;
  });
}
function clData_(book) { return { orders: clRows_(book, 'Заявки'), visits: clRows_(book, 'Посетители') }; }
function clList_(text, sep) { return String(text || '').split(sep).map(function (x) { return x.trim(); }).filter(Boolean); }
function clUniq_(a) { const seen = {}; const out = []; a.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } }); return out.slice(-CL_MAX); }
function clItems_(o) { // «Название (вариант) — 100 000 uzs» -> «Название (вариант)»
  return clList_(o['Что заказали'], '\n').map(function (x) { return x.replace(/\s+—\s+[\d\s ]+uzs$/, ''); });
}
function clIsPrime_(o) { const i = clItems_(o); return i.length > 0 && i.every(function (x) { return x.indexOf('PRIME · ') === 0; }); }
function clName_(x) { return String(x).replace(/^PRIME · /, '').replace(/\s*\([^()]*(\([^()]*\))?[^()]*\)\s*$/, '').trim().toLowerCase(); }
function clTime_(v) { const t = v instanceof Date ? v.getTime() : Number(v); return t > 0 ? t : 0; }
function clCell_(x) { return typeof x === 'string' && /^[=+\-@]/.test(x) ? "'" + x : x; }

function clientBuild_(book, data, list, d) {
  const phone = clPhone_(d.phone);
  if (!phone) return;
  const prime = list === 'prime';
  const head = CL_HEAD[list];
  const rows = clRows_(book, CL_SHEET[list]);
  const old = rows.filter(function (r) { return clPhone_(r['Телефон']) === phone; })[0] || {};
  const orders = data.orders.filter(function (o) { return clPhone_(o['Контакт']) === phone && clIsPrime_(o) === prime; })
    .sort(function (a, b) { return clTime_(a['Дата']) - clTime_(b['Дата']); });
  if (!old._row && !orders.length && !d.name) return;
  const last = orders[orders.length - 1] || {};
  const lastWith = function (col) { for (let i = orders.length - 1; i >= 0; i--) if (orders[i][col]) return String(orders[i][col]); return ''; };
  const bought = orders.filter(function (o) { return /^Купил/.test(String(o['Статус'])); });
  const sum = bought.reduce(function (s, o) {
    if (!prime) return s + (Number(o['Оплачено, uzs']) || 0);
    const m = String(o['Комментарий'] || '').match(/Куплено за \$(\d+)/);
    return s + (m ? Number(m[1]) : 0);
  }, 0);
  const vids = clUniq_(clList_(old['Номера посетителя'], ';').concat(
    orders.map(function (o) { return String(o['Посетитель'] || '').trim(); }),
    [String(d.vid || '').trim()]).filter(Boolean));
  const visits = data.visits.filter(function (v) { return vids.indexOf(String(v['Посетитель'])) >= 0; })
    .sort(function (a, b) { return clTime_(a['Начало визита']) - clTime_(b['Начало визита']); });
  const from = function (col) { return visits.reduce(function (a, v) { return a.concat(clList_(v[col], ';')); }, []); };
  const merge = function (col, fresh) { return clUniq_(clList_(old[col], '; ').concat(fresh)); };
  const boughtNames = {};
  bought.forEach(function (o) { clItems_(o).forEach(function (x) { boughtNames[clName_(x)] = 1; }); });
  const viewedCol = prime ? 'Смотрел' : 'Смотрел игры';
  // Корзина сайта одна на визит: товары Prime (prime:…) идут только в базу Prime, игры и подписки только в PS SHOP.
  const cart = merge('Клал в корзину и не купил', from('Положил в корзину').map(function (x) { return x.replace(/^prime:/, 'PRIME · '); }))
    .map(function (x) { return x.replace(/^prime:/, 'PRIME · '); })
    .filter(function (x) { return (x.indexOf('PRIME · ') === 0) === prime && !boughtNames[clName_(x)]; });
  const what = clUniq_(orders.reduce(function (a, o) { return a.concat(clItems_(o)); }, []));
  const lastVisit = Math.max(clTime_(old['Последний визит']), visits.length ? clTime_(visits[visits.length - 1]['Начало визита']) : 0, clTime_(last['Дата']));
  const registered = clTime_(old['Дата регистрации']) || clTime_((orders[0] || {})['Дата']) || Date.now();
  const rec = {
    'Дата регистрации': new Date(registered),
    // soft = регистрация без заказа: чужой мог ввести номер клиента, поэтому уже сохранённое не переписываем
    'Имя': String(d.soft ? old['Имя'] || last['Имя'] || d.name || '' : d.name || last['Имя'] || old['Имя'] || ''),
    'Телефон': clShow_(phone),
    'Telegram': String(d.soft ? old['Telegram'] || lastWith('Telegram') || d.tg || '' : d.tg || lastWith('Telegram') || old['Telegram'] || ''),
    'PlayStation': String(d.soft ? old['PlayStation'] || lastWith('Консоль') || d.console || '' : d.console || lastWith('Консоль') || old['PlayStation'] || ''),
    'Язык': String(d.lang || last['Язык сайта'] || old['Язык'] || ''),
    'Заявок': Math.max(orders.length, Number(old['Заявок']) || 0),
    'Куплено заявок': bought.length,
    'Сумма покупок, uzs': sum,
    'Сумма покупок, $': sum,
    'Что заказывал': what.join('; '),
    'Искал': merge('Искал', from('Искал')).join('; '),
    'Клал в корзину и не купил': cart.join('; '),
    'Последний визит': lastVisit ? new Date(lastVisit) : '',
    'Источник': String(old['Источник'] || (visits[0] || {})['Источник'] || ''),
    'Номера посетителя': vids.join('; '),
  };
  rec[viewedCol] = merge(viewedCol, from('Смотрел игры')).join('; ');
  const values = head.map(function (h) { return clCell_(rec[h]); });
  const sh = book.getSheetByName(CL_SHEET[list]) || book.insertSheet(CL_SHEET[list]);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#ece8ff');
    sh.setFrozenRows(1);
  }
  if (old._row) sh.getRange(old._row, 1, 1, values.length).setValues([values]);
  else sh.appendRow(values);
}

// Один раз: перенести в базу все прежние заявки с телефоном. Повторный запуск ничего не дублирует.
function clientBackfill_(book) {
  const data = clData_(book);
  const seen = {};
  data.orders.forEach(function (o) {
    const phone = clPhone_(o['Контакт']);
    const list = clIsPrime_(o) ? 'prime' : 'ps';
    if (!phone || seen[list + phone]) return;
    seen[list + phone] = 1;
    clientBuild_(book, data, list, { phone: phone });
  });
}

// Для Экосистемы 3105: обе базы как есть (даты — по Ташкенту).
function clientRead_(book) {
  const out = {};
  Object.keys(CL_SHEET).forEach(function (list) {
    out[list] = clRows_(book, CL_SHEET[list]).map(function (r) {
      const o = {};
      CL_HEAD[list].forEach(function (h) {
        o[h] = r[h] instanceof Date ? Utilities.formatDate(r[h], 'Asia/Tashkent', 'yyyy-MM-dd HH:mm') : (r[h] === undefined ? '' : r[h]);
      });
      delete o['Номера посетителя'];
      return o;
    });
  });
  return { ok: true, lists: out, visits: clVisits_(book) };
}

// Посетители сайта для Экосистемы: цифры за сегодня, 7 и 30 дней и что смотрели и искали за 30 дней. Без номеров и имён.
function clVisits_(book) {
  const rows = clRows_(book, 'Посетители');
  const day = Utilities.formatDate(new Date(), 'Asia/Tashkent', 'yyyy-MM-dd');
  const start = new Date(day + 'T00:00:00+05:00').getTime();
  const out = {};
  [['today', 0], ['d7', 6], ['d30', 29]].forEach(function (p) {
    const xs = rows.filter(function (v) { return clTime_(v['Начало визита']) >= start - p[1] * 86400000; });
    const who = {};
    xs.forEach(function (v) { who[v['Посетитель']] = 1; });
    out[p[0]] = { visits: xs.length, people: Object.keys(who).length,
      cart: xs.filter(function (v) { return Number(v['Клал в корзину']) > 0; }).length,
      order: xs.filter(function (v) { return v['Заказ'] === 'да'; }).length };
  });
  const month = rows.filter(function (v) { return clTime_(v['Начало визита']) >= start - 29 * 86400000; });
  const top = function (col, sep) {
    const c = {};
    month.forEach(function (v) {
      const items = sep ? clList_(v[col], sep) : [String(v[col] || '').trim()];
      items.forEach(function (x) { if (x) c[x] = (c[x] || 0) + 1; });
    });
    return Object.keys(c).sort(function (a, b) { return c[b] - c[a]; }).slice(0, 10).map(function (k) { return [k, c[k]]; });
  };
  out.games = top('Смотрел игры', ';');
  out.search = top('Искал', ';');
  out.sources = top('Источник');
  return out;
}
