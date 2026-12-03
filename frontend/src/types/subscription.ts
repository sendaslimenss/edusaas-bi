export type PlanCode = "starter" | "pro" | "enterprise";
export type BillingCycle = "monthly" | "yearly";
export type SubscriptionStatus =
  | "trialing"
  | "active"
  | "past_due"
  | "suspended"
  | "canceled";

export interface SubscriptionPlan {
  id: number;
  code: PlanCode;
  name: string;
  description: string | null;
  price_monthly_tnd: string;
  price_yearly_tnd: string;
  max_students: number;
  max_teachers: number;
  max_classes: number;
  ai_bi_enabled: boolean;
  custom_exports_enabled: boolean;
  is_active: boolean;
}

export interface QuotaUsageItem {
  used: number;
  limit: number; // -1 = illimité
  remaining: number | null;
  percentage: number;
}

export interface SchoolQuotaSummary {
  students: QuotaUsageItem;
  teachers: QuotaUsageItem;
  classes: QuotaUsageItem;
}

export interface SchoolSubscription {
  id: number;
  school_id: number;
  status: SubscriptionStatus;
  billing_cycle: BillingCycle;
  current_period_start: string;
  current_period_end: string;
  trial_ends_at: string | null;
  auto_renew: boolean;
  plan: SubscriptionPlan;
  quotas?: SchoolQuotaSummary;
}

export interface SubscriptionInvoice {
  id: number;
  invoice_number: string;
  school_id: number;
  plan_code: PlanCode;
  amount_tnd: string;
  currency: string;
  status: "pending" | "paid" | "failed" | "void";
  period_start: string;
  period_end: string;
  paid_at: string | null;
  payment_method: string | null;
  notes: string | null;
  created_at: string;
}

export interface SaaSRevenueMetrics {
  mrr_tnd: string;
  arr_tnd: string;
  active_schools: number;
  trialing_schools: number;
  suspended_schools: number;
  plan_breakdown: Record<string, number>;
}

export interface AdminSubscriptionUpdatePayload {
  status: SubscriptionStatus;
  plan_code?: PlanCode;
  extend_days?: number;
}
