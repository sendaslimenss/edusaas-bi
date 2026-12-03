-- ==============================================================================
-- PHASE 2 : ISOLATION MULTI-TENANT NIVEAU BASE DE DONNÉES (POSTGRESQL RLS)
-- ==============================================================================

-- 1. Rôle applicatif dédié sans privilège superuser ni bypassrls
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aceda_app_user') THEN
        CREATE ROLE aceda_app_user LOGIN PASSWORD 'aceda_app_rls_secret_2026' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END
$$;

GRANT CONNECT ON DATABASE current_database() TO aceda_app_user;
GRANT USAGE ON SCHEMA public TO aceda_app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aceda_app_user;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO aceda_app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aceda_app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO aceda_app_user;

-- 2. Fonction helper de lecture sécurisée du contexte tenant de la transaction
CREATE OR REPLACE FUNCTION app_current_school_id() RETURNS INTEGER AS $$
DECLARE
    val TEXT;
BEGIN
    val := current_setting('app.current_school_id', true);
    IF val IS NULL OR val = '' THEN
        RETURN NULL;
    END IF;
    RETURN val::INTEGER;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION app_is_rls_bypassed() RETURNS BOOLEAN AS $$
BEGIN
    RETURN COALESCE(current_setting('app.bypass_rls', true), 'false') = 'true';
END;
$$ LANGUAGE plpgsql STABLE;

-- 3. Activation et forçage RLS sur toutes les tables multi-tenant
DO $$
DECLARE
    tbl TEXT;
    tenant_tables TEXT[] := ARRAY[
        'users',
        'classes',
        'subjects',
        'teacher_assignments',
        'students',
        'grades',
        'attendance',
        'payments',
        'messages'
    ];
BEGIN
    FOREACH tbl IN ARRAY tenant_tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I;', tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation_policy ON %I
             USING (
                 app_is_rls_bypassed()
                 OR (app_current_school_id() IS NOT NULL AND school_id = app_current_school_id())
             )
             WITH CHECK (
                 app_is_rls_bypassed()
                 OR (app_current_school_id() IS NOT NULL AND school_id = app_current_school_id())
             );',
            tbl
        );
    END LOOP;
END
$$;

-- 4. Isolation de la table schools (un tenant ne voit que son école ; super_admin/onboarding voit tout)
ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE schools FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS schools_isolation_policy ON schools;
CREATE POLICY schools_isolation_policy ON schools
    USING (
        app_is_rls_bypassed()
        OR (app_current_school_id() IS NOT NULL AND id = app_current_school_id())
    )
    WITH CHECK (
        app_is_rls_bypassed()
        OR (app_current_school_id() IS NOT NULL AND id = app_current_school_id())
    );