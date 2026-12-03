from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import Depends, HTTPException, status
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload

from app.auth import get_current_user
from app.database import apply_rls_to_session, get_db, set_rls_context
from app.models import SchoolSubscription

ALLOWED_ACTIVE_STATUSES = {"trialing", "active"}


def _resolve_school_subscription(db: Session, school_id: int) -> SchoolSubscription:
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
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail={
                "code": "NO_SUBSCRIPTION",
                "message": "Aucun abonnement actif trouvé pour cet établissement.",
            },
        )
    return sub


def require_active_subscription(
    current_user: Any = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Optional[SchoolSubscription]:
    role = current_user.get("role") if isinstance(current_user, dict) else getattr(current_user, "role", None)
    school_id = current_user.get("school_id") if isinstance(current_user, dict) else getattr(current_user, "school_id", None)

    if role == "super_admin" and school_id is None:
        set_rls_context(None, bypass=True)
        apply_rls_to_session(db)
        return None

    if school_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Utilisateur non rattaché à un établissement.",
        )

    sub = _resolve_school_subscription(db, school_id)

    if sub.status not in ALLOWED_ACTIVE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail={
                "code": "SUBSCRIPTION_INACTIVE",
                "status": sub.status,
                "message": f"Abonnement {sub.status}. Veuillez régulariser votre plan pour continuer.",
            },
        )

    now = datetime.now(timezone.utc)
    if sub.current_period_end and sub.current_period_end < now:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail={
                "code": "SUBSCRIPTION_EXPIRED",
                "expired_at": sub.current_period_end.isoformat(),
                "message": "La période de votre abonnement a expiré. Renouvelez votre plan.",
            },
        )

    return sub


def _enforce_resource_quota(
    db: Session,
    sub: Optional[SchoolSubscription],
    resource: str,
    limit: int,
    count_sql: str,
) -> None:
    if sub is None or limit == -1:
        return

    current_count = db.execute(
        text(count_sql), {"sid": sub.school_id}
    ).scalar() or 0

    if current_count >= limit:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "QUOTA_EXCEEDED",
                "resource": resource,
                "plan": sub.plan.code,
                "used": current_count,
                "limit": limit,
                "message": (
                    f"Quota atteint pour le plan {sub.plan.name} : "
                    f"{current_count}/{limit} {resource}. Passez au plan supérieur."
                ),
            },
        )


def check_student_quota(
    sub: Optional[SchoolSubscription] = Depends(require_active_subscription),
    db: Session = Depends(get_db),
) -> Optional[SchoolSubscription]:
    if sub is not None:
        _enforce_resource_quota(
            db=db,
            sub=sub,
            resource="students",
            limit=sub.plan.max_students,
            count_sql="SELECT COUNT(*) FROM students WHERE school_id = :sid",
        )
    return sub


def check_teacher_quota(
    sub: Optional[SchoolSubscription] = Depends(require_active_subscription),
    db: Session = Depends(get_db),
) -> Optional[SchoolSubscription]:
    if sub is not None:
        _enforce_resource_quota(
            db=db,
            sub=sub,
            resource="teachers",
            limit=sub.plan.max_teachers,
            count_sql="SELECT COUNT(*) FROM users WHERE school_id = :sid AND role = 'teacher'",
        )
    return sub


def check_class_quota(
    sub: Optional[SchoolSubscription] = Depends(require_active_subscription),
    db: Session = Depends(get_db),
) -> Optional[SchoolSubscription]:
    if sub is not None:
        _enforce_resource_quota(
            db=db,
            sub=sub,
            resource="classes",
            limit=sub.plan.max_classes,
            count_sql="SELECT COUNT(*) FROM classes WHERE school_id = :sid",
        )
    return sub


def require_ai_bi_feature(
    sub: Optional[SchoolSubscription] = Depends(require_active_subscription),
) -> Optional[SchoolSubscription]:
    if sub is not None and not sub.plan.ai_bi_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "FEATURE_NOT_IN_PLAN",
                "feature": "ai_bi",
                "plan": sub.plan.code,
                "message": "L'analytique prédictive BI IA nécessite un abonnement Pro ou Enterprise.",
            },
        )
    return sub
