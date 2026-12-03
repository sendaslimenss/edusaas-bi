from sqlalchemy import text
from app.database import SessionLocal, apply_rls_to_session, reset_rls_context, set_rls_context


def test_rls_enforces_strict_tenant_isolation_without_where_clause():
    with SessionLocal() as db:
        # 1. Contexte bypass pour récupérer 2 écoles distinctes
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        schools = db.execute(text("SELECT id FROM schools ORDER BY id ASC LIMIT 2")).mappings().all()
        assert len(schools) >= 2, "Exécutez seed.py pour disposer d'au moins 2 écoles."
        s1_id, s2_id = schools[0]["id"], schools[1]["id"]
        db.commit()

        # 2. Verrouillage sur l'école 1 : SELECT * FROM students SANS WHERE school_id
        set_rls_context(s1_id, bypass=False)
        apply_rls_to_session(db)
        rows_s1 = db.execute(text("SELECT DISTINCT school_id FROM students")).mappings().all()
        assert all(r["school_id"] == s1_id for r in rows_s1)
        db.commit()

        # 3. Verrouillage sur l'école 2 : SELECT * FROM students SANS WHERE school_id
        set_rls_context(s2_id, bypass=False)
        apply_rls_to_session(db)
        rows_s2 = db.execute(text("SELECT DISTINCT school_id FROM students")).mappings().all()
        assert all(r["school_id"] == s2_id for r in rows_s2)
        db.commit()

        # 4. Contexte vide (aucun tenant) : 0 ligne retournée (fail-closed)
        reset_rls_context()
        apply_rls_to_session(db)
        rows_none = db.execute(text("SELECT COUNT(*) FROM students")).scalar()
        assert rows_none == 0