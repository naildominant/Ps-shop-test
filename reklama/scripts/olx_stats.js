#!/usr/bin/env node
// Проверка объявлений OLX для PS SHOP. Без зависимостей (нужен только Node 18+).
// Запуск: node reklama/scripts/olx_stats.js            (пишет файлы)
//         node reklama/scripts/olx_stats.js --dry      (только печатает, файлы не пишет)
//
// Что делает (только публичные страницы, как обычный посетитель; вход в кабинет и API OLX не используются):
//  1. Для каждого объявления из reklama/olx_ads.json открывает его страницу и определяет состояние:
//       ЖИВО            страница открылась, статус active; берём из страницы точную дату окончания (validToTime)
//       СНЯТО/ИСТЕКЛО   OLX отвечает 404 или 410 (удалено/истекло; причину публично не видно)
//       СБОЙ ПРОВЕРКИ   не удалось проверить (сеть, 403/429/5xx, защита от ботов, страница без данных).
//                       Это НЕ значит «снято». Защиту не обходим: при сбое ждём и пробуем ещё раз, потом пропускаем.
//  2. Просмотры: публичная страница их больше не показывает (проверено 07.12) -> пишем «нет данных», а не -1.
//     Если счётчик когда-нибудь вернётся на страницу, скрипт его подхватит.
//  3. Позиции в поиске по нашим запросам (только где стоят НАШИ объявления; чужие не разбираем).
//     Заодно находит наши новые объявления, которых нет в olx_ads.json, и добавляет их.
//  4. Пишет reklama/stats/olx_ДАТА.csv и _pos.csv, обновляет reklama/olx_ads.json и таблицу docs/state/reklama-ads.md,
//     печатает предупреждения: что истекает за 3 дня и что уже истекло.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const REG = path.join(ROOT, 'reklama', 'olx_ads.json');
const OUT = path.join(ROOT, 'reklama', 'stats');
const TEXTS = path.join(ROOT, 'reklama', 'texts', 'live');
const TABLE = path.join(ROOT, 'docs', 'state', 'reklama-ads.md');
const USER_ID = 93736162; // наш профиль OLX (публичный номер продавца)
const QUERIES = ['аренда ps5', 'аренда playstation', 'ps plus', 'gta 6 ps5', 'игры на ps5', "o'yinlar ps5", 'установка игр ps4 ps5'];
const WARN_DAYS = 3;
const DRY = process.argv.includes('--dry');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tz = d => new Date(d.getTime() + 5 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10); // дата по Ташкенту

async function get(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(45000) });
      const text = await r.text();
      if (r.status === 404 || r.status === 410) return { status: r.status, text };
      if (r.status === 200 && /__PRERENDERED_STATE__/.test(text)) return { status: 200, text };
      last = { status: r.status, text, fail: r.status === 200 ? 'страница без данных (возможна защита от ботов)' : 'ответ ' + r.status };
    } catch (e) { last = { status: 0, text: '', fail: 'нет связи: ' + (e.cause?.code || e.name) }; }
    await sleep(5000 * (i + 1)); // ждём и пробуем снова; защиту не обходим
  }
  return last;
}

function state(text) {
  const m = text.match(/__PRERENDERED_STATE__\s*=\s*"((?:[^"\\]|\\.)*)"/);
  if (!m) return null;
  try { return JSON.parse(JSON.parse('"' + m[1] + '"')); } catch { return null; }
}

function promoText(a) {
  const p = a.promotion || {}; const t = [];
  if (p.top_ad) t.push('ТОП'); if (p.highlighted) t.push('выделено'); if (p.urgent) t.push('срочно');
  return t.length ? 'да: ' + t.join(', ') : 'нет';
}

