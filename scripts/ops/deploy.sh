#!/usr/bin/env bash
# Выкладка новой версии портала и откат на сервере (ТЗ 13.6, шаги 7-8; решение 0187).
#
# Запускает администратор по SSH после проверки выпуска на своей машине (node scripts/ops/release-check.mjs <тег>;
# выкладка только вручную, решение 0575, п. 19). Образ загружается из проверенного архива единого выпуска
# по решению 0651. Порядок передачи и откат базы:
# docs/runbooks/launch.md, раздел 13, и docs/runbooks/rollback.md.
#
#   deploy.sh prepare <тег>           проверить комплект и установить файлы до первого запуска
#   deploy.sh preflight <тег> <sha256:>  до первой миграции проверить окружение и оба прокси
#   deploy.sh deploy <тег>            загрузить архив тега, миграции от hub_owner, перезапуск, /api/ready; при неудаче
#                                     вернуть прежний образ
#   deploy.sh rollback                вернуть предыдущий выпуск из releases/previous
#   deploy.sh rollback <тег>          вернуть более ранний выпуск из releases/history.log, без миграций (решение 0228)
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
#   HUB_SRC           клон для сверки тегов и порядка коммитов (по умолчанию $HUB_DIR/src)
#   HUB_READY_URL     адрес проверки готовности (по умолчанию https://$HUB_DOMAIN/api/ready)
#   COMPOSE_PROFILES  профили compose, например replica или search; читает сам docker compose
#   READY_ATTEMPTS    сколько раз спросить /api/ready с паузой 5 секунд (по умолчанию 36, три минуты)
set -euo pipefail

HUB_DIR="${HUB_DIR:-/opt/smartup-hub}"
if [ -f "$HUB_DIR/deploy.env" ]; then
  # shellcheck disable=SC1091
  . "$HUB_DIR/deploy.env"
  if [ -n "${COMPOSE_PROFILES:-}" ]; then export COMPOSE_PROFILES; fi
fi
HUB_SRC="${HUB_SRC:-$HUB_DIR/src}"
READY_ATTEMPTS="${READY_ATTEMPTS:-36}"
RELEASES="$HUB_DIR/releases"
TAG_RE='^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$'
ID_RE='^sha256:[0-9a-f]{64}$'
# Файлы развёртывания, которые приходят в проверенном комплекте. Их смена требует пересоздать все службы (решение 0038).
DEPLOY_FILES=(compose.prod.yaml Caddyfile docker/kb-export/Caddyfile.gate)

fail() {
  echo "$1" >&2
  exit "${2:-1}"
}

compose() {
  docker compose -f "$HUB_DIR/compose.prod.yaml" "$@"
}

