# syntax=docker/dockerfile:1
FROM node:26.13.1-slim@sha256:e6bedef217677b276c591795e169840edd9096dbf13f29df8ef8d1856b8820bc

WORKDIR /renderer
ENV HOME=/tmp XDG_CACHE_HOME=/tmp
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --omit=dev --no-audit --no-fund --no-package-lock playwright-core@1.65.1

COPY *.mjs ./
USER 1001:1001
CMD ["node", "server.mjs"]
