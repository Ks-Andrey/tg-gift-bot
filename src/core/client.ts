import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";

/** Подключает userbot-клиент по строке сессии и личным api_id/api_hash пользователя. */
export async function createClientFromSession(
  session: string,
  apiId: number,
  apiHash: string
): Promise<TelegramClient> {
  if (!session) {
    throw new Error("Сессия пуста. Подключи аккаунт через бота (/start → 🔌 Подключить).");
  }

  const client = new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 5,
  });

  await client.connect();

  if (!(await client.checkAuthorization())) {
    throw new Error("Сессия недействительна или истекла. Переподключи аккаунт через бота.");
  }

  return client;
}
