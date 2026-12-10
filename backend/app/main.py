"""DroneGuard AI FastAPI Application Entrypoint."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.core.config import get_settings
from app.database.seed import seed_demo_data
from app.database.session import SessionLocal, init_db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with SessionLocal() as db:
        seed_demo_data(db)
    yield


def create_app() -> FastAPI:
    cfg = get_settings()
    app = FastAPI(
        title="DroneGuard AI API",
        description="Autonomous Drone Security Intelligence Platform REST & WebSocket API.",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origin_list + ["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)

    @app.get("/health", tags=["Health"])
    def health_check():
        return {"status": "ok", "service": "DroneGuard AI"}

    return app


app = create_app()
