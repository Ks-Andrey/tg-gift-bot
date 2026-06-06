import type { Api, TelegramClient } from "telegram";
import { fetchStarGifts, buyGiftForSelf, getStarBalance } from "./gifts";
import { sleep, randInt, giftPrice, giftName } from "../utils";
import type { Filters } from "../types";

export interface SniperStatus {
  running: boolean;
  spent: number;
  bought: string;
  startedAt: Date | null;
}

type ConfigGetter = () => Filters;
type EventHandler = (msg: string) => void;
type PurchaseHandler = (giftId: string, price: number) => void;

/**
 * Управляемый цикл снайпинга. getConfig() читается на каждом тике, поэтому
 * правки фильтров через бота применяются на лету. onEvent(msg) получает важные
 * события (покупки, ошибки, флуд-вейты) — бот шлёт их в чат.
 */
export class Sniper {
  private running = false;
  private spent = 0;
  private boughtPerGift = new Map<string, number>();
  private startedAt: Date | null = null;

  constructor(
    private readonly client: TelegramClient,
    private readonly getConfig: ConfigGetter,
    private readonly onEvent: EventHandler = () => {},
    private readonly onPurchase: PurchaseHandler = () => {}
  ) {}

  isRunning(): boolean {
    return this.running;
  }

  private emit(msg: string): void {
    console.log(new Date().toISOString(), msg);
    try {
      this.onEvent(msg);
    } catch (e) {
      console.error("onEvent error:", (e as Error).message);
    }
  }

  private matchesFilters(gift: Api.StarGift): boolean {
    const c = this.getConfig();
    const id = String(gift.id);
    const price = giftPrice(gift);

    if (gift.soldOut) return false;
    if (c.onlyLimited && !gift.limited) return false;
    if (c.targetGiftIds.length && !c.targetGiftIds.includes(id)) return false;
    if (c.maxPricePerGift > 0 && price > c.maxPricePerGift) return false;
    if (
      c.minAvailability > 0 &&
      gift.availabilityRemains != null &&
      gift.availabilityRemains < c.minAvailability
    ) {
      return false;
    }
    if ((this.boughtPerGift.get(id) ?? 0) >= c.maxQtyPerGift) return false;
    return true;
  }

  private async tryBuy(gift: Api.StarGift, balance: number): Promise<boolean> {
    const c = this.getConfig();
    const id = String(gift.id);
    const price = giftPrice(gift);

    if (c.sessionBudget > 0 && this.spent + price > c.sessionBudget) {
      this.emit(`⏭ Пропуск id=${id}: превышен бюджет сессии (${this.spent}+${price} > ${c.sessionBudget})`);
      return false;
    }
    if (price > balance) {
      this.emit(`⏭ Пропуск id=${id}: не хватает звёзд (нужно ${price}, есть ${balance})`);
      return false;
    }

    try {
      await buyGiftForSelf(this.client, gift);
      this.spent += price;
      this.boughtPerGift.set(id, (this.boughtPerGift.get(id) ?? 0) + 1);
      try {
        this.onPurchase(id, price);
      } catch (e) {
        console.error("onPurchase error:", (e as Error).message);
      }
      this.emit(
        `✅ Куплен ${giftName(gift)} (id=${id}) за ${price}⭐. Потрачено за сессию: ${this.spent}⭐`
      );
      return true;
    } catch (e) {
      this.emit(`❌ Не удалось купить id=${id}: ${errText(e)}`);
      return false;
    }
  }

  private async tick(): Promise<void> {
    const c = this.getConfig();
    const gifts = await fetchStarGifts(this.client);
    const candidates = gifts.filter((g) => this.matchesFilters(g));
    if (!candidates.length) return;

    let balance = await getStarBalance(this.client);
    candidates.sort((a, b) => giftPrice(a) - giftPrice(b)); // дешёвые первыми

    for (const gift of candidates) {
      const ok = await this.tryBuy(gift, balance);
      if (ok) balance -= giftPrice(gift);
      if (c.sessionBudget > 0 && this.spent >= c.sessionBudget) {
        this.emit("🏁 Бюджет сессии исчерпан — останавливаюсь.");
        this.running = false;
        return;
      }
    }
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.spent = 0;
    this.boughtPerGift.clear();
    this.startedAt = new Date();
    this.emit("▶️ Снайпер запущен.");

    while (this.running) {
      try {
        await this.tick();
      } catch (e) {
        const wait = floodWaitSeconds(e);
        if (wait) {
          this.emit(`⏳ FLOOD_WAIT: жду ${wait}s`);
          await sleep(wait * 1000 + 1000);
          continue;
        }
        this.emit(`⚠️ Ошибка в цикле: ${errText(e)}`);
      }
      if (!this.running) break;
      const c = this.getConfig();
      await sleep(randInt(c.pollMinMs, c.pollMaxMs));
    }
    this.emit("⏹ Снайпер остановлен.");
  }

  stop(): void {
    this.running = false;
  }

  status(): SniperStatus {
    const bought =
      [...this.boughtPerGift.entries()].map(([id, n]) => `${id}×${n}`).join(", ") || "пока ничего";
    return { running: this.running, spent: this.spent, bought, startedAt: this.startedAt };
  }
}

function errText(e: unknown): string {
  const err = e as { errorMessage?: string; message?: string };
  return err.errorMessage ?? err.message ?? String(e);
}

function floodWaitSeconds(e: unknown): number | null {
  const err = e as { seconds?: number; errorMessage?: string };
  if (typeof err.seconds === "number") return err.seconds;
  const m = err.errorMessage?.match(/FLOOD_WAIT_(\d+)/);
  return m ? Number(m[1]) : null;
}
