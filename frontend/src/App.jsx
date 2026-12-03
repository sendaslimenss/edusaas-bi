import { useState, useEffect } from "react";
import {
  LayoutDashboard, DollarSign, BookOpen, Clock, ShieldAlert,
  Users, CreditCard, MessageSquare, PlusSquare, LogOut,
  ChevronLeft, Menu, X, Building2, Sparkles, MapPin, UserCheck, Wallet, MessageCircle, BrainCircuit, Calendar, Layers, UserCog
} from "lucide-react";
const Login = lazy(() => import("./pages/Login"));
import BiDashboards from "./components/BiDashboards";
import SaasWorkspace from "./components/SaasWorkspace";
const SchoolSubscriptionPage = lazy(() => import("./pages/SchoolSubscriptionPage"));
const SuperAdminBillingPage = lazy(() => import("./pages/SuperAdminBillingPage"));
import { subscriptionApi } from "./services/subscriptionApi";

function extractActivationTokenFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const token = params.get("activate_token");
  return token ? token.trim() : "";
}

function extractReviewRequestFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const reqId = params.get("super_admin_review") || params.get("review_request");
  return reqId ? reqId.trim() : "";
}
function clearActivationTokenFromUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.has("activate_token")) {
    url.searchParams.delete("activate_token");
    const cleanSearch = url.searchParams.toString();
    const cleanUrl = `${url.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${url.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);
  }
}

export default function App() {
  const [activationToken, setActivationToken] = useState(() => extractActivationTokenFromUrl());
  const [reviewRequestUuid] = useState(() => extractReviewRequestFromUrl());
  const [billingAlert, setBillingAlert] = useState(null);
  const [dismissedProactiveWarning, setDismissedProactiveWarning] = useState(false);
  const [subscriptionBadge, setSubscriptionBadge] = useState(null);
  const [user, setUser] = useState(() => {
    // Si un lien d'activation est ouvert, on force l'écran d'activation plutôt qu'une ancienne session
    if (extractActivationTokenFromUrl()) return null;
    const saved = localStorage.getItem("aceda_user");
    return saved ? JSON.parse(saved) : null;
  });

  const getDefaultTab = (role) => {
    if (role === "super_admin") return { mode: "saas", key: "super_admin_registrations" };
    if (role === "director" || role === "admin") return { mode: "bi", key: "general" };
    if (role === "accountant") return { mode: "bi", key: "financial" };
    if (role === "teacher") return { mode: "saas", key: "teacher" };
    return { mode: "saas", key: "students" };
  };

  const [nav, setNav] = useState(() =>
    user ? getDefaultTab(user.role) : { mode: "bi", key: "general" }
  );


  useEffect(() => {
    const onBillingRedirect = (event) => {
      const payload = event?.detail || {};
      setBillingAlert(
        payload.message ||
          "Action bloqu?e par les limites de votre abonnement actuel. Mettez ? niveau votre formule."
      );
      if (user?.role === "admin" || user?.role === "director") {
        setNav({ mode: "saas", key: "subscription" });
      }
    };
    window.addEventListener("aceda:billing-redirect", onBillingRedirect);
    return () => window.removeEventListener("aceda:billing-redirect", onBillingRedirect);
  }, [user]);


  useEffect(() => {
    if (!user || user.role === "super_admin") {
      setSubscriptionBadge(null);
      return;
    }
    let active = true;
    subscriptionApi
      .getMySubscription()
      .then((sub) => {
        if (!active) return;
        const statusLabels = {
          trialing: "Essai",
          active: "Actif",
          past_due: "Retard",
          suspended: "Suspendu",
          canceled: "R?sili?",
        };
        const warnings = [];
        const q = sub.quotas || {};
        const labels = { students: "Eleves", teachers: "Enseignants", classes: "Classes" };
        for (const key of ["students", "teachers", "classes"]) {
          const item = q[key];
          if (item && item.limit !== -1 && item.percentage >= 85) {
            warnings.push(`${labels[key]} a ${item.percentage}% (${item.used}/${item.limit})`);
          }
        }

        let trialDaysLeft = null;
        if (sub.status === "trialing" && sub.trial_ends_at) {
          const diffMs = new Date(sub.trial_ends_at).getTime() - Date.now();
          trialDaysLeft = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
          if (trialDaysLeft <= 5) {
            warnings.unshift(
              trialDaysLeft === 0
                ? "Votre periode d'essai expire aujourd'hui"
                : `Periode d'essai : plus que ${trialDaysLeft} jour${trialDaysLeft > 1 ? "s" : ""}`
            );
          }
        }

        setSubscriptionBadge({
          planName: sub.plan?.name || "Pro",
          status: sub.status,
          statusLabel: statusLabels[sub.status] || sub.status,
          warnings,
          trialDaysLeft,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, nav.key]);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (activationToken) {
      localStorage.removeItem("aceda_token");
      localStorage.removeItem("aceda_user");
    }
  }, [activationToken]);

  const handleLogin = (loggedUser) => {
    clearActivationTokenFromUrl();
    setActivationToken("");
    setUser(loggedUser);
    setNav(getDefaultTab(loggedUser.role));
  };

  const handleCancelActivation = () => {
    clearActivationTokenFromUrl();
    setActivationToken("");
  };

  const handleLogout = () => {
    localStorage.removeItem("aceda_token");
    localStorage.removeItem("aceda_user");
    setUser(null);
  };

  const handleSelectNav = (mode, key) => {
    setNav({ mode, key });
    setMobileOpen(false);
  };

 const mustChangePwd = Boolean(user?.must_change_password);

 if (!user || activationToken || mustChangePwd) {
    return (
      <Login
        onLoginSuccess={handleLogin}
        activationToken={activationToken}
        onCancelActivation={handleCancelActivation}
        forcePasswordChangeUser={mustChangePwd ? user : null}
        onLogoutForceChange={handleLogout}
      />
    );
  }

  const biMenu = [
    { key: "general", label: "Vue Globale & Capacité", icon: LayoutDashboard, roles: ["director", "admin"] },
    { key: "financial", label: "BI Financier & Prévisions", icon: DollarSign, roles: ["director", "admin", "accountant"] },
    { key: "pedagogical", label: "BI Pédagogique", icon: BookOpen, roles: ["director", "admin"] },
    { key: "attendance", label: "Absences & Corrélation", icon: Clock, roles: ["director", "admin"] },
    { key: "demographics", label: "Démographie & Rétention", icon: MapPin, roles: ["director", "admin"] },
    { key: "teachers", label: "Corps Enseignant & RH", icon: UserCheck, roles: ["director", "admin"] },
    { key: "recovery", label: "Recouvrement & Crédit", icon: Wallet, roles: ["director", "admin", "accountant"] },
    { key: "engagement", label: "Engagement Parents", icon: MessageCircle, roles: ["director", "admin"] },
    { key: "early-warning", label: "Early Warning System", icon: ShieldAlert, badge: "IA", roles: ["director", "admin"] },
    { key: "strategic", label: "Stratégie & Simulateur", icon: BrainCircuit, badge: "ML", roles: ["director", "admin"] },
  ].filter((item) => item.roles.includes(user.role));
  
  const saasMenu = [
    { key: "super_admin_registrations", label: "Demandes d'Écoles", icon: Building2, roles: ["super_admin"] },
    { key: "super_admin_tenants", label: "Établissements (Tenants)", icon: Layers, roles: ["super_admin"] },
    { key: "super_admin_billing", label: "MRR & Abonnements", icon: DollarSign, roles: ["super_admin"] },
    {
      key: "students",
      label: user.role === "student" || user.role === "parent" ? "Mon Bulletin & Suivi" : "Élèves & Bulletins",
      icon: Users,
      roles: ["admin", "director", "teacher", "parent", "student"],
    },
    { key: "schedules", label: "Emplois du Temps", icon: Calendar, roles: ["admin", "director", "teacher", "parent", "student"] },
    { key: "teacher", label: "Saisie Notes & Appel", icon: PlusSquare, roles: ["teacher", "admin"] },
    { key: "academics", label: "Classes, Matières & RH", icon: Layers, roles: ["admin", "director"] },
    { key: "users", label: "Administration Comptes", icon: UserCog, roles: ["admin", "director"] },
    { key: "payments", label: "Gestion Encaissements", icon: CreditCard, roles: ["accountant", "admin", "director"] },
    { key: "messages", label: "Messagerie Parents", icon: MessageSquare, roles: ["admin", "director", "teacher", "accountant", "parent"] },
    { key: "subscription", label: "Abonnement & Quotas", icon: CreditCard, roles: ["admin", "director"] },
  ].filter((item) => item.roles.includes(user.role));
  return (
    <div className="relative min-h-screen flex flex-col md:flex-row bg-[radial-gradient(circle_at_10%_10%,#0b356e_0%,#041E42_45%,#020c1b_100%)] overflow-x-hidden">
      {/* Halos lumineux d'arrière-plan (Or & Bleu Marine) */}
      <div className="pointer-events-none fixed -top-24 -left-24 w-96 h-96 rounded-full bg-amber-400/20 blur-[110px]" />
      <div className="pointer-events-none fixed bottom-0 left-32 w-80 h-80 rounded-full bg-sky-400/15 blur-[100px]" />

  {/* Barre supérieure Mobile Glassmorphism */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-[#041E42]/90 backdrop-blur-xl border-b border-amber-400/25">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="p-2 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-300 hover:bg-amber-400/25 transition"
          aria-label="Ouvrir le menu"
        >
          <Menu size={22} />
        </button>

        <div className="flex items-center gap-2.5">
          <img
            src="/gemini-svg.svg"
            alt="ACEDA Enterprise"
            className="w-8 h-8 object-contain drop-shadow-[0_0_8px_rgba(251,191,36,0.35)]"
          />
          <div className="font-extrabold text-sm tracking-tight leading-none">
            <span className="text-white">ACEDA </span>
            <span className="bg-gradient-to-r from-amber-300 to-amber-500 bg-clip-text text-transparent">
              Enterprise
            </span>
          </div>
        </div>
      </header>

      {/* Fond flouté Mobile */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="md:hidden fixed inset-0 z-40 bg-[#020c1b]/65 backdrop-blur-sm transition-opacity"
        />
      )}

      {/* SIDEBAR GLASSMORPHISM AVEC ONGLETS INCURVÉS (OUTSIDE-IN) */}
      <aside
        className={`fixed md:sticky top-0 left-0 z-50 h-screen flex flex-col justify-between py-5
          bg-[#082D5E]/95 backdrop-blur-2xl border-r border-white/10 shadow-[12px_0_40px_rgba(2,12,27,0.5)]
          transition-all duration-300 ease-out shrink-0
          ${collapsed ? "md:w-[116px]" : "md:w-[276px]"}
          w-[276px] ${mobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}
      >
        {/* Haut de la Sidebar : Logo + Établissement + Menus */}
        <div className="flex flex-col flex-1 min-h-0">
          {/* Médaillon Logo ACEDA */}
{/* Logo ACEDA Enterprise (Complet ouvert / Icône seule fermé) */}
          <div
            className={`flex items-center px-3.5 pb-4 ${
              collapsed ? "flex-col justify-center gap-2.5" : "justify-between gap-2"
            }`}
          >
            <div
              className={`flex items-center transition-all duration-300 ${
                collapsed ? "justify-center" : "gap-2.5 min-w-0"
              }`}
            >
              <img
                src="/gemini-svg.svg"
                alt="ACEDA Enterprise"
                className={`${
                  collapsed ? "w-11 h-11" : "w-10 h-10"
                } object-contain shrink-0 drop-shadow-[0_0_12px_rgba(251,191,36,0.28)] transition-transform duration-300 hover:scale-105`}
              />

              {!collapsed && (
                <div className="min-w-0">
                  <div className="flex items-baseline gap-1 font-extrabold text-[15px] tracking-tight leading-none">
                    <span className="text-white">ACEDA</span>
                    <span className="bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 bg-clip-text text-transparent">
                      Enterprise
                    </span>
                  </div>
                  <div className="flex items-start gap-1 mt-1 text-[7.5px] font-bold uppercase tracking-[0.04em] text-amber-300/90 leading-[1.15]">
                    <Sparkles size={10} className="text-amber-400 shrink-0 mt-[1px]" />
                    <span>ACADEMIC EXCELLENCE &amp; DECISION INTELLIGENCE</span>
                  </div>
                </div>
              )}
            </div>

            {/* Bouton réduire/agrandir (Desktop) */}
            <button
              type="button"
              onClick={() => setCollapsed((prev) => !prev)}
              title={collapsed ? "Développer le menu" : "Réduire le menu"}
              className="hidden md:grid place-items-center w-7 h-7 rounded-xl bg-amber-400/15 border border-amber-400/30 text-amber-300 hover:bg-amber-400/30 transition-transform duration-300 shrink-0 cursor-pointer"
            >
              <ChevronLeft
                size={15}
                className={`transition-transform duration-300 ${collapsed ? "rotate-180" : ""}`}
              />
            </button>

            {/* Bouton fermer (Mobile) */}
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="md:hidden p-1.5 rounded-lg text-slate-300 hover:text-white"
            >
              <X size={20} />
            </button>
          </div>
          {/* Pilule Établissement Actif */}
          <div
            className={`mx-4 mb-5 px-3 py-2.5 rounded-2xl bg-white/5 border border-white/10 flex items-center gap-2.5 ${
              collapsed ? "justify-center" : ""
            }`}
          >
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_10px_#fbbf24] shrink-0 animate-pulse" />
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-[10px] uppercase tracking-wider text-amber-300/90 font-semibold">
                  Établissement actif
                </div>
                <div className="text-xs font-bold text-white truncate">
                  {user.school_name || "Gouvernance Centrale ACEDA"}
                </div>
                {subscriptionBadge && (
                  <button
                    type="button"
                    onClick={() => {
                      if (user.role === "admin" || user.role === "director") {
                        setNav({ mode: "saas", key: "subscription" });
                      }
                    }}
                    title="Abonnement et quotas"
                    className={`mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold border transition cursor-pointer ${
                      subscriptionBadge.status === "suspended"
                        ? "bg-red-500/20 text-red-200 border-red-400/40"
                        : subscriptionBadge.status === "trialing"
                        ? "bg-sky-400/20 text-sky-200 border-sky-300/40"
                        : "bg-emerald-400/20 text-emerald-200 border-emerald-300/40"
                    }`}
                  >
                    <span>Plan {subscriptionBadge.planName}</span>
                    <span>?</span>
                    <span>{subscriptionBadge.statusLabel}</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Navigation avec Onglets Incurvés Outside-In */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden py-2 aceda-no-scrollbar">
            {biMenu.length > 0 && (
              <div className="mb-5">
                {!collapsed && (
                  <div className="px-6 mb-2 text-[10px] font-bold uppercase tracking-widest text-amber-200">
                    Business Intelligence
                  </div>
                )}
                <nav className="space-y-1.5">
                  {biMenu.map((item) => {
                    const Icon = item.icon;
                    const isActive = nav.mode === "bi" && nav.key === item.key;
                    return (
                      <div
                        key={item.key}
                        className={`relative ml-3 rounded-l-[22px] transition-all duration-300 ${
                          isActive ? "aceda-curved-active bg-[#f1f5f9]" : ""
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectNav("bi", item.key)}
                          title={collapsed ? item.label : undefined}
                          className={`w-full flex items-center ${collapsed ? "justify-center px-0" : "gap-3.5 px-4"} py-3 text-sm rounded-l-[22px] transition-all duration-300 cursor-pointer group ${
                            isActive
                              ? "text-[#041E42] font-bold"
                              : "text-slate-100 hover:text-white hover:translate-x-1.5 font-medium"
                          }`}
                        >
                          <Icon
                            size={19}
                            className={`shrink-0 transition-transform duration-300 ${
                              isActive
                                ? "text-amber-500 scale-110"
                                : "text-amber-300/80 group-hover:text-amber-400 group-hover:scale-110 group-hover:-rotate-6"
                            }`}
                          />
                          {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                          {!collapsed && item.badge && (
                            <span
                              className={`px-2 py-0.5 text-[10px] font-extrabold rounded-full ${
                                isActive
                                  ? "bg-[#041E42] text-amber-400"
                                  : "bg-amber-400/20 text-amber-300 border border-amber-400/40"
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </nav>
              </div>
            )}

            <div>
              {!collapsed && (
                <div className="px-6 mb-2 text-[10px] font-bold uppercase tracking-widest text-amber-200">
                  Gestion Scolaire (SaaS)
                </div>
              )}
              <nav className="space-y-1.5">
                {saasMenu.map((item) => {
                  const Icon = item.icon;
                  const isActive = nav.mode === "saas" && nav.key === item.key;
                  return (
                    <div
                      key={item.key}
                      className={`relative ml-3 rounded-l-[22px] transition-all duration-300 ${
                        isActive ? "aceda-curved-active bg-[#f1f5f9]" : ""
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectNav("saas", item.key)}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center ${collapsed ? "justify-center px-0" : "gap-3.5 px-4"} py-3 text-sm rounded-l-[22px] transition-all duration-300 cursor-pointer group ${
                          isActive
                            ? "text-[#041E42] font-bold"
                            : "text-slate-200/80 hover:text-white hover:translate-x-1.5 font-medium"
                        }`}
                      >
                        <Icon
                          size={19}
                          className={`shrink-0 transition-transform duration-300 ${
                            isActive
                              ? "text-amber-500 scale-110"
                              : "text-amber-300/80 group-hover:text-amber-400 group-hover:scale-110 group-hover:-rotate-6"
                          }`}
                        />
                        {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                      </button>
                    </div>
                  );
                })}
              </nav>
            </div>
          </div>
        </div>

        {/* Pied de Sidebar : Carte Profil & Déconnexion */}
        <div className="px-3 pt-3 border-t border-white/10">
          <div className={`flex items-center rounded-2xl bg-white/10 border border-white/15 ${collapsed ? "flex-col justify-center gap-2 px-2 py-3" : "gap-3 p-2.5"}`}>
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-amber-500 text-[#041E42] font-extrabold text-sm grid place-items-center shrink-0 shadow">
              {(user.full_name || "U")[0].toUpperCase()}
            </div>
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate">{user.full_name}</div>
                <div className="text-[10px] text-amber-300 uppercase font-bold tracking-wider">
                  {user.role}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={handleLogout}
              title="Déconnexion"
              className="grid place-items-center w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-300/45 text-rose-200 hover:bg-rose-500/35 hover:text-white hover:scale-105 transition cursor-pointer shrink-0"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* ZONE PRINCIPALE FROSTED GLASS (S'EMBOÎTE AVEC L'ONGLET INCURVÉ) */}
      <main className="relative z-10 flex-1 min-w-0 bg-[#f8fafc]/98 backdrop-blur-2xl md:my-3 md:mr-3 md:rounded-3xl shadow-[0_20px_50px_rgba(2,12,27,0.45)] border border-slate-200/60 p-5 sm:p-8 overflow-y-auto">
          <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Chargement du module...</div>}>
          {!dismissedProactiveWarning &&
            (user.role === "admin" || user.role === "director") &&
            subscriptionBadge?.warnings?.length > 0 &&
            nav.key !== "subscription" && (
              <div className="mx-4 mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 shadow-sm flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-2.5 w-2.5 rounded-full bg-amber-500 animate-ping" />
                  <span>
                    <strong className="font-semibold">Alerte Abonnement :</strong>{" "}
                    {subscriptionBadge.warnings.join(" ? ")}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setNav({ mode: "saas", key: "subscription" })}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 cursor-pointer"
                  >
                    Mettre a niveau
                  </button>
                  <button
                    type="button"
                    onClick={() => setDismissedProactiveWarning(true)}
                    className="text-xs font-medium text-amber-800 hover:underline cursor-pointer"
                  >
                    Ignorer
                  </button>
                </div>
              </div>
            )}
        {/* En-tête Glassmorphism */}
        <header className="mb-6 p-5 rounded-2xl bg-white/75 backdrop-blur-xl border border-amber-400/30 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#041E42] text-amber-400 text-[11px] font-bold mb-1.5">
              <Sparkles size={12} />
              <span>{nav.mode === "bi" ? "Module Business Intelligence" : "Plateforme SaaS Scolaire"}</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#041E42]">
              {nav.mode === "bi"
                ? "Tableau de Bord & Aide à la Décision"
                : "Espace Opérationnel de Gestion"}
            </h2>
          </div>

          <div className="flex items-center gap-2.5 px-4 py-2 rounded-xl bg-[#041E42]/5 border border-[#041E42]/15 text-xs text-[#041E42]">
            <Building2 size={16} className="text-amber-600 shrink-0" />
            <span>
              {user.role === "super_admin"
               ? <>Portail : <strong>Super Administrateur Multi-Tenant</strong></>
                : <>Établissement : <strong>{user.school_name}</strong> ({user.school_city})</>}
            </span>
          </div>
        </header>

        {/* Contenu dynamique BI ou SaaS */}
        <div className="transition-all duration-300">
          {nav.mode === "bi" ? (
            <BiDashboards activeTab={nav.key} />
          ) : (
            nav.key === "subscription" ? (
              <>
                {billingAlert && (
                  <div className="mx-auto mt-4 max-w-6xl rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex items-center justify-between">
                    <span>{billingAlert}</span>
                    <button
                      type="button"
                      onClick={() => setBillingAlert(null)}
                      className="ml-4 text-xs font-semibold underline"
                    >
                      Fermer
                    </button>
                  </div>
                )}
                <SchoolSubscriptionPage />
              </>
            ) : nav.key === "super_admin_billing" ? (
              <SuperAdminBillingPage />
            ) : (
              <SaasWorkspace section={nav.key} user={user} highlightRequestUuid={reviewRequestUuid} />
            )
           )}
      
        </div>
                </Suspense>
        </main>
    </div>
  );
}