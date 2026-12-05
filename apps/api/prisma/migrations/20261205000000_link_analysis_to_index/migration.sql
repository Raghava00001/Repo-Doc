-- AlterTable
ALTER TABLE "Analysis" ADD COLUMN     "repoIndexId" TEXT;

-- Backfill: each existing analysis was computed from the newest index of its repository
-- stored at or before it.
UPDATE "Analysis" AS a
SET "repoIndexId" = (
  SELECT r."id" FROM "RepoIndex" AS r
  WHERE r."repositoryId" = a."repositoryId" AND r."createdAt" <= a."createdAt"
  ORDER BY r."createdAt" DESC
  LIMIT 1
);

-- CreateIndex
CREATE INDEX "Analysis_repoIndexId_idx" ON "Analysis"("repoIndexId");

-- AddForeignKey
ALTER TABLE "Analysis" ADD CONSTRAINT "Analysis_repoIndexId_fkey" FOREIGN KEY ("repoIndexId") REFERENCES "RepoIndex"("id") ON DELETE SET NULL ON UPDATE CASCADE;
