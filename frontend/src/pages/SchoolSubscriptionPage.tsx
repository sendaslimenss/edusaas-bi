import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  FileText,
  Layers,
  Sparkles,
  Users,
  GraduationCap,
} from "lucide-react";
import { subscriptionApi } from "../services/subscriptionApi";
import {
  BillingCycle,
  PlanCode,
  QuotaUsageItem,
  SchoolSubscription,
  SubscriptionInvoice,
  SubscriptionPlan,
} from "../types/subscription";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Actif", cls: "bg-emerald-100 text-emerald-800 border-emerald-200" },
  trialing: { label: "Période d'essai", cls: "bg-blue-100 text-blue-800 border-blue-200" },
  past_due: { label: "Paiement en retard", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  suspended: { label: "Suspendu", cls: "bg-red-100 text-red-800 border-red-200" },
  canceled: { label: "Résilié", cls: "bg-slate-100 text-slate-700 border-slate-200" },
};

function QuotaBar({
  label,
  icon,
  quota,
}: {
  label: string;
  icon: React.ReactNode;
  quota?: QuotaUsageItem;
}) {
  if (!quota) return null;
  const unlimited = quota.limit === -1;
  const pct = unlimited ? 15 : Math.min(100, quota.percentage);
  const isWarning = !unlimited && quota.percentage >= 80;
  const isFull = !unlimited && quota.used >= quota.limit;

  const barColor = isFull
    ? "bg-red-600"
    : isWarning
    ? "bg-amber-500"
    : "bg-indigo-600";

  const proactiveAlerts: string[] = [];
  if (subscription) {
    if (subscription.status === "trialing" && subscription.trial_ends_at) {
      const daysLeft = Math.max(
        0,
        Math.ceil((new Date(subscription.trial_ends_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
      );
      if (daysLeft <= 5) {
        proactiveAlerts.push(
          daysLeft === 0
            ? "Votre periode d'essai se termine aujourd'hui. Choisissez un plan ci-dessous pour eviter toute interruption."
            : `Il ne reste que ${daysLeft} jour${daysLeft > 1 ? "s" : ""} a votre periode d'essai.`
        );
      }
    }
    const qMap: Array<[string, { used: number; limit: number; percentage: number }]> = [
      ["Eleves", subscription.quotas.students],
      ["Enseignants", subscription.quotas.teachers],
      ["Classes", subscription.quotas.classes],
    ];
    for (const [label, item] of qMap) {
      if (item.limit !== -1 && item.percentage >= 85) {
        proactiveAlerts.push(
          `Quota ${label} critique : ${item.used} / ${item.limit} (${item.percentage}% utilises).`
        );
      }
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      {proactiveAlerts.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 text-amber-950 shadow-sm space-y-1">
          <div className="text-sm font-bold text-amber-900">
            Attention - Limites ou periode d&apos;essai a surveiller
          </div>
          <ul className="list-disc pl-5 text-xs space-y-1 text-amber-900">
            {proactiveAlerts.map((msg, idx) => (
              <li key={idx}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
          {icon}
          <span>{label}</span>
        </div>
        <span className="text-sm font-semibold text-slate-900">
          {quota.used} / {unlimited ? "Illimité" : quota.limit}
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {unlimited
          ? "Capacité illimitée incluse dans votre contrat"
          : `${quota.remaining ?? 0} place(s) restante(s) (${quota.percentage}%)`}
      </p>
    </div>
  );
}

export const SchoolSubscriptionPage: React.FC = () => {
  const [subscription, setSubscription] = useState<SchoolSubscription | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [invoices, setInvoices] = useState<SubscriptionInvoice[]>([]);
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>("monthly");
  const [loading, setLoading] = useState(true);
  const [submittingPlan, setSubmittingPlan] = useState<PlanCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [subData, plansData, invoicesData] = await Promise.all([
        subscriptionApi.getMySubscription(),
        subscriptionApi.getPlans(),
        subscriptionApi.getMyInvoices(),
      ]);
      setSubscription(subData);
      setSelectedCycle(subData.billing_cycle);
      setPlans(plansData);
      setInvoices(invoicesData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de chargement.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSelectPlan = async (planCode: PlanCode) => {
    setSubmittingPlan(planCode);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await subscriptionApi.changeMyPlan(planCode, selectedCycle);
      setSubscription(updated);
      const updatedInvoices = await subscriptionApi.getMyInvoices();
      setInvoices(updatedInvoices);
      setSuccessMsg(
        `Votre établissement est désormais sur le plan ${updated.plan.name} (${
          selectedCycle === "yearly" ? "Annuel" : "Mensuel"
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec du changement de plan.");
    } finally {
      setSubmittingPlan(null);
    }
  };


  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const handleDownloadPdf = async (invoice: SubscriptionInvoice) => {
    setDownloadingId(invoice.id);
    setError(null);
    try {
      await subscriptionApi.downloadInvoicePdf(invoice.id, invoice.invoice_number);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur de t?l?chargement PDF.");
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading) {
    return (
      <div className="p-8 text-center text-slate-500">
        Chargement de votre abonnement et de vos quotas...
      </div>
    );
  }

  const statusMeta = subscription
    ? STATUS_BADGE[subscription.status] ?? STATUS_BADGE.active
    : STATUS_BADGE.active;

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-6">
      {/* En-tête */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Abonnement & Quotas de l'Établissement
          </h1>
          <p className="text-sm text-slate-500">
            Pilotez votre capacité d'accueil, vos modules BI IA et vos factures ACEDA.
          </p>
        </div>

        {subscription && (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <div>
              <div className="text-xs text-slate-500">Offre actuelle</div>
              <div className="font-semibold text-slate-900">
                {subscription.plan.name} ({subscription.billing_cycle === "yearly" ? "Annuel" : "Mensuel"})
              </div>
            </div>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusMeta.cls}`}
            >
              {statusMeta.label}
            </span>
          </div>
        )}
      </div>

      {/* Alertes */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
          <div>{error}</div>
        </div>
      )}
      {successMsg && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
          <div>{successMsg}</div>
        </div>
      )}

      {/* Jauges de quotas */}
      {subscription?.quotas && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-slate-800">
            Consommation des ressources en temps réel
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <QuotaBar
              label="Élèves inscrits"
              icon={<GraduationCap className="h-4 w-4 text-indigo-600" />}
              quota={subscription.quotas.students}
            />
            <QuotaBar
              label="Enseignants actifs"
              icon={<Users className="h-4 w-4 text-indigo-600" />}
              quota={subscription.quotas.teachers}
            />
            <QuotaBar
              label="Classes ouvertes"
              icon={<Layers className="h-4 w-4 text-indigo-600" />}
              quota={subscription.quotas.classes}
            />
          </div>
        </section>
      )}

      {/* Catalogue des offres */}
      <section className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <h2 className="text-base font-semibold text-slate-800">
            Changer de formule SaaS
          </h2>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSelectedCycle("monthly")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                selectedCycle === "monthly"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Facturation mensuelle
            </button>
            <button
              type="button"
              onClick={() => setSelectedCycle("yearly")}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                selectedCycle === "yearly"
                  ? "bg-white text-indigo-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Facturation annuelle (2 mois offerts)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent =
              subscription?.plan.code === plan.code &&
              subscription?.billing_cycle === selectedCycle &&
              subscription?.status === "active";
            const price =
              selectedCycle === "yearly"
                ? plan.price_yearly_tnd
                : plan.price_monthly_tnd;

            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-6 shadow-sm transition ${
                  plan.code === "pro"
                    ? "border-indigo-500 bg-indigo-50/20 ring-1 ring-indigo-500"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-bold text-slate-900">{plan.name}</h3>
                    {plan.code === "pro" && (
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                        Recommandé
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{plan.description}</p>

                  <div className="mt-4 flex items-baseline gap-1">
                    <span className="text-3xl font-extrabold text-slate-900">
                      {Number(price).toFixed(0)} TND
                    </span>
                    <span className="text-xs text-slate-500">
                      / {selectedCycle === "yearly" ? "an" : "mois"}
                    </span>
                  </div>

                  <ul className="mt-5 space-y-2.5 text-sm text-slate-700">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span>
                        {plan.max_students === -1
                          ? "Élèves illimités"
                          : `Jusqu'à ${plan.max_students} élèves`}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span>
                        {plan.max_teachers === -1
                          ? "Enseignants illimités"
                          : `Jusqu'à ${plan.max_teachers} enseignants`}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                      <span>
                        {plan.max_classes === -1
                          ? "Classes illimitées"
                          : `Jusqu'à ${plan.max_classes} classes`}
                      </span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Sparkles
                        className={`h-4 w-4 ${
                          plan.ai_bi_enabled ? "text-indigo-600" : "text-slate-300"
                        }`}
                      />
                      <span className={plan.ai_bi_enabled ? "" : "text-slate-400 line-through"}>
                        BI Prédictive & Détection Décrochage IA
                      </span>
                    </li>
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={isCurrent || submittingPlan !== null}
                  onClick={() => handleSelectPlan(plan.code)}
                  className={`mt-6 flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                    isCurrent
                      ? "cursor-default bg-slate-100 text-slate-500"
                      : "bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                  }`}
                >
                  <CreditCard className="h-4 w-4" />
                  {submittingPlan === plan.code
                    ? "Activation en cours..."
                    : isCurrent
                    ? "Formule active"
                    : `Choisir ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Historique des factures */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <FileText className="h-5 w-5 text-slate-700" />
          <h2 className="text-base font-semibold text-slate-900">
            Historique de facturation
          </h2>
        </div>

        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">
            Aucune facture émise pour le moment (période d'essai ou initialisation).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2.5 pr-4">N° Facture</th>
                  <th className="py-2.5 pr-4">Plan</th>
                  <th className="py-2.5 pr-4">Période</th>
                  <th className="py-2.5 pr-4">Montant</th>
                  <th className="py-2.5">Statut</th>
                  <th className="py-3 px-4 text-right font-semibold text-slate-600">Facture PDF</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-800">
                      {inv.invoice_number}
                    </td>
                    <td className="py-3 pr-4 capitalize">{inv.plan_code}</td>
                    <td className="py-3 pr-4 text-xs text-slate-500">
                      {new Date(inv.period_start).toLocaleDateString("fr-FR")} →{" "}
                      {new Date(inv.period_end).toLocaleDateString("fr-FR")}
                    </td>
                    <td className="py-3 pr-4 font-semibold text-slate-900">
                      {Number(inv.amount_tnd).toFixed(2)} {inv.currency}
                    </td>
                    <td className="py-3">
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        {inv.status === "paid" ? "Payée" : inv.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      disabled={downloadingId === inv.id}
                      onClick={() => handleDownloadPdf(inv)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {downloadingId === inv.id ? "G?n?ration..." : "T?l?charger PDF"}
                    </button>
                  </td>
                </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default SchoolSubscriptionPage;
