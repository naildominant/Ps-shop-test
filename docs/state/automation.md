# Automation registry — all recurring work (owner 24.11: «все автоматически работали»)

Type: **task** = Claude scheduled task (shows in app «Запланированные задачи», costs limits; bound to the role's CURRENT chat, moved on evolution);
**action** = GitHub Action / Cloudflare worker cron (free, no Claude). The evolution engine (automatic task, no chat) audits this list every 2h (trig_01VqDZWa6XkWa4w41E3T9NRC).

| Role | What | When (Tashkent) | Type | id / file |
|---|---|---|---|---|
| Менеджер | Daily report to owner (owner 06.12: turn OFF — report only on request; pending setup) | daily 18:37 | task | trig_01R7EjjNBtYnTRh6vMgEb3Er |
| (engine, no chat) | Evolution engine: creates new chats itself (>200k / handover / lineage ≥7), team.md, tasks audit, archive (rule 29) | every 2h at :43 (06:43, 08:43 … Tashkent) | task (fresh run, not bound to a chat) | trig_01VqDZWa6XkWa4w41E3T9NRC |
| Постик | Supplier prices, auto-raise | daily 05:30 | action | autopost morning.yml |
| Постик | Price report to owner | daily 07:00 | action | worker cron 0 2 * * * |
| Постик | Check 3 old posts | daily 07:05 | action | autopost post-check.yml |
| Постик | Supplier catalog refresh | daily 08:17 | action | autopost supplier-catalog.yml |
| Постик | Channel reindex for search | daily 08:41 | action | autopost channel.yml |
| Постик | «Новинка дня» draft | daily 13:03 | action | autopost daily-game.yml |
| Сайтер | Channel → site catalog | every 10 min | action | worker cron */10 |
| Сайтер | Full catalog rebuild | hourly :07 | action | update-catalog.yml |

| Сайтер | Weekly CRM/site summary → Менеджер | Mon 11:07 | task | trig_016gAJVyfbUY1Qcy7ndUvUeq |
| Маркетолог | OLX stats snapshot → Менеджер | Mon 10:40 | task | trig_01YbnmtgnVi1JsTvDudSUvoi |
| Маркетолог | Weekly marketing report | Sun 20:40 | task | trig_018xKbkm19e2LMAkvmyxxb8M |
| Менеджер | Limit-reset push (one-shot) | 29.11 00:01 | task | trig_015wDAfPbC794eBAgGzj7aWL |
| Контролёр (new, not created yet) | Site + worker health → Менеджер | daily 09:13 | action | TODO — moved from Сайтер to Контролёр (owner 06.12) |
| Контролёр (new, not created yet) | Stuck orders >24h → Менеджер | daily 10:23 | action | TODO — moved from Сайтер to Контролёр (owner 06.12) |

## Pending (blocked)
- (СММщик merged into Маркетолог 06.12) send batches 11:00–21:00, replies check 13:00/19:00, metrics 20:45 — campaign only; blocker: owner laptop + Telegram Desktop.
- Маркетолог: OLX posting 3–4/day 11–19, BIR BIR stats — blocker: agents' MacBook (owner brings it 07.12).
- Evolution: chats self-evolve when they can; when they can't (lineage 8/8) they write docs/state/handover/<role>.md and the engine task creates the new chat. Owner is never asked (rule 29).

Removed 06.12 (owner): Мастер, Дизайнер, Креатор, СММщик. Креатор's digest trig_01WksukBn6dobdDSWshzXBPe stays disabled.
Updated: 2026-12-06 by Правая рука
