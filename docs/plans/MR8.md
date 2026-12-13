# План MR8: модуль уведомлений и почты hdn

Отчёт: `docs/audits/modules/08-hdn.md`. Рекомендованный вариант по правилу владельца от 12.12. Решение 0503, миграция 0501.

| Шаг | Что | Тест | Состояние |
|---|---|---|---|
| 1 | Production без `MAIL_TRANSPORT=none` | `tests/unit/env.test.ts` | сделано |
| 2 | Очистка очереди: read и failed старше 30 суток | `tests/integration/outbox.test.ts`, тест изоляции | сделано |
| 3 | Предел 10 МБ на текст входящего письма | `tests/unit/hdn-email-provider.test.ts` | сделано |
