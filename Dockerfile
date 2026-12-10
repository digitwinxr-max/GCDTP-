FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV PORT=3000
ENV GCDTP_DB_PATH=/app/data/gcdtp.db

EXPOSE 3000
VOLUME ["/app/data"]

CMD ["node", "server.ts"]
