from datetime import datetime, timedelta, timezone
from decimal import Decimal
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import text

from app.database import SessionLocal, apply_rls_to_session, set_rls_context
from app.dependencies.subscription import (
    check_student_quota,
    require_active_subscription,
    require_ai_bi_feature,
)
from app.models import SchoolSubscription, SubscriptionInvoice, SubscriptionPlan
from app.routers.subscriptions import (
    change_my_subscription_plan,
    get_my_subscription,
    get_saas_revenue_metrics,
    list_my_invoices,
)
from app.schemas import ChangePlanRequest


@pytest.fixture()
def isolated_tenants():
    """Provisionne 2 écoles de test (A = Starter limité, B = Pro) et nettoie en fin de test."""
    tag = uuid.uuid4().hex[:8]
    db = SessionLocal()
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)

    school_a_id = db.execute(
        text("""
            INSERT INTO schools (name, email, phone, country, city, address, total_capacity, status)
            VALUES (:n, :e, '+21620000001', 'Tunisie', 'Tunis', 'Rue Test A', 100, 'active')
            RETURNING id
        """),
        {"n": f"Test School A {tag}", "e": f"school_a_{tag}@aceda.tn"},
    ).scalar_one()

    school_b_id = db.execute(
        text("""
            INSERT INTO schools (name, email, phone, country, city, address, total_capacity, status)
            VALUES (:n, :e, '+21620000002', 'Tunisie', 'Sfax', 'Rue Test B', 500, 'active')
            RETURNING id
        """),
        {"n": f"Test School B {tag}", "e": f"school_b_{tag}@aceda.tn"},
    ).scalar_one()

    starter_id = db.execute(
        text("SELECT id FROM subscription_plans WHERE code = 'starter'")
    ).scalar_one()
    pro_id = db.execute(
        text("SELECT id FROM subscription_plans WHERE code = 'pro'")
    ).scalar_one()

    now = datetime.now(timezone.utc)
    db.execute(
        text("""
            INSERT INTO school_subscriptions (
                school_id, plan_id, status, billing_cycle, current_period_start, current_period_end
            ) VALUES (:sid, :pid, 'active', 'monthly', :s, :e)
        """),
        {"sid": school_a_id, "pid": starter_id, "s": now, "e": now + timedelta(days=30)},
    )
    db.execute(
        text("""
            INSERT INTO school_subscriptions (
                school_id, plan_id, status, billing_cycle, current_period_start, current_period_end
            ) VALUES (:sid, :pid, 'active', 'monthly', :s, :e)
        """),
        {"sid": school_b_id, "pid": pro_id, "s": now, "e": now + timedelta(days=30)},
    )
    db.commit()

    try:
        yield {"school_a": school_a_id, "school_b": school_b_id, "tag": tag}
    finally:
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        db.execute(text("DELETE FROM students WHERE school_id IN (:a, :b)"), {"a": school_a_id, "b": school_b_id})
        db.execute(text("DELETE FROM schools WHERE id IN (:a, :b)"), {"a": school_a_id, "b": school_b_id})
        db.commit()
        db.close()


def test_student_quota_enforcement_and_upgrade(isolated_tenants):
    school_a = isolated_tenants["school_a"]
    user_a = {"id": 99901, "role": "admin", "school_id": school_a}

    with SessionLocal() as db:
        # 1. Sur le plan Starter (max 150), on simule un plafond atteint en abaissant temporairement ou en insérant 150 élèves
        set_rls_context(school_a, bypass=False)
        apply_rls_to_session(db)

        rows = [{"sid": school_a, "city": "Tunis"} for _ in range(150)]
        db.execute(
            text("INSERT INTO students (school_id, city) VALUES (:sid, :city)"),
            rows,
        )
        db.commit()

        # 2. Le 151e élève doit être bloqué en HTTP 403 QUOTA_EXCEEDED
        sub = require_active_subscription(current_user=user_a, db=db)
        with pytest.raises(HTTPException) as exc:
            check_student_quota(sub=sub, db=db)
        assert exc.value.status_code == 403
        assert exc.value.detail["code"] == "QUOTA_EXCEEDED"

        # 3. Feature BI IA refusée sur Starter
        with pytest.raises(HTTPException) as bi_exc:
            require_ai_bi_feature(sub=sub)
        assert bi_exc.value.status_code == 403
        assert bi_exc.value.detail["code"] == "FEATURE_NOT_IN_PLAN"

        # 4. Upgrade vers Pro -> débloque le quota (600), active BI IA et génère une facture
        upgraded = change_my_subscription_plan(
            payload=ChangePlanRequest(plan_code="pro", billing_cycle="monthly"),
            school_id=school_a,
            db=db,
        )
        assert upgraded.plan.code == "pro"
        assert upgraded.quotas.students.used == 150
        assert upgraded.quotas.students.remaining == 450

        sub_pro = require_active_subscription(current_user=user_a, db=db)
        assert check_student_quota(sub=sub_pro, db=db) is not None
        assert require_ai_bi_feature(sub=sub_pro) is not None

        # 5. Downgrade vers Starter bloqué car 150 élèves >= 150 ? Non, 150 <= 150 passe, ajoutons 1 élève (151) pour tester le blocage 409
        db.execute(
            text("INSERT INTO students (school_id, city) VALUES (:sid, 'Tunis')"),
            {"sid": school_a},
        )
        db.commit()

        with pytest.raises(HTTPException) as dg_exc:
            change_my_subscription_plan(
                payload=ChangePlanRequest(plan_code="starter", billing_cycle="monthly"),
                school_id=school_a,
                db=db,
            )
        assert dg_exc.value.status_code == 409
        assert dg_exc.value.detail["code"] == "DOWNGRADE_QUOTA_CONFLICT"


def test_suspended_subscription_and_invoice_rls_isolation(isolated_tenants):
    school_a = isolated_tenants["school_a"]
    school_b = isolated_tenants["school_b"]
    user_a = {"id": 99901, "role": "admin", "school_id": school_a}
    super_admin = {"id": 1, "role": "super_admin", "school_id": None}

    with SessionLocal() as db:
        # 1. Générer une facture sur l'école A
        change_my_subscription_plan(
            payload=ChangePlanRequest(plan_code="pro", billing_cycle="yearly"),
            school_id=school_a,
            db=db,
        )
        invoices_a = list_my_invoices(school_id=school_a, db=db)
        assert len(invoices_a) == 1
        assert invoices_a[0].amount_tnd == Decimal("3490.00")

        # 2. L'école B ne doit voir AUCUNE facture de l'école A (isolation RLS)
        invoices_b = list_my_invoices(school_id=school_b, db=db)
        assert len(invoices_b) == 0

        # 3. Vérifier que le MRR Super Admin inclut bien la mensualisation annuelle (3490 / 12 = 290.83 TND)
        metrics = get_saas_revenue_metrics(_=super_admin, db=db)
        assert metrics.mrr_tnd >= Decimal("290.83")

        # 4. Suspendre l'école A et vérifier le blocage HTTP 402
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        db.execute(
            text("UPDATE school_subscriptions SET status = 'suspended' WHERE school_id = :sid"),
            {"sid": school_a},
        )
        db.commit()

        with pytest.raises(HTTPException) as susp_exc:
            require_active_subscription(current_user=user_a, db=db)
        assert susp_exc.value.status_code == 402
        assert susp_exc.value.detail["code"] == "SUBSCRIPTION_INACTIVE"
