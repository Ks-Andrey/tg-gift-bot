import { Api, type TelegramClient } from "telegram";
import bigInt from "big-integer";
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
 * - пусто → сам пользователь ("me");
 * - начинается с "+" → телефон: импортируем контакт (получаем access_hash);
 * - иначе @username / id (через стандартный резолв).
 */
export async function resolveRecipient(
  client: TelegramClient,
  recipient: string
): Promise<Api.TypeInputPeer> {
  const value = (recipient ?? "").trim();
  if (!value) return client.getInputEntity("me");

  if (value.startsWith("+")) {
    const res = await client.invoke(
      new Api.contacts.ImportContacts({
        contacts: [
          new Api.InputPhoneContact({
            clientId: bigInt.zero,
            phone: value,
            firstName: "Gift",
            lastName: "Recipient",
          }),
        ],
      })
    );
    const user = res.users.find((u): u is Api.User => u instanceof Api.User);
    if (!user) {
      throw new Error("По этому номеру не найден пользователь Telegram (или скрыт настройками приватности)");
    }
    return new Api.InputPeerUser({ userId: user.id, accessHash: user.accessHash ?? bigInt.zero });
  }

  return client.getInputEntity(value);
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
