# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:3ed98443660ff48413b5af19ecefce3b9d50845a901a43420d47cc63a9fddbe9
ARG NGINX_IMAGE=nginxinc/nginx-unprivileged:1.30.6-alpine-slim@sha256:5d8bb9437d74a600ec5dbf90c035451c724dc33eac8d3a71078f6f8612c345f6

FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
ARG BASE_PATH=/
RUN case "$BASE_PATH" in \
      /) ;; \
      *[!A-Za-z0-9._~/-]*|*//*|*/./*|*/../*|[!/]*|*[!/]|"") \
        echo "BASE_PATH must start and end with a slash, for example /planner/ (got: $BASE_PATH)" >&2; exit 2 ;; \
    esac
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build -- --base "$BASE_PATH"
RUN mkdir -p "/out/html${BASE_PATH}" \
    && cp -R dist/. "/out/html${BASE_PATH}" \
    && sed "s|@BASE_PATH@|${BASE_PATH}|g" deploy/web/nginx.conf > /out/default.conf

FROM ${NGINX_IMAGE}
ARG BASE_PATH=/
LABEL org.opencontainers.image.title="Open Planner Studio" \
      org.opencontainers.image.description="Open Planner Studio web app, served as static files by an unprivileged nginx" \
      org.opencontainers.image.source="https://github.com/OpenAEC-Foundation/open-planner-studio" \
      org.opencontainers.image.url="https://github.com/OpenAEC-Foundation/open-planner-studio/blob/main/docs/self-hosting.md" \
      org.opencontainers.image.licenses="LGPL-3.0-or-later"
ENV OPS_BASE_PATH=${BASE_PATH}
COPY --from=build /out/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out/html /usr/share/open-planner-studio
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --start-interval=1s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:8080${OPS_BASE_PATH}" || exit 1
