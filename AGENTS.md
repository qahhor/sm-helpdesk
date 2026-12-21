<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Smartup Hub

Все изменения вноси прямо в локальную `main`. Проверяй только затронутые сценарии по разделам 2 и 3 `CONTRIBUTING.md`. Полный прогон нужен перед отправкой итогового набора изменений в удалённую `main`.

Все временные окружения Docker создавай в группе `hlpdsk_tmp_grp`. Для временной базы используй `compose.tmp.yaml`, для контейнеров вне Compose ставь метку `hlpdsk.group=hlpdsk_tmp_grp`. Проверяй порты и владельцев. Убирай только ресурсы своего запуска. См. [правило временных окружений](CONTRIBUTING.md#временные-окружения-docker).

Правила проекта для человека и любого агента: `CONTRIBUTING.md` (источник требований `docs/TZ.md`, порядок работы, запреты). `CLAUDE.md` подключает его и добавляет правила для AI-помощника. Блок выше пишет `next dev`, его не правят руками.

Текущее состояние и что осталось: `docs/HANDOFF.md`. Устройство кода: `docs/architecture.md`. Первый день: `docs/onboarding.md`.
