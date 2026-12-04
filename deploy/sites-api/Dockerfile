# Build ONLY from the isolated package/compiled-dist context described in README.
# Supply a reviewed Node >=22 image pinned by @sha256; no floating default.
ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY dist ./dist
USER node
ENV NODE_ENV=production SITES_HTTP_HOST=0.0.0.0 SITES_HTTP_PORT=8080
EXPOSE 8080
CMD ["node", "dist/http/main.js"]
