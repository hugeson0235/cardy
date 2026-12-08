from contextlib import asynccontextmanager
import asyncio
import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from . import cards, categories, chat, dashboard, demo, fx, groups, identity, mcp
from .assistant_gateway import LetsurGateway
from .codef import DemoMockProvider, create_provider
from .config import Settings
from .db import Database
from .demo_proxy import DemoMcpProxy, SCHEMA as DEMO_PROXY_SCHEMA


_STATIC = Path(__file__).resolve().parent / "static"
_SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
_LOGGER = logging.getLogger(__name__)


async def _schedule(service: cards.CardService, settings: Settings, stopped: asyncio.Event) -> None:
    while not stopped.is_set():
        try:
            await asyncio.to_thread(cards.run_due_syncs, service, settings.sync_hour_kst)
        except Exception:
            _LOGGER.error("Scheduled refresh could not complete. The scheduler will retry.")
        try:
            await asyncio.wait_for(stopped.wait(), timeout=settings.sync_interval_seconds)
        except TimeoutError:
            continue


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    settings.validate()
    db = Database(settings.db_path)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db.initialize(
            identity.SCHEMA, cards.SCHEMA, groups.SCHEMA, categories.SCHEMA, fx.SCHEMA, demo.SCHEMA,
            DEMO_PROXY_SCHEMA,
        )
        cards.migrate_cards(db)
        groups.migrate_groups(db)
        categories.migrate_categories(db)
        fx_service = fx.FxService(db)
        app.state.fx_service = fx_service
        demo_service = demo.DemoAccountService(db, settings) if settings.demo_account_email else None
        card_service = cards.CardService(
            db, create_provider(settings), settings.cipher(), fx_service=fx_service,
            sandbox_provider=DemoMockProvider() if demo_service else None,
            is_sandbox_user=demo_service.is_sandbox_user if demo_service else None,
        )
        if demo_service is not None:
            demo_service.card_service = card_service
            demo_service.ensure_initialized()
        app.state.card_service = card_service
        app.state.demo_service = demo_service
        app.state.demo_proxy = DemoMcpProxy(db, settings, card_service.cipher) if settings.demo_remote_mcp_enabled else None
        stopped = asyncio.Event()
        tasks = [asyncio.create_task(categories.category_worker(db, app.state.gateway, stopped, mode=settings.codef_mode))]
        if settings.sync_enabled:
            tasks.append(asyncio.create_task(asyncio.to_thread(fx_service.backfill_foreign_transactions)))
            tasks.append(asyncio.create_task(_schedule(app.state.card_service, settings, stopped)))
        try:
            yield
        finally:
            stopped.set()
            try:
                await asyncio.wait_for(asyncio.gather(*tasks, return_exceptions=True), timeout=3)
            except TimeoutError:
                # Durable leases expire if an in-flight provider request is interrupted.
                pass

    app = FastAPI(title="Cardy", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.db = db
    app.state.gateway = LetsurGateway.from_settings(settings)
    app.state.chat_store = chat.ChatSessionStore()

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error: RequestValidationError):
        # Validation errors can contain submitted card credentials or invite tokens.
        return JSONResponse({"detail": "입력값의 형식이나 길이를 확인하세요."}, status_code=422)

    @app.middleware("http")
    async def protect_request(request: Request, call_next):
        origin = request.headers.get("origin")
        expected = settings.public_origin or f"{request.url.scheme}://{request.url.netloc}"
        cross_site = request.headers.get("sec-fetch-site") == "cross-site"
        path = request.scope["path"]
        root_path = request.scope.get("root_path", "").rstrip("/")
        if root_path and path.startswith(f"{root_path}/"):
            path = path[len(root_path):]
        is_api = path.startswith("/api/")
        content_length = request.headers.get("content-length")
        max_body = 22 * 1024 * 1024 if path == "/api/chat" else 2 * 1024 * 1024
        too_large = False
        if is_api and request.method not in _SAFE_METHODS and content_length:
            try:
                too_large = int(content_length) > max_body
            except ValueError:
                too_large = False
        if is_api and request.method not in _SAFE_METHODS and (cross_site or (origin and origin != expected)):
            response = JSONResponse({"detail": "다른 사이트에서 보낸 요청은 허용되지 않습니다."}, status_code=403)
        elif too_large:
            response = JSONResponse({"detail": "요청 용량이 허용 한도를 초과했어요."}, status_code=413)
        else:
            response = await call_next(request)
        if is_api or path == "/mcp":
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; "
            "form-action 'self'; frame-ancestors 'none'; object-src 'none'"
        )
        return response

    app.include_router(identity.router)
    app.include_router(cards.router)
    app.include_router(cards.transactions_router)
    app.include_router(groups.router)
    app.include_router(categories.router)
    app.include_router(dashboard.router)
    app.include_router(chat.router)
    app.include_router(mcp.router)
    app.mount("/static", StaticFiles(directory=_STATIC), name="static")

    @app.get("/", include_in_schema=False)
    def homepage():
        entry = _STATIC / "ui-index.html"
        if not entry.is_file():
            return PlainTextResponse("Cardy 화면을 준비 중입니다.", status_code=503,
                                     headers={"Cache-Control": "no-store"})
        return FileResponse(entry, media_type="text/html", headers={"Cache-Control": "no-cache"})

    @app.get("/healthz", include_in_schema=False)
    def healthcheck():
        return {"status": "ok"}

    return app


app = create_app()
