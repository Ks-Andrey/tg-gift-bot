import { Bot, InputFile, InputMediaBuilder, type Context } from "grammy";
import QRCode from "qrcode";
import { config, assertBotToken, assertEncryptionKey } from "../config";
import * as users from "../db/users";
import { loginWithQr } from "../core/login";
import { manager } from "../core/sessionManager";
import { getStarBalance, fetchStarGifts, resolveRecipient } from "../core/gifts";
import { giftPrice, giftName } from "../utils";
import type { Filters } from "../types";
import { mainMenu, settingsMenu } from "./keyboards";

// ── Состояние диалога на каждого пользователя ──
interface UserState {
  pendingPrompt?: (value: string) => void; // ждём ответ для логина
  awaitingSetting?: string; // ждём значение настройки
  loginInProgress?: boolean;
}
const states = new Map<string, UserState>();
function stateOf(id: bigint): UserState {
  const k = id.toString();
  let s = states.get(k);
  if (!s) states.set(k, (s = {}));
  return s;
}

// Числовые настройки: callback data → ключ фильтра + подсказка
const NUMERIC_SETTINGS: Record<string, { key: keyof Filters; label: string }> = {
  "set:maxPricePerGift": { key: "maxPricePerGift", label: "максимальную цену за подарок в звёздах (0 = без лимита)" },
  "set:sessionBudget": { key: "sessionBudget", label: "бюджет сессии в звёздах (0 = без лимита)" },
  "set:maxQtyPerGift": { key: "maxQtyPerGift", label: "сколько штук одного подарка покупать (>=1)" },
  "set:minAvailability": { key: "minAvailability", label: "минимальный остаток для покупки (0 = неважно)" },
};

function errText(e: unknown): string {
  const err = e as { errorMessage?: string; message?: string };
  return err.errorMessage ?? err.message ?? String(e);
}

let botInstance: Bot | null = null;

/** Билдер обработчика событий снайпера для конкретного пользователя. */
function eventHandlerFor(id: bigint) {
  return (msg: string) => {
    if (botInstance) void botInstance.api.sendMessage(Number(id), msg).catch(() => {});
  };
}

async function statusText(id: bigint): Promise<string> {
  const c = await users.getFilters(id);
  const connected = await users.isConnected(id);
  const s = manager.status(id);
  let txt = `Аккаунт: ${connected ? "✅ подключён" : "❌ не подключён"}\n`;
  txt += `Снайпер: ${manager.isRunning(id) ? "🟢 работает" : "⚪️ остановлен"}\n`;
  if (s && (s.spent > 0 || s.running)) txt += `Потрачено: ${s.spent}⭐, куплено: ${s.bought}\n`;
  txt +=
    `\nФильтры:\n` +
    `• только лимитированные: ${c.onlyLimited ? "да" : "нет"}\n` +
    `• макс. цена: ${c.maxPricePerGift || "∞"}⭐\n` +
    `• бюджет сессии: ${c.sessionBudget || "∞"}⭐\n` +
    `• кол-во/подарок: ${c.maxQtyPerGift}\n` +
    `• мин. остаток: ${c.minAvailability || 0}\n` +
    `• интервал: ${c.pollMinMs}–${c.pollMaxMs} мс\n` +
    `• целевые id: ${c.targetGiftIds.join(",") || "любые"}\n` +
    `• получатель: ${c.recipient || "я сам"}`;
  return txt;
}

const PROMPT_TIMEOUT_MS = 180_000;

/** Шлёт сообщение пользователю и ждёт его текстовый ответ (для логина). */
function prompt(id: bigint, text: string): Promise<string> {
  const st = stateOf(id);
  return new Promise((resolve, reject) => {
    if (botInstance) void botInstance.api.sendMessage(Number(id), text).catch(() => {});
    const wrapped = (value: string) => {
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      if (st.pendingPrompt === wrapped) st.pendingPrompt = undefined;
      reject(new Error("истекло время ожидания ответа (3 мин). Начни заново: 🔌 Подключить"));
    }, PROMPT_TIMEOUT_MS);
    st.pendingPrompt = wrapped;
  });
}

