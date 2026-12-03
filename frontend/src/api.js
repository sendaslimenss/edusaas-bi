import axios from "axios";

const baseURL = (import.meta.env.VITE_API_URL || "https://edusaas-bi.onrender.com").replace(/\/$/, "");

const api = axios.create({
  baseURL,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("aceda_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const isAuthLogin = error.config?.url?.includes("/api/auth/login");
    if (error.response?.status === 401 && !isAuthLogin) {
      localStorage.removeItem("aceda_token");
      localStorage.removeItem("aceda_user");
      window.location.reload();
    }
    const status = error.response?.status;
    const detail = error.response?.data?.detail;
    const errorCode = typeof detail === "object" ? detail?.code : null;
    const errorMsg =
      typeof detail === "string"
        ? detail
        : detail?.message || "Votre abonnement ou quota n?cessite une mise ? niveau.";

    const isBillingBlock =
      status === 402 ||
      (status === 403 &&
        (errorCode === "QUOTA_EXCEEDED" || errorCode === "FEATURE_NOT_IN_PLAN"));

    if (isBillingBlock && !isAuthLogin) {
      window.dispatchEvent(
        new CustomEvent("aceda:billing-redirect", {
          detail: {
            status,
            code: errorCode || (status === 402 ? "SUBSCRIPTION_INACTIVE" : "QUOTA_EXCEEDED"),
            message: errorMsg,
          },
        })
      );
    }

    return Promise.reject(error);
  }
);

export default api;