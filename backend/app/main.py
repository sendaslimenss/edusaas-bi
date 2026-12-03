from app.routers import subscriptions
import os
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from app.database import check_db_connection
from app.routers import saas, bi, onboarding

app = FastAPI(title="ACEDA – SaaS & BI Multi-Tenant")

allowed_origins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://edusaas-bi.vercel.app",
]
extra_origin = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
if extra_origin and extra_origin not in allowed_origins:
    allowed_origins.append(extra_origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(saas.router)
app.include_router(bi.router)
app.include_router(onboarding.router)
app.include_router(subscriptions.router)


@app.get("/")
def health_check():
    try:
        check_db_connection()
        return {"status": "online", "database": "connected", "application": "ACEDA SaaS & BI"}
    except Exception:
        raise HTTPException(status_code=503, detail="Base de données PostgreSQL inaccessible")