const QR_CAPTION =
  "📲 Вход по QR (код в чат вводить НЕ нужно — Telegram блокирует такие входы).\n\n" +
  "На телефоне с твоим аккаунтом: Telegram → Настройки → Устройства → " +
  "«Подключить устройство» → отсканируй этот QR.\n\n" +
  "QR обновляется автоматически. Если включена 2FA — потом пришлю запрос пароля.";

/**
 * Весь логин — в фоне (НЕ внутри await хендлера), иначе grammy не обрабатывает
 * входящие сообщения, пока хендлер не вернулся, и prompt никогда не резолвится.
 */
async function runLogin(id: bigint): Promise<void> {
  const st = stateOf(id);
  const chatId = Number(id);
  const send = (text: string, withMenu = false) =>
    botInstance?.api
      .sendMessage(chatId, text, withMenu ? { reply_markup: mainMenu() } : undefined)
      .catch(() => {});
  try {
    let creds = await users.getApiCreds(id);
    let credsAreNew = false;
    if (!creds) {
      await send(
        "Сначала нужны твои api_id и api_hash.\n" +
          "Получи их на https://my.telegram.org → API development tools (раздел «App api_id»)."
      );
      const apiId = Number((await prompt(id, "Отправь свой api_id (число):")).trim());
      if (!Number.isInteger(apiId) || apiId <= 0) throw new Error("api_id должен быть числом");
      const apiHash = (await prompt(id, "Отправь свой api_hash:")).trim();
      if (apiHash.length < 10) throw new Error("api_hash выглядит некорректным");
      creds = { apiId, apiHash };
      credsAreNew = true;
    }

    // 2) Вход по QR-коду (код в чат вводить нельзя — Telegram блокирует).
    let qrMsgId: number | undefined;
    const { client, session } = await loginWithQr({
      apiId: creds.apiId,
      apiHash: creds.apiHash,
      onQr: async (token) => {
        const url = `tg://login?token=${token.toString("base64url")}`;
        const png = await QRCode.toBuffer(url, { width: 512, margin: 2 });
        if (qrMsgId === undefined) {
          const m = await botInstance!.api.sendPhoto(chatId, new InputFile(png, "login.png"), {
            caption: QR_CAPTION,
          });
          qrMsgId = m.message_id;
        } else {
          await botInstance!.api
            .editMessageMedia(
              chatId,
              qrMsgId,
              InputMediaBuilder.photo(new InputFile(png, "login.png"), { caption: QR_CAPTION })
            )
            .catch(() => {});
        }
      },
      getPassword: () => prompt(id, "На аккаунте включена 2FA — отправь облачный пароль:"),
      onError: (e) => console.error("qr login error:", e),
    });

    if (credsAreNew) await users.setApiCreds(id, creds.apiId, creds.apiHash);
    await users.setSession(id, session);
    await manager.registerClient(id, client);
    const me = await client.getMe();
    const uname = "username" in me && me.username ? "@" + me.username : String(me.id);
    await send(`✅ Аккаунт ${uname} подключён!`, true);
  } catch (e) {
    await send(`❌ Ошибка входа: ${errText(e)}`, true);
  } finally {
    st.loginInProgress = false;
    st.pendingPrompt = undefined;
  }
}

