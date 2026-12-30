-- Indexes on foreign keys read by lead pages and used by cascading deletes.
CREATE INDEX "Reminder_leadId_dueAt_idx" ON "Reminder"("leadId", "dueAt");
CREATE INDEX "DuplicateFlag_candidateId_idx" ON "DuplicateFlag"("candidateId");
CREATE INDEX "Invoice_purchaseOrderId_idx" ON "Invoice"("purchaseOrderId");
CREATE INDEX "Lead_sourceId_idx" ON "Lead"("sourceId");
