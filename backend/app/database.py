import os
from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, declarative_base
from contextvars import ContextVar
from sqlalchemy import event, text

# Contexte async/thread-safe par requête HTTP
rls_school_id_ctx: ContextVar[int | None] = ContextVar("rls_school_id_ctx", default=None)
rls_bypass_ctx: ContextVar[bool] = ContextVar("rls_bypass_ctx", default=False)


def set_rls_context(school_id: int | None, bypass: bool = False) -> None:
    rls_school_id_ctx.set(int(school_id) if school_id is not None else None)
    rls_bypass_ctx.set(bool(bypass))


def reset_rls_context() -> None:
    rls_school_id_ctx.set(None)
    rls_bypass_ctx.set(False)


def apply_rls_to_session(db) -> None:
    """Applique immédiatement le contexte RLS sur la transaction SQLAlchemy courante."""
    sid = rls_school_id_ctx.get()
    bypass = rls_bypass_ctx.get()
    sid_str = str(sid) if sid is not None else ""
    bypass_str = "true" if bypass else "false"
    db.execute(text("SELECT set_config('app.current_school_id', :sid, true)"), {"sid": sid_str})
    db.execute(text("SELECT set_config('app.bypass_rls', :byp, true)"), {"byp": bypass_str})

load_dotenv(encoding="utf-8-sig")

raw_url = os.getenv("DATABASE_URL")
if not raw_url:
    raise RuntimeError(
        "Variable d'environnement DATABASE_URL manquante. "
        "Configurez DATABASE_URL dans backend/.env ou dans les variables d'environnement Render."
    )

if raw_url.startswith("postgres://"):
    DATABASE_URL = raw_url.replace("postgres://", "postgresql+psycopg://", 1)
elif raw_url.startswith("postgresql://"):
    DATABASE_URL = raw_url.replace("postgresql://", "postgresql+psycopg://", 1)
else:
    DATABASE_URL = raw_url

engine = create_engine(
    DATABASE_URL,
    pool_pre_ping=True,
    pool_recycle=1800,
    pool_size=5,
    max_overflow=10,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_db_connection() -> bool:
    with engine.connect() as conn:
        conn.execute(text("SELECT 1"))
    return True

@event.listens_for(SessionLocal, "after_begin")
def _on_session_begin(session, transaction, connection):
    sid = rls_school_id_ctx.get()
    bypass = rls_bypass_ctx.get()
    sid_str = str(sid) if sid is not None else ""
    bypass_str = "true" if bypass else "false"
    connection.execute(text("SELECT set_config('app.current_school_id', :sid, true)"), {"sid": sid_str})
    connection.execute(text("SELECT set_config('app.bypass_rls', :byp, true)"), {"byp": bypass_str})