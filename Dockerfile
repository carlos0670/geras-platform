FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG BUILD_QA_LAYER=false
ENV BUILD_QA_LAYER=$BUILD_QA_LAYER

RUN npm run build

FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV APP_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/scripts/serve-prod.ts ./scripts/serve-prod.ts
COPY --from=builder /app/scripts/migrate.ts ./scripts/migrate.ts
COPY --from=builder /app/scripts/seed.ts ./scripts/seed.ts
COPY --from=builder /app/db ./db
COPY --from=builder /app/src/core/auth/token.ts ./src/core/auth/token.ts

RUN mkdir -p /app/var/storage && chown -R node:node /app/var

USER node

EXPOSE 3000

CMD ["npm", "run", "start"]
