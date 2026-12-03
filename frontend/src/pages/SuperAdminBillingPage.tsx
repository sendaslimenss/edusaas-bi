import React, { useEffect, useState } from "react";
import {
  Activity,
  Building2,
  CalendarPlus,
  PauseCircle,
  PlayCircle,
  TrendingUp,
} from "lucide-react";
import { subscriptionApi } from "../services/subscriptionApi";
import {
  SaaSRevenueMetrics,
  SchoolSubscription,
  SubscriptionStatus,
} from "../types/subscription";

export const SuperAdminBillingPage: React.FC = () => {
  const [metrics, setMetrics] = useState<SaaSRevenueMetrics | null>(null);
  const [subscriptions, setSubscriptions] = useState<SchoolSubscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [busySchoolId, setBusySchoolId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [m, subs] = await Promise.all([
        subscriptionApi.getSuperAdminMetrics(),
        subscriptionApi.getAllSubscriptions(),
      ]);
      setMetrics(m);
      setSubscriptions(subs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de chargement MRR.");
    } finally {
      subscriptionApi.getAuditLogs(25).then(setAuditLogs).catch(() => {});
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAdminAction = async (
    schoolId: number,
    status: SubscriptionStatus,
    extendDays?: number
  ) => {
    setBusySchoolId(schoolId);
    setError(null);
    try {
      await subscriptionApi.updateSchoolSubscription(schoolId, {
        status,
        ...(extendDays ? { extend_days: extendDays } : {}),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action impossible.");
    } finally {
      setBusySchoolId(null);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500">
        Calcul des métriques SaaS et chargement des tenants...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 p-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Gouvernance SaaS & Revenus Récurrents (MRR / ARR)
        </h1>
        <p className="text-sm text-slate-500">
          Supervision globale des abonnements multi-tenants ACEDA et contrôle des accès.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Cartes KPI SaaS */}
      {metrics && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>MRR (Mensuel Récurrent)</span>
              <TrendingUp className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-slate-900">
              {Number(metrics.mrr_tnd).toFixed(2)} TND
            </div>
            <div className="mt-1 text-xs text-slate-500">
              ARR projeté : {Number(metrics.arr_tnd).toFixed(2)} TND/an
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Écoles Actives (Payantes)</span>
              <Building2 className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-slate-900">
              {metrics.active_schools}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Essais en cours : {metrics.trialing_schools}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Répartition par Offre</span>
              <Activity className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-2 flex gap-3 text-sm font-semibold text-slate-800">
              <span>Starter: {metrics.plan_breakdown.starter ?? 0}</span>
              <span>Pro: {metrics.plan_breakdown.pro ?? 0}</span>
              <span>Ent.: {metrics.plan_breakdown.enterprise ?? 0}</span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Total établissements sous contrat
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Comptes Suspendus / Impayés</span>
              <PauseCircle className="h-4 w-4 text-red-600" />
            </div>
            <div className="mt-2 text-2xl font-extrabold text-red-600">
              {metrics.suspended_schools}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Accès API bloqué en HTTP 402
            </div>
          </div>
        </div>
      )}

      {/* Tableau des établissements */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Abonnements par Établissement
          </h2>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                <th className="px-6 py-3">École ID</th>
                <th className="px-6 py-3">Offre</th>
                <th className="px-6 py-3">Statut</th>
                <th className="px-6 py-3">Quotas (Élèves / Profs / Classes)</th>
                <th className="px-6 py-3">Échéance</th>
                <th className="px-6 py-3 text-right">Actions Super Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subscriptions.map((sub) => {
                const isBusy = busySchoolId === sub.school_id;
                return (
                  <tr key={sub.id} className="hover:bg-slate-50/60">
                    <td className="px-6 py-4 font-semibold text-slate-900">
                      École #{sub.school_id}
                    </td>
                    <td className="px-6 py-4">
                      <span className="font-medium text-slate-800">{sub.plan.name}</span>{" "}
                      <span className="text-xs text-slate-500">({sub.billing_cycle})</span>
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          sub.status === "active"
                            ? "bg-emerald-100 text-emerald-800"
                            : sub.status === "trialing"
                            ? "bg-blue-100 text-blue-800"
                            : "bg-red-100 text-red-800"
                        }`}
                      >
                        {sub.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-600">
                      {sub.quotas
                        ? `${sub.quotas.students.used}/${
                            sub.quotas.students.limit === -1 ? "∞" : sub.quotas.students.limit
                          } él. • ${sub.quotas.teachers.used}/${
                            sub.quotas.teachers.limit === -1 ? "∞" : sub.quotas.teachers.limit
                          } profs • ${sub.quotas.classes.used}/${
                            sub.quotas.classes.limit === -1 ? "∞" : sub.quotas.classes.limit
                          } cl.`
                        : "—"}
                    </td>
                    <td className="px-6 py-4 text-xs text-slate-500">
                      {new Date(sub.current_period_end).toLocaleDateString("fr-FR")}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleAdminAction(sub.school_id, "active", 30)
                          }
                          title="Prolonger de 30 jours et activer"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                        >
                          <CalendarPlus className="h-3.5 w-3.5 text-indigo-600" />
                          +30j
                        </button>

                        {sub.status !== "suspended" ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleAdminAction(sub.school_id, "suspended")
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                          >
                            <PauseCircle className="h-3.5 w-3.5" />
                            Suspendre
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleAdminAction(sub.school_id, "active")
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <PlayCircle className="h-3.5 w-3.5" />
                            Réactiver
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    
      <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Journal d&apos;audit immuable (Super Admin)
            </h3>
            <p className="text-xs text-slate-500">
              Historique horodate en lecture seule de toutes les modifications manuelles d&apos;abonnements.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
            {auditLogs.length} entree{auditLogs.length > 1 ? "s" : ""}
          </span>
        </div>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500">Aucune action Super Admin enregistree pour le moment.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-3">Date (UTC)</th>
                  <th className="py-2.5 px-3">Super Admin</th>
                  <th className="py-2.5 px-3">Ecole ID</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Modifications</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                      {log.created_at ? new Date(log.created_at).toLocaleString("fr-FR") : "-"}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800">{log.actor_email}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-700">#{log.target_school_id}</td>
                    <td className="py-2.5 px-3">
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                        {log.action}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 max-w-md truncate">
                      {log.new_state || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
</div>
  );
};

export default SuperAdminBillingPage;
