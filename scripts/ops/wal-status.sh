#!/usr/bin/env bash
# Для внешней проверки. 0 - свежий запуск и нет просрочки, 1 - предупреждение,
# 2 - критично. Сверка конца архива не доказывает восстановимость всей цепочки.
set -euo pipefail
dir="${WAL_DIR:-/opt/smartup-hub/wal-archive}"
critical() { echo "$1" >&2; exit 2; }
now=$(date +%s)
[ -f "$dir/last-run" ] || critical "Нет отметки запуска"
started=$(stat -c %Y "$dir/last-run") || critical "Не прочитано время запуска"
(( now >= started && now - started < 180 )) || critical "Нет свежего запуска выгрузки WAL"
[[ "${WAL_LAST_ARCHIVED:-}" =~ ^[0-9A-F]{24}$ ]] || critical "Нужен последний полный сегмент PostgreSQL"
oldest=$(find "$dir" -maxdepth 1 -regextype posix-extended -type f \
  -regex '.*/[0-9A-F]{8}(\.history|[0-9A-F]{16}(\.partial|\.[0-9A-F]{8}\.backup)?)' \
  -printf '%T@\n' | LC_ALL=C sort -n | sed -n '1p') || critical "Не удалось проверить очередь"
if [ -n "$oldest" ]; then
  lag=$((now - ${oldest%%.*}))
  echo "Возраст старейшего ожидающего файла, с: $lag"
  (( lag >= 0 && lag < 600 )) || exit 2
  (( lag < 300 )) || exit 1
fi
# Если новый файл ещё ожидает отправки, решение принято по его возрасту выше.
if [ ! -f "$dir/$WAL_LAST_ARCHIVED" ]; then
  [ -s "$dir/last-shipped" ] && [ -s "$dir/last-segment" ] || critical "Нет подтверждения полного сегмента"
  [ "$(cat "$dir/last-segment")" = "$WAL_LAST_ARCHIVED" ] || critical "Конец архива не подтверждён"
fi
exit 0
