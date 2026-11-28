#!/usr/bin/env bash
# Выкладка новой версии портала и откат на сервере (ТЗ 13.6, шаги 7-8; решение 0187).
#
# Запускает GitHub Actions (.github/workflows/deploy.yml) по SSH или администратор вручную. Образ собирается на
# сервере и запускается по идентификатору (решение 0038, реестра нет). Ручной порядок тех же шагов и откат базы:
# docs/runbooks/launch.md, раздел 13, и docs/runbooks/rollback.md.
#
#   deploy.sh deploy <тег>            собрать образ тега, миграции от hub_owner, перезапуск, /api/ready; при неудаче
#                                     вернуть прежний образ
#   deploy.sh rollback                вернуть предыдущий выпуск из releases/previous
#   deploy.sh record <тег> <sha256:>  записать выпуск, запущенный вручную по памятке (первый запуск)
#   deploy.sh status                  показать текущий и предыдущий выпуски
#
# Выпуск записан строкой "<тег> <идентификатор образа> <версия схемы pg-boss>" в releases/current и
# releases/previous. Версия схемы нужна для отката: код прежней версии pg-boss на новой схеме не стартует
# (решение 0183), такой откат сценарий не делает.
#
# Переменные (файл $HUB_DIR/deploy.env, права 600; секретов в нём нет, пароли базы в .env.migrate):
#   HUB_DOMAIN        домен портала. Обязателен
#   HUB_DIR           каталог с compose.prod.yaml (по умолчанию /opt/smartup-hub)
#   HUB_SRC           клон репозитория для сборки (по умолчанию $HUB_DIR/src)
#   HUB_READY_URL     адрес проверки готовности (по умолчанию https://$HUB_DOMAIN/api/ready)
#   HUB_NODE_IMAGE    базовый образ Node.js, если Docker Hub недоступен (launch.md, шаг 7)
#   COMPOSE_PROFILES  профили compose, например replica или search; читает сам docker compose
#   READY_ATTEMPTS    сколько раз спросить /api/ready с паузой 5 секунд (по умолчанию 36, три минуты)
set -euo pipefail

HUB_DIR="${HUB_DIR:-/opt/smartup-hub}"
if [ -f "$HUB_DIR/deploy.env" ]; then
  # shellcheck disable=SC1091
  . "$HUB_DIR/deploy.env"
fi
HUB_SRC="${HUB_SRC:-$HUB_DIR/src}"
READY_ATTEMPTS="${READY_ATTEMPTS:-36}"
RELEASES="$HUB_DIR/releases"
TAG_RE='^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$'
ID_RE='^sha256:[0-9a-f]{64}$'
# Файлы развёртывания, которые приходят из репозитория. Их смена требует пересоздать все службы (решение 0038).
DEPLOY_FILES=(compose.prod.yaml Caddyfile)

fail() {
  echo "$1" >&2
  exit "${2:-1}"
}

compose() {
  docker compose -f "$HUB_DIR/compose.prod.yaml" "$@"
}

# Службы, которые перезапускаются при обычной выкладке: портал (и его вторая копия) и фоновый процесс.
app_services() {
  if [[ ",${COMPOSE_PROFILES:-}," == *,replica,* ]]; then echo web web2 worker; else echo web worker; fi
}

pgboss_version() {
  HUB_IMAGE="$1" compose exec -T postgres psql -U postgres -d hub -tAc 'select version from pgboss.version' | tr -d '[:space:]'
}

read_release() {
  [ -s "$RELEASES/$1" ] || return 1
  read -r REL_TAG REL_ID REL_PGBOSS < "$RELEASES/$1"
  [[ "$REL_TAG" =~ $TAG_RE && "$REL_ID" =~ $ID_RE ]] || fail "Запись выпуска $RELEASES/$1 повреждена: $(cat "$RELEASES/$1")"
}

lock() {
  mkdir -p "$RELEASES"
  exec 9> "$RELEASES/.lock"
  flock -n 9 || fail "Другая выкладка или откат уже идёт ($RELEASES/.lock)"
}

