# Image de production (Railway détecte automatiquement ce Dockerfile).
FROM node:24-slim

WORKDIR /app
ENV NODE_ENV=production

# Dépendances d'abord (meilleur cache de build)
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

# Pas de `USER` non-root : les volumes Railway sont montés en root.
CMD ["node", "src/index.js"]
