# syntax=docker/dockerfile:1
# Служба расшифровки речи hub-asr (план VC1, решение 0446): tinyasr на процессоре, модели внутри образа.
# Сборка: docker build -t smartuphub:asr docker/asr. Сеть нужна только при сборке (crates.io и github.com для tinyasr);
# запущенная служба наружу не ходит. Базовые образы закреплены по digest (новый digest:
# docker buildx imagetools inspect <образ>:<тег>).
FROM rust:1.97-slim-trixie@sha256:8e8cf8f7fd54a2d23d5a743b3a03f56e26b6c774276c33fa0595111704ebb15c AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked \
  && mkdir /models \
  && for f in en-ru-uk.tzf uz.tzf silero_vad.onnx; do \
       gzip -dc "$(find "$CARGO_HOME/git/checkouts" -path '*/models/'"$f.gz" | head -n1)" > "/models/$f"; \
     done \
  && test -s /models/en-ru-uk.tzf && test -s /models/uz.tzf && test -s /models/silero_vad.onnx

FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
# ffmpeg разбирает OGG/Opus из Telegram и WhatsApp, WebM из браузера и M4A из iPhone.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /src/target/release/hub-asr /usr/local/bin/hub-asr
COPY --from=build /models /models
USER 1001:1001
EXPOSE 8090
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD ["hub-asr", "health"]
CMD ["hub-asr"]
