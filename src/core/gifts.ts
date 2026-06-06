import { Api, type TelegramClient } from "telegram";
import { amountToNumber } from "../utils";

/**
 * Текущий список доступных Star Gifts с официальной витрины (первичная продажа).
 * Это НЕ вторичный рынок/перепродажи — только новые подарки.
 */
export async function fetchStarGifts(client: TelegramClient): Promise<Api.StarGift[]> {
  const res = await client.invoke(new Api.payments.GetStarGifts({ hash: 0 }));
  if (!(res instanceof Api.payments.StarGifts)) return [];
  return res.gifts.filter((g): g is Api.StarGift => g instanceof Api.StarGift);
}

/** Баланс Telegram Stars на аккаунте (в звёздах, число). */
export async function getStarBalance(client: TelegramClient): Promise<number> {
  const me = await client.getInputEntity("me");
  const status = await client.invoke(new Api.payments.GetStarsStatus({ peer: me }));
  return amountToNumber(status.balance);
}

/** Покупает один подарок `gift` и отправляет его себе. */
export async function buyGiftForSelf(client: TelegramClient, gift: Api.StarGift): Promise<boolean> {
  const me = await client.getInputEntity("me");

  const invoice = new Api.InputInvoiceStarGift({
    peer: me,
    giftId: gift.id,
    hideName: false,
  });

  // 1) Платёжная форма  2) Оплата звёздами
  const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));
  await client.invoke(new Api.payments.SendStarsForm({ formId: form.formId, invoice }));

  return true;
}
