"""Application configuration and paths for DroneGuard AI."""

from functools import lru_cache
from pathlib import Path
import os
from pydantic_settings import BaseSettings, SettingsConfigDict


# Project root: c:\Users\lawan\Downloads\drone
PROJECT_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = PROJECT_ROOT / "data"
VIDEOS_DIR = DATA_DIR / "videos"
FRAMES_DIR = DATA_DIR / "frames"
SAMPLE_EVENTS_DIR = DATA_DIR / "sample_events"
REPORTS_DIR = PROJECT_ROOT / "reports"
YOLO_CONFIG_DIR = DATA_DIR / ".yolo_config"

for _d in (DATA_DIR, VIDEOS_DIR, FRAMES_DIR, SAMPLE_EVENTS_DIR, REPORTS_DIR, YOLO_CONFIG_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# Prevent Ultralytics from attempting writes to restricted AppData paths
os.environ.setdefault("YOLO_CONFIG_DIR", str(YOLO_CONFIG_DIR))


class Settings(BaseSettings):
    """Runtime settings loaded from environment variables or .env."""

    model_config = SettingsConfigDict(
        env_file=str(PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "DroneGuard AI"
    app_env: str = "development"
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    database_url: str = f"sqlite:///{(DATA_DIR / 'droneguard.db').as_posix()}"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # LLM settings (server-side only, never exposed to frontend)
    openai_api_key: str = ""
    openai_model: str = "gpt-4o-mini"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-flash-latest"
    llm_provider: str = "auto"

    # Computer vision settings
    yolo_model_path: str = str(DATA_DIR / "yolov8n.pt")
    yolo_confidence_threshold: float = 0.35
    frame_extraction_interval_sec: float = 1.0

    # Security defaults
    default_property_name: str = "Apex Industrial Warehouse"
    loitering_threshold_sec: int = 180
    battery_warning_threshold: int = 25
    restricted_hours_start: str = "22:00"
    restricted_hours_end: str = "05:00"

    # Supabase cloud database & auth integration
    supabase_url: str = ""
    supabase_publishable_key: str = ""
    supabase_service_role_key: str = ""
    supabase_project_ref: str = ""

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
