# Multi-stage Dockerfile for @repo-doctor/api
FROM node:20-alpine AS builder
WORKDIR /app

# Copy root configs
COPY package.json package-lock.json tsconfig.base.json ./
# Copy workspace definitions
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/api/prisma ./apps/api/prisma/

# Install build dependencies
RUN npm ci

# Copy sources
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

# Build typescript projects
RUN npm run build --workspace=@repo-doctor/shared
RUN npm run build --workspace=@repo-doctor/api

# Generate Prisma client in builder stage
WORKDIR /app/apps/api
RUN npx prisma generate

# Runner stage
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Copy configuration
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/api/prisma ./apps/api/prisma/

# Install only production dependencies (includes the Prisma CLI for migrations)
RUN npm ci --omit=dev

# Copy compiled files
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist

# Copy generated Prisma Client files from builder stage
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma

EXPOSE 4000
WORKDIR /app/apps/api
# Apply pending migrations, then start. `migrate deploy` is idempotent and takes an
# advisory lock, so several replicas starting at once is safe.
# `exec` makes node PID 1, so it receives SIGTERM from `docker stop` and shuts down cleanly.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/server.js"]
