FROM node:22-bookworm-slim
ENV CI=1 npm_config_audit=false npm_config_fund=false npm_config_update_notifier=false
WORKDIR /opt/astra-runner
RUN apt-get update && apt-get install -y --no-install-recommends zip && rm -rf /var/lib/apt/lists/* && npm install --global --no-audit --no-fund \
      typescript@5.8.3 vite@6.3.5 webpack@5.99.9 esbuild@0.25.5 vitest@3.1.3 jest@29.7.0 \
  && npm cache clean --force \
  && groupadd --gid 10001 astra \
  && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin astra \
  && mkdir -p /output && chown astra:astra /output \
  && node -e 'const fs=require("node:fs");const crypto=require("node:crypto");const p=process.execPath;const d={nodeVersion:process.version,nodeBinarySha256:crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"),platform:process.platform,architecture:process.arch,uid:10001};fs.writeFileSync("/opt/astra-runner/runtime.json",JSON.stringify(d));' \
  && chown root:root /opt/astra-runner/runtime.json && chmod 0444 /opt/astra-runner/runtime.json
COPY execute.mjs runtime-identity.mjs /opt/astra-runner/
RUN chown -R root:root /opt/astra-runner && chmod -R a-w /opt/astra-runner
USER 10001:10001
