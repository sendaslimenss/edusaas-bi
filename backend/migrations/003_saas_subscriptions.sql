-- ============================================================================
-- Migration 003 : Gestion des Abonnements SaaS, Quotas et Facturation (ACEDA)
-- ============================================================================
BEGIN;

-- 1. Catalogue des plans commerciaux (global, lecture publique/authentifiée)
CREATE TABLE IF NOT EXISTS subscription_plans (
    id SERIAL PRIMARY KEY,
    code VARCHAR(32) UNIQUE NOT NULL,          -- 'starter', 'pro', 'enterprise'
    name VARCHAR(100) NOT NULL,
    description TEXT,
    price_monthly_tnd NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    price_yearly_tnd NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    max_students INTEGER NOT NULL,             -- -1 = illimité
    max_teachers INTEGER NOT NULL,             -- -1 = illimité
    max_classes INTEGER NOT NULL,              -- -1 = illimité
    ai_bi_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    custom_exports_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Abonnement actif par établissement (isolé par RLS via school_id)
CREATE TABLE IF NOT EXISTS school_subscriptions (
    id SERIAL PRIMARY KEY,
    school_id INTEGER NOT NULL UNIQUE REFERENCES schools(id) ON DELETE CASCADE,
    plan_id INTEGER NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
    status VARCHAR(24) NOT NULL DEFAULT 'active'
        CHECK (status IN ('trialing', 'active', 'past_due', 'suspended', 'canceled')),
    billing_cycle VARCHAR(16) NOT NULL DEFAULT 'monthly'
        CHECK (billing_cycle IN ('monthly', 'yearly')),
    current_period_start TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    current_period_end TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    trial_ends_at TIMESTAMPTZ,
    auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
    canceled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_school_subscriptions_school_id ON school_subscriptions(school_id);
CREATE INDEX IF NOT EXISTS idx_school_subscriptions_status ON school_subscriptions(status);

-- 3. Historique des factures SaaS (isolé par RLS via school_id)
CREATE TABLE IF NOT EXISTS subscription_invoices (
    id SERIAL PRIMARY KEY,
    invoice_number VARCHAR(40) UNIQUE NOT NULL,
    school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    subscription_id INTEGER NOT NULL REFERENCES school_subscriptions(id) ON DELETE CASCADE,
    plan_code VARCHAR(32) NOT NULL,
    amount_tnd NUMERIC(10, 2) NOT NULL,
    currency VARCHAR(8) NOT NULL DEFAULT 'TND',
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'paid', 'failed', 'void')),
    period_start TIMESTAMPTZ NOT NULL,
    period_end TIMESTAMPTZ NOT NULL,
    paid_at TIMESTAMPTZ,
    payment_method VARCHAR(50),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscription_invoices_school_id ON subscription_invoices(school_id);
CREATE INDEX IF NOT EXISTS idx_subscription_invoices_status ON subscription_invoices(status);

-- 4. Insertion des 3 plans par défaut (Starter, Pro, Enterprise)
INSERT INTO subscription_plans (
    code, name, description,
    price_monthly_tnd, price_yearly_tnd,
    max_students, max_teachers, max_classes,
    ai_bi_enabled, custom_exports_enabled
)
VALUES
    (
        'starter',
        'Starter',
        'Idéal pour les écoles primaires et petits établissements démarrant leur pilotage numérique.',
        149.00, 1490.00,
        150, 20, 10,
        FALSE, FALSE
    ),
    (
        'pro',
        'Pro',
        'Pour les collèges et lycées en croissance avec tableaux de bord BI avancés et exports complets.',
        349.00, 3490.00,
        600, 75, 35,
        TRUE, TRUE
    ),
    (
        'enterprise',
        'Enterprise',
        'Capacité illimitée, analytique prédictive complète et support dédié multi-campus.',
        790.00, 7900.00,
        -1, -1, -1,
        TRUE, TRUE
    )
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    price_monthly_tnd = EXCLUDED.price_monthly_tnd,
    price_yearly_tnd = EXCLUDED.price_yearly_tnd,
    max_students = EXCLUDED.max_students,
    max_teachers = EXCLUDED.max_teachers,
    max_classes = EXCLUDED.max_classes,
    ai_bi_enabled = EXCLUDED.ai_bi_enabled,
    custom_exports_enabled = EXCLUDED.custom_exports_enabled;

-- 5. Rattacher automatiquement les établissements existants au plan 'pro' (période d'essai 30j)
INSERT INTO school_subscriptions (
    school_id, plan_id, status, billing_cycle,
    current_period_start, current_period_end, trial_ends_at
)
SELECT
    s.id,
    (SELECT id FROM subscription_plans WHERE code = 'pro' LIMIT 1),
    'active',
    'monthly',
    NOW(),
    NOW() + INTERVAL '30 days',
    NOW() + INTERVAL '30 days'
FROM schools s
WHERE NOT EXISTS (
    SELECT 1 FROM school_subscriptions ss WHERE ss.school_id = s.id
);

-- 6. Activation stricte du Row-Level Security (RLS) sur les tables multi-tenant
ALTER TABLE school_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_subscriptions FORCE ROW LEVEL SECURITY;

ALTER TABLE subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_invoices FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_school_subscriptions ON school_subscriptions;
CREATE POLICY tenant_isolation_school_subscriptions ON school_subscriptions
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::INTEGER
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::INTEGER
    );

DROP POLICY IF EXISTS tenant_isolation_subscription_invoices ON subscription_invoices;
CREATE POLICY tenant_isolation_subscription_invoices ON subscription_invoices
    USING (
        COALESCE(current_setting('app.bypass_rls', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::INTEGER
    )
    WITH CHECK (
        COALESCE(current_setting('app.bypass_rls', true), 'false') = 'true'
        OR school_id = NULLIF(current_setting('app.current_school_id', true), '')::INTEGER
    );

-- 7. Attribution des droits au rôle applicatif aceda_app_user
GRANT SELECT ON TABLE subscription_plans TO aceda_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE school_subscriptions TO aceda_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE subscription_invoices TO aceda_app_user;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE subscription_plans_id_seq TO aceda_app_user;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE school_subscriptions_id_seq TO aceda_app_user;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE subscription_invoices_id_seq TO aceda_app_user;

COMMIT;