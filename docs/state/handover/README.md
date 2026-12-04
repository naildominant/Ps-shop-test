# Передачи (handover)

Чат, который не смог сам создать новый (лимит цепочки 8/8 или ошибка), после сохранения памяти пишет сюда файл `<файл памяти>.md`, например `bos.md`, `sayt.md`:

```
status: waiting
title: Менеджер #10
repo: https://github.com/naildominant/Ps-shop-test
model: claude-sonnet-5-5
old_session: session_...
prompt: |
  Продолжение чата «Менеджер #9». ...
```

Движок эволюции Мастера (trig_01VqDZWa6XkWa4w41E3T9NRC, каждые 2 ч) создаёт новый чат, обновляет team.md, ставит `status: done`. Владельца не спрашиваем (правило 29).
