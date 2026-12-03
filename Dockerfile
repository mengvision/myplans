FROM node:22-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 4173

CMD ["node", "--experimental-sqlite", "./node_modules/vite/bin/vite.js", "preview", "--host", "0.0.0.0", "--port", "4173"]
