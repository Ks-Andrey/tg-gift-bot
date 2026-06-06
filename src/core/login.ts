import { TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";

export interface QrLoginCallbacks {
  apiId: number;
  apiHash: string;
  /** Вызывается с токеном QR (может вызываться несколько раз — токен обновляется). */
  onQr: (token: Buffer) => Promise<void>;
  /** Вернуть облачный пароль 2FA, если он включён. */
  getPassword: () => Promise<string>;
  onError?: (err: Error) => void;
}

/**
 * Вход по QR-коду (как в Telegram Desktop). Код логина нигде не вводится в чате,
 * поэтому Telegram не блокирует вход как «засвеченный».
 * Пользователь сканирует QR в приложении: Настройки → Устройства → Подключить устройство.
 */
export async function loginWithQr({
  apiId,
  apiHash,
  onQr,
  getPassword,
  onError,
}: QrLoginCallbacks): Promise<{ client: TelegramClient; session: string }> {
  const client = new TelegramClient(new StringSession(""), apiId, apiHash, {
    connectionRetries: 5,
  });
  await client.connect();

  await client.signInUserWithQrCode(
    { apiId, apiHash },
    {
      qrCode: async (code) => {
        await onQr(code.token);
      },
      password: getPassword,
      onError: async (err) => {
        onError?.(err);
        return true; // прекратить попытку при ошибке
      },
    }
  );

  return { client, session: client.session.save() as unknown as string };
}
