#!/usr/bin/env bash
# Учебный стенд по compose.prod.yaml на машине разработчика (план RD1, шаг А6; решение 0401): восстановление из копии
# по docs/runbooks/restore.md, замер потоков чата и скан OWASP ZAP. Только localhost: на сервере работают памятки.
#
#   HUB_IMAGE=smartuphub:local docker/drill/drill.sh <команда>
#
#   up                 каталог стенда, секреты, база, миграции, Caddy, портал и фоновый процесс
#   load <потоков>     учебный сервер Smartup, клиенты и замер scripts/load/live-chat.mjs через Caddy
#   data <обращений>   учебные обращения за 3 года и по 8 сообщений (после load: нужна организация)
#   backup             фоновый процесс стоп, отметка и сверка строк, копия scripts/ops/backup.sh с настоящим age
#   crash              авария: тома и каталог стенда удаляются, остаются копия, ключ и секреты ("менеджер паролей")
#   restore            шаги 1-7 памятки с временем каждого шага и сверкой строк с моментом копии
#   zap <baseline|full> скан OWASP ZAP (образ zaproxy/zap-stable) против https://localhost/ru
#   down               всё удалить, ключ затереть
#
# Каталоги: DRILL_DIR (по умолчанию .storage/drill): stand (сервер), vault (секреты), bucket (бакет копий), zap.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DRILL_DIR=${DRILL_DIR:-$ROOT/.storage/drill}
STAND=$DRILL_DIR/stand VAULT=$DRILL_DIR/vault BUCKET=$DRILL_DIR/bucket
KEY=/dev/shm/hub-drill-key.txt
PROJECT=hubdrill
export HUB_DOMAIN=${HUB_DOMAIN:-localhost}

