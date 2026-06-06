import dotenv from "dotenv";
import type { Filters } from "../types";

dotenv.config();

function num(name: string, def?: number): number | undefined {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (Number.isNaN(n)) throw new Error(`Переменная ${name} должна быть числом, получено: "${v}"`);
  return n;
}

function bool(name: string, def: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  return v.toLowerCase() === "true" || v === "1";
}

function list(name: string): string[] {
  const v = process.env[name];
  if (!v) return [];
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}

export const config = {
  // api_id / api_hash теперь per-user (вводятся в боте, хранятся в БD).
  botToken: process.env.BOT_TOKEN,
  encryptionKey: process.env.SESSION_ENCRYPTION_KEY,
  /** Сколько снайперов держим одновременно в одном процессе. */
  maxConcurrentSnipers: num("MAX_CONCURRENT_SNIPERS", 100)!,
};

/** Дефолтные фильтры для нового пользователя (совпадают с @default в schema.prisma). */
export const defaultFilters: Filters = {
  pollMinMs: num("POLL_MIN_MS", 4000)!,
  pollMaxMs: num("POLL_MAX_MS", 9000)!,
  onlyLimited: bool("ONLY_LIMITED", true),
  maxPricePerGift: num("MAX_PRICE_PER_GIFT", 0)!,
  sessionBudget: num("SESSION_BUDGET", 0)!,
  maxQtyPerGift: num("MAX_QTY_PER_GIFT", 1)!,
  targetGiftIds: list("TARGET_GIFT_IDS"),
  minAvailability: num("MIN_AVAILABILITY", 0)!,
  recipient: process.env.DEFAULT_RECIPIENT ?? "",
};

export function assertBotToken(): void {
  if (!config.botToken) {
    throw new Error("Не задан BOT_TOKEN. Создай бота у @BotFather и впиши токен в .env.");
  }
}

export function assertEncryptionKey(): void {
  if (!config.encryptionKey || config.encryptionKey.length < 16) {
    throw new Error(
      "SESSION_ENCRYPTION_KEY не задан или слишком короткий (нужно ≥16 символов). " +
        "Сгенерируй, например: openssl rand -hex 32"
    );
  }
}
