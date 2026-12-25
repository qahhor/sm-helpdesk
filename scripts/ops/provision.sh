#!/usr/bin/env bash
# Подготовка сервера портала одной командой (план OPS1, часть Б; решение 0654; ТЗ 13.7-13.9).
#
# Заменяет ручные шаги памятки docs/runbooks/launch.md (разделы 1, 12 и 13): пакеты копий, автоматические обновления
# безопасности, ротация журналов Docker, пользователь выкладки, каталоги с правами, сценарии копий и таймеры systemd
# вместо строк cron. Запускается от root из клона репозитория проверенной версии:
#
#   sudo bash scripts/ops/provision.sh check          только показать расхождения, ничего не менять
#   sudo bash scripts/ops/provision.sh apply          привести сервер к описанному состоянию
#   sudo bash scripts/ops/provision.sh apply --wal    то же и непрерывный архив журнала базы (решение 0039)
#
# Повторный запуск безопасен: сделанное не переделывается. Каждый пункт печатается строкой "есть", "сделано", "нет"
# или "пропущено". Код 0: расхождений нет; 1: остались пункты "нет"; 2: неверный вызов.
#
# Чего сценарий не делает намеренно:
#   - не создаёт и не читает секреты: файлам .env* и secrets/* только ставятся владелец и права 600;
#   - не создаёт backup.env (открытый ключ копий и место выгрузки задаёт администратор, launch.md, раздел 12);
#   - не трогает SSH и сетевой экран: ошибка там закрывает доступ к серверу. Их проверяет server-audit.mjs;
#   - не перезапускает Docker, пока работают контейнеры, и не правит чужой daemon.json;
#   - не удаляет строки cron прежней установки: только называет их.
#
# Переменные:
#   HUB_DIR         каталог портала с compose.prod.yaml (по умолчанию /opt/smartup-hub)
#   BACKUP_DIR      каталог копий на сервере (по умолчанию /var/backups/smartup-hub)
#   DEPLOY_USER     пользователь выкладки (по умолчанию deploy)
#   PROVISION_ROOT  приставка к /etc для проверки сценария в песочнице (по умолчанию пусто)
set -euo pipefail

HUB_DIR="${HUB_DIR:-/opt/smartup-hub}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/smartup-hub}"
DEPLOY_USER="${DEPLOY_USER:-deploy}"
ETC="${PROVISION_ROOT:-}/etc"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Сценарии, которые работают на сервере портала. Сценарии узла копирования вложений ставятся отдельно
# (docs/runbooks/attachment-backup.md).
SCRIPTS=(backup.sh audit-export.sh wal-ship.sh wal-status.sh base-backup.sh restore-pitr.sh host-watch.sh domain-certs.sh server-audit.mjs)
TIMERS_ALWAYS=(hub-host-watch hub-domain-certs)
TIMERS_COPIES=(hub-backup hub-audit-export)
TIMERS_WAL=(hub-wal-ship hub-base-backup)
# Пользователь postgres в образе базы: сегменты журнала пишет он (compose.prod.yaml).
PG_OWNER="999:999"

usage() {
  echo "Вызов: provision.sh check | apply [--wal]" >&2
  exit 2
}

MODE="${1:-}"
WAL=0
case "$MODE" in check | apply) ;; *) usage ;; esac
shift
for arg in "$@"; do
  case "$arg" in --wal) WAL=1 ;; *) usage ;; esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "Запускать от root: sudo bash scripts/ops/provision.sh $MODE" >&2
  exit 2
fi

FAILED=0
say() { printf '%s  %s\n' "$1" "$2"; }
miss() {
  say "нет" "$1"
  FAILED=1
}

# Пункт: проверка, при apply исправление и повторная проверка. Проверка и исправление: имена функций без аргументов.
step() {
  local name="$1" probe="$2" fix="$3" hint="$4"
  if "$probe"; then
    say "есть" "$name"
  elif [ "$MODE" = apply ] && [ -n "$fix" ] && "$fix" && "$probe"; then
    say "сделано" "$name"
  else
    miss "$name: $hint"
  fi
}

owner_mode() { stat -c '%u:%g %a' -- "$1" 2> /dev/null; }

# Каталог с владельцем и правами. Владелец меняется только у самого каталога, не у содержимого: рекурсивная смена
# отдала бы каталог архива журнала базы не тому пользователю.
dir_step() {
  local name="$1" path="$2" owner="$3" mode="$4"
  if [ -d "$path" ] && [ "$(owner_mode "$path")" = "$owner $mode" ]; then
    say "есть" "$name"
  elif [ "$MODE" = apply ] && mkdir -p "$path" && chown "$owner" "$path" && chmod "$mode" "$path"; then
    say "сделано" "$name"
  else
    miss "$name: нужен каталог $path, владелец $owner, права $mode"
  fi
}

# --- Пакеты и настройки системы -----------------------------------------------------------------------------------