usage() {
  echo "Команды: up | load <потоков> | data <обращений> | backup | crash | restore | zap <baseline|full> | down" >&2
  exit 2
}
[ $# -ge 1 ] || usage
if [ -z "${HUB_IMAGE:-}" ]; then
  echo "Задайте HUB_IMAGE: образ портала, например docker build -t smartuphub:local ." >&2
  exit 2
fi
if [ "$HUB_DOMAIN" != localhost ]; then
  echo "Учебный стенд работает только на localhost, а не на $HUB_DOMAIN: на сервере действуют памятки docs/runbooks" >&2
  exit 2
fi
export HUB_IMAGE

hubc() { docker compose -p "$PROJECT" -f "$STAND/compose.prod.yaml" -f "$STAND/compose.drill.yaml" "$@"; }
psql_su() { docker exec -i "$PROJECT-postgres-1" psql -U postgres -d hub -At "$@"; }
T0=$(date +%s.%N)
step() { printf '%7.1f с  %s\n' "$(echo "$(date +%s.%N) - $T0" | bc)" "$1"; }
wait_ready() { until curl -sfk "https://localhost$1" >/dev/null 2>&1; do sleep 1; done; }

# Файлы сервера из репозитория и секретов. Caddy отвечает и без имени узла в TLS: Java (ZAP) не шлёт SNI для localhost.
stand_files() {
  mkdir -p "$STAND" && chmod 700 "$STAND"
  cp "$ROOT/compose.prod.yaml" "$ROOT/docker/drill/compose.drill.yaml" "$STAND/"
  { printf '{\n\tdefault_sni localhost\n}\n\n'; cat "$ROOT/Caddyfile"; } > "$STAND/Caddyfile"
  cp -a "$VAULT/.env" "$VAULT/.env.migrate" "$VAULT/.env.bootstrap" "$VAULT/secrets" "$STAND/"
  chmod 600 "$STAND"/.env* "$STAND/secrets/pg_superuser"
}

new_secrets() {
  mkdir -p "$VAULT/secrets" && chmod 700 "$VAULT"
  local pg owner app auth
  pg=$(openssl rand -hex 24) owner=$(openssl rand -hex 24) app=$(openssl rand -hex 24) auth=$(openssl rand -hex 24)
  printf '%s' "$pg" > "$VAULT/secrets/pg_superuser"
  cat > "$VAULT/.env" <<EOF
NODE_ENV=production
HUB_URL=https://localhost
HUB_DOMAIN=localhost
DATABASE_URL_APP=postgres://hub_app:$app@postgres:5432/hub
DATABASE_URL_AUTH=postgres://hub_auth:$auth@postgres:5432/hub
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
ENCRYPTION_KEY=$(openssl rand -base64 32)
EMBED_TOKEN_SECRET=$(openssl rand -base64 32)
REPLY_HMAC_SECRET=$(openssl rand -hex 32)
REPLY_DOMAIN=reply.localhost
MAIL_TRANSPORT=file
MAIL_FILE_DIR=/data/mail
FILE_STORAGE=local
FILE_STORAGE_DIR=/data/attachments
EMBEDDINGS=stub
HUB_SHOWCASE=0
PUBLIC_INDEXING=false
LOG_FORMAT=json
EOF
  echo "DATABASE_URL_OWNER=postgres://hub_owner:$owner@postgres:5432/hub" > "$VAULT/.env.migrate"
  printf 'DATABASE_URL_SUPERUSER=postgres://postgres:%s@postgres:5432/postgres\nHUB_OWNER_PASSWORD=%s\nHUB_APP_PASSWORD=%s\nHUB_AUTH_PASSWORD=%s\n' "$pg" "$owner" "$app" "$auth" > "$VAULT/.env.bootstrap"
  chmod 600 "$VAULT"/.env* "$VAULT/secrets/pg_superuser"
}

start_services() {
  hubc --profile tools run --rm files-init >/dev/null 2>&1
  hubc up -d caddy web worker >/dev/null 2>&1
  wait_ready /api/ready
}

case "$1" in
  up)
    [ -f "$VAULT/.env" ] || new_secrets
    stand_files
    hubc up -d postgres >/dev/null 2>&1
    until hubc exec -T postgres pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
    hubc run --rm bootstrap 2>&1 | tail -1
    hubc run --rm migrate 2>&1 | tail -1
    start_services
    step "стенд готов: https://localhost, $(curl -sk https://localhost/api/ready)"
    ;;
  load)
    streams=${2:-500}
    if ! hubc exec -T web node hub.mjs server:list | grep -q drill; then
      url=https://localhost:9443
      hubc exec -T -e HUB_OAUTH_CLIENT_SECRET="$(openssl rand -hex 16)" web node hub.mjs server:add --code drill --name 'Учебный сервер' \
        --base-url $url --issuer $url --client-id drill --default \
        --endpoints "{\"authorization\":\"$url/a\",\"token\":\"$url/t\",\"userinfo\":\"$url/u\",\"jwks\":\"$url/j\"}" >/dev/null
      hubc exec -T web node hub.mjs server:widget --code drill --key-mode secret >/dev/null
    fi
    hubc exec -T web node hub.mjs load:prepare --streams "$streams" --server drill --out /tmp/hub-load.json | head -1
    install -m 600 /dev/null "$DRILL_DIR/hub-load.json"
    docker exec "$PROJECT-web-1" cat /tmp/hub-load.json > "$DRILL_DIR/hub-load.json"
    docker cp "$PROJECT-caddy-1:/data/caddy/pki/authorities/local/root.crt" "$DRILL_DIR/caddy-root.crt" >/dev/null
    NODE_EXTRA_CA_CERTS="$DRILL_DIR/caddy-root.crt" node "$ROOT/scripts/load/live-chat.mjs" --file "$DRILL_DIR/hub-load.json" --rounds 10 --hold 60
    rm -f "$DRILL_DIR/hub-load.json"
    ;;
  data)
    count=${2:-20000}
    psql_su -v n="$count" < "$ROOT/docker/drill/data.sql" | tail -2
    step "в базе: $(psql_su -c "select count(*) || ' обращений, ' || (select count(*) from hdt_ticket_messages) || ' сообщений, ' || pg_size_pretty(pg_database_size('hub')) from hdt_tickets")"
    ;;
  backup)
    # Фоновый процесс остановлен: его минутные задачи (автозакрытие, напоминания) меняли бы строки между сверкой и копией.
    hubc stop worker >/dev/null 2>&1
    psql_su -c "with t as (select org_id, author_id from hdt_tickets order by created_on limit 1) insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source) select org_id, author_id, 'bug', 'minor', 'p3', 'Последнее перед аварией', 'Отметка учения восстановления', 'ru', 'portal' from t returning 'отметка SUP-' || number"
    psql_su < "$ROOT/docker/drill/counts.sql" > "$DRILL_DIR/counts-before.txt"
    [ -f "$KEY" ] || age-keygen -o "$KEY" 2>/dev/null
    mkdir -p "$BUCKET" "$DRILL_DIR/backups"
    BACKUP_RECIPIENT=$(age-keygen -y "$KEY") BACKUP_REMOTE="$BUCKET" HUB_DIR="$STAND" BACKUP_DIR="$DRILL_DIR/backups" COMPOSE_PROJECT_NAME=$PROJECT \
      bash "$ROOT/scripts/ops/backup.sh" | tail -1
    hubc start worker >/dev/null 2>&1
    step "копия готова"
    ;;
  crash)
    hubc --profile tools down -v >/dev/null 2>&1
    rm -rf "$STAND" "$DRILL_DIR/restore-dl"
    step "авария: тома и каталог сервера удалены; копия в $BUCKET, ключ в $KEY, секреты в $VAULT"
    ;;
  restore)
    step "начало"
    stand_files
    step "1. файлы и секреты на месте"
    hubc up -d postgres >/dev/null 2>&1
    until hubc exec -T postgres pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
    hubc run --rm bootstrap 2>&1 | tail -1
    step "2. база и роли созданы"
    mkdir -p "$DRILL_DIR/restore-dl" && cp "$BUCKET"/hub-*.dump.age "$DRILL_DIR/restore-dl/"
    file=$(ls -1 "$DRILL_DIR"/restore-dl/hub-*.dump.age | tail -1)
    install -m 600 /dev/null /dev/shm/key.txt && cat "$KEY" > /dev/shm/key.txt
    step "3. копия $(basename "$file") ($(du -h "$file" | cut -f1)) и ключ на месте"
    age -d -i /dev/shm/key.txt "$file" | hubc exec -T postgres pg_restore -U postgres -d hub --clean --if-exists --exit-on-error --transaction-size=200
    step "4. pg_restore закончен"
    shred -u /dev/shm/key.txt
    step "5. ключ удалён"
    hubc run --rm migrate 2>&1 | tail -1
    psql_su < "$ROOT/docker/drill/counts.sql" > "$DRILL_DIR/counts-after.txt"
    if diff "$DRILL_DIR/counts-before.txt" "$DRILL_DIR/counts-after.txt"; then step "6а. строки $(wc -l < "$DRILL_DIR/counts-after.txt") таблиц совпали с моментом копии"; else step "6а. СТРОКИ НЕ СОВПАЛИ"; exit 1; fi
    start_services
    step "6. миграции, портал: $(curl -sk https://localhost/api/ready)"
    step "7. RLS без FORCE: $(psql_su -c "select count(*) from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace and not (relrowsecurity and relforcerowsecurity)") таблиц; счётчики идей: $(psql_su -c "select string_agg(distinct pg_get_userbyid(proowner), ',') from pg_proc where pronamespace = 'app'::regnamespace and proname like 'hdi\_%' and prosecdef"); $(psql_su -c "select count(*) || ' отметок аварии' from hdt_tickets where title = 'Последнее перед аварией'")"
    # Отметка фонового процесса восстановлена из копии: ждём новую, а не ту, что была в копии.
    until docker logs "$PROJECT-worker-1" 2>&1 | grep -q 'Фоновый процесс запущен'; do sleep 2; done
    wait_ready /api/ready/worker
    step "7. фоновый процесс запущен: $(curl -sk https://localhost/api/ready/worker)"
    ;;
  zap)
    mode=${2:-baseline}
    case "$mode" in baseline) scan=zap-baseline.py ;; full) scan=zap-full-scan.py ;; *) usage ;; esac
    mkdir -p "$DRILL_DIR/zap" && chmod 777 "$DRILL_DIR/zap"
    docker run --rm --network host -v "$DRILL_DIR/zap:/zap/wrk:rw" zaproxy/zap-stable "$scan" \
      -t https://localhost/ru -m 5 -j -r "$mode.html" -J "$mode.json" -w "$mode.md" -I ${ZAP_ARGS:-} | tail -3
    step "отчёт: $DRILL_DIR/zap/$mode.md"
    ;;
  down)
    if [ -d "$STAND" ]; then hubc --profile tools down -v >/dev/null 2>&1 || true; fi
    [ -f "$KEY" ] && shred -u "$KEY"
    rm -rf "$DRILL_DIR"
    step "стенд удалён"
    ;;
  *) usage ;;
esac
