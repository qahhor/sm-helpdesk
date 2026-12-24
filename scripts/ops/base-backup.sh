#!/usr/bin/env bash
# Базовая копия базы для восстановления на момент времени (ТЗ 13.7; аудит 23.11.2026, находка O5; решение 0039).
#
# Копия каталога данных снимается на работающей базе (pg_basebackup) и шифруется потоком до записи на диск.
# Восстановление: базовая копия плюс сегменты журнала после неё (wal-ship.sh). Запускать раз в неделю; ночная
# логическая копия (backup.sh) остаётся: она восстанавливается проще и переносится между версиями PostgreSQL.
#
# Переменные (файл /opt/smartup-hub/backup.env, права 600):
#   BACKUP_RECIPIENT  открытый ключ age получателя (age1...). Обязателен.
#   BACKUP_REMOTE     место выгрузки в записи rclone. Обязателен. Копии кладутся в подкаталог base.
#   HUB_DIR           каталог с compose.prod.yaml (по умолчанию /opt/smartup-hub)
#   BACKUP_DIR        каталог копий на сервере (по умолчанию /var/backups/smartup-hub)
#   Старые базы удаляет только оператор после проверки цепочки и календаря (решение 0653).
set -euo pipefail

: "${BACKUP_RECIPIENT:?задайте BACKUP_RECIPIENT: открытый ключ age получателя копий}"
: "${BACKUP_REMOTE:?задайте BACKUP_REMOTE: место выгрузки в записи rclone}"
HUB_DIR="${HUB_DIR:-/opt/smartup-hub}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/smartup-hub}"
# Копия меньше этого размера считается пустой: pg_basebackup не отдал данные.
MIN_BYTES=1024

# Копия снимается без журнала (-X none): без архива сегментов её не восстановить. При выключенном архиве сценарий
# отказывает, а не сообщает об удачной копии, которой нельзя воспользоваться.
mode=$(docker compose -f "$HUB_DIR/compose.prod.yaml" exec -T postgres psql -U postgres -Atc 'show archive_mode')
if [ "$mode" != "on" ]; then
  echo "Архив журнала базы выключен (archive_mode=${mode:-неизвестно}): базовая копия без него не восстанавливается. Включите PG_ARCHIVE_MODE=on и перезапустите базу" >&2
  exit 1
fi

umask 077
mkdir -p "$BACKUP_DIR/base"
file="$BACKUP_DIR/base/base-$(date -u +%Y%m%dT%H%M%SZ).tar.age"
part="$file.part"
trap 'rm -f "$part"' EXIT

# Поток tar без журнала: журнал лежит в архиве сегментов. -c fast: не ждать плановой контрольной точки.
# pipefail: сбой pg_basebackup или шифрования останавливает сценарий, недописанный файл удаляет trap.
docker compose -f "$HUB_DIR/compose.prod.yaml" exec -T postgres pg_basebackup -U postgres -D - -Ft -X none -c fast | age -r "$BACKUP_RECIPIENT" -o "$part"

size=$(wc -c < "$part")
if [ "$size" -lt "$MIN_BYTES" ]; then
  echo "Базовая копия пуста ($size байт): выгрузка отменена" >&2
  exit 1
fi
mv "$part" "$file"

rclone copy "$file" "$BACKUP_REMOTE/base"
rclone cat "$BACKUP_REMOTE/base/${file##*/}" | cmp -s "$file" - || {
  echo "Содержимое удалённой копии не подтверждено" >&2
  exit 1
}
# При пропуске недели возраст файла не свидетельствует о наличии подходящей замены.
date -u +%Y-%m-%dT%H:%M:%SZ > "$BACKUP_DIR/base/last-success"
# Отметка в портале (план подготовки M9, задача 3, решение 6): по её возрасту задача ops.watch шлёт дежурным сигнал
# backup_stale. Копия уже выгружена; если отметка не записалась, сценарий завершается ошибкой, чтобы это было видно.
if ! docker compose -f "$HUB_DIR/compose.prod.yaml" exec -T web node hub.mjs ops:backup-mark --kind base --bytes "$size"; then
  echo "Базовая копия выгружена, но отметка в портале не записана (hub ops:backup-mark): дежурные получат сигнал backup_stale" >&2
  exit 1
fi
echo "Базовая копия выгружена: $(basename "$file"), $size байт"