# Службы, которые перезапускаются при обычной выкладке: портал (и его вторая копия) и фоновый процесс.
app_services() {
  local active
  active=$(compose config --services) || return 1
  if [[ ",${COMPOSE_PROFILES:-}," == *,replica,* ]] || grep -qx web2 <<< "$active"; then
    echo web web2 worker
  else
    local replica
    replica=$(compose --profile replica ps -q web2) || return 1
    [ -z "$replica" ] || { echo "Активна web2 без профиля replica" >&2; return 1; }
    echo web worker
  fi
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

# Ответ внешнего адреса может прийти от старой копии. Сначала проверяем
# идентификатор и локальную готовность каждого обслуживающего процесса.
instances_ready() {
  local image="$1" service cid services
  services=$(HUB_IMAGE="$image" app_services) || return 1
  for service in $services; do
    cid=$(HUB_IMAGE="$image" compose ps -q "$service") || return 1
    [ -n "$cid" ] && [ "$(docker inspect --format '{{.Image}}' "$cid")" = "$image" ] || return 1
    if [ "$service" = worker ]; then
      docker exec "$cid" node scripts/worker-healthcheck.mjs || return 1
    else
      docker exec "$cid" node -e 'fetch("http://127.0.0.1:3000/api/ready",{signal:AbortSignal.timeout(3000)}).then(async r=>{if(!r.ok||(await r.json()).status!=="ready") process.exit(1)}).catch(()=>process.exit(1))' || return 1
    fi
  done
  HUB_IMAGE="$image" compose exec -T caddy cat /etc/caddy/Caddyfile | cmp -s - "$HUB_DIR/Caddyfile" || return 1
  HUB_IMAGE="$image" compose exec -T export-gate cat /etc/caddy/Caddyfile | cmp -s - "$HUB_DIR/docker/kb-export/Caddyfile.gate" || return 1
}

wait_ready() {
  local image="$1" url="${HUB_READY_URL:-https://${HUB_DOMAIN:?задайте HUB_DOMAIN в deploy.env}/api/ready}" body
  for _ in $(seq 1 "$READY_ATTEMPTS"); do
    if instances_ready "$image" && body=$(curl -fsS --max-time 5 "$url" 2> /dev/null) && [[ "$body" == *'"status":"ready"'* ]]; then
      return 0
    fi
    sleep 5
  done
  return 1
}

# Читаем и проверяем весь комплект до замены первого файла. Источником
# служит один и тот же снимок, в том числе при возврате на прежнюю версию.
stage_files() {
  local tag="$1" image="$2" dir="$3" file service
  checked_bundle "$tag" "$image" "$dir" || return 1
  image="$CHECKED_IMAGE"
  HUB_IMAGE="$image" docker compose --project-directory "$HUB_DIR" -f "$dir/compose.prod.yaml" --profile tools config --quiet || return 1
  for service in caddy export-gate; do
    file=Caddyfile
    if [ "$service" = export-gate ]; then file=docker/kb-export/Caddyfile.gate; fi
    HUB_IMAGE="$image" docker compose --project-directory "$HUB_DIR" -f "$dir/compose.prod.yaml" run --rm --no-deps -T \
      -v "$dir/$file:/etc/caddy/Caddyfile:ro" "$service" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >&2 || return 1
  done
}

install_files() {
  local dir="$1" changed=0 file
  for file in "${DEPLOY_FILES[@]}"; do
    if ! cmp -s "$dir/$file" "$HUB_DIR/$file"; then
      install -D -m 644 "$dir/$file" "$HUB_DIR/$file" || return 1
      changed=1
    fi
  done
  echo "$changed"
}

sync_deploy_files() {
  local dir
  dir=$(mktemp -d) || return 1
  trap 'rm -rf "$dir"' EXIT
  stage_files "$1" "$2" "$dir" || exit 1
  install_files "$dir" || exit 1
  rm -rf "$dir"
  trap - EXIT
}

start_app() {
  local image="$1" full="$2"
  local services
  services=$(HUB_IMAGE="$image" app_services) || return 1
  if [ "$full" = 1 ]; then
    HUB_IMAGE="$image" compose up -d || return 1
    HUB_IMAGE="$image" compose up -d --force-recreate --no-deps caddy export-gate
  else
    # shellcheck disable=SC2086
    HUB_IMAGE="$image" compose up -d $services
  fi
}

# Доверенный эталон устанавливает оператор отдельно от переданных файлов.
# Проверяем собственную копию, чтобы между сверкой и загрузкой файл нельзя было заменить.
checked_bundle() {
  local tag="$1" expected="$2" dir="$3" source="$HUB_DIR/bundles/$1" ref="$HUB_DIR/trusted/$1.manifest"
  local format name commit tree image platform migration extra file actual checksum i=1
  local -a lines files=(image.tar sbom.spdx.json "${DEPLOY_FILES[@]}")
  [[ "$tag" =~ $TAG_RE ]] && [ -f "$ref" ] && [ ! -L "$ref" ] || return 1
  mapfile -t lines < "$ref" || return 1
  [ "${#lines[@]}" -eq 6 ] || return 1
  read -r format name commit tree image platform migration extra <<< "${lines[0]}"
  [[ "$format" = RDY1 && "$name" = "$tag" && -z "$extra" && "$image" =~ $ID_RE ]] || return 1
  [[ "$commit" =~ ^[0-9a-f]{40}$ && "$tree" =~ ^[0-9a-f]{40}$ ]] || return 1
  [[ "$platform" =~ ^linux/(amd64|arm64)$ && "$migration" =~ ^[0-9]{4}_[a-z0-9_]+\.sql$ ]] || return 1
  [ -z "$expected" ] || [ "$image" = "$expected" ] || return 1
  [ "$commit" = "$(git -C "$HUB_SRC" rev-parse --verify "refs/tags/$tag^{commit}")" ] || return 1
  [ "$tree" = "$(git -C "$HUB_SRC" rev-parse --verify "refs/tags/$tag^{tree}")" ] || return 1
  mkdir -p "$dir/docker/kb-export" || return 1
  for file in "${files[@]}"; do
    checksum="${lines[$i]:0:64}"
    [[ "$checksum" =~ ^[0-9a-f]{64}$ && "${lines[$i]}" = "$checksum  $file" ]] || return 1
    [ -f "$source/$file" ] && [ -s "$source/$file" ] && [ ! -L "$source/$file" ] || return 1
    cp --reflink=auto "$source/$file" "$dir/$file" || return 1
    printf '%s  %s\n' "$checksum" "$file" | (cd "$dir" && sha256sum --check --strict --status -) || return 1
    i=$((i + 1))
  done
  if [ -z "$expected" ] || ! docker image inspect "$image" > /dev/null 2>&1; then
    docker image load --input "$dir/image.tar" >&2 || return 1
  fi
  actual=$(docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$image") || return 1
  [ "$actual" = "$image $platform" ] || return 1
  CHECKED_IMAGE="$image"
}

cmd_prepare() {
  local tag="${1:-}" file
  [[ "$tag" =~ $TAG_RE ]] || fail "Некорректный тег"
  lock
  [ ! -e "$RELEASES/current" ] && [ ! -e "$RELEASES/unready" ] || fail "Для действующей установки используйте deploy"
  STAGED=$(mktemp -d)
  trap 'rm -rf "$STAGED"' EXIT
  checked_bundle "$tag" "" "$STAGED" || fail "Не удалось проверить комплект $tag"
  for file in "${DEPLOY_FILES[@]}"; do
    if [ -e "$HUB_DIR/$file" ]; then cmp -s "$STAGED/$file" "$HUB_DIR/$file" || fail "Существующий файл отличается: $file"; fi
  done
  install_files "$STAGED" > /dev/null
  echo "HUB_IMAGE=$CHECKED_IMAGE"
}

cmd_deploy() {
  local tag="${1:-}" commit old_commit new_id before after full
  [[ "$tag" =~ $TAG_RE ]] || fail "Тег выпуска должен быть вида v1.2.3: '$tag'"
  lock
  read_release current || fail "Нет записи текущего выпуска $RELEASES/current: после первого запуска по памятке выполните deploy.sh record <тег> <идентификатор образа>"
  [ ! -s "$RELEASES/unready" ] || fail "Сначала восстановите совместимую схему pg-boss и выполните rollback" 2
  local old_tag="$REL_TAG" old_id="$REL_ID"

  git -C "$HUB_SRC" fetch --quiet --tags origin
  commit=$(git -C "$HUB_SRC" rev-parse --verify "refs/tags/$tag^{commit}")
  # Тег старее текущего это откат: в базе уже есть миграции, файлов которых в старом образе нет, и его migrate
  # отказывает ("применена к базе, но файла в каталоге нет"). Отказ здесь, до загрузки образа (решение 0228).
  old_commit=$(git -C "$HUB_SRC" rev-parse --verify "refs/tags/$old_tag^{commit}" 2> /dev/null || true)
  if [ -n "$old_commit" ] && [ "$old_commit" != "$commit" ] && git -C "$HUB_SRC" merge-base --is-ancestor "$commit" "$old_commit"; then
    fail "Тег $tag старее текущего выпуска $old_tag: это откат, а не выкладка. Миграции старого образа на этой базе не пройдут. Откат без миграций: deploy.sh rollback $tag (docs/runbooks/rollback.md, раздел 3)"
  fi
  STAGED=$(mktemp -d)
  trap 'rm -rf "$STAGED"' EXIT
  stage_files "$tag" "" "$STAGED" || fail "Проверка комплекта $tag не пройдена, миграции отменены"
  new_id="$CHECKED_IMAGE"
  docker image inspect "$old_id" > /dev/null || fail "Прежний образ недоступен"
  docker run --rm --network none --read-only --label hlpdsk.group=hlpdsk_tmp_grp --entrypoint node "$old_id" \
    -e "require('node:fs').accessSync('scripts/worker-healthcheck.mjs')" || fail "Прежняя версия требует отдельной процедуры возврата"
  stage_files "$old_tag" "$old_id" "$STAGED/previous" || fail "Проверка комплекта возврата не пройдена"
  local file
  for file in "${DEPLOY_FILES[@]}"; do
    cmp -s "$STAGED/previous/$file" "$HUB_DIR/$file" || fail "Рабочая конфигурация отличается от $old_tag ($file)"
  done
  HUB_IMAGE="$old_id" app_services > /dev/null || fail "Проверьте профили работающих служб"
  before=$(pgboss_version "$old_id") || fail "Не удалось проверить исходную схему pg-boss" 2
  [[ "$before" =~ ^[0-9]+$ && "$before" = "$REL_PGBOSS" ]] || fail "Схема pg-boss расходится с releases/current. Сначала сверка DBA" 2
  # Обновление pg-boss и последующая настройка очередей могут завершиться по-разному.
  # Даже при ошибке мигратора нужно подтвердить совместимость последнего выпуска.
  local migrated=0
  HUB_IMAGE="$new_id" docker compose --project-directory "$HUB_DIR" -f "$STAGED/compose.prod.yaml" --profile tools run --rm --no-deps -T migrate \
    && migrated=1
  after=$(pgboss_version "$new_id") || after=unknown
  [[ "$after" =~ ^[0-9]+$ ]] || after=unknown
  if [ "$migrated" = 0 ] && [ "$after" = "$before" ]; then
    fail "Миграции версии $tag не прошли. Версия pg-boss прежняя, службы не переключались"
  fi

  if [ "$migrated" = 1 ] && [ "$after" != unknown ] && full=$(install_files "$STAGED") && start_app "$new_id" "$full" && wait_ready "$new_id"; then
    cp "$RELEASES/current" "$RELEASES/previous"
    echo "$tag $new_id $after" > "$RELEASES/current"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) deploy $tag $new_id pgboss=$after" >> "$RELEASES/history.log"
    echo "Выкладка $tag готова: /api/ready отвечает, web работает на $new_id"
    return 0
  fi

  if [ "$before" != "$after" ]; then
    # current сохраняет последний подтверждённый выпуск. Отдельная запись блокирует
    # следующие выкладки до ручного возврата схемы и проверки прежнего процесса.
    echo "$tag $new_id $after" > "$RELEASES/unready"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) unready $tag $new_id pgboss=$before->$after" >> "$RELEASES/history.log"
    fail "Не подтверждена готовность $tag. Схема pg-boss изменилась или недоступна ($before -> $after), совместимость $old_tag не подтверждена (решение 0183). Автоматический откат не выполнен. Порядок: docs/runbooks/rollback.md, раздел \"Откат после смены схемы pg-boss\"" 2
  fi
  echo "Версия $tag не ответила на /api/ready: возвращаю прежний образ $old_tag ($old_id)" >&2
  full=$(install_files "$STAGED/previous")
  start_app "$old_id" "$full"
  wait_ready "$old_id" || fail "Прежний образ $old_tag тоже не ответил на /api/ready: docs/runbooks/rollback.md"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) failed $tag $new_id, back to $old_tag" >> "$RELEASES/history.log"
  fail "Выкладка $tag отменена, работает прежний образ $old_tag"
}

