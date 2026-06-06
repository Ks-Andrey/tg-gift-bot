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

/**
 * Резолвит получателя подарка в InputPeer.
 * Пусто → сам пользователь ("me"); иначе @username / id / телефон.
 */
export async function resolveRecipient(
  client: TelegramClient,
  recipient: string
): Promise<Api.TypeInputPeer> {
  return client.getInputEntity(recipient && recipient.length ? recipient : "me");
}

/** Покупает один подарок `gift` и отправляет его получателю `peer`. */
export async function buyGift(
  client: TelegramClient,
  gift: Api.StarGift,
  peer: Api.TypeInputPeer
): Promise<boolean> {
  const invoice = new Api.InputInvoiceStarGift({
    peer,
    giftId: gift.id,
    hideName: false,
  });

  // 1) Платёжная форма  2) Оплата звёздами
  const form = await client.invoke(new Api.payments.GetPaymentForm({ invoice }));
  await client.invoke(new Api.payments.SendStarsForm({ formId: form.formId, invoice }));

  return true;
}
