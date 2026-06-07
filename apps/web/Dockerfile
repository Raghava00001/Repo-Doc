# Multi-stage Dockerfile for @repo-doctor/web
FROM node:20-alpine AS builder
WORKDIR /app

# Accept API URL at build time
ARG VITE_API_URL
ENV VITE_API_URL=$VITE_API_URL

# Copy configs
COPY package.json package-lock.json tsconfig.base.json ./
# Copy workspace packages
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/

# Install dependencies
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

# Build shared first, then web app
RUN npm run build --workspace=@repo-doctor/shared
RUN npm run build --workspace=@repo-doctor/web

# Nginx runner phase
FROM nginx:alpine
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