cmd_rollback() {
  lock
  if [ -s "$RELEASES/unready" ]; then
    read_release current || fail "Нет последнего проверенного выпуска" 2
    local safe_tag="$REL_TAG" safe_id="$REL_ID" safe_schema="$REL_PGBOSS" changed
    [ -n "$safe_schema" ] && [ "$(pgboss_version "$safe_id")" = "$safe_schema" ] || fail "Сначала верните схему pg-boss по docs/runbooks/rollback.md" 2
    changed=$(sync_deploy_files "$safe_tag" "$safe_id")
    start_app "$safe_id" "$changed"
    wait_ready "$safe_id" || fail "Прежний выпуск не готов" 2
    mv "$RELEASES/unready" "$RELEASES/last-failed"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) recovered $safe_tag $safe_id" >> "$RELEASES/history.log"
    return 0
  fi
  read_release previous || fail "Нет записи предыдущего выпуска $RELEASES/previous: откатываться не на что"
  local prev_tag="$REL_TAG" prev_id="$REL_ID" prev_pgboss="$REL_PGBOSS" now full
  read_release current || fail "Нет записи текущего выпуска $RELEASES/current"
  local cur_id="$REL_ID"
  now=$(pgboss_version "$cur_id")
  if [ -n "$prev_pgboss" ] && [ "$now" != "$prev_pgboss" ]; then
    fail "Схема pg-boss в базе $now, выпуск $prev_tag работал на $prev_pgboss: его код на этой схеме не стартует (решение 0183). Сначала план отката библиотеки getRollbackPlans от hub_owner, docs/runbooks/rollback.md, раздел \"Откат после смены схемы pg-boss\"" 2
  fi
  full=$(sync_deploy_files "$prev_tag" "$prev_id")
  start_app "$prev_id" "$full"
  wait_ready "$prev_id" || fail "Выпуск $prev_tag не ответил на /api/ready: docs/runbooks/rollback.md"
  cp "$RELEASES/current" "$RELEASES/current.tmp"
  cp "$RELEASES/previous" "$RELEASES/current"
  mv "$RELEASES/current.tmp" "$RELEASES/previous"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) rollback to $prev_tag $prev_id" >> "$RELEASES/history.log"
  echo "Откат готов: работает $prev_tag ($prev_id)"
}

