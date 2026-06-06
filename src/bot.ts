import { startBot } from "./bot/index";

startBot().catch((e) => {
  console.error("Фатальная ошибка запуска:", e);
  process.exit(1);
});
