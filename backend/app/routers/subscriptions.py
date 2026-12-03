from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, List
import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload

from app.auth import get_current_user
from app.database import apply_rls_to_session, get_db, set_rls_context
import json
from app.models import BillingAuditLog, SchoolSubscription, SubscriptionInvoice, SubscriptionPlan
from app.schemas import (
    AdminSubscriptionStatusUpdate,
    ChangePlanRequest,
    QuotaUsageItem,
    SaaSRevenueMetricsOut,
    SchoolQuotaSummary,
    SchoolSubscriptionOut,
    SubscriptionInvoiceOut,
    SubscriptionPlanOut,
)

router = APIRouter(tags=["SaaS Subscriptions & Billing"])


def _user_attr(user: Any, key: str) -> Any:
    return user.get(key) if isinstance(user, dict) else getattr(user, key, None)


def _require_school_admin(current_user: Any = Depends(get_current_user)) -> int:
    role = _user_attr(current_user, "role")
    school_id = _user_attr(current_user, "school_id")
    if role != "admin" or school_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Accès réservé à l'administrateur d'un établissement.",
        )
    return int(school_id)


def _require_super_admin(current_user: Any = Depends(get_current_user)) -> Any:
    role = _user_attr(current_user, "role")
    school_id = _user_attr(current_user, "school_id")
    if role != "super_admin" or school_id is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Accès réservé au Super Admin ACEDA.",
        )
    return current_user


def _build_quota_item(used: int, limit: int) -> QuotaUsageItem:
    if limit == -1:
        return QuotaUsageItem(used=used, limit=-1, remaining=None, percentage=0.0)
    remaining = max(0, limit - used)
    pct = round((used / limit) * 100, 1) if limit > 0 else 100.0
    return QuotaUsageItem(used=used, limit=limit, remaining=remaining, percentage=pct)


def _compute_school_quotas(db: Session, school_id: int, plan: SubscriptionPlan) -> SchoolQuotaSummary:
    students_used = db.execute(
        text("SELECT COUNT(*) FROM students WHERE school_id = :sid"), {"sid": school_id}
    ).scalar() or 0
    teachers_used = db.execute(
        text("SELECT COUNT(*) FROM users WHERE school_id = :sid AND role = 'teacher'"),
        {"sid": school_id},
    ).scalar() or 0
    classes_used = db.execute(
        text("SELECT COUNT(*) FROM classes WHERE school_id = :sid"), {"sid": school_id}
    ).scalar() or 0

    return SchoolQuotaSummary(
        students=_build_quota_item(students_used, plan.max_students),
        teachers=_build_quota_item(teachers_used, plan.max_teachers),
        classes=_build_quota_item(classes_used, plan.max_classes),
    )


def _generate_invoice_number(school_id: int) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = uuid.uuid4().hex[:6].upper()
    return f"INV-{stamp}-S{school_id}-{suffix}"


# ============================================================================
# CATALOGUE PUBLIC / AUTHENTIFIÉ DES PLANS
# ============================================================================

@router.get("/api/subscriptions/plans", response_model=List[SubscriptionPlanOut])
def list_subscription_plans(
    current_user: Any = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)
    return (
        db.query(SubscriptionPlan)
        .filter(SubscriptionPlan.is_active.is_(True))
        .order_by(SubscriptionPlan.id.asc())
        .all()
    )


# ============================================================================
# ESPACE ÉCOLE (ADMIN TENANT)
# ============================================================================

