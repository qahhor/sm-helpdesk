# 0293. Граф кода graphify для Claude Code

**Отменено 17.12.2026 (план HO1, Б3).** Инструмент не установлен и команде не передаётся: файлы `.graphifyrc` и `.graphifyignore` и раздел в `CLAUDE.md` удалены. Запрет отправлять ТЗ и код во внешние сервисы остаётся в `CONTRIBUTING.md`, раздел 9.

Дата: 07.12.2026. Статус: установлено по просьбе владельца ("Установи, настрой и оптимизируй graphify").

## Что это

[graphify](https://github.com/Graphify-Labs/graphify) (пакет PyPI `graphifyy`, версия 0.9.127) разбирает код через tree-sitter и строит граф: символы, вызовы, импорты, тесты, сообщества. Claude Code отвечает на вопросы "где определено, кто вызывает, что затронет правка" по графу, а не чтением десятков файлов. Это инструмент разработчика на машине, а не зависимость портала: в package.json и в сборку не входит.

## Решения

1. **Только код, только локально.** Граф строится командой `graphify extract . --code-only` и обновляется `graphify update .`. Обе работают без сети и без ключей. Документы (ТЗ, планы, решения), картинки и PDF в граф не идут: их разбор у graphify делает LLM, а это отправка ТЗ во внешний сервис (CLAUDE.md, "Нельзя без отдельного согласования"). В локальных настройках Claude Code задано `GRAPHIFY_BACKEND=none`. Облачный MCP `api.graphify.com` и навык /graphify не подключены.
2. **Граф не коммитится.** `graphify-out/` в .gitignore: файл около 25 МБ переписывается целиком при каждой сборке. Драйвер слияния graph.json, который ставит `graphify hook install`, убран из .gitattributes и git config.
3. **Что исключено** (`.graphifyignore`): pnpm-lock.yaml, собранный виджет public/widget/, переводы messages/*.json, служебные каталоги. Всё из .gitignore (node_modules, .next, dist, .env*) graphify исключает сам; .env и файлы с токенами в граф не попали (проверено).
4. **SQL-миграции в графе.** Установлено дополнение `[sql]`: без него 249 миграций drizzle/ не давали узлов. Также `[leiden]` (устойчивая кластеризация), `[mcp]`, `[watch]`.
5. **Раздел в CLAUDE.md написан вручную.** `graphify claude install` вставляет английский блок с длинными тире, он ломает `pnpm check`. Поэтому раздел "Граф кода (graphify)" написан по-русски и делает упор на точные команды (`def`, `callers`, `importers`, `tests`, `outline`): на этом проекте они точны, а `graphify query` по свободному тексту без LLM даёт шум.
6. **Подсказки Claude Code.** Хуки PreToolUse (Bash, Grep, Read, Glob) и SessionStart после сжатия контекста подключены в `.claude/settings.local.json` (личный файл, не в репозитории). Режим мягкий: не более 3 подсказок за сессию (`GRAPHIFY_HOOK_NUDGE_CAP=3`), инструменты не блокируются. Строгий режим не включён.
7. **Git-хуки** post-commit, post-checkout, post-merge, post-rewrite пересобирают граф в фоне, без LLM (подписи сообществ берутся по главному узлу).
8. **Каталог установки вне AppData.** Приложение Claude на Windows работает в изолированном профиле: всё, что оно пишет в AppData, видно только ему. Поэтому graphify стоит в `C:\Users\abdukahhor\.local\share\uv\tools\graphifyy`, команда в `C:\Users\abdukahhor\.local\bin` (уже в PATH), Python 3.11 системный.

## Замеры (07.12.2026)

- Полная сборка: 77 с, 19 314 узлов, 73 084 связи, 473 сообщества.
- `graphify update .` без изменений: 7 с; после правок: около 13 с.
- `graphify def withActor`: ответ одной строкой `src/db/with-actor.ts:157`; самый связанный узел графа (1161 связь), grep по имени дал бы сотни строк.
- Найден цикл импорта: `src/modules/hdk/core/publish.ts` и `translations.ts`.

## Как обслуживать

Обновить graphify (PowerShell):

```powershell
$env:UV_TOOL_DIR="$HOME\.local\share\uv\tools"; $env:UV_TOOL_BIN_DIR="$HOME\.local\bin"; python -m uv tool upgrade graphifyy
```

Пересобрать граф с нуля: `graphify extract . --code-only --force`, затем `graphify cluster-only . --no-label`.
Удалить: `graphify hook uninstall`, удалить хуки из `.claude/settings.local.json`, раздел из CLAUDE.md, `python -m uv tool uninstall graphifyy` с теми же переменными.