# Портал отвечает "ready" и web работает именно на этом образе: метку можно переставить, идентификатор нет.
wait_ready() {
  local image="$1" url="${HUB_READY_URL:-https://${HUB_DOMAIN:?задайте HUB_DOMAIN в deploy.env}/api/ready}" body running
  for _ in $(seq 1 "$READY_ATTEMPTS"); do
    running=$(docker inspect --format '{{.Image}}' "$(HUB_IMAGE="$image" compose ps -q web)" 2> /dev/null || true)
    if [ "$running" = "$image" ] && body=$(curl -fsS --max-time 5 "$url" 2> /dev/null) && [[ "$body" == *'"status":"ready"'* ]]; then
      return 0
    fi
    sleep 5
  done
  return 1
}

# Файлы развёртывания из тега $1: копируются, если отличаются. Печатает 1, если что-то изменилось.
sync_deploy_files() {
  local tag="$1" changed=0 file tmp
  for file in "${DEPLOY_FILES[@]}"; do
    tmp=$(mktemp)
    git -C "$HUB_SRC" show "refs/tags/$tag:$file" > "$tmp"
    if ! cmp -s "$tmp" "$HUB_DIR/$file"; then
      install -m 644 "$tmp" "$HUB_DIR/$file"
      changed=1
    fi
    rm -f "$tmp"
  done
  echo "$changed"
}

start_app() {
  local image="$1" full="$2"
  # shellcheck disable=SC2046
  if [ "$full" = 1 ]; then HUB_IMAGE="$image" compose up -d; else HUB_IMAGE="$image" compose up -d $(app_services); fi
}

cmd_deploy() {
  local tag="${1:-}" commit new_id before after full
  [[ "$tag" =~ $TAG_RE ]] || fail "Тег выпуска должен быть вида v1.2.3: '$tag'"
  read_release current || fail "Нет записи текущего выпуска $RELEASES/current: после первого запуска по памятке выполните deploy.sh record <тег> <идентификатор образа>"
  lock
  local old_tag="$REL_TAG" old_id="$REL_ID"

  git -C "$HUB_SRC" fetch --quiet --force --tags origin
  commit=$(git -C "$HUB_SRC" rev-parse --verify "refs/tags/$tag^{commit}")
  git -C "$HUB_SRC" checkout --quiet --detach "$commit"
  docker build ${HUB_NODE_IMAGE:+--build-arg "NODE_IMAGE=$HUB_NODE_IMAGE"} --label "org.opencontainers.image.revision=$commit" --tag "smartup-hub:$tag" "$HUB_SRC" \
    || fail "Сборка образа $tag не удалась: службы не перезапускались"
  new_id=$(docker image inspect --format '{{.Id}}' "smartup-hub:$tag")
  [[ "$new_id" =~ $ID_RE ]] || fail "Неожиданный идентификатор образа: $new_id"
  echo "Образ $tag: $new_id (коммит $commit)"

  before=$(pgboss_version "$old_id")
  # Миграции отдельным одноразовым контейнером от hub_owner (.env.migrate), новым образом, до перезапуска.
  HUB_IMAGE="$new_id" compose --profile tools run --rm -T migrate \
    || fail "Миграции версии $tag не прошли: службы работают на прежнем образе $old_tag. Миграции совместимы с прежним кодом (ТЗ 13.6)"
  after=$(pgboss_version "$new_id")

  full=$(sync_deploy_files "$tag")
  start_app "$new_id" "$full"
  if wait_ready "$new_id"; then
    cp "$RELEASES/current" "$RELEASES/previous"
    echo "$tag $new_id $after" > "$RELEASES/current"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) deploy $tag $new_id pgboss=$after" >> "$RELEASES/history.log"
    echo "Выкладка $tag готова: /api/ready отвечает, web работает на $new_id"
    return 0
  fi

  if [ "$before" != "$after" ]; then
    # Работает новый образ, схема уже новая: выпуск записывается как текущий, прежний как предыдущий. Тогда
    # deploy.sh rollback откажет, пока план отката pg-boss не вернёт схему, а после него вернёт прежний образ.
    cp "$RELEASES/current" "$RELEASES/previous"
    echo "$tag $new_id $after" > "$RELEASES/current"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) unready $tag $new_id pgboss=$before->$after" >> "$RELEASES/history.log"
    fail "Версия $tag не ответила на /api/ready, а схема pg-boss изменилась ($before -> $after): прежний образ $old_tag с ней не стартует (решение 0183). Автоматический откат не выполнен. Порядок: docs/runbooks/rollback.md, раздел \"Откат после смены схемы pg-boss\"" 2
  fi
  echo "Версия $tag не ответила на /api/ready: возвращаю прежний образ $old_tag ($old_id)" >&2
  full=$(sync_deploy_files "$old_tag")
  start_app "$old_id" "$full"
  wait_ready "$old_id" || fail "Прежний образ $old_tag тоже не ответил на /api/ready: docs/runbooks/rollback.md"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) failed $tag $new_id, back to $old_tag" >> "$RELEASES/history.log"
  fail "Выкладка $tag отменена, работает прежний образ $old_tag"
}

