-- CreateTable
CREATE TABLE "User" (
    "id" BIGINT NOT NULL,
    "username" TEXT,
    "sessionEnc" TEXT,
    "sniperRunning" BOOLEAN NOT NULL DEFAULT false,
    "pollMinMs" INTEGER NOT NULL DEFAULT 4000,
    "pollMaxMs" INTEGER NOT NULL DEFAULT 9000,
    "onlyLimited" BOOLEAN NOT NULL DEFAULT true,
    "maxPricePerGift" INTEGER NOT NULL DEFAULT 0,
    "sessionBudget" INTEGER NOT NULL DEFAULT 0,
    "maxQtyPerGift" INTEGER NOT NULL DEFAULT 1,
    "targetGiftIds" TEXT NOT NULL DEFAULT '',
    "minAvailability" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" SERIAL NOT NULL,
    "userId" BIGINT NOT NULL,
    "giftId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Purchase_userId_idx" ON "Purchase"("userId");

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
