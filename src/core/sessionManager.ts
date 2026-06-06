import type { TelegramClient } from "telegram";
import { Sniper } from "./sniper";
import { createClientFromSession } from "./client";
import * as users from "../db/users";
import { config } from "../config";
import { sleep } from "../utils";
import type { Filters } from "../types";

type EventHandler = (msg: string) => void;

interface Entry {
  client: TelegramClient;
  filters: Filters; // кэш фильтров; Sniper читает его на каждом тике
  sniper?: Sniper;
}

/**
 * Реестр userbot-клиентов и снайперов по пользователям. Один процесс держит
 * до config.maxConcurrentSnipers активных снайперов. Состояние «запущен»
 * пишется в БД, чтобы восстановиться после рестарта.
 */
class SessionManager {
  private entries = new Map<string, Entry>();

  private key(id: bigint): string {
    return id.toString();
  }

  isConnected(id: bigint): boolean {
    return this.entries.has(this.key(id));
  }

  isRunning(id: bigint): boolean {
    return !!this.entries.get(this.key(id))?.sniper?.isRunning();
  }

  runningCount(): number {
    let n = 0;
    for (const e of this.entries.values()) if (e.sniper?.isRunning()) n++;
    return n;
  }

  status(id: bigint) {
    return this.entries.get(this.key(id))?.sniper?.status();
  }

  /** Подключает клиент по сессии из БД (или возвращает уже живой). */
  async ensureClient(id: bigint): Promise<TelegramClient> {
    const k = this.key(id);
    const existing = this.entries.get(k);
    if (existing) {
      try {
        if (await existing.client.checkAuthorization()) return existing.client;
      } catch {
        /* переподключимся ниже */
      }
    }
    const session = await users.getSession(id);
    if (!session) throw new Error("Аккаунт не подключён. Нажми 🔌 Подключить.");
    const creds = await users.getApiCreds(id);
    if (!creds) throw new Error("Нет api_id/api_hash. Переподключи аккаунт.");
    const client = await createClientFromSession(session, creds.apiId, creds.apiHash);
    const filters = await users.getFilters(id);
    this.entries.set(k, { client, filters, sniper: existing?.sniper });
    return client;
  }

  /** Регистрирует свежезалогиненный клиент (после входа). */
  async registerClient(id: bigint, client: TelegramClient): Promise<void> {
    const filters = await users.getFilters(id);
    this.entries.set(this.key(id), { client, filters });
  }

  /** Обновляет закэшированные фильтры (после правки через бота). */
  refreshFilters(id: bigint, filters: Filters): void {
    const e = this.entries.get(this.key(id));
    if (e) e.filters = filters;
  }

  async startSniper(id: bigint, onEvent: EventHandler): Promise<void> {
    if (this.isRunning(id)) return;
    if (this.runningCount() >= config.maxConcurrentSnipers) {
      throw new Error("Сервис сейчас загружен — слишком много активных снайперов. Попробуй позже.");
    }
    const client = await this.ensureClient(id);
    const e = this.entries.get(this.key(id))!;
    e.filters = await users.getFilters(id);

    const sniper = new Sniper(
      client,
      () => e.filters,
      onEvent,
      (giftId, price) => void users.addPurchase(id, giftId, price).catch(() => {})
    );
    e.sniper = sniper;

    await users.setSniperRunning(id, true);
    void sniper
      .start()
      .catch((err) => console.error("sniper crashed:", err))
      .finally(() => void users.setSniperRunning(id, false).catch(() => {}));
  }

  stopSniper(id: bigint): void {
    this.entries.get(this.key(id))?.sniper?.stop();
  }

  /** Останавливает снайпер, отключает клиент и забывает его (для отвязки аккаунта). */
  async disconnect(id: bigint): Promise<void> {
    const k = this.key(id);
    const e = this.entries.get(k);
    if (!e) return;
    e.sniper?.stop();
    try {
      await e.client.disconnect();
    } catch {
      /* уже отключён */
    }
    this.entries.delete(k);
  }

  /** Восстанавливает снайперы пользователей, у которых sniperRunning=true. */
  async resumeAll(onEventFor: (id: bigint) => EventHandler): Promise<void> {
    const ids = await users.listRunningUserIds();
    if (!ids.length) return;
    console.log(`Восстанавливаю снайперы: ${ids.length} пользователей`);
    for (const id of ids) {
      if (this.runningCount() >= config.maxConcurrentSnipers) {
        console.warn("Достигнут лимит снайперов при восстановлении, остальные пропущены.");
        break;
      }
      try {
        await this.startSniper(id, onEventFor(id));
      } catch (e) {
        console.error(`Не удалось восстановить снайпер ${id}:`, (e as Error).message);
        await users.setSniperRunning(id, false).catch(() => {});
      }
      await sleep(300); // не штормим Telegram пачкой подключений
    }
  }
}

export const manager = new SessionManager();
