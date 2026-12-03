import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.auth import create_access_token
from app.database import SessionLocal, apply_rls_to_session, set_rls_context
from app.main import app

client = TestClient(app)


def _cleanup_test_tenants():
    with SessionLocal() as db:
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        sids = [
            r[0]
            for r in db.execute(
                text("SELECT id FROM schools WHERE email LIKE 'contact.%@test-aceda.example' OR name LIKE 'Ecole Test Concurrence %'")
            ).fetchall()
        ]
        if sids:
            db.execute(text("DELETE FROM students WHERE school_id = ANY(:sids)"), {"sids": sids})
            db.execute(text("DELETE FROM classes WHERE school_id = ANY(:sids)"), {"sids": sids})
        db.execute(text("DELETE FROM school_registration_requests WHERE school_email LIKE 'contact.%@test-aceda.example'"))
        db.execute(text("DELETE FROM users WHERE email LIKE 'admin.%@test-aceda.example' OR username LIKE 'admin.ecole.%'"))
        if sids:
            db.execute(text("DELETE FROM schools WHERE id = ANY(:sids)"), {"sids": sids})
        db.commit()


def _get_super_admin_headers() -> dict:
    configured_sa = os.getenv("SUPER_ADMIN_EMAIL", "sendaslimenss@gmail.com").strip().lower()
    with SessionLocal() as db:
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        sa = db.execute(
            text(
                "SELECT id, role FROM users WHERE role = 'super_admin' AND school_id IS NULL "
                "ORDER BY CASE WHEN LOWER(email) = :e THEN 0 ELSE 1 END, id ASC LIMIT 1"
            ),
            {"e": configured_sa},
        ).mappings().first()
        assert sa is not None, "Compte Super Admin introuvable. Exécutez seed.py."
        token = create_access_token({"sub": str(sa["id"]), "school_id": None, "role": "super_admin"})
        return {"Authorization": f"Bearer {token}"}


@patch("app.routers.onboarding.send_super_admin_registration_alert", return_value="msg_sa_mock")
@patch("app.routers.onboarding.send_school_admin_credentials_email", return_value="msg_adm_mock")
def test_concurrent_three_schools_lifecycle(mock_admin_mail, mock_sa_mail):
    _cleanup_test_tenants()
    try:
        sa_headers = _get_super_admin_headers()
        schools_payloads = [
            {
                "school_name": f"Ecole Test Concurrence {code}",
                "school_email": f"contact.{code.lower()}@test-aceda.example",
                "school_phone": f"+216 71 100 00{idx}",
                "country": "Tunisie",
                "city": f"Ville {code}",
                "address": f"10 Avenue de la République, Quartier {code}",
                "admin_full_name": f"Directeur {code}",
                "admin_email": f"admin.{code.lower()}@test-aceda.example",
                "admin_phone": f"+216 98 200 00{idx}",
                "requested_username": f"admin.ecole.{code.lower()}",
            }
            for idx, code in enumerate(["A", "B", "C"], start=1)
        ]

        with ThreadPoolExecutor(max_workers=3) as pool:
            futures = [pool.submit(client.post, "/api/public/school-registrations", json=p) for p in schools_payloads]
            responses = [f.result() for f in futures]

        assert all(r.status_code == 201 for r in responses), [r.json() for r in responses]
        req_ids = [r.json()["request_id"] for r in responses]
        assert len(set(req_ids)) == 3
        assert mock_sa_mail.call_count == 3

        with ThreadPoolExecutor(max_workers=3) as pool:
            app_futures = [
                pool.submit(client.post, f"/api/super-admin/registrations/{rid}/approve", headers=sa_headers)
                for rid in req_ids
            ]
            app_responses = [f.result() for f in app_futures]

        assert all(r.status_code == 200 for r in app_responses), [r.json() for r in app_responses]
        assert mock_admin_mail.call_count == 3

        created_tenants = [r.json() for r in app_responses]
        assert len({t["tenant_uuid"] for t in created_tenants}) == 3
        assert len({t["school_id"] for t in created_tenants}) == 3

        admin_tokens = {}
        for code, t in zip(["A", "B", "C"], created_tenants):
            tok = create_access_token({"sub": str(t["admin_user_id"]), "school_id": t["school_id"], "role": "admin"})
            with SessionLocal() as db:
                set_rls_context(None, bypass=True)
                apply_rls_to_session(db)
                db.execute(text("UPDATE users SET must_change_password = FALSE WHERE id = :uid"), {"uid": t["admin_user_id"]})
                db.commit()
            admin_tokens[code] = {"Authorization": f"Bearer {tok}"}

            st_res = client.get("/api/saas/students", headers=admin_tokens[code])
            assert st_res.status_code == 200
            assert st_res.json() == []

        created_students = {}
        for code, t in zip(["A", "B", "C"], created_tenants):
            with SessionLocal() as db:
                set_rls_context(t["school_id"], bypass=False)
                apply_rls_to_session(db)
                cls_id = db.execute(
                    text("INSERT INTO classes (school_id, name, level, room_name) VALUES (:sid, :name, :lvl, :room) RETURNING id"),
                    {"sid": t["school_id"], "name": f"Classe {code}1", "lvl": "Terminale", "room": "Salle 101"},
                ).scalar()
                db.commit()

            res = client.post(
                "/api/saas/students",
                headers=admin_tokens[code],
                json={
                    "full_name": f"Eleve Initial {code}",
                    "email": f"eleve1.{code.lower()}@test-aceda.example",
                    "city": f"Ville {code}",
                    "class_id": cls_id,
                },
            )
            assert res.status_code in (200, 201), res.json()
            body = res.json(); created_students[code] = body.get("id") or body.get("student_id") or (body.get("student") or {})["id"]

        def _update_student(code: str):
            sid = created_students[code]
            return client.patch(
                f"/api/saas/students/{sid}",
                headers=admin_tokens[code],
                json={"full_name": f"Eleve Modifie {code}"},
            )

        with ThreadPoolExecutor(max_workers=3) as pool:
            upd_futures = [pool.submit(_update_student, c) for c in ["A", "B", "C"]]
            upd_results = [f.result() for f in upd_futures]

        assert all(r.status_code == 200 for r in upd_results), [r.json() for r in upd_results]
    finally:
        _cleanup_test_tenants()
