-- AlterTable
ALTER TABLE "User" ADD COLUMN     "githubTokenEnc" TEXT;

-- AlterTable
ALTER TABLE "IndexJob" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "lockedBy" TEXT;

-- CreateIndex
CREATE INDEX "IndexJob_status_createdAt_idx" ON "IndexJob"("status", "createdAt");

