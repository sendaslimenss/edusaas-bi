-- ============================================================================
-- ACEDA SaaS & BI — Migration 003 : Migration fournisseur email vers Gmail SMTP
-- ============================================================================
BEGIN;

ALTER TABLE email_delivery_logs
    ALTER COLUMN provider SET DEFAULT 'gmail_smtp';

COMMIT;