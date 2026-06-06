import type { User } from "@prisma/client";
import { prisma } from "./prisma";
import { encrypt, decrypt } from "../crypto";
import type { Filters } from "../types";

function rowToFilters(u: User): Filters {
  return {
    pollMinMs: u.pollMinMs,
    pollMaxMs: u.pollMaxMs,
    onlyLimited: u.onlyLimited,
    maxPricePerGift: u.maxPricePerGift,
    sessionBudget: u.sessionBudget,
    maxQtyPerGift: u.maxQtyPerGift,
    targetGiftIds: u.targetGiftIds ? u.targetGiftIds.split(",").filter(Boolean) : [],
    minAvailability: u.minAvailability,
    recipient: u.recipient,
  };
}

/** Создаёт пользователя при первом обращении (фильтры — дефолты из schema). */
export async function getOrCreateUser(id: bigint, username?: string): Promise<User> {
  return prisma.user.upsert({
    where: { id },
    update: { username: username ?? undefined },
    create: { id, username: username ?? null },
  });
}

export async function getFilters(id: bigint): Promise<Filters> {
  const u = await getOrCreateUser(id);
  return rowToFilters(u);
}

export async function setFilter<K extends keyof Filters>(
  id: bigint,
  key: K,
  value: Filters[K]
): Promise<void> {
  const data: Record<string, unknown> =
    key === "targetGiftIds"
      ? { targetGiftIds: (value as string[]).join(",") }
      : { [key]: value };
  await prisma.user.update({ where: { id }, data });
}

export interface ApiCreds {
  apiId: number;
  apiHash: string;
}

export async function getApiCreds(id: bigint): Promise<ApiCreds | null> {
  const u = await prisma.user.findUnique({
    where: { id },
    select: { apiId: true, apiHashEnc: true },
  });
  if (!u?.apiId || !u.apiHashEnc) return null;
  return { apiId: u.apiId, apiHash: decrypt(u.apiHashEnc) };
}

export async function setApiCreds(id: bigint, apiId: number, apiHash: string): Promise<void> {
  await prisma.user.update({
    where: { id },
    data: { apiId, apiHashEnc: encrypt(apiHash) },
  });
}

export async function isConnected(id: bigint): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id }, select: { sessionEnc: true } });
  return !!u?.sessionEnc;
}

export async function getSession(id: bigint): Promise<string | null> {
  const u = await prisma.user.findUnique({ where: { id }, select: { sessionEnc: true } });
  if (!u?.sessionEnc) return null;
  return decrypt(u.sessionEnc);
}

export async function setSession(id: bigint, session: string | null): Promise<void> {
  await prisma.user.update({
    where: { id },
    data: { sessionEnc: session ? encrypt(session) : null },
  });
}

export async function setSniperRunning(id: bigint, running: boolean): Promise<void> {
  await prisma.user.update({ where: { id }, data: { sniperRunning: running } });
}

export async function listRunningUserIds(): Promise<bigint[]> {
  const rows = await prisma.user.findMany({
    where: { sniperRunning: true, sessionEnc: { not: null } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function addPurchase(userId: bigint, giftId: string, price: number): Promise<void> {
  await prisma.purchase.create({ data: { userId, giftId, price } });
}
