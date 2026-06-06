import { InlineKeyboard } from "grammy";
import type { Filters } from "../types";

export function mainMenu(running: boolean, connected: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text(
    connected ? "🔄 Переподключить аккаунт" : "🔌 Подключить аккаунт",
    "connect"
  );
  if (connected) kb.text("🔓 Отвязать", "unlink");
  kb.row()
    .text("⚙️ Настройки", "settings")
    .text("⭐ Баланс", "balance")
    .row()
    .text(running ? "⏹ Остановить" : "▶️ Запустить", "toggle")
    .text("📊 Статус", "status");
  return kb;
}

export function settingsMenu(c: Filters): InlineKeyboard {
  return new InlineKeyboard()
    .text(`Только лимитированные: ${c.onlyLimited ? "да" : "нет"}`, "set:onlyLimited")
    .row()
    .text(`Макс. цена/подарок: ${c.maxPricePerGift || "∞"}⭐`, "set:maxPricePerGift")
    .row()
    .text(`Бюджет сессии: ${c.sessionBudget || "∞"}⭐`, "set:sessionBudget")
    .row()
    .text(`Кол-во/подарок: ${c.maxQtyPerGift}`, "set:maxQtyPerGift")
    .row()
    .text(`Мин. остаток: ${c.minAvailability || 0}`, "set:minAvailability")
    .row()
    .text(`Интервал: ${c.pollMinMs}–${c.pollMaxMs} мс`, "set:poll")
    .row()
    .text(`Целевые id: ${c.targetGiftIds.join(",") || "любые"}`, "set:targetGiftIds")
    .row()
    .text(`Получатель: ${c.recipient || "я сам"}`, "set:recipient")
    .row()
    .text("⬅️ Назад", "menu");
}