# Откат на названный выпуск из журнала выкладок: дальше чем на один выпуск. Миграции не запускаются: прежний код свои
# миграции уже применил, а его migrate на базе с более новыми миграциями отказывает (решение 0228). Совместимость
# миграций с кодом обещана на один выпуск назад (ТЗ 13.6): если более ранний код на этой базе не поднялся,
# возвращается текущий образ, дальше откат базы (docs/runbooks/rollback.md, раздел 5).
cmd_rollback_to() {
  lock
  [ ! -s "$RELEASES/unready" ] || fail "После возврата схемы pg-boss используйте rollback без тега" 2
  local tag="$1" line to_id to_pgboss now full commit
  [[ "$tag" =~ $TAG_RE ]] || fail "Тег выпуска должен быть вида v1.2.3: '$tag'"
  read_release current || fail "Нет записи текущего выпуска $RELEASES/current"
  local cur_tag="$REL_TAG" cur_id="$REL_ID"
  [ "$tag" != "$cur_tag" ] || fail "Выпуск $tag уже работает"
  # Последняя запись выкладки этого тега: "<время> deploy|record <тег> <идентификатор> pgboss=<версия>".
  line=$(awk -v tag="$tag" '($2 == "deploy" || $2 == "record") && $3 == tag { found = $0 } END { print found }' "$RELEASES/history.log" 2> /dev/null || true)
  [ -n "$line" ] || fail "Выпуска $tag нет в журнале $RELEASES/history.log: на этом сервере он не работал, откатываться на него нельзя"
  read -r _ _ _ to_id to_pgboss <<< "$line"
  to_pgboss="${to_pgboss#pgboss=}"
  [[ "$to_id" =~ $ID_RE ]] || fail "Запись выпуска $tag в журнале повреждена: $line"
  now=$(pgboss_version "$cur_id")
  if [ -n "$to_pgboss" ] && [ "$now" != "$to_pgboss" ]; then
    fail "Схема pg-boss в базе $now, выпуск $tag работал на $to_pgboss: его код на этой схеме не стартует (решение 0183). Сначала план отката библиотеки getRollbackPlans от hub_owner, docs/runbooks/rollback.md, раздел \"Откат после смены схемы pg-boss\"" 2
  fi
  full=$(sync_deploy_files "$tag" "$to_id")
  start_app "$to_id" "$full"
  if wait_ready "$to_id"; then
    cp "$RELEASES/current" "$RELEASES/previous"
    echo "$tag $to_id $now" > "$RELEASES/current"
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) rollback to $tag $to_id" >> "$RELEASES/history.log"
    echo "Откат готов: работает $tag ($to_id). Проверьте журналы web и worker: код старше одного выпуска на этой базе не проверялся"
    return 0
  fi
  echo "Выпуск $tag не ответил на /api/ready: возвращаю текущий образ $cur_tag ($cur_id)" >&2
  full=$(sync_deploy_files "$cur_tag" "$cur_id")
  start_app "$cur_id" "$full"
  wait_ready "$cur_id" || fail "Текущий образ $cur_tag тоже не ответил на /api/ready: docs/runbooks/rollback.md"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) failed rollback to $tag $to_id, back to $cur_tag" >> "$RELEASES/history.log"
  fail "Откат на $tag отменён, работает $cur_tag: код этого выпуска на нынешней базе не поднимается. Остаётся откат базы: docs/runbooks/rollback.md, раздел 5"
}