APT_UPDATED=0
apt_install() {
  if [ "$APT_UPDATED" = 0 ]; then
    apt-get update -q > /dev/null || return 1
    APT_UPDATED=1
  fi
  DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" > /dev/null
}

has_copy_tools() { command -v age > /dev/null && command -v rclone > /dev/null; }
install_copy_tools() { apt_install age rclone; }
step "пакеты копий age и rclone" has_copy_tools install_copy_tools "sudo apt install -y age rclone"

AUTO_UPGRADES="$ETC/apt/apt.conf.d/20auto-upgrades"
has_auto_upgrades() { grep -qs 'APT::Periodic::Unattended-Upgrade "1"' "$AUTO_UPGRADES"; }
set_auto_upgrades() {
  apt_install unattended-upgrades || return 1
  mkdir -p "$(dirname "$AUTO_UPGRADES")"
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > "$AUTO_UPGRADES"
}
step "автоматические обновления безопасности" has_auto_upgrades set_auto_upgrades "sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades"

has_docker() { command -v docker > /dev/null && docker compose version > /dev/null 2>&1; }
step "Docker Engine и Compose" has_docker "" "установить по официальной инструкции Docker для Ubuntu (launch.md, раздел 1)"

# Ротация журналов Docker (ТЗ 13.8). Существующий файл с другими настройками не перезаписывается.
DAEMON_JSON="$ETC/docker/daemon.json"
has_log_rotation() { grep -qs '"max-size"' "$DAEMON_JSON" && grep -qs '"max-file"' "$DAEMON_JSON"; }
set_log_rotation() {
  [ ! -e "$DAEMON_JSON" ] || return 1
  mkdir -p "$(dirname "$DAEMON_JSON")"
  printf '{ "log-driver": "json-file", "log-opts": { "max-size": "50m", "max-file": "10" } }\n' > "$DAEMON_JSON"
  DOCKER_RESTART=1
}
DOCKER_RESTART=0
step "ротация журналов Docker (daemon.json)" has_log_rotation set_log_rotation "добавить в $DAEMON_JSON log-driver json-file и log-opts max-size 50m, max-file 10, затем перезапустить Docker"
if [ "$DOCKER_RESTART" = 1 ]; then
  if [ -z "$(docker ps -q 2> /dev/null)" ]; then
    systemctl restart docker
    say "сделано" "перезапуск Docker с новой настройкой журналов"
  else
    miss "перезапуск Docker: работают контейнеры, перезапустите в окно работ: sudo systemctl restart docker"
  fi
fi

LOGROTATE="$ETC/logrotate.d/smartup-hub"
LOGROTATE_LINE='/var/log/hub-*.log { daily rotate 30 compress missingok notifempty }'
has_logrotate() { grep -qsxF "$LOGROTATE_LINE" "$LOGROTATE"; }
set_logrotate() {
  mkdir -p "$(dirname "$LOGROTATE")"
  printf '%s\n' "$LOGROTATE_LINE" > "$LOGROTATE"
}
step "ротация журналов сценариев (logrotate, 30 суток)" has_logrotate set_logrotate "записать в $LOGROTATE строку: $LOGROTATE_LINE"

# --- Пользователь выкладки и каталоги -------------------------------------------------------------------------------

# Группа docker равна правам root на сервере: ключ этого пользователя только у администраторов выкладки.
has_deploy_user() { id -u "$DEPLOY_USER" > /dev/null 2>&1 && id -nG "$DEPLOY_USER" | tr ' ' '\n' | grep -qx docker; }
add_deploy_user() {
  getent group docker > /dev/null || return 1
  id -u "$DEPLOY_USER" > /dev/null 2>&1 || useradd --create-home --shell /bin/bash "$DEPLOY_USER" || return 1
  usermod -aG docker "$DEPLOY_USER"
}
step "пользователь выкладки $DEPLOY_USER в группе docker" has_deploy_user add_deploy_user "sudo useradd --create-home --shell /bin/bash $DEPLOY_USER && sudo usermod -aG docker $DEPLOY_USER"

if id -u "$DEPLOY_USER" > /dev/null 2>&1; then
  DEPLOY_OWNER="$(id -u "$DEPLOY_USER"):$(id -g "$DEPLOY_USER")"
  dir_step "каталог портала" "$HUB_DIR" "$DEPLOY_OWNER" 750
  dir_step "каталог секретов" "$HUB_DIR/secrets" "$DEPLOY_OWNER" 700
  dir_step "каталог выпусков" "$HUB_DIR/releases" "$DEPLOY_OWNER" 750
  dir_step "каталог комплектов выпуска" "$HUB_DIR/bundles" "$DEPLOY_OWNER" 750
else
  miss "каталоги портала: сначала нужен пользователь выкладки $DEPLOY_USER"
fi
dir_step "каталог копий на сервере" "$BACKUP_DIR" "0:0" 700
if [ "$WAL" = 1 ]; then
  dir_step "каталог архива журнала базы" "$HUB_DIR/wal-archive" "$PG_OWNER" 700
