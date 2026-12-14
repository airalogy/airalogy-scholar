CREATE TABLE "institution_review_mail" (
  "institutionId" UUID PRIMARY KEY REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" UUID NOT NULL,
  "host" TEXT NOT NULL,
  "port" INTEGER NOT NULL CHECK ("port" IN (465,587)),
  "username" TEXT NOT NULL,
  "sender" TEXT NOT NULL,
  "encryptedPassword" TEXT NOT NULL,
  "testedAt" TIMESTAMP(6) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "tasks" BOOLEAN NOT NULL DEFAULT true,
  "copies" BOOLEAN NOT NULL DEFAULT false,
  "reminders" BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE "review_mail_jobs" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "institutionId" UUID NOT NULL REFERENCES "institution_review_mail"("institutionId") ON DELETE CASCADE ON UPDATE CASCADE,
  "eventId" UUID NOT NULL REFERENCES "review_inbox_events"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "personId" UUID NOT NULL,
  "kind" VARCHAR(16) NOT NULL CHECK ("kind" IN ('task','cc','reminder')),
  "status" VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','sending','sent','failed','skipped')),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(6) NOT NULL,
  "leaseToken" UUID,
  "finishedAt" TIMESTAMP(6),
  "error" VARCHAR(32)
);
CREATE UNIQUE INDEX "review_mail_jobs_eventId_personId_kind_key" ON "review_mail_jobs"("eventId","personId","kind");
CREATE INDEX "review_mail_jobs_institutionId_status_availableAt_idx" ON "review_mail_jobs"("institutionId","status","availableAt");
