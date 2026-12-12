-- AlterTable
ALTER TABLE "Purchase" ADD COLUMN     "shareToken" TEXT;

-- CreateTable
CREATE TABLE "RecoveryOtp" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "phoneHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecoveryOtp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_shareToken_key" ON "Purchase"("shareToken");

-- CreateIndex
CREATE INDEX "RecoveryOtp_eventId_phoneHash_idx" ON "RecoveryOtp"("eventId", "phoneHash");

-- CreateIndex
CREATE INDEX "RecoveryOtp_expiresAt_idx" ON "RecoveryOtp"("expiresAt");

-- AddForeignKey
ALTER TABLE "RecoveryOtp" ADD CONSTRAINT "RecoveryOtp_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