cmd_first_install() {
  local tag="${1:-}" id="${2:-}" mode="$3" version
  [[ "$tag" =~ $TAG_RE ]] || fail "Тег выпуска должен быть вида v1.2.3: '$tag'"
  [[ "$id" =~ $ID_RE ]] || fail "Нужен идентификатор образа вида sha256:..., не метка: '$id'"
  lock
  [ ! -s "$RELEASES/current" ] || fail "Первый выпуск уже записан, используйте deploy"
  docker image inspect "$id" > /dev/null || fail "Образа $id на сервере нет"
  STAGED=$(mktemp -d)
  trap 'rm -rf "$STAGED"' EXIT
  [ ! -s "$RELEASES/unready" ] || fail "Сначала восстановите прежний выпуск" 2
  stage_files "$tag" "$id" "$STAGED" || fail "Не подтверждён комплект или конфигурация $tag"
  local file
  for file in "${DEPLOY_FILES[@]}"; do
    cmp -s "$STAGED/$file" "$HUB_DIR/$file" || fail "Установленная конфигурация отличается от $tag"
  done
  if [ "$mode" = preflight ]; then
    HUB_IMAGE="$id" compose --profile bootstrap config --quiet || fail "Не готово окружение bootstrap"
    echo "Первоначальная конфигурация $tag проверена"
    return 0
  fi
  wait_ready "$id" || fail "Готовность выпуска $tag не подтверждена"
  version=$(pgboss_version "$id")
  [[ "$version" =~ ^[0-9]+$ ]] || fail "Версия pg-boss не подтверждена" 2
  echo "$tag $id $version" > "$RELEASES/current"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) record $tag $id pgboss=$version" >> "$RELEASES/history.log"
  echo "Записан текущий выпуск $tag ($id)"
}

case "${1:-}" in
  prepare) cmd_prepare "${2:-}" ;;
  deploy) cmd_deploy "${2:-}" ;;
  rollback) if [ -n "${2:-}" ]; then cmd_rollback_to "$2"; else cmd_rollback; fi ;;
  preflight|record) cmd_first_install "${2:-}" "${3:-}" "$1" ;;
  status)
    for name in current previous unready; do echo "$name: $(cat "$RELEASES/$name" 2> /dev/null || echo нет)"; done
    ;;
  *) fail "Использование: deploy.sh prepare <тег> | preflight <тег> <sha256:...> | deploy <тег> | rollback [тег] | record <тег> <sha256:...> | status" ;;
esac
