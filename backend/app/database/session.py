"""Database session, engine setup, and initialization helpers."""

from pathlib import Path
from typing import Generator

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import declarative_base, sessionmaker, Session

from app.core.config import get_settings


settings = get_settings()

connect_args = {}
if settings.database_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False}
    # Ensure parent folder exists for SQLite file
    db_file = settings.database_url.replace("sqlite:///", "")
    if db_file and db_file != ":memory:":
        Path(db_file).parent.mkdir(parents=True, exist_ok=True)

engine = create_engine(
    settings.database_url,
    connect_args=connect_args,
    future=True,
)


if settings.database_url.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()


SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a SQLAlchemy session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all database tables, indexes, and apply safe SQLite column migrations."""
    import app.models.models  # noqa: F401
    Base.metadata.create_all(bind=engine)

    if settings.database_url.startswith("sqlite"):
        with engine.begin() as conn:
            drone_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(drones)")).fetchall()}
            if "role" not in drone_cols:
                conn.execute(text("ALTER TABLE drones ADD COLUMN role VARCHAR(32) NOT NULL DEFAULT 'primary'"))

            settings_cols = {row[1] for row in conn.execute(text("PRAGMA table_info(system_settings)")).fetchall()}
            if "geofences_json" not in settings_cols:
                conn.execute(text("ALTER TABLE system_settings ADD COLUMN geofences_json JSON NOT NULL DEFAULT '[]'"))
            if "webhooks_json" not in settings_cols:
                conn.execute(text("ALTER TABLE system_settings ADD COLUMN webhooks_json JSON NOT NULL DEFAULT '{}'"))
