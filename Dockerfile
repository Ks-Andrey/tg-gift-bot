FROM node:20-slim

# openssl нужен Prisma (остаётся в финальном образе)
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Зависимости. GramJS тянет нативные bufferutil/utf-8-validate — для их сборки
# ставим тулчейн (python3, g++) только на время npm ci и сразу удаляем.
COPY package*.json ./
RUN apt-get update -y \
    && apt-get install -y --no-install-recommends build-essential python3 \
    && npm ci \
    && apt-get purge -y build-essential python3 \
    && apt-get autoremove -y \
    && rm -rf /var/lib/apt/lists/*

# Prisma client
COPY prisma ./prisma
RUN npx prisma generate

# Остальной код
COPY . .

# Применяем миграции и запускаем бота
CMD ["sh", "-c", "npx prisma migrate deploy && npx tsx src/bot.ts"]
