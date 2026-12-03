import {
  AdminSubscriptionUpdatePayload,
  BillingCycle,
  PlanCode,
  SaaSRevenueMetrics,
  SchoolSubscription,
  SubscriptionInvoice,
  SubscriptionPlan,
} from "../types/subscription";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:8000";

function authHeaders(): HeadersInit {
  const token =
    localStorage.getItem("aceda_token") ||
    localStorage.getItem("token") ||
    localStorage.getItem("access_token") ||
    "";
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") {
        message = body.detail;
      } else if (body?.detail?.message) {
        message = body.detail.message;
      }
    } catch {
      // Ignorer si la réponse n'est pas JSON
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const subscriptionApi = {
  getPlans(): Promise<SubscriptionPlan[]> {
    return fetch(`${API_BASE}/api/subscriptions/plans`, {
      headers: authHeaders(),
    }).then((r) => handleResponse<SubscriptionPlan[]>(r));
  },

  getMySubscription(): Promise<SchoolSubscription> {
    return fetch(`${API_BASE}/api/subscriptions/me`, {
      headers: authHeaders(),
    }).then((r) => handleResponse<SchoolSubscription>(r));
  },

  changeMyPlan(
    plan_code: PlanCode,
    billing_cycle: BillingCycle
  ): Promise<SchoolSubscription> {
    return fetch(`${API_BASE}/api/subscriptions/me/change-plan`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ plan_code, billing_cycle }),
    }).then((r) => handleResponse<SchoolSubscription>(r));
  },

  getMyInvoices(): Promise<SubscriptionInvoice[]> {
    return fetch(`${API_BASE}/api/subscriptions/me/invoices`, {
      headers: authHeaders(),
    }).then((r) => handleResponse<SubscriptionInvoice[]>(r));
  },

  getSuperAdminMetrics(): Promise<SaaSRevenueMetrics> {
    return fetch(`${API_BASE}/api/super-admin/subscriptions/metrics`, {
      headers: authHeaders(),
    }).then((r) => handleResponse<SaaSRevenueMetrics>(r));
  },

  getAllSubscriptions(): Promise<SchoolSubscription[]> {
    return fetch(`${API_BASE}/api/super-admin/subscriptions`, {
      headers: authHeaders(),
    }).then((r) => handleResponse<SchoolSubscription[]>(r));
  },

  updateSchoolSubscription(
    schoolId: number,
    payload: AdminSubscriptionUpdatePayload
  ): Promise<SchoolSubscription> {
    return fetch(`${API_BASE}/api/super-admin/subscriptions/${schoolId}`, {
      method: "PATCH",
      headers: authHeaders(),
      body: JSON.stringify(payload),
    }).then((r) => handleResponse<SchoolSubscription>(r));
  },

  async downloadInvoicePdf(invoiceId: number, invoiceNumber: string): Promise<void> {
    const token =
      localStorage.getItem("aceda_token") ||
      localStorage.getItem("token") ||
      localStorage.getItem("access_token") ||
      "";
    const base = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
    const res = await fetch(`${base}/api/subscriptions/invoices/${invoiceId}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error("Impossible de t?l?charger le PDF de la facture.");
    }
    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${invoiceNumber}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  },

  async getAuditLogs(limit = 30): Promise<Array<{
    id: number;
    actor_email: string;
    target_school_id: number;
    action: string;
    previous_state: string | null;
    new_state: string | null;
    reason: string | null;
    created_at: string | null;
  }>> {
    const token =
      localStorage.getItem("aceda_token") ||
      localStorage.getItem("token") ||
      localStorage.getItem("access_token") ||
      "";
    const base = (import.meta.env.VITE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
    const res = await fetch(`${base}/api/admin/subscriptions/audit-logs?limit=${limit}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return [];
    return res.json();
  },
};
