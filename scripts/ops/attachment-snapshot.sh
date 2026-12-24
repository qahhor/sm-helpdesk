#!/usr/bin/env bash
# Одна задача на независимом узле. Источник запускается без ключей бакетов.
# Если операция оборвалась, следующий запуск завершает именно эту опись.
set -euo pipefail
umask 077
: "${FILES_STATE:?задайте закрытый каталог состояния}"
: "${FILES_COLLECT:?задайте путь к исполняемому сборщику описи}"
[[ "$FILES_STATE" = /* && "$FILES_COLLECT" = /* && -x "$FILES_COLLECT" && ! -L "$FILES_STATE" ]] || exit 2
dir=$(cd "$(dirname "$0")" && pwd)
mkdir -p -m 700 "$FILES_STATE"
cd "$FILES_STATE"
[ "$(stat -c '%a:%u' .)" = "700:$(id -u)" ] || exit 2
exec 9>.lock
flock -n 9 || exit 2

if [ ! -e pending.json ]; then
  env -i PATH="$PATH" "$FILES_COLLECT" > inventory.part
  [ -s inventory.part ] || exit 2
  node "$dir/file-history.mjs" validate inventory.part >/dev/null
  sync inventory.part
  mv inventory.part pending.json
  sync .
fi

ref=first
if [ -e head.json ]; then ref=head.json; fi
node "$dir/file-history.mjs" capture pending.json "$ref" > receipt.part
[ -s receipt.part ] || exit 2
number=$(node "$dir/file-history.mjs" receipt-number receipt.part)
[[ "$number" =~ ^[1-9][0-9]*$ ]] || exit 2
sync receipt.part

# Оставляем все квитанции для независимого наблюдателя. Публикуем атомарно,
# без перезаписи. После сбоя допустима только та же квитанция.
mkdir -p -m 700 receipts
[ ! -L receipts ] && [ "$(stat -c '%a:%u' receipts)" = "700:$(id -u)" ] || exit 2
copy=$(mktemp receipts/.next.XXXXXXXX)
trap 'rm -f "$copy"' EXIT
cat receipt.part > "$copy"
sync "$copy"
if ! ln -T "$copy" "receipts/$number.json" 2>/dev/null; then
  cmp -s receipt.part "receipts/$number.json" || exit 2
fi
sync receipts
mv receipt.part head.json
sync .
mv pending.json last-inventory.json
sync .
echo 'Квитанция описи получена. Общую точку проверяет отдельная задача.'