@router.get("/api/subscriptions/me", response_model=SchoolSubscriptionOut)
def get_my_subscription(
    school_id: int = Depends(_require_school_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(school_id, bypass=False)
    apply_rls_to_session(db)

    sub = (
        db.query(SchoolSubscription)
        .options(joinedload(SchoolSubscription.plan))
        .filter(SchoolSubscription.school_id == school_id)
        .first()
    )
    if sub is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Aucun abonnement associé à cet établissement.",
        )

    quotas = _compute_school_quotas(db, school_id, sub.plan)
    out = SchoolSubscriptionOut.model_validate(sub)
    out.quotas = quotas
    return out


@router.post("/api/subscriptions/me/change-plan", response_model=SchoolSubscriptionOut)
def change_my_subscription_plan(
    payload: ChangePlanRequest,
    school_id: int = Depends(_require_school_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(school_id, bypass=False)
    apply_rls_to_session(db)

    sub = (
        db.query(SchoolSubscription)
        .options(joinedload(SchoolSubscription.plan))
        .filter(SchoolSubscription.school_id == school_id)
        .first()
    )
    if sub is None:
        raise HTTPException(status_code=404, detail="Abonnement introuvable.")

    target_plan = (
        db.query(SubscriptionPlan)
        .filter(
            SubscriptionPlan.code == payload.plan_code,
            SubscriptionPlan.is_active.is_(True),
        )
        .first()
    )
    if target_plan is None:
        raise HTTPException(status_code=404, detail="Plan demandé introuvable ou inactif.")

    # Vérifier la compatibilité des quotas avant un downgrade
    current_quotas = _compute_school_quotas(db, school_id, target_plan)
    violations = []
    if target_plan.max_students != -1 and current_quotas.students.used > target_plan.max_students:
        violations.append(f"élèves ({current_quotas.students.used}/{target_plan.max_students})")
    if target_plan.max_teachers != -1 and current_quotas.teachers.used > target_plan.max_teachers:
        violations.append(f"enseignants ({current_quotas.teachers.used}/{target_plan.max_teachers})")
    if target_plan.max_classes != -1 and current_quotas.classes.used > target_plan.max_classes:
        violations.append(f"classes ({current_quotas.classes.used}/{target_plan.max_classes})")

    if violations:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "DOWNGRADE_QUOTA_CONFLICT",
                "message": "Impossible de basculer vers ce plan : consommation actuelle supérieure aux plafonds ("
                + ", ".join(violations)
                + ").",
            },
        )

    now = datetime.now(timezone.utc)
    duration_days = 365 if payload.billing_cycle == "yearly" else 30
    period_end = now + timedelta(days=duration_days)
    amount = (
        target_plan.price_yearly_tnd
        if payload.billing_cycle == "yearly"
        else target_plan.price_monthly_tnd
    )

    sub.plan_id = target_plan.id
    sub.billing_cycle = payload.billing_cycle
    sub.status = "active"
    sub.current_period_start = now
    sub.current_period_end = period_end
    sub.canceled_at = None

    invoice = SubscriptionInvoice(
        invoice_number=_generate_invoice_number(school_id),
        school_id=school_id,
        subscription_id=sub.id,
        plan_code=target_plan.code,
        amount_tnd=amount,
        currency="TND",
        status="paid",
        period_start=now,
        period_end=period_end,
        paid_at=now,
        payment_method="online_card",
        notes=f"Souscription plan {target_plan.name} ({payload.billing_cycle})",
    )
    db.add(invoice)
    db.commit()
    db.refresh(sub)

    refreshed_quotas = _compute_school_quotas(db, school_id, target_plan)
    out = SchoolSubscriptionOut.model_validate(sub)
    out.quotas = refreshed_quotas
    return out


@router.get("/api/subscriptions/me/invoices", response_model=List[SubscriptionInvoiceOut])
def list_my_invoices(
    school_id: int = Depends(_require_school_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(school_id, bypass=False)
    apply_rls_to_session(db)
    return (
        db.query(SubscriptionInvoice)
        .filter(SubscriptionInvoice.school_id == school_id)
        .order_by(SubscriptionInvoice.created_at.desc())
        .all()
    )


# ============================================================================
# ESPACE SUPER ADMIN (GOUVERNANCE & MRR)
# ============================================================================

@router.get("/api/super-admin/subscriptions/metrics", response_model=SaaSRevenueMetricsOut)
def get_saas_revenue_metrics(
    _: Any = Depends(_require_super_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)

    subs = (
        db.query(SchoolSubscription)
        .options(joinedload(SchoolSubscription.plan))
        .all()
    )

    mrr = Decimal("0.00")
    active_count = 0
    trialing_count = 0
    suspended_count = 0
    breakdown = {"starter": 0, "pro": 0, "enterprise": 0}

    for sub in subs:
        code = sub.plan.code
        breakdown[code] = breakdown.get(code, 0) + 1

        if sub.status == "active":
            active_count += 1
            if sub.billing_cycle == "yearly":
                mrr += (sub.plan.price_yearly_tnd / Decimal("12")).quantize(Decimal("0.01"))
            else:
                mrr += sub.plan.price_monthly_tnd
        elif sub.status == "trialing":
            trialing_count += 1
        elif sub.status in ("suspended", "past_due", "canceled"):
            suspended_count += 1

    arr = (mrr * Decimal("12")).quantize(Decimal("0.01"))
    return SaaSRevenueMetricsOut(
        mrr_tnd=mrr,
        arr_tnd=arr,
        active_schools=active_count,
        trialing_schools=trialing_count,
        suspended_schools=suspended_count,
        plan_breakdown=breakdown,
    )


@router.get("/api/super-admin/subscriptions", response_model=List[SchoolSubscriptionOut])
def list_all_school_subscriptions(
    _: Any = Depends(_require_super_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)

    subs = (
        db.query(SchoolSubscription)
        .options(joinedload(SchoolSubscription.plan))
        .order_by(SchoolSubscription.school_id.asc())
        .all()
    )
    results = []
    for sub in subs:
        item = SchoolSubscriptionOut.model_validate(sub)
        item.quotas = _compute_school_quotas(db, sub.school_id, sub.plan)
        results.append(item)
    return results


@router.patch("/api/super-admin/subscriptions/{school_id}", response_model=SchoolSubscriptionOut)
def update_school_subscription_admin(
    school_id: int,
    payload: AdminSubscriptionStatusUpdate,
    _: Any = Depends(_require_super_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)

    sub = (
        db.query(SchoolSubscription)
        .options(joinedload(SchoolSubscription.plan))
        .filter(SchoolSubscription.school_id == school_id)
        .first()
    )
    if sub is None:
        raise HTTPException(status_code=404, detail="Abonnement introuvable pour cette école.")

    if payload.plan_code:
        plan = db.query(SubscriptionPlan).filter(SubscriptionPlan.code == payload.plan_code).first()
        if plan is None:
            raise HTTPException(status_code=404, detail="Plan spécifié introuvable.")
        sub.plan_id = plan.id

    sub.status = payload.status
    if payload.status == "canceled":
        sub.canceled_at = datetime.now(timezone.utc)
        sub.auto_renew = False
    elif payload.status in ("active", "trialing"):
        sub.canceled_at = None

    if payload.extend_days:
        base_date = max(sub.current_period_end, datetime.now(timezone.utc))
        sub.current_period_end = base_date + timedelta(days=payload.extend_days)

    db.commit()
    db.refresh(sub)

    out = SchoolSubscriptionOut.model_validate(sub)
    out.quotas = _compute_school_quotas(db, school_id, sub.plan)
    return out


def _build_minimal_pdf(lines: list[str]) -> bytes:
    """Zero-dependency valid PDF 1.4 generator for clean A4 invoices."""
    def _esc(s: str) -> str:
        # Normalize accents to ASCII-safe WinAnsi or basic latin
        repl = {
            "?": "e", "?": "e", "?": "e", "?": "e",
            "?": "a", "?": "a", "?": "i", "?": "i",
            "?": "o", "?": "u", "?": "u", "?": "c",
            "?": "E", "?": "E", "?": "A", "?": "C",
            "?": "-", "?": "-", "?": "-",
        }
        for k, v in repl.items():
            s = s.replace(k, v)
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    content_ops = ["BT", "/F1 18 Tf", "50 780 Td", f"({_esc(lines[0])}) Tj", "/F1 10 Tf", "0 -24 Td"]
    for line in lines[1:]:
        content_ops.append(f"({_esc(line)}) Tj")
        content_ops.append("0 -16 Td")
    content_ops.append("ET")
    stream_bytes = "\n".join(content_ops).encode("latin-1", errors="replace")

    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
        f"4 0 obj << /Length {len(stream_bytes)} >> stream\n".encode("ascii") + stream_bytes + b"\nendstream endobj\n",
        b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    ]

    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for obj in objects:
        offsets.append(len(pdf))
        pdf.extend(obj)

    xref_pos = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    pdf.extend(b"0000000000 65535 f \n")
    for off in offsets:
        pdf.extend(f"{off:010d} 00000 n \n".encode("ascii"))

    pdf.extend(
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(pdf)


@router.get("/api/subscriptions/invoices/{invoice_id}/pdf")
def download_invoice_pdf(
    invoice_id: int,
    current_user: Any = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    role = _user_attr(current_user, "role")
    school_id = _user_attr(current_user, "school_id")

    if role == "super_admin" and school_id is None:
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        invoice = db.query(SubscriptionInvoice).filter(SubscriptionInvoice.id == invoice_id).first()
    elif role == "admin" and school_id is not None:
        set_rls_context(int(school_id), bypass=False)
        apply_rls_to_session(db)
        invoice = (
            db.query(SubscriptionInvoice)
            .filter(
                SubscriptionInvoice.id == invoice_id,
                SubscriptionInvoice.school_id == int(school_id),
            )
            .first()
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acc?s r?serv? ? l'administrateur de l'?tablissement ou au Super Admin.",
        )

    if invoice is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Facture introuvable.")

    school_name = db.execute(
        text("SELECT name FROM schools WHERE id = :sid"),
        {"sid": invoice.school_id},
    ).scalar() or f"Etablissement #{invoice.school_id}"

    period_start_str = invoice.period_start.strftime("%d/%m/%Y") if invoice.period_start else "-"
    period_end_str = invoice.period_end.strftime("%d/%m/%Y") if invoice.period_end else "-"
    paid_str = invoice.paid_at.strftime("%d/%m/%Y %H:%M UTC") if invoice.paid_at else "Non reglee"

    lines = [
        "ACEDA - EduSaaS BI | FACTURE D'ABONNEMENT",
        "-----------------------------------------------------------------------",
        f"Numero de facture : {invoice.invoice_number}",
        f"Statut            : {invoice.status.upper()}",
        f"Etablissement     : {school_name} (ID #{invoice.school_id})",
        "-----------------------------------------------------------------------",
        f"Formule souscrite : Plan {invoice.plan_code.upper()}",
        f"Periode couverte  : Du {period_start_str} au {period_end_str}",
        f"Montant total     : {invoice.amount_tnd} {invoice.currency}",
        f"Mode de reglement : {invoice.payment_method or 'Facturation directe ACEDA'}",
        f"Date de paiement  : {paid_str}",
        "-----------------------------------------------------------------------",
        f"Notes             : {invoice.notes or 'Abonnement plateforme EduSaaS BI'}",
        "",
        "Document genere automatiquement par ACEDA SaaS & BI Multi-Tenant.",
    ]

    pdf_bytes = _build_minimal_pdf(lines)
    filename = f"{invoice.invoice_number}.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _record_billing_audit(
    db: Session,
    current_user: Any,
    target_school_id: int,
    action: str,
    previous_state: dict,
    new_state: dict,
    reason: str | None = None,
) -> None:
    # Ensure table exists in Postgres (idempotent) and enforce append-only immutability
    db.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS billing_audit_logs (
                id SERIAL PRIMARY KEY,
                actor_user_id INTEGER NULL,
                actor_email VARCHAR(255) NOT NULL,
                target_school_id INTEGER NOT NULL,
                action VARCHAR(64) NOT NULL,
                previous_state TEXT NULL,
                new_state TEXT NULL,
                reason TEXT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            CREATE OR REPLACE RULE billing_audit_no_update AS ON UPDATE TO billing_audit_logs DO INSTEAD NOTHING;
            CREATE OR REPLACE RULE billing_audit_no_delete AS ON DELETE TO billing_audit_logs DO INSTEAD NOTHING;
            """
        )
    )
    entry = BillingAuditLog(
        actor_user_id=_user_attr(current_user, "id"),
        actor_email=str(_user_attr(current_user, "email") or "super_admin@aceda.tn"),
        target_school_id=target_school_id,
        action=action,
        previous_state=json.dumps(previous_state, default=str),
        new_state=json.dumps(new_state, default=str),
        reason=reason,
    )
    db.add(entry)


@router.get("/api/admin/subscriptions/audit-logs")
def list_billing_audit_logs(
    limit: int = 50,
    current_user: Any = Depends(_require_super_admin),
    db: Session = Depends(get_db),
):
    set_rls_context(None, bypass=True)
    apply_rls_to_session(db)
    db.execute(
        text(
            """
            CREATE TABLE IF NOT EXISTS billing_audit_logs (
                id SERIAL PRIMARY KEY,
                actor_user_id INTEGER NULL,
                actor_email VARCHAR(255) NOT NULL,
                target_school_id INTEGER NOT NULL,
                action VARCHAR(64) NOT NULL,
                previous_state TEXT NULL,
                new_state TEXT NULL,
                reason TEXT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
            """
        )
    )
    rows = (
        db.query(BillingAuditLog)
        .order_by(BillingAuditLog.created_at.desc(), BillingAuditLog.id.desc())
        .limit(min(max(limit, 1), 200))
        .all()
    )
    return [
        {
            "id": r.id,
            "actor_user_id": r.actor_user_id,
            "actor_email": r.actor_email,
            "target_school_id": r.target_school_id,
            "action": r.action,
            "previous_state": r.previous_state,
            "new_state": r.new_state,
            "reason": r.reason,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]
