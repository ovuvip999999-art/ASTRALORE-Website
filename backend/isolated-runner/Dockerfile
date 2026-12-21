FROM node:22-bookworm-slim

ENV CI=1     npm_config_audit=false     npm_config_fund=false     npm_config_update_notifier=false

WORKDIR /opt/astra-runner
RUN npm install --global --ignore-scripts --no-audit --no-fund       typescript@5.8.3       vite@6.3.5       webpack@5.99.9       esbuild@0.25.5       vitest@3.1.3       jest@29.7.0  && npm cache clean --force  && groupadd --gid 10001 astra  && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin astra

COPY execute.mjs /opt/astra-runner/execute.mjs
COPY seccomp.json /opt/astra-runner/seccomp.json
USER 10001:10001
ENTRYPOINT ["node"]
