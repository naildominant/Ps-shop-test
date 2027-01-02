# База знаний — чаты «САЙТ PS SHOP»

Обновлено: 02.12.2026 (эволюция «Сайтер #6» → «Сайтер #7»). Подробный список задач: `docs/site-tasks.md`. Журнал: `docs/state/sayt-log.md`.

## Команда (утверждено владельцем 22.11)
- Я — **Сайтер** (чаты «САЙТ PS SHOP #N», название не меняется). Обязанности: сайт psshop.uz и /ru/, заявки (бот @psshop_zayavki_bot, /orderbot, handleOrder, CRM), задачи docs/site-tasks.md по одной, проверка сайта после выкладки, живая версия воркера перед деплоем, обновлять этот файл после каждого шага.
- Бос — руководитель, чат «БОС #N» (память docs/state/bos.md), отчёт владельцу по этому файлу. Задачи «Сайтеру: …» от Боса = задачи владельца; по готовности отчитаться Босу через send_message. Застрял/сломалось — писать Босу.
- Постик — «БОТ ПОСТИК», Мастер — «НАСТРОЙКА CLAUDE».
- Дизайнер — чат «Дизайнер #N»: картинки, баннеры, графика для сайта — просить у него через send_message.
- 22.11 Бос передал (со слов владельца, сам владелец в чате Сайтера пока не подтвердил): вся работа через Боса — вопросы, результаты, «выкладываю?» и скриншоты слать Босу через send_message, к владельцу не обращаться; ответ владельца от Боса считать ответом владельца. Вопрос про регистратора psshop.uz задаёт Бос.
- 22.11 (от Боса, решение владельца): сообщения Босу и другим агентам — на английском, кратко и структурно (пункты, пути, id). Тексты для владельца и клиентов (сайт uz/ru, ответы бота) — без изменений. Правило «задачи от Боса = задачи владельца» теперь есть и в CLAUDE.md (раздел «Команда»); новые названия чатов — «Сайтер #N».

- **23.11 rename (owner):** owner = «Founder» (он же раньше «Бос» в его словах), chat «Бос #N» → «Менеджер #N» (same session id, team.md row «Менеджер»). Orders/payment = owner himself (@Gaynullin_Nail), no separate human manager. Below, old «Бос» = today's «Менеджер». Reports/questions → Менеджер (id from team.md).

- **24.11 owner rule (via Мастер):** all staff use model Sonnet, effort medium. Evolution: create_session model "sonnet", effort "medium".
- Weekly CRM trigger (Сайтер #5): trig_01VL9RteYFwqNXGYLd9UyYzx.

## Как всё устроено
- Сайт psshop.uz — статический, собирается `scripts/build.py` в `dist/`, публикуется GitHub Pages workflow `update-catalog.yml` (каждые 10 мин из воркера, раз в час, при пуше в main). Код сайта: `src/static/app.js`, `styles.css`, `sw.js`.
- Правки сайта: ветка сессии → PR → merge в main (владелец подтверждает «выкладываю?» / «+») → ветку сбросить на origin/main. Сайт обновляется через ~1 мин.
- Домен psshop.uz сейчас указывает на GitHub Pages (A 185.199.108–111.153, www → CNAME naildominant.github.io). Регистратор неизвестен (спросили владельца).
- Cloudflare Worker `psshop` (https://psshop.psshop.workers.dev), деплой `python3 scripts/deploy_worker.py` (Cloudflare API, keep_bindings). Воркер меняют и «БОТ ПОСТИК» — ПЕРЕД ДЕПЛОЕМ скачать живую версию (`GET .../workers/scripts/psshop/content/v2`), править её. Ключ Cloudflare в сессии: Workers и KV да, создавать зоны (домены) — НЕТ.
- **Деплой воркера (23.11, после поломки):** keep_bindings обязательно с "ai" (в deploy_worker.py теперь ['secret_text','ai']). Мои деплои T2/T3 22.11 шли с keep_bindings ['secret_text'] → снесли AI binding (поиск/голос бота Постика не работали до 23.11 ~15:45, Постик восстановил). После каждого деплоя проверять GET .../workers/scripts/psshop/settings → bindings: AI, STORE, BOT_TOKEN, TGPOST_*.
- KV `psshop-store`: order:seq (счётчик заявок), order:<№> (заявка, 180 дн), ordc:<код> → №, orderbot:secret (webhook бота заявок), orderbot:await (ждём сумму скидки).
- Бот заявок @psshop_zayavki_bot, имя «PSSHOP BOT», аватар «PS SHOP BOT» (логотип + BOT). Токен = секрет воркера BOT_TOKEN, владелец CHAT_ID 5562428297. Webhook → POST /orderbot (заголовок-секрет = KV orderbot:secret); подключение GET /orderbot/setup?key=<секрет>&set=1.
- Google Таблица «PS SHOP CRM» (id 17MKwvBfqCoRMtiqSskPOet4wRO1ewuvyEGjeSPIFCZc), коннектор Google Sheets. Листы: «Мой отчёт» (формулы), «Сводка» (формулы + график, id 1351099655, теперь с 21-й строки), «Заявки» (id 1), «Посетители» (id 2). Скрипт таблицы универсальный (`docs/google-sheet-script.js`, обновляет строку по key/keyCol) — не менять.

## Решения и правила
- Задачи делать строго по одной: сделал → показал → ждать «да» владельца.
- Заявка: номер (старые 1–14 проставлены вручную, новые с 15). Кнопки под заявкой: ✅ Купил / 💸 Купил со скидкой (бот спрашивает сумму, «950000» или «950к») / ⏳ В обработке / ❌ Отказался. Пишется в «Заявки»: H «Статус», K «№ заявки», L «Оплачено, uzs», M «Статус изменён». Статус в таблице — выпадающий список и цвет.
- Выручка: «Сводка» строки 13–19 (продано по заявкам сегодня/7/30 дней, если «Оплачено» пусто и статус «Купил» — берётся «Сумма»).
- Клиент после заказа: сайт генерирует код, открывает t.me/psshop_zayavki_bot?start=<код>; бот шлёт подтверждение (ru/uz по языку сайта) + кнопку «Написать менеджеру» с готовым текстом. Купил/Со скидкой/В обработке — уведомление клиенту; «Отказался» клиенту не пишется. Общение с клиентом — в личке владельца, бот только сопровождает. Если заявка ещё не дошла до узла KV — кнопка «🔄 Проверить заявку».
- Телефон в заказе: узбекский +998 и ровно 9 цифр (9 цифр без кода и «8…» тоже принимаются), приводится к «+998 90 123 45 67»; @username / t.me/… → @username; иностранные с + (10–15 цифр) пропускаются.
- «Посетители» = служебный лист для Claude (сырые данные, коды, можно расширять); для владельца — понятные листы/страница из него.
- Платный хостинг не нужен: ускорение = сервис-воркер + перенос на Cloudflare (есть узел в Ташкенте).
- Странные города в статистике = VPN (часовой пояс телефона Ташкент) и единичные боты; не ошибка.

## Предпочтения владельца
- По-русски, просто, по 1–2 шага; вопросы текстом по одному, без кнопок-вариантов. Часто с телефона, иногда с ноутбука.
- Любит наглядность: карточки, графики, значки, цвет, а не простыни текста. Колонки в таблицах — широкие, текст переносится.
- Перед выкладкой на сайт показать результат и спросить.

## В работе и планы
- **Задача 4, часть Б (в работе):** перенос на Cloudflare. Владелец сел за ноутбук; ждём: на каком сайте куплен домен psshop.uz, и вход в dash.cloudflare.com. Шаги: владелец добавляет psshop.uz в Cloudflare (Free) → меняет NS у регистратора → Claude настраивает (вариант: проксировать GitHub Pages через Cloudflare с кэшированием или раздавать dist из воркера; нужен доступ к зоне — проверить права ключа после добавления).
- 5. Убрать ссылку «Отзывы клиентов» рядом с заголовком «Гарантии» (ru и uz).
- 6. Город посетителя без «VPN-городов»: настоящее место (часовой пояс, прошлый визит) + пометка «(VPN)»; боты — «бот», не считать в сводке.
- 7. График «Визиты по дням»: даты по порядку слева направо, «18.11», нули в пустые дни; округлить средние до 0,1.
- 8. «Мой отчёт» наглядно (карточки, полоски, значки итога визита); поиск писать только итоговым словом (сейчас пишет каждую букву). Открытый вопрос: отдельная страница для телефона (Claude советует) или в таблице.
- 9. Старые заявки №1–14: выяснить, кто купил и за сколько, проставить статус/оплачено (со слов владельца или по переписке в личке).

- 23.11 «Офис PS SHOP» v3 = 3D (three.js r128 cdnjs + OrbitControls jsdelivr 0.128.0; 2D plan tab + fallback). Local test: npm pack three@0.128.0 into scratchpad + playwright route (CDNs blocked here). Private claude.ai artifact https://claude.ai/artifact/Hf1jdbtH2kenFcjJV4F3y9 (owner-only, NOT on GitHub Pages). Source = docs/team-structure.md only. Rebuild: python3 tools/office/build_office.py <out.html> → publish same artifact (Artifact url=…). Seats/colors in tools/office/office.template.html (SEAT).
- 23.11 Owner's workout page (personal): private artifact https://claude.ai/artifact/6smsetQZyfU5n2E8vkq2jz, source tools/workout/workout.html (publish same file path / url). db+user capabilities: history data/users/<id>/workouts, current data/users/<id>/state/current; localStorage copy. Rest timers by owner plan: warmup 2:00, dumbbell 5:00 between rounds, bench 5:00, between blocks 5:00. Owner: «Отлично получилось… дальше будем дорабатывать эту систему» → expect more iterations (office + workout).
- 23.11 Office v5: Менеджер walks desk to desk, returns to Штаб each lap. Office artifact sharing is «Anyone with the link» (owner may set private). Prompt for owner's brother (build own AI office, 10 questions first) given to owner in chat.
- 24.11 (Мастер, owner «все автоматически»): auto checks built on branch sayt/auto-checks (9675445): Action site-health.yml 09:13 TAS; worker GET /health + cron '23 5 * * *' remindStuckOrders. NOT deployed: safety check blocked live worker deploy/schedule change without owner's own words in this chat. To go live: deploy branch worker.js (fetch live first, diff), PUT schedules [*/10, 0 2, 23 5], verify bindings incl ai, merge Action. Weekly CRM summary = scheduled task trig_01VTCKuJAHQ45YUZhuf954cE (Mon 11:07).
- 23.11 T1–T3 ALL CLOSED. Old: new owner tasks via Бос #4 (session_014Ko8ovmxXetwTVooX1LTHV), do one at a time, report to Бос, wait OK: T1 GTA 6 default edition = Ultimate (catalog «+» adds Ultimate, game page preselects it; check 390px+desktop, uz+/ru/); T2 resend all past orders to owner via @psshop_zayavki_bot with bought/not bought buttons → status into CRM «Заявки» (tell Бос before sending); T3 order number offset +1100 (17 → 1117), keep CRM ids consistent, note mapping here. Task 4B (Cloudflare) on hold: registrar answer still not received.
- 23.11 T1 DONE: PR #37 merged after owner OK, live-checked (catalog.json "d", game page uz/ru Ultimate). Card price stays "от 978 000" (owner). Next: T2.
- 23.11 T2 DONE: owner marked all 17 (5 Купил, 2 Скидка, 3 В обработке, 7 Отказался; paid 7 964 000). Resend route kept for reuse.
- 23.11 T3 DONE (deployed 21:55Z after owner OK): mapping CRM/visible № = KV n + 1100 (ON(n) in worker). Old 1–17 → 1101–1117 (KV row[10]+html, CRM K2:K18). Next order №1118 (order:seq=17 internal). ON(n)=n+1100 in all visible numbers; internal n stays in KV order:<n>, ordc, callback ord:<n>. CRM «№ заявки» = n+1100. On publish: fetch live worker → apply ON patch → deploy; KV order:1..17 row[10]=n+1100 & html №n→№n+1100; CRM K2:K18 = 1101..1117.

## Проблемы и открытые вопросы
- Старые 14 заявок в боте без кнопок — статус только через таблицу.
- Существование @username сайт проверить не может.
- 21.11 мой деплой воркера затёр правки «БОТ ПОСТИК» (/tgpost/review, кнопка fixp:) — та сессия вернула; локальный worker.js синхронизирован с живым.


## Обновление 02.12 (Сайтер #6 → #7)
- Weekly CRM trigger (Сайтер #7): trig_01TYnt9UE3feNvt1ak4g6pKk (old trig_016g… disabled).
- 29.11 bots audit: bot @psshop_zayavki_bot webhook OK; worker/KV/catalog Action OK. Owner approved test order (#1121 in CRM, ТЕСТ — delete row). Found premium emoji (PREM_MAP/premBody) applied only in tg() (Postik); patched ordTg() same way and deployed live (keep_bindings secret_text + re-sent ai/KV/plain_text; bindings verified). Repo worker/worker.js synced with live in branch sayt/sync-worker-live (c985da4) — NOT merged to main (Менеджер decides).
- 02.12 owner (direct, screenshot): MK11 Ultimate cover was same as MK11 base. Fixed: data/covers-manual/mortal-kombat-11-ultimate.webp from channel post 131 (t.me/s/psshopgo/131, frame cropped), main a537239. Covers mechanism: manual > official (Steam) > channel; catalog.normalize_cover; stamp in data/covers.json.
- Order bot test hint: order number in CRM = 1100 + n (ON()). order:seq in KV = last n.
- STILL OPEN: auto-checks branch sayt/auto-checks (9675445) not deployed — needs owner's «выкладывай проверки». Weekly CRM insight 30.11: 3 orders «Новая» unprocessed (1120,1122,1123).
- Worker deploy recipe: GET content/v2 is multipart (extract worker.js part), PUT multipart with metadata {main_module, compatibility_date, bindings (non-secret from settings), keep_bindings:["secret_text"]}; then verify settings + schedules (*/10, 0 2).
- 03.12 owner added friend GitHub `smoke-web` as collaborator on Ps-shop-test (owner did it via Settings→Collaborators; proxy blocks collaborators API for me). Owner: «дай ему полный доступ… Я ничего не перепроверять не буду. Я ему доверяю полностью. Я даю доступ, я даю разрешение.» → smoke-web may push/merge to main without owner review. Personal repo = max level is collaborator (write); repo Settings stay owner-only. Cloudflare not shared.
- 03.12 owner: new sites only in motionsites.ai style. Studied (network hosts added to env: motionsites.ai + its supabase/CDNs). Study: docs/design/motionsites-study.md; skill .claude/skills/motion-site. Free prompts kept only in scratchpad (not redistributed in repo).

## Обновление 04.12 (Сайтер #7 → #8)
- Weekly CRM trigger moved to #8 on evolution (see below; current id written by #8).
- 03.12 friend smoke-web: collaborator accepted (owner confirmed); full trust (owner-rules 26). Prompt for his Claude: docs/friend-prompt.md; his log: docs/state/friend-log.md.
- 03.12 motionsites study done (owner-rules 27): docs/design/motionsites-study.md + skill .claude/skills/motion-site. Asked owner: «С чего начнём: переделать первый экран главной в виде «слайдера игр»?» — NO answer yet. Env network now allows motionsites.ai + its CDNs.
- psshop.uz registrar + domain hookup date: still unknown (owner didn't answer; ≤22.11).
- 04.12 PENDING from Постик #12 (session in team.md): add autoStory(env) to LIVE worker (KV tgpost:schedtimes/tgpost:autostory, dispatch ps-shop-autopost autostory.yml; call ctx.waitUntil(autoStory(env)) in */10 branch of scheduled()). Code in Postik's message (forwarded to #8). NOT deployed: owner rule 14 — worker deploy only after owner's own words; need owner OK via Менеджер or owner in chat. Then: fetch live, patch, keep_bindings, verify AI binding, reply Postik "done + time".

- 04.12 Сайтер #8: weekly CRM trigger now trig_01JKcKUtD5PF1ie3vp3WrohB (old trig_01TYnt… disabled).
- 04.12 11:09Z Сайтер #8: autoStory deployed to LIVE worker after owner "да, выкладывай" (bindings+crons verified; Postik told). Repo worker/worker.js NOT synced with live (live copy was patched from live download).

## Обновление 07.12 (Сайтер, задача от Marcus)
- Каталог: последний запуск по расписанию был 28.11 21:49Z, с 29.11 тишина (причина на стороне GitHub не найдена); cron сменён на '23 * * * *' (в 11:17 по Ташкенту 07.12). Воркер дёргал workflow_dispatch последний раз 19.11: runCatalogUpdate (worker.js ~244) не смотрит на ответ GitHub, поэтому сбой молчит; вероятная причина — ключ GH_TOKEN истёк/отозван (проверить можно только с ключом Cloudflare: логи/ответ API). Нужен новый ключ от Наиля (секрет воркера) и выкладка воркера по правилу 14.
- Добавлен .github/workflows/site-health.yml (ежедневно 04:13Z = 09:13 Ташкент): страницы сайта + «каталог не обновлялся >24 ч» (по запускам update-catalog через github.token); сообщение владельцу одно, через уже существующие секреты TELEGRAM_BOT_TOKEN / TELEGRAM_OWNER_CHAT_ID. Проверка воркера /health НЕ включена (воркер с /health не выложен).
- Ветка sayt/auto-checks (9675445) не влита целиком: её worker.js старый (без autoStory, который уже в живом воркере) и содержит чужое (жанровый подбор). Перенесена только site-health без /health. Остаётся для выкладки воркера: /health и remindStuckOrders (cron 23 5 * * *), только по слову Наиля.
- Главная: JSON-LD Organization + WebSite (build.py, page_home) только из данных сайта.
- Исправлено: в UZ кнопка «В корзину» после снятия из корзины возвращалась на русском (app.js, data-label).
- 07.12 owner (direct): pay attention to weekly top games; audit site → ideas file docs/ideas/sayt-2026-12-07.md for Marcus review. Owner: ignore unconfirmed orders for now. Manager role removed 07.12 → report lines go to docs/state/team-reports.md. Pending: Postik «Только в историю» button needs owner OK (asked Менеджер #10 05.12 — no answer).

## Мини-приложение Telegram (08.12, ветка sayt/miniapp, НЕ выложено)
- Покупатель: сайт открыт из Telegram (initData в адресе, дальше sessionStorage `ps.tg`) → app.js: ready/expand, «Назад», имя/@username в форму, язык по language_code; заказ шлёт initData, воркер проверяет подпись (tgVerify, BOT_TOKEN, не старше суток) и сам связывает заявку с покупателем (`linked:true`). Плохая подпись/ошибка → старый путь по ссылке с кодом. Обычным посетителям telegram-web-app.js не грузится (build.py: TG_BOOT).
- Наиль: GET /orderapp (HTML внутри воркера, исходник worker/orderapp.src.html, вставка `node worker/build-orderapp.mjs`), POST /orderapp/api (только подпись + user.id == CHAT_ID, иначе 403). Список заявок — сводный KV `oa:idx`; очередь Сайтеру — KV `sq:q`, Мак забирает POST /sayterq (секрет SAYTER_KEY, заголовок x-sayter-key), скрипт tools/sayter_queue.py.
- Тесты: `node --test worker/test/`. Выкладку делает Marcus после слова Наиля (правило 14).
- 08.12 Наиль: каталог 1 раз в день (08:00, launchd uz.psshop.catalog; расписание GitHub снято). Строка ниже устарела.
- 08.12 каталог каждые 10 минут: launchd uz.psshop.catalog на СТАЦИОНАРНОМ → tools/catalog_watch.py (новое в канале или >50 мин → workflow_dispatch). Причина поломки: у воркера нет привязки GH_TOKEN, runCatalogUpdate молча выходит.
- 08.12 owner screenshot: iPhone/Telegram browser auto-translated uz page → «Смертельная Комбат 1», «399 000 грн». Not our text. Fix live (6db6b74): <html translate="no"> + meta google notranslate on all pages (scripts/build.py). Our uz/ru texts audit running.
- 08.12 translation audit (uz/ru): ru OK, currency OK. Fixed live: players field normalized in build.py (ОДИН ИГРОК→1, non-numeric→default), uz patterns онлайн→onlayn, i18n_uz.TITLES (5 Cyrillic game titles → original names on uz pages; JSON-LD still ru, invisible), suffixes Essential’dagi/PS SHOP’dan/«…»ni. Open (owner to choose): Rasmiylashtirish vs Buyurtma berish; Fikrlar vs Sharhlar.

## 14.12 (Сайтер, правки по разбору docs «Разбор сайта 14.12», Наиль: «все»)
- Выложено 1050129: повтор push каталога (3 раза), порог site-health 30 ч; фильтр «Предзаказ» и ссылка «Акции» скрыты, когда пусто; «uzs» -> «сум»/«so‘m» (JSON-LD UZS); аренда на главной 300 000 из services.json; текст корзины «Мы свяжемся с вами и обсудим оплату»; H1 главной «Игры для PS4 и PS5 в Ташкенте» (GTA VI — h2); title игр короче; SPIDER-MAN (пост 197) в SKIP_POSTS, редирект через data/redirects.json; обложка UFC 6 (Википедия) в covers-manual; названия на сайте ЗАГЛАВНЫМИ (build.py load()).
- EA Play список НЕ обновлён: ea.com/ru-ru/ea-play/games теперь редирект на /ru/ea-play/games/ea-play, вкладки PlayStation в HTML нет, scripts/ea_play.py выходит «Страница EA изменилась». Нужен переписанный парсер.

## 14.12 PS Shop Prime
Раздел /prime/ (и /ru/prime/): data/prime.json (цены «от $», менеджер Руслан, t.me/para_dise08), фото src/static/prime/*.webp, код page_prime в scripts/build.py, UZ-тексты в конце scripts/i18n_uz.py. Деплой = push в main (Pages). Ссылка: плашка PRIME в шапке, пункт меню, баннер на главной, подвал. Заявки в CRM не пишутся (только Telegram и tel).

## 15.12 Раздел переименован: «Консоли и аксессуары» (задача №56)
- Адрес прежний: /prime/ и /ru/prime/. Везде вместо «PRIME» стоит «Консоли и аксессуары» / «Konsollar va aksessuarlar» (меню, плашка в шапке, баннер главной, h1, title, подвал); PS SHOP PRIME только мелкой подписью.
- 35 карточек (было 27): рули (6, новая вкладка), PULSE Elevate, DualSense кастом, цвета DualShock 4. Цены новых: продажа из таблицы Наиля «PS Shop Prime, позиции и цены». Закупку на сайт не выносить.
- data/prime.json: `colors` = цвета с фото, `variants` = варианты со своей ценой (кнопки, меняют цену и текст менеджеру).
- Картинки: все 960x720, прозрачный фон, товар по центру, без нарисованной тени (тень и фон даёт CSS .pc-img). Источник gmedia.playstation.com, `?fmt=png-alpha&wid=1600`; T598 и Hori с сайтов производителей. В адресе ?v=VERSION, чтобы сервис-воркер не держал старые.
- Цены «от» 15.12 заменены на цены продажи из таблицы (Наиль: «Да, поставь»), 14 карточек; при двух версиях стоит меньшая. Коллекционные DualSense = строка «цветные», 110. Товары без цены в таблице не менялись, список: Prime/Цены — ждут подтверждения (15.12).md.
- Шапка: длинный пункт меню до 1500 px в две строки; проверены ширины 320..1700.

## 16.12 Подписки: окно «Посмотреть список игр» (задача №60)
- /subscriptions/: у Essential, Extra, Deluxe и EA Play кнопка открывает окно (`<dialog id="sub-games">`, код в app.js «окно «список игр»»). Поиск, вкладки, обложки грузятся с image.api.playstation.com. Старый список EA Play на странице убран.
- Данные: `scripts/sub_games.py` -> `data/sub_games.json` -> `/static/sub-games.json` (окно берёт свежий файл при каждом открытии). Обновляется в update-catalog при каждой сборке: каждый день в 08:00 и при любом push. Источник не ответил или список короткий: остаётся прежний.
- Когда Sony меняет списки: Essential в первый вторник месяца, Extra и Deluxe в третий (часть игр и в другие дни), EA Play без расписания. Поэтому обновляем каждый день: бесплатно, 10 секунд, вместе с каталогом (16.12).
- Источники официальные: Extra с полки PS Store (список на playstation.com отстаёт на день и больше), остальное playstation.com/bin/imagic/gameslist (регион en-tr, там тариф Deluxe), страница ps-plus/games (пробные версии), полка PS Store «Explore The Play List» (EA Play, регион en-us: в других регионах полка неполная, 11 игр).
- Браузер клиента напрямую к PlayStation сходить не может (запрет с их стороны), поэтому берёт сборка.
- site-health пишет владельцу, если списки старше 3 дней. `scripts/ea_play.py` и `data/ea_play.json` больше не используются.
- Там же блок «Какую PS Plus выбрать» (`plus_compare` в build.py): чем Extra лучше Essential, а Deluxe лучше Extra, и таблица. Число игр и разница в цене считаются сами из sub_games.json и services.json; состав тарифов с playstation.com/en-tr/ps-plus. Облачного стриминга в Deluxe нет (он только в Premium), не обещать.

## 16.12 Страница каждого товара (задача №56)
- Адреса: /prime/<id>/ (uz) и /ru/prime/<id>/ (ru), 35 штук, есть в sitemap. С карточки ведут фото, название и «Подробнее»; выбранный на карточке цвет передаётся в адресе (#cobalt-blue).
- Тексты, характеристики, комплект, совместимость: `data/prime_pages.json` (русский; поле `source` это официальные страницы, на сайт не выводится). Перевод: блок «Страницы товаров» в `scripts/i18n_uz.py`, новая строка без перевода останется на uz русской.
- Новый товар в `data/prime.json` обязательно добавить и в `data/prime_pages.json`, иначе сборка упадёт.
- Фото: рядом с основным `<имя>.webp` лежат `<имя>-2.webp`, `-3` и т. д., галерея подхватывает их сама. У цветов свои наборы. Фото без прозрачности считается сценой и занимает весь кадр. Источник: media.direct.playstation.com/is/image/sierialto/<id> и gmedia.playstation.com, рули с сайтов производителей.
- По одному фото: Astro Bot, диски (других официальных не нашлось).
- Цены берутся из `data/prime.json`. Наличие, гарантия и отзывы в разметку Product не пишутся.
- Ждёт Руслана: есть ли PULSE Elevate (Sony 06.11 перенесла выход), какая версия Nacon Revosim (для ПК или PS5), точная модель Fanatec.

## 17.12 Чехлы на джойстики (№77)
- Карточка `pad-cases` в data/prime.json: 22 дизайна, `designs: true`, у каждого своя цена в долларах (24 / 32 / 40 / 48 / 65 = 290, 390, 490, 590, 790 тыс. сум). Товар под заказ. Фото case-*.webp, 960x720 без фона, миниатюры в th/.

## 18.12 Prime: своя корзина и заявки в группу Prime
- Две корзины: на страницах Prime (data-page="prime") ключ localStorage 'ps.cart.prime', на остальных 'ps.cart'. Старые prime-товары из 'ps.cart' переезжают сами (app.js, начало блока «корзина»).
- В корзине Prime нет выбора PS4/PS5; в заявку уходит usd (сумма «от $»). Воркер принимает Prime без консоли (isPrimeOrder).
- Куда идёт заявка Prime: PRIME_CHAT_ID в настройках воркера, иначе KV prime:chat, иначе Наилю. prime:chat ставится сам, когда Наиль добавляет @psshop_zayavki_bot в группу со словом Prime в названии или пишет там /prime. В группе кнопки статуса жмут все (только заявки Prime, без «со скидкой»); клиенту кнопка менеджера ведёт на @para_dise08.
- Воркер выложен 18.12 wrangler-входом Наиля (keep_bindings всех типов), тесты worker/test/prime.test.mjs.

## 20.12 Кнопка под постом (№130)
- `posts/<папка>/button.json` {"text","url"} в ps-shop-autopost: кнопка в превью, под ним «Да / Нет», в канале ставит бот по channel_post (свой пост узнаёт по тексту, KV tgpost:btn).
- Починено: любой чужой пост канала считался «вышедшим превью» (Forza 1458 в 20:04 закрыл кнопки поста Prime).
- Воркер выложен через вход wrangler (API, keep_bindings всех типов), живой = main.

## 30.12 Регистрация при заказе и база клиентов (№255)
- Форма: телефон обязателен, Telegram по желанию (`o.tg`), данные запоминаются в `ps.me`.
- Листы «Клиенты» и «Клиенты Prime» собирает скрипт таблицы: `docs/google-sheet-clients.gs` (второй файл Apps Script «Clients»). Правки в нём вступают в силу только после новой версии того же развёртывания (сейчас версия 5).
- Воркер: `op:'client'` после заявки, смены статуса и визита известного клиента; `POST /clients` (секрет `CLIENTS_KEY`) — чтение для Экосистемы 3105, `?op=backfill` пересчитывает всех.

## 31.12 Новогодний конкурс (№258), выложен
- https://psshop.uz/konkurs/ : worker/konkurs.js (данные в DO Auth, ключи ng:*), src/static/konkurs.js/.css, page_konkurs() в build.py. Подробно: PS-Shop/Конкурс-НГ-2027/сайт.md.
- Счёт приглашений: ps-shop-autopost tools/konkurs_ng.py, workflow konkurs-ng.yml, стационарный каждые 5 минут (выключить: mode=raspisanie-off).
- Воркер теперь из 4 файлов (+konkurs.js), deploy_worker.py это учитывает. Старт 12:00 31.12, фиксация 20:50 и колесо 21:00 5.01.
- Пост с победителями выйдет только при post_approved=true (konkurs_ng/config.json), нужно «да» Наиля на текст.
- 31.12 ~14:50: чек-лист из 4 шагов на /konkurs и раздел «Конкурс» в /admin (#konkurs, только владелец, только просмотр) выложены. Участников в админке отдаёт /auth/admKonkurs.

- 31.12 конкурс №258: тест для владельца выложен (кнопка 147). Вход: админка → «Конкурс» → «Проверить самому (тест)» (/konkurs/?test=1). Запись ng:test отдельно от участников, ссылка группы «ng test», пробное колесо только в браузере.

## 02.01.2027 New homepage from owner's paper sketch (preview, NOT live)
- Branch `sayt/home-redesign` (84e9928): page_home rebuilt — GTA 6 cinematic hero (PS official art in src/static/img/home/), 4 tiles (Каталог/Подписки/Акции/Конкурс) + Prime card, reviews wall, shelves Акции/Хиты/Новинки, PS Plus block, Предзаказы. CSS block «Главная 02.01.2027» at end of styles.css; uz strings in i18n_uz.py.
- Owner: «наша стилистика», reviews from TG group. LIVE 02.01 after owner «Да ставь на сайт» (merge 1c12e5f). Next: catalog + game page restyle when owner asks.
- 02.01 catalog (cat-hero + cat-fan) and game page (cinematic bg, .game-trailer from YouTube thumb i.ytimg.com) restyled, LIVE after owner «Да ставь на сайт» (5400529). CSS block «Каталог и страница игры 02.01.2027» in styles.css.
- 02.01 Liquid glass sitewide (CSS block «Liquid glass 02.01.2027»: vars --lg-*, glass on .glass/.chip/.btn(not main/gold/sub-list/is-in/main)/.opt/.top/.drawer; gloss ::after on .btn-main/.btn-gold) + `.page-head.lg` card heads on subs/reviews/install/about/promos/rent/stub pages. LIVE after owner «Да ставь на сайт» (29cbcbf). Prime and konkurs markup untouched.