else
  say "пропущено" "архив журнала базы: включается ключом --wal после решения владельца (launch.md, раздел 12)"
fi

# Владелец и права файлов с секретами. Содержимое не читается. Владелец: пользователь выкладки, от его имени
# docker compose читает .env и секреты; таймеры копий идут от root и читают backup.env при любом владельце.
secret_files() {
  local file
  for file in "$HUB_DIR"/.env* "$HUB_DIR"/secrets/* "$HUB_DIR/backup.env" "$HUB_DIR/deploy.env"; do
    [ -f "$file" ] && printf '%s\n' "$file"
  done
  return 0
}
secrets_closed() {
  local file
  while IFS= read -r file; do
    [ "$(owner_mode "$file")" = "$DEPLOY_OWNER 600" ] || return 1
  done < <(secret_files)
}
close_secrets() {
  local file
  while IFS= read -r file; do chown "$DEPLOY_OWNER" "$file" && chmod 600 "$file" || return 1; done < <(secret_files)
}
if [ -n "${DEPLOY_OWNER:-}" ]; then
  step "владелец $DEPLOY_USER и права 600 у файлов настроек и секретов" secrets_closed close_secrets "sudo chown $DEPLOY_USER: $HUB_DIR/.env* $HUB_DIR/secrets/* && sudo chmod 600 $HUB_DIR/.env* $HUB_DIR/secrets/* $HUB_DIR/backup.env"
fi

# --- Сценарии копий и наблюдения ----------------------------------------------------------------------------------

scripts_installed() {
  local name
  for name in "${SCRIPTS[@]}"; do
    cmp -s "$SRC/$name" "$HUB_DIR/$name" && [ "$(owner_mode "$HUB_DIR/$name")" = "0:0 700" ] || return 1
  done
}
install_scripts() {
  local name
  [ -d "$HUB_DIR" ] || return 1
  for name in "${SCRIPTS[@]}"; do
    cp "$SRC/$name" "$HUB_DIR/$name" && chown 0:0 "$HUB_DIR/$name" && chmod 700 "$HUB_DIR/$name" || return 1
  done
}
step "сценарии сервера той же версии, что клон (${SCRIPTS[*]})" scripts_installed install_scripts "скопировать из $SRC в $HUB_DIR, владелец root, права 700"

# --- Таймеры systemd ------------------------------------------------------------------------------------------------

UNIT_DIR="$ETC/systemd/system"
render_unit() { sed "s#/opt/smartup-hub#$HUB_DIR#g" "$1"; }
units_installed() {
  local file
  for file in "$SRC"/systemd/*.service "$SRC"/systemd/*.timer; do
    render_unit "$file" | cmp -s - "$UNIT_DIR/${file##*/}" || return 1
  done
}
install_units() {
  local file
  mkdir -p "$UNIT_DIR"
  for file in "$SRC"/systemd/*.service "$SRC"/systemd/*.timer; do
    render_unit "$file" > "$UNIT_DIR/${file##*/}" || return 1
  done
  systemctl daemon-reload
}
step "файлы служб и таймеров systemd" units_installed install_units "установить файлы из $SRC/systemd в $UNIT_DIR и выполнить systemctl daemon-reload"

timer_step() {
  local timer="$1.timer"
  if systemctl is-enabled --quiet "$timer" 2> /dev/null; then
    say "есть" "таймер $timer"
  elif [ "$MODE" = apply ] && systemctl enable --now "$timer" > /dev/null; then
    say "сделано" "таймер $timer"
  else
    miss "таймер $timer: sudo systemctl enable --now $timer"
  fi
}

for name in "${TIMERS_ALWAYS[@]}"; do timer_step "$name"; done
if [ -f "$HUB_DIR/backup.env" ]; then
  for name in "${TIMERS_COPIES[@]}"; do timer_step "$name"; done
  if [ "$WAL" = 1 ]; then
    for name in "${TIMERS_WAL[@]}"; do timer_step "$name"; done
  fi
else
  miss "таймеры копий (hub-backup.timer, hub-audit-export.timer): нет $HUB_DIR/backup.env. Создайте файл по launch.md, раздел 12, и запустите сценарий снова"
fi

# Строки cron прежней установки запускали бы те же сценарии второй раз.
no_cron_leftovers() { ! crontab -l 2> /dev/null | grep -Eq '(backup|audit-export|wal-ship|base-backup)\.sh'; }
step "в cron root нет строк прежней установки" no_cron_leftovers "" "уберите строки cron со сценариями копий (sudo crontab -e): их заменили таймеры"

echo
if [ "$FAILED" = 0 ]; then
  echo "Расхождений нет. Вручную остаются SSH, сетевой экран хостинга и секреты; затем проверка: sudo node $HUB_DIR/server-audit.mjs"
else
  echo "Остались пункты \"нет\". После исправления запустите сценарий снова."
fi
exit "$FAILED"