export function createBot(): Bot {
  assertBotToken();
  assertEncryptionKey();

  const bot = new Bot(config.botToken!);
  botInstance = bot;

  // Только личные чаты; регистрируем пользователя.
  bot.use(async (ctx: Context, next) => {
    if (ctx.chat && ctx.chat.type !== "private") return;
    if (ctx.from?.id) {
      await users.getOrCreateUser(BigInt(ctx.from.id), ctx.from.username ?? undefined);
    }
    return next();
  });

  bot.command("start", async (ctx) => {
    const id = BigInt(ctx.from!.id);
    await ctx.reply("👋 Бот для снайпинга редких подарков.\n\n" + (await statusText(id)), {
      reply_markup: mainMenu(),
    });
  });

  bot.callbackQuery("menu", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.editMessageText(await statusText(id), { reply_markup: mainMenu() }).catch(() => {});
  });

  bot.callbackQuery("status", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.reply(await statusText(id), { reply_markup: mainMenu() });
  });

  // ── Подключение аккаунта (логин в чате) ──
  bot.callbackQuery("connect", async (ctx) => {
    const id = BigInt(ctx.from.id);
    const st = stateOf(id);
    await ctx.answerCallbackQuery();
    if (st.loginInProgress) {
      await ctx.reply("Вход уже идёт. Отправь ответ на вопрос выше или /cancel, чтобы начать заново.");
      return;
    }
    st.loginInProgress = true;
    void runLogin(id); // фоном: НЕ await, иначе блокируем обработку входящих сообщений
  });

  bot.command("cancel", async (ctx) => {
    const st = stateOf(BigInt(ctx.from!.id));
    st.loginInProgress = false;
    st.pendingPrompt = undefined;
    st.awaitingSetting = undefined;
    await ctx.reply("Отменено.", { reply_markup: mainMenu() });
  });

  // ── Настройки ──
  bot.callbackQuery("settings", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx
      .editMessageText("⚙️ Настройки фильтров. Нажми, чтобы изменить:", {
        reply_markup: settingsMenu(await users.getFilters(id)),
      })
      .catch(() => {});
  });

  bot.callbackQuery("set:onlyLimited", async (ctx) => {
    const id = BigInt(ctx.from.id);
    const c = await users.getFilters(id);
    await users.setFilter(id, "onlyLimited", !c.onlyLimited);
    const updated = await users.getFilters(id);
    manager.refreshFilters(id, updated);
    await ctx.answerCallbackQuery("Переключено");
    await ctx.editMessageReplyMarkup({ reply_markup: settingsMenu(updated) }).catch(() => {});
  });

  for (const data of Object.keys(NUMERIC_SETTINGS)) {
    bot.callbackQuery(data, async (ctx) => {
      stateOf(BigInt(ctx.from.id)).awaitingSetting = data;
      await ctx.answerCallbackQuery();
      await ctx.reply(`Введи ${NUMERIC_SETTINGS[data]!.label}:`);
    });
  }

  bot.callbackQuery("set:poll", async (ctx) => {
    stateOf(BigInt(ctx.from.id)).awaitingSetting = "set:poll";
    await ctx.answerCallbackQuery();
    await ctx.reply("Введи интервал опроса как «мин макс» в мс, например: 4000 9000");
  });

  bot.callbackQuery("set:targetGiftIds", async (ctx) => {
    stateOf(BigInt(ctx.from.id)).awaitingSetting = "set:targetGiftIds";
    await ctx.answerCallbackQuery();
    await ctx.reply("Введи id подарков через запятую, или «-» чтобы покупать любые подходящие:");
  });

  bot.callbackQuery("set:recipient", async (ctx) => {
    stateOf(BigInt(ctx.from.id)).awaitingSetting = "set:recipient";
    await ctx.answerCallbackQuery();
    await ctx.reply(
      "Кому покупать подарки? Пришли @username или id пользователя, " +
        "или «-» чтобы покупать себе."
    );
  });

  // ── Баланс и витрина ──
  bot.callbackQuery("balance", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    try {
      const client = await manager.ensureClient(id);
      const bal = await getStarBalance(client);
      const gifts = await fetchStarGifts(client);
      // Показываем только лимитированные (редкие) — обычные не нужны.
      const limited = gifts.filter((g) => g.limited);
      let txt = `⭐ Баланс: ${bal} звёзд\nЛимитированных на витрине: ${limited.length}\n\n`;
      if (!limited.length) txt += "Сейчас лимитированных подарков нет.";
      for (const g of limited.slice(0, 50)) {
        const avail =
          g.availabilityRemains != null ? `${g.availabilityRemains}/${g.availabilityTotal}` : "—";
        txt += `${giftName(g)} ${giftPrice(g)}⭐ ${g.soldOut ? "SOLD" : "есть"} ост=${avail} (id=${g.id})\n`;
      }
      await ctx.reply(txt, { reply_markup: mainMenu() });
    } catch (e) {
      await ctx.reply(`❌ ${errText(e)}`, { reply_markup: mainMenu() });
    }
  });

  // ── Запуск / остановка снайпера ──
  bot.callbackQuery("run", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (manager.isRunning(id)) {
      await ctx.reply("Снайпер уже работает.");
      return;
    }
    try {
      await manager.startSniper(id, eventHandlerFor(id));
      await ctx.reply("▶️ Снайпер запущен. Буду присылать события сюда.", {
        reply_markup: mainMenu(),
      });
    } catch (e) {
      await ctx.reply(`❌ Не удалось запустить: ${errText(e)}`, { reply_markup: mainMenu() });
    }
  });

  bot.callbackQuery("halt", async (ctx) => {
    const id = BigInt(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (!manager.isRunning(id)) {
      await ctx.reply("Снайпер не запущен.");
      return;
    }
    manager.stopSniper(id);
    await ctx.reply("⏹ Останавливаю…", { reply_markup: mainMenu() });
  });

  // ── Роутер текстовых сообщений: ввод для логина и настроек ──
  bot.on("message:text", async (ctx) => {
    const id = BigInt(ctx.from.id);
    const st = stateOf(id);
    const text = ctx.message.text.trim();

    // 1) Ждём ответ для логина — приоритет
    if (st.pendingPrompt) {
      const resolve = st.pendingPrompt;
      st.pendingPrompt = undefined;
      resolve(text);
      return;
    }

    // 2) Ждём значение настройки
    if (st.awaitingSetting) {
      const which = st.awaitingSetting;
      st.awaitingSetting = undefined;
      try {
        if (which === "set:poll") {
          const [mn, mx] = text.split(/\s+/).map(Number);
          if (!mn || !mx || Number.isNaN(mn) || Number.isNaN(mx)) {
            throw new Error("Нужно два числа: «мин макс»");
          }
          await users.setFilter(id, "pollMinMs", mn);
          await users.setFilter(id, "pollMaxMs", mx);
        } else if (which === "set:targetGiftIds") {
          const ids = text === "-" ? [] : text.split(",").map((s) => s.trim()).filter(Boolean);
          await users.setFilter(id, "targetGiftIds", ids);
        } else if (which === "set:recipient") {
          const recipient = text === "-" ? "" : text;
          // Если аккаунт подключён — проверим, что получатель резолвится.
          if (recipient) {
            try {
              const client = await manager.ensureClient(id);
              await resolveRecipient(client, recipient);
            } catch {
              throw new Error("Не удалось найти такого пользователя. Проверь @username или id.");
            }
          }
          await users.setFilter(id, "recipient", recipient);
        } else {
          const entry = NUMERIC_SETTINGS[which]!;
          const n = Number(text);
          if (Number.isNaN(n) || n < 0) throw new Error("Нужно неотрицательное число");
          await users.setFilter(id, entry.key, n as never);
        }
        const updated = await users.getFilters(id);
        manager.refreshFilters(id, updated);
        await ctx.reply("✅ Сохранено.", { reply_markup: settingsMenu(updated) });
      } catch (e) {
        await ctx.reply(`❌ ${errText(e)}. Открой настройки и попробуй снова.`, {
          reply_markup: settingsMenu(await users.getFilters(id)),
        });
      }
      return;
    }

    // 3) Иначе — меню
    await ctx.reply("Меню:", { reply_markup: mainMenu() });
  });

  bot.catch((err) => console.error("Bot error:", err));
  return bot;
}

export async function startBot(): Promise<void> {
  const bot = createBot();
  // Восстанавливаем снайперы, которые были активны до рестарта.
  await manager.resumeAll(eventHandlerFor).catch((e) => console.error("resumeAll:", e));
  await bot.start({
    // Сбрасываем накопившийся бэклог (например, зависшие нажатия), чтобы не
    // обрабатывать устаревшие апдейты при старте.
    drop_pending_updates: true,
    onStart: (info) =>
      console.log(`🤖 Бот @${info.username} запущен. Пользователи: /start в Telegram.`),
  });
}
