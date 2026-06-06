import { Api } from "telegram";

/** Пауза на ms миллисекунд */
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Случайное целое в [min, max] включительно (диапазон нормализуется) */
export function randInt(min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/** Лог с ISO-таймстампом */
export function log(...args: unknown[]): void {
  console.log(new Date().toISOString(), ...args);
}

/** Любое число/Long/BigInteger/StarsAmount → number */
export function toNumber(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  const obj = v as { toJSNumber?: () => number };
  if (typeof obj.toJSNumber === "function") return obj.toJSNumber();
  return Number(v as never);
}

/** StarsAmount (новые слои MTProto) или long (старые) → number */
export function amountToNumber(balance: unknown): number {
  if (balance && typeof balance === "object" && "amount" in balance) {
    return toNumber((balance as { amount: unknown }).amount);
  }
  return toNumber(balance);
}

/** Цена подарка в звёздах как number */
export function giftPrice(gift: Api.StarGift): number {
  return toNumber(gift.stars);
}

/**
 * «Название» подарка: эмодзи его стикера. У Star Gift на витрине текстового имени
 * в API нет (оно появляется только у улучшенного уникального — StarGiftUnique.title),
 * поэтому показываем эмодзи (custom-emoji alt либо обычный стикер alt).
 */
export function giftName(gift: Api.StarGift): string {
  const doc = gift.sticker;
  if (doc instanceof Api.Document) {
    for (const attr of doc.attributes) {
      if (attr instanceof Api.DocumentAttributeCustomEmoji && attr.alt) return attr.alt;
      if (attr instanceof Api.DocumentAttributeSticker && attr.alt) return attr.alt;
    }
  }
  return "🎁";
}
