#!/usr/bin/env bash
# Выгрузка сегментов журнала базы (непрерывный архив; ТЗ 13.7; аудит 23.11.2026, находка O5; решение 0039).
#
# PostgreSQL складывает готовые сегменты журнала в каталог на сервере (archive_command в compose.prod.yaml).
# Этот сценарий раз в минуту шифрует каждый сегмент открытым ключом получателя и выгружает его. С сервера сегмент
# удаляется только после удачной выгрузки. Сегменты идут по порядку имён: при сбое следующие ждут.
# Вместе с базовой копией (base-backup.sh) архив даёт восстановление на момент времени: docs/runbooks/restore.md.
#
# Переменные (файл /opt/smartup-hub/backup.env, права 600):
#   BACKUP_RECIPIENT  открытый ключ age получателя (age1...). Обязателен.
#   BACKUP_REMOTE     место выгрузки в записи rclone (например r2-backups:hub-backups). Обязателен.
#                     Сегменты кладутся в подкаталог wal.
#   WAL_SEGMENT_MIB  размер сегмента в МиБ из PostgreSQL (по умолчанию 16)
#   WAL_DIR           каталог сегментов на сервере (по умолчанию /opt/smartup-hub/wal-archive)
set -euo pipefail

: "${BACKUP_RECIPIENT:?задайте BACKUP_RECIPIENT: открытый ключ age получателя копий}"
: "${BACKUP_REMOTE:?задайте BACKUP_REMOTE: место выгрузки в записи rclone}"
WAL_DIR="${WAL_DIR:-/opt/smartup-hub/wal-archive}"

umask 077
[ -d "$WAL_DIR" ] || { echo "Каталог сегментов журнала не найден: $WAL_DIR" >&2; exit 1; }

# Один запуск за раз: следующий запуск по расписанию не должен выгружать тот же сегмент.
exec 9> "$WAL_DIR/.ship.lock"
flock -n 9 || exit 0

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Отдельно фиксируем запуск и подтверждение полного сегмента. Старый файл нельзя
# считать доказательством успеха пустого прогона.
stamp() {
  date -u +%Y-%m-%dT%H:%M:%SZ > "$WAL_DIR/.$1.tmp"
  mv "$WAL_DIR/.$1.tmp" "$WAL_DIR/$1"
}
stamp last-run
mib="${WAL_SEGMENT_MIB:-16}"
[[ "$mib" =~ ^(1|2|4|8|16|32|64|128|256|512|1024)$ ]] || { echo "Неверный размер WAL" >&2; exit 2; }
per_group=$((4096 / mib))

# За пределами одной истории подтверждение продолжения требует проверки DBA.
check_next() {
  local name="$1" previous group position expected
  (( 16#${name:16:8} < per_group )) || return 2
  [ -e "$WAL_DIR/last-segment" ] || return 0
  previous=$(cat "$WAL_DIR/last-segment") || return 2
  [[ "$previous" =~ ^[0-9A-F]{24}$ ]] || return 2
  # Процесс мог завершиться между записью отметки и удалением исходного файла.
  [ "$name" != "$previous" ] || return 0
  group=$((16#${previous:8:8}))
  position=$((16#${previous:16:8} + 1))
  (( position <= per_group )) || return 2
  if (( position == per_group )); then group=$((group + 1)); position=0; fi
  printf -v expected '%s%08X%08X' "${previous:0:8}" "$group" "$position"
  [ "$name" = "$expected" ]
}
shipped=0
# Имя сегмента: 24 шестнадцатеричных знака, у служебных файлов журнала есть продолжение (.backup, .history, .partial).
# Файл с окончанием .tmp ещё пишется базой и не берётся.
find "$WAL_DIR" -maxdepth 1 -type f -printf '%f\n' | LC_ALL=C sort > "$work/names"
while IFS= read -r name; do
  [[ "$name" =~ ^[0-9A-F]{8}(\.history|[0-9A-F]{16}(\.partial|\.[0-9A-F]{8}\.backup)?)$ ]] || continue
  [ -n "$name" ] || continue
  if [[ "$name" =~ ^[0-9A-F]{24}$ ]] && ! check_next "$name"; then
    echo "Разрыв WAL или смена истории. Требуется сверка с последним сегментом" >&2
    exit 2
  fi
  available=$(df -Pk "$work" | awk 'END {print $4}')
  bytes=$(stat -c %s "$WAL_DIR/$name")
  if [[ "$name" =~ ^[0-9A-F]{24}$ ]]; then
    if (( bytes != mib * 1048576 )); then
      echo "Неверный размер полного сегмента WAL" >&2
      exit 2
    fi
    plain=$(sha256sum < "$WAL_DIR/$name" | cut -c1-64)
    if [ -f "$WAL_DIR/last-segment" ] && [ "$(cat "$WAL_DIR/last-segment")" = "$name" ]; then
      # Сбой между публикацией отметки и удалением исходника. Повтор
      # безопасен только для той же пары локального и удалённого файлов.
      [ -s "$WAL_DIR/last-confirmed" ] || exit 2
      read -r confirmed original encrypted < "$WAL_DIR/last-confirmed"
      [ "$name" = "$confirmed" ] && [ "$plain" = "$original" ] || exit 2
      remote=$(rclone cat "$BACKUP_REMOTE/wal/$name.age" | sha256sum | cut -c1-64)
      [ "$remote" = "$encrypted" ] || exit 2
      stamp last-shipped
      rm -f "$WAL_DIR/$name"
      continue
    fi
  fi
  if ! [[ "$available" =~ ^[0-9]+$ ]] || (( available * 1024 < bytes + bytes / 20 + 1048576 )); then
    echo "Недостаточно свободного места для зашифрованного сегмента" >&2
    exit 2
  fi
  age -r "$BACKUP_RECIPIENT" -o "$work/$name.age" "$WAL_DIR/$name"
  rclone copy "$work/$name.age" "$BACKUP_REMOTE/wal"
  # pipefail не даёт засчитать оборванное чтение даже при совпавшем начале.
  rclone cat "$BACKUP_REMOTE/wal/$name.age" | cmp -s "$work/$name.age" - || {
    echo "Не подтверждён сегмент $name" >&2
    exit 1
  }
  if [[ "$name" =~ ^[0-9A-F]{24}$ ]]; then
    encrypted=$(sha256sum < "$work/$name.age" | cut -c1-64)
    printf '%s %s %s\n' "$name" "$plain" "$encrypted" > "$WAL_DIR/.last-confirmed.tmp"
    mv "$WAL_DIR/.last-confirmed.tmp" "$WAL_DIR/last-confirmed"
    printf '%s\n' "$name" > "$WAL_DIR/.last-segment.tmp"
    mv "$WAL_DIR/.last-segment.tmp" "$WAL_DIR/last-segment"
    stamp last-shipped
  fi
  rm -f "$WAL_DIR/$name" "$work/$name.age"
  shipped=$((shipped + 1))
done < "$work/names"
[ "$shipped" -eq 0 ] || echo "Сегменты журнала выгружены: $shipped"