cmd_rollback() {
  read_release previous || fail "Нет записи предыдущего выпуска $RELEASES/previous: откатываться не на что"
  local prev_tag="$REL_TAG" prev_id="$REL_ID" prev_pgboss="$REL_PGBOSS" now full
  read_release current || fail "Нет записи текущего выпуска $RELEASES/current"
  local cur_id="$REL_ID"
  lock
  docker image inspect "$prev_id" > /dev/null 2>&1 || fail "Образа $prev_id ($prev_tag) на сервере нет: соберите тег заново (launch.md, шаг 7)"
  now=$(pgboss_version "$cur_id")
  if [ -n "$prev_pgboss" ] && [ "$now" != "$prev_pgboss" ]; then
    fail "Схема pg-boss в базе $now, выпуск $prev_tag работал на $prev_pgboss: его код на этой схеме не стартует (решение 0183). Сначала план отката библиотеки getRollbackPlans от hub_owner, docs/runbooks/rollback.md, раздел \"Откат после смены схемы pg-boss\"" 2
  fi
  full=$(sync_deploy_files "$prev_tag")
  start_app "$prev_id" "$full"
  wait_ready "$prev_id" || fail "Выпуск $prev_tag не ответил на /api/ready: docs/runbooks/rollback.md"
  cp "$RELEASES/current" "$RELEASES/current.tmp"
  cp "$RELEASES/previous" "$RELEASES/current"
  mv "$RELEASES/current.tmp" "$RELEASES/previous"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) rollback to $prev_tag $prev_id" >> "$RELEASES/history.log"
  echo "Откат готов: работает $prev_tag ($prev_id)"
}

cmd_record() {
  local tag="${1:-}" id="${2:-}" version
  [[ "$tag" =~ $TAG_RE ]] || fail "Тег выпуска должен быть вида v1.2.3: '$tag'"
  [[ "$id" =~ $ID_RE ]] || fail "Нужен идентификатор образа вида sha256:..., не метка: '$id'"
  lock
  docker image inspect "$id" > /dev/null || fail "Образа $id на сервере нет"
  version=$(pgboss_version "$id")
  echo "$tag $id $version" > "$RELEASES/current"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) record $tag $id pgboss=$version" >> "$RELEASES/history.log"
  echo "Записан текущий выпуск $tag ($id)"
}

case "${1:-}" in
  deploy) cmd_deploy "${2:-}" ;;
  rollback) cmd_rollback ;;
  record) cmd_record "${2:-}" "${3:-}" ;;
  status)
    for name in current previous; do echo "$name: $(cat "$RELEASES/$name" 2> /dev/null || echo нет)"; done
    ;;
  *) fail "Использование: deploy.sh deploy <тег> | rollback | record <тег> <sha256:...> | status" ;;
esac
