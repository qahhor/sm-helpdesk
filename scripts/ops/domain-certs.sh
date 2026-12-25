#!/usr/bin/env bash
# Сроки сертификатов своих доменов баз знаний (план HDK3, Д7; решение 0679). Таймер systemd раз в сутки запускает этот
# сценарий (docs/runbooks/base-domain.md). Снаружи виден сертификат Cloudflare, поэтому срок спрашивает контейнер web у
# самого Caddy внутри сети Docker. Меньше 14 дней или сертификата нет: сигнал дежурным domain_cert. Доменов нет: ничего.
#
# Настройки окружения: HUB_DIR  каталог портала с compose.prod.yaml, по умолчанию /opt/smartup-hub
set -euo pipefail

HUB_DIR="${HUB_DIR:-/opt/smartup-hub}"
exec docker compose -f "$HUB_DIR/compose.prod.yaml" exec -T web node hub.mjs ops:domain-certs
