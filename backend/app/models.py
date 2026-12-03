from app.database import Base
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, Numeric, String, Text, func
from sqlalchemy.orm import relationship


class SubscriptionPlan(Base):
    __tablename__ = "subscription_plans"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(32), unique=True, nullable=False, index=True)  # 'starter', 'pro', 'enterprise'
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    price_monthly_tnd = Column(Numeric(10, 2), nullable=False, default=0.00)
    price_yearly_tnd = Column(Numeric(10, 2), nullable=False, default=0.00)
    max_students = Column(Integer, nullable=False)  # -1 = illimité
    max_teachers = Column(Integer, nullable=False)  # -1 = illimité
    max_classes = Column(Integer, nullable=False)   # -1 = illimité
    ai_bi_enabled = Column(Boolean, nullable=False, default=False)
    custom_exports_enabled = Column(Boolean, nullable=False, default=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    subscriptions = relationship("SchoolSubscription", back_populates="plan")


class SchoolSubscription(Base):
    __tablename__ = "school_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    school_id = Column(Integer, unique=True, nullable=False, index=True)
    plan_id = Column(Integer, ForeignKey("subscription_plans.id", ondelete="RESTRICT"), nullable=False)
    status = Column(String(24), nullable=False, default="active", index=True)  # trialing, active, past_due, suspended, canceled
    billing_cycle = Column(String(16), nullable=False, default="monthly")       # monthly, yearly
    current_period_start = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    current_period_end = Column(DateTime(timezone=True), nullable=False)
    trial_ends_at = Column(DateTime(timezone=True), nullable=True)
    auto_renew = Column(Boolean, nullable=False, default=True)
    canceled_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    plan = relationship("SubscriptionPlan", back_populates="subscriptions")
    invoices = relationship("SubscriptionInvoice", back_populates="subscription", cascade="all, delete-orphan")


class SubscriptionInvoice(Base):
    __tablename__ = "subscription_invoices"

    id = Column(Integer, primary_key=True, index=True)
    invoice_number = Column(String(40), unique=True, nullable=False, index=True)
    school_id = Column(Integer, nullable=False, index=True)
    subscription_id = Column(Integer, ForeignKey("school_subscriptions.id", ondelete="CASCADE"), nullable=False)
    plan_code = Column(String(32), nullable=False)
    amount_tnd = Column(Numeric(10, 2), nullable=False)
    currency = Column(String(8), nullable=False, default="TND")
    status = Column(String(20), nullable=False, default="pending", index=True)  # pending, paid, failed, void
    period_start = Column(DateTime(timezone=True), nullable=False)
    period_end = Column(DateTime(timezone=True), nullable=False)
    paid_at = Column(DateTime(timezone=True), nullable=True)
    payment_method = Column(String(50), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    subscription = relationship("SchoolSubscription", back_populates="invoices")

class BillingAuditLog(Base):
    __tablename__ = "billing_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    actor_user_id = Column(Integer, nullable=True, index=True)
    actor_email = Column(String(255), nullable=False)
    target_school_id = Column(Integer, nullable=False, index=True)
    action = Column(String(64), nullable=False, index=True)  # e.g., STATUS_UPDATED, PLAN_OVERRIDDEN, PERIOD_EXTENDED
    previous_state = Column(Text, nullable=True)
    new_state = Column(Text, nullable=True)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
