-- Only machine receipts participate; ordinary review notes are not indexed.
CREATE UNIQUE INDEX "content_review_actions_import_receipt_key"
  ON "content_review_actions" ("institutionId", notes, "caseId")
  WHERE action = 'import_receipt';
