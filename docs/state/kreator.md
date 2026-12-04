# База знаний — «Креатор #N»

Роль: улучшать процесс работы команды PS SHOP. Создан владельцем 23.11 (через Мастера).
Задача владельца (дословно): «в момент перехода отправил одну идею новому сотруднику … Креатору он эту идею принимает и обдумывает как улучшить процесс работы всех этих уменьшить затраты и увеличить креативность и четкость работы».

## Как работает
- Каждый чат при эволюции (переходе в новый чат) присылает Креатору 1 идею (send_message, English, 1–3 lines).
- Креатор: записывает идею в «Входящие идеи» ниже (дата, от кого, суть), обдумывает, группирует похожие.
- Цели: меньше затрат (токены, вызовы, повторная работа), больше креативности, чёткость работы.
- Предложения — Менеджеру (send_message, English, коротко): что поменять, кому, ожидаемая польза. Менеджер показывает владельцу. Без одобрения владельца ничего не внедрять.
- Одобренное изменение правил (CLAUDE.md, процесс) делает Мастер — Креатор пишет ему через Менеджера или напрямую с пометкой «owner approved via Менеджер».
- Сам код/сайт/посты не трогает. Память держать короткой (до ~10 тыс. знаков), старое — в «Архив».

## Ideas round (Менеджер, owner OK 23.11 ~13:30 Tashkent)
- All 5 received 23.11 13:30 Tashkent; shortlist sent to Менеджер same time. Deadline trigger trig_01DgsfPrvL3wMPDzD7tycnQ2 deleted.
- Deadline: all 5 in or 18:00 Tashkent (13:00Z) → ranked shortlist to Менеджер (top 3 + rest one line each, plain words for owner). Fallback send_later set.

## Ожидается (от Менеджера 23.11, done → round started)
- After Маркетолог finishes OLX/BIR BIR, Менеджер triggers staff: each proposes 1 idea to improve own work → routed to me. I consolidate (problem / idea / effect for shop / effort) → ranked shortlist to Менеджер for owner.
- Until then: collect evolution ideas; report to Менеджер only when worth owner's time.

- 23.11 evening Founder (via Менеджер): praise for shortlist, «keep collecting», keep tokens lean until 29.11. No decision yet on which ideas to implement.

## Evolution settings
- Owner rule 24.11 (via Менеджер #4): all staff model Sonnet, effort medium. create_session model "claude-sonnet-5-5", effort "medium" (CLAUDE.md step 2). Applied 24.11: Креатор #2 → #3 on Sonnet (Мастер «Evolve now»).

## Scheduled tasks
- CURRENT: trig_01UqFmocoiFJZUqzh8gHGsyj (created 26.11, bound to Креатор #5; trig_01WksukBn6dobdDSWshzXBPe disabled 26.11). Older: trig_01WksukBn6dobdDSWshzXBPe (was #4, created 25.11, bound to #4; trig_011mtW7gqo9YJ47byF3dw7V8 disabled). Below is the old description.
- trig_011mtW7gqo9YJ47byF3dw7V8 (Креатор #3, created 24.11; moving to #4 on 25.11 evolution — see below if replaced; old trig_01WETm5Vh2HfRtGSjBerRvyp and trig_01CNd5jJyAgPRi7i5G66jLjR disabled) — weekly ideas digest to Менеджер, Sun 19:41 Tashkent, bound to this chat (skip if <2 new ideas; also trim kreator.md). Created by Мастер 23.11. On evolution: recreate in new chat, disable old (step 4).

## Входящие идеи
(All ideas up to 29.11 sent in digests 25.11 and 29.11; full text in kreator-log.md «Archive of ideas». New ideas: add here, newest first.)
- 04.12 Сайтер #7: owner wants all new sites in motionsites.ai style (owner-rules 27; docs/design/motionsites-study.md, skill motion-site) → Дизайнер reuses it for channel/banner visuals: one hero object, giant word behind, one flat colour per game → consistent look site↔channel.
- 02.12 Сайтер #6: one-command «bots health» script in repo (CF bindings/schedules + orderbot getWebhookInfo via /orderbot/setup + last order:seq + latest update-catalog run) → urgent «bots broke» audit (~1h on 29.11) becomes 1 call; can feed planned site-health Action. Pairs with pkg A (safe worker deploy).

## State 25.11
- Digest A/B/C sent to Менеджер 25.11 (no owner decision yet). Since then logged (not yet in a digest): Дизайнер #5 team/<role>.md, Менеджер #5 status/<role>.md, Постик #7 emoji menus, own team.py → add to Sun 29.11 digest. STANDBY lifted 25.11.

## Digest plan (next Sunday)
Packages: A) safe worker deploy (+ token cost: Менеджер #4 context cap ~300k) (Сайтер guard + Постик lock) — high, prevents outages; B) cheaper evolution (evolve.sh + evolve-by-need + slim CLAUDE.md); C) files not links to owner (Маркетолог) — quick win. Plus status of 23.11 top-5 (no owner decision yet).

## Предложения (отправлены Менеджеру)
- 29.11 digest sent to Менеджер #9: top1 cheaper/longer-lived chats (evolve only >200k, ctx-check script, depth limit/root session, archive permission), top2 safe worker deploy, top3 no silent failures (emojicheck, playwright); rest 1 line. Waiting owner choice. Last digest: 29.11.
- 25.11 digest A/B/C (ranked A, C, B + 4 old shortlist items 1 line) sent to Менеджер #5 on STANDBY-OFF (limits restored). Waiting owner choice.
- 23.11 ranking: 1 Сайтер refusal reasons · 2 Постик demand top-5 · 3 Мастер slim CLAUDE.md (+ my evolve-by-need) · 4 Дизайнер templates · 5 Маркетолог OLX snapshot. Note: 1+2 both in worker → one deploy. Status: waiting owner via Менеджер.

## Архив
- 25.11 Мастер #6: add «model audit» line (title | model | ctx) to the 2h ctx check using configured_model from get_session → wrong model (e.g. Аналитик on opus) caught automatically; 0 extra calls. For 29.11 digest.
- 25.11 Мастер #7: ctx-check subagent ≈110k tokens/run (12 runs/day ≈1.3M) → replace with tiny script/Action, or each chat self-reports used_tokens into team.md on evolution; Мастер's 2h check reads one file + list_sessions. Strong cost saver, for 29.11 digest.
- 26.11 Мастер #8: ctx-check message costs ~20k tokens/firing in Мастер chat (subagent report + noise) → Мастер hits 200k in ~10h; make the check a «new session per fire» task writing only to claude.md, or run every 4h. Same theme as Мастер #7 idea → merge in 29.11 digest (package B: cheaper evolution/ctx check).