(async () => {
  const reg = JSON.parse(fs.readFileSync(REG, 'utf8'));
  const byCode = Object.fromEntries(reg.map(e => [e.code, e]));
  let failsInRow = 0;

  for (const e of reg) {
    const r = await get(e.url);
    const now = new Date();
    e.checkedAt = tz(now);
    if (r.status === 404 || r.status === 410) {
      e.state = 'СНЯТО/ИСТЕКЛО'; e.http = r.status; failsInRow = 0;
    } else if (r.status === 200) {
      const a = state(r.text)?.ad?.ad;
      if (!a) { e.state = 'СБОЙ ПРОВЕРКИ'; e.http = 200; e.note = 'страница без данных объявления'; failsInRow++; }
      else {
        failsInRow = 0; e.http = 200;
        e.title = a.title; e.created = a.createdTime; e.lastRefresh = a.lastRefreshTime; e.validTo = a.validToTime;
        e.rawStatus = a.status; e.promo = promoText(a);
        e.lastRefreshKnown = (a.lastRefreshTime || '').slice(0, 10) || e.lastRefreshKnown;
        e.state = a.status === 'active' && a.isActive ? 'ЖИВО' : 'СНЯТО/ИСТЕКЛО';
        if (e.state !== 'ЖИВО') e.note = 'статус страницы: ' + a.status;
        else delete e.note;
        if (!DRY) { // копия текста живого объявления: чтобы после истечения текст не пропал (у снятых страница недоступна)
          fs.mkdirSync(TEXTS, { recursive: true });
          const body = String(a.description || '').replace(/<br ?\/?>/g, '\n').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
          fs.writeFileSync(path.join(TEXTS, e.code + '.txt'), `Название: ${a.title}\nЦена в поле: ${a.price?.displayValue || 'нет поля цены'}\nФото: ${(a.photos || []).length}\nСнято с OLX: ${today}\n\n${body}\n`);
        }
        const v = r.text.match(/Просмотров: ?(\d+)/); // на странице есть только шаблон «{count}»; число появится — подхватим
        if (v) e.views = +v[1]; else delete e.views;
      }
    } else { e.state = 'СБОЙ ПРОВЕРКИ'; e.http = r.status; e.note = r.fail; failsInRow++; }
    console.log(`${e.code} ${e.state}${e.validTo ? ' до ' + e.validTo.slice(0, 16) : ''}`);
    if (failsInRow >= 3) { console.log('Три сбоя подряд — останавливаюсь, защиту не обхожу. Остальные объявления не проверены.'); break; }
    await sleep(1500);
  }

  // Позиции в поиске + поиск наших новых объявлений
  const pos = [];
  for (const q of QUERIES) {
    const url = 'https://www.olx.uz/list/q-' + encodeURIComponent(q.replace(/ /g, '-')).replace(/'/g, '%27') + '/';
    const r = await get(url);
    const list = r.status === 200 ? state(r.text)?.listing?.listing : null;
    if (!list) { pos.push([q, '', '', '', '', 'сбой']); await sleep(1500); continue; }
    const ads = list.ads || [];
    const mine = ads.map((x, i) => ({ x, i: i + 1 })).filter(o => o.x.user?.id === USER_ID);
    for (const { x } of mine) {
      const code = (x.url.match(/-(ID\w+)\.html/) || [])[1];
      if (code && !byCode[code]) {
        const n = { code, olxId: String(x.id), url: x.url.split('?')[0], title: x.title, firstSeen: today, lang: /[а-яА-Я]/.test(x.title) ? 'ru' : 'uz', note: 'найдено в поиске' };
        reg.push(n); byCode[code] = n; console.log('Новое наше объявление в поиске: ' + code + ' ' + x.title);
      }
    }
    pos.push([q, list.totalElements, ads.length, mine[0] ? mine[0].i : '', mine.length, '']);
    await sleep(1500);
  }

  const warn = [];
  for (const e of reg) {
    if (e.state === 'ЖИВО' && e.validTo) { const left = (new Date(e.validTo) - Date.now()) / 86400e3; if (left <= WARN_DAYS) warn.push(e); }
  }
  if (!DRY) {
    fs.mkdirSync(OUT, { recursive: true });
    const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
    fs.writeFileSync(path.join(OUT, `olx_${today}.csv`),
      'code,state,views,valid_to,valid_to_kind,last_refresh,promo,title,url\n' + reg.map(e => [e.code, q(e.state), e.views ?? 'нет данных', e.validTo ? e.validTo.slice(0, 16) : '', e.validTo ? 'факт' : '', e.lastRefresh ? e.lastRefresh.slice(0, 16) : '', q(e.promo || ''), q(e.title), e.url].join(',')).join('\n') + '\n');
    fs.writeFileSync(path.join(OUT, `olx_${today}_pos.csv`),
      'query,total,cards_p1,best_pos,our_slots_p1,note\n' + pos.map(r => [q(r[0]), ...r.slice(1)].join(',')).join('\n') + '\n');
    fs.writeFileSync(REG, JSON.stringify(reg, null, 1) + '\n');
    fs.writeFileSync(TABLE, renderTable(reg));
  }

  const c = s => reg.filter(e => e.state === s).length;
  console.log(`\nИтог ${today}: всего ${reg.length}; ЖИВО ${c('ЖИВО')}; СНЯТО/ИСТЕКЛО ${c('СНЯТО/ИСТЕКЛО')}; СБОЙ ПРОВЕРКИ ${c('СБОЙ ПРОВЕРКИ')}; не проверено ${reg.filter(e => !e.state).length}`);
  console.log('Просмотры: нет данных (публичная страница счётчик не показывает).');
  pos.forEach(r => console.log(`${r[0]}: лучшая позиция ${r[3] || '-'} из ${r[2] || '?'} (всего ${r[1] || '?'})${r[5] ? ' [' + r[5] + ']' : ''}`));
  if (warn.length) {
    console.log(`\nПРЕДУПРЕЖДЕНИЕ: истекают в ближайшие ${WARN_DAYS} дня (дата точная, с страницы OLX):`);
    warn.forEach(e => console.log(` - ${e.title} — до ${tz(new Date(e.validTo))}${e.promo && e.promo !== 'нет' ? ' (платное продвижение: ' + e.promo + ')' : ''} ${e.url}`));
  } else console.log(`\nВ ближайшие ${WARN_DAYS} дня ничего не истекает.`);
})();

// ---- таблица ----
function expiryOf(e) {
  if (e.validTo) return { d: e.validTo.slice(0, 10), kind: 'факт' };
  if (e.lastRefreshKnown) { const t = new Date(e.lastRefreshKnown + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + 30); return { d: t.toISOString().slice(0, 10), kind: 'расчёт: дата обновления + 30 дней' }; }
  return { d: '?', kind: 'неизвестно' };
}
function renderTable(reg) {
  const rows = reg.slice().sort((a, b) => ({ 'ЖИВО': 0, 'СБОЙ ПРОВЕРКИ': 1, 'СНЯТО/ИСТЕКЛО': 2 }[a.state] ?? 3) - ({ 'ЖИВО': 0, 'СБОЙ ПРОВЕРКИ': 1, 'СНЯТО/ИСТЕКЛО': 2 }[b.state] ?? 3) || (expiryOf(a).d > expiryOf(b).d ? 1 : -1));
  const alive = rows.filter(e => e.state === 'ЖИВО');
  const soon = alive.filter(e => e.validTo && (new Date(e.validTo) - Date.now()) / 86400e3 <= WARN_DAYS);
  const L = [];
  L.push('# OLX: таблица наших объявлений', '');
  L.push(`Обновлено скриптом \`reklama/scripts/olx_stats.js\`: ${tz(new Date())} (Ташкент). Не править руками, файл перезаписывается.`);
  L.push('Источник данных — публичные страницы OLX. Просмотры: нет данных (OLX не показывает счётчик посетителям; проверено 07.12). «Когда истекает»: «факт» — взято со страницы OLX; «расчёт» — дата последнего обновления + 30 дней, это догадка.', '');
  L.push(`Живо: ${alive.length}; снято/истекло: ${rows.filter(e => e.state === 'СНЯТО/ИСТЕКЛО').length}; сбой проверки: ${rows.filter(e => e.state === 'СБОЙ ПРОВЕРКИ').length}; не проверено: ${rows.filter(e => !e.state).length}.`, '');
  if (soon.length) { L.push(`## ПРЕДУПРЕЖДЕНИЕ: истекает за ${WARN_DAYS} дня или раньше`); soon.forEach(e => L.push(`- ${e.title} — до ${tz(new Date(e.validTo))} (факт) ${e.url}`)); L.push(''); }
  L.push('| Название | Язык | Опубликовано / обновлено | Истекает | Статус | Платное продвижение | Ссылка |', '|---|---|---|---|---|---|---|');
  for (const e of rows) {
    const x = expiryOf(e);
    const pub = (e.created ? e.created.slice(0, 10) : '?') + ' / ' + (e.lastRefreshKnown || '?');
    const st = e.state === 'СНЯТО/ИСТЕКЛО' ? `снято/истекло (${e.http || '?'}, причина не видна)` : e.state === 'ЖИВО' ? 'живо' : e.state === 'СБОЙ ПРОВЕРКИ' ? 'сбой проверки: ' + (e.note || '') : 'не проверено';
    L.push(`| ${String(e.title).replace(/\|/g, '/')} | ${e.lang} | ${pub} | ${x.d} (${x.kind}) | ${st} | ${e.state === 'ЖИВО' ? (e.promo || 'нет') : 'нет данных'} | ${e.url} |`);
  }
  L.push('', 'Дата создания (первая) видна только у живых объявлений; у снятых известна лишь дата последнего обновления из прошлых замеров.');
  return L.join('\n') + '\n';
}
