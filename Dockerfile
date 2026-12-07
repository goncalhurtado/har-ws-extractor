# ---- build ----
FROM node:24-alpine AS builder
WORKDIR /app

# Public URL of the site (canonical links, hreflang, sitemap). Example: https://ws.example.com
ARG SITE_URL
ENV SITE_URL=$SITE_URL

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && test -f dist/index.html

# ---- serve ----
FROM nginx:1.28-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1

STOPSIGNAL SIGQUIT
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
