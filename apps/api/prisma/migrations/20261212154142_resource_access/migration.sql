-- AlterTable
ALTER TABLE "file_access_audits" ADD COLUMN     "cooldownUntil" TIMESTAMP(6),
ADD COLUMN     "outcome" VARCHAR(16) NOT NULL DEFAULT 'legacy',
ADD COLUMN     "purgeAfter" TIMESTAMP(6),
ADD COLUMN     "signal" VARCHAR(32);

-- CreateTable
CREATE TABLE "resource_access_policies" (
    "institutionId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_access_policies_pkey" PRIMARY KEY ("institutionId")
);

-- CreateTable
CREATE TABLE "resource_access_actions" (
    "id" SERIAL NOT NULL,
    "institutionId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "targetId" UUID,
    "action" VARCHAR(32) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "until" TIMESTAMP(6),
    "settings" JSONB,
    "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resource_access_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "resource_access_actions_institutionId_targetId_id_idx" ON "resource_access_actions"("institutionId", "targetId", "id");

-- CreateIndex
CREATE INDEX "file_access_audits_institutionId_userId_createdAt_idx" ON "file_access_audits"("institutionId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "file_access_audits_purgeAfter_idx" ON "file_access_audits"("purgeAfter");

ALTER TABLE "file_access_audits" ADD CONSTRAINT file_access_outcome CHECK ("outcome" IN ('legacy','processing','served','failed','blocked'));
ALTER TABLE "resource_access_actions" ADD CONSTRAINT access_action_kind CHECK (
  ("targetId" IS NULL AND action = 'policy' AND settings IS NOT NULL) OR
  ("targetId" IS NOT NULL AND (action = 'reset' OR (action IN ('hold','boost') AND "until" IS NOT NULL)))
);
