from datetime import datetime
from decimal import Decimal
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field


class SubscriptionPlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    description: Optional[str] = None
    price_monthly_tnd: Decimal
    price_yearly_tnd: Decimal
    max_students: int
    max_teachers: int
    max_classes: int
    ai_bi_enabled: bool
    custom_exports_enabled: bool
    is_active: bool


class QuotaUsageItem(BaseModel):
    used: int
    limit: int           # -1 = illimité
    remaining: Optional[int] = None
    percentage: float    # 0.0 si illimité


class SchoolQuotaSummary(BaseModel):
    students: QuotaUsageItem
    teachers: QuotaUsageItem
    classes: QuotaUsageItem


class SchoolSubscriptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    school_id: int
    status: Literal["trialing", "active", "past_due", "suspended", "canceled"]
    billing_cycle: Literal["monthly", "yearly"]
    current_period_start: datetime
    current_period_end: datetime
    trial_ends_at: Optional[datetime] = None
    auto_renew: bool
    plan: SubscriptionPlanOut
    quotas: Optional[SchoolQuotaSummary] = None


class ChangePlanRequest(BaseModel):
    plan_code: Literal["starter", "pro", "enterprise"]
    billing_cycle: Literal["monthly", "yearly"] = "monthly"


class AdminSubscriptionStatusUpdate(BaseModel):
    status: Literal["trialing", "active", "past_due", "suspended", "canceled"]
    plan_code: Optional[Literal["starter", "pro", "enterprise"]] = None
    extend_days: Optional[int] = Field(default=None, ge=1, le=365)


class SubscriptionInvoiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    invoice_number: str
    school_id: int
    plan_code: str
    amount_tnd: Decimal
    currency: str
    status: Literal["pending", "paid", "failed", "void"]
    period_start: datetime
    period_end: datetime
    paid_at: Optional[datetime] = None
    payment_method: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime


class SaaSRevenueMetricsOut(BaseModel):
    mrr_tnd: Decimal
    arr_tnd: Decimal
    active_schools: int
    trialing_schools: int
    suspended_schools: int
    plan_breakdown: dict[str, int]