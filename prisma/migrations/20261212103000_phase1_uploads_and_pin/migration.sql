-- CreateEnum
CREATE TYPE "UploadSessionStatus" AS ENUM ('UPLOADING', 'PROCESSING', 'COMPLETED', 'DUPLICATE', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "pinEncrypted" TEXT;

-- CreateTable
CREATE TABLE "UploadSession" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "totalChunks" INTEGER NOT NULL,
    "receivedChunks" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "status" "UploadSessionStatus" NOT NULL DEFAULT 'UPLOADING',
    "photoId" TEXT,
    "errorMessage" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UploadSession_eventId_status_idx" ON "UploadSession"("eventId", "status");

-- CreateIndex
CREATE INDEX "UploadSession_eventId_checksum_idx" ON "UploadSession"("eventId", "checksum");

-- CreateIndex
CREATE INDEX "UploadSession_expiresAt_idx" ON "UploadSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;
