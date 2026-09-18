# ── Stage 1: build ───────────────────────────────────────────────────────────
FROM node:22-alpine AS builder

# pnpm via corepack
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /workspace

# Copy manifests first for layer caching
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY lib/db/package.json                            lib/db/
COPY lib/api-zod/package.json                       lib/api-zod/
COPY lib/integrations-openai-ai-server/package.json lib/integrations-openai-ai-server/
COPY artifacts/api-server/package.json              artifacts/api-server/

# Install all workspace deps
RUN pnpm install --frozen-lockfile --ignore-scripts

# Copy source
COPY lib/db/                            lib/db/
COPY lib/api-zod/                       lib/api-zod/
COPY lib/integrations-openai-ai-server/ lib/integrations-openai-ai-server/
COPY artifacts/api-server/              artifacts/api-server/

# Build (esbuild bundles everything into dist/)
RUN pnpm --filter @workspace/api-server run build

# ── Stage 2: run ─────────────────────────────────────────────────────────────
FROM node:22-alpine AS runner

WORKDIR /app

# Only copy the bundled output — no node_modules needed
COPY --from=builder /workspace/artifacts/api-server/dist ./dist

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "--enable-source-maps", "dist/index.mjs"]
