from __future__ import annotations

import asyncio
import logging
import secrets
import threading
import time
from contextlib import asynccontextmanager, suppress
from datetime import date

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.sessions import SessionMiddleware

from .auth import callback, current_user, login, logout
from .executor import run_blocking, shutdown_executor
from .http_cache import cache_control_for
from .logging_setup import (
    configure_logging,
    install_asyncio_exception_filter,
    request_id_var,
)
from .security import (
    BodySizeLimitMiddleware,
    OriginCheckMiddleware,
    RateLimitMiddleware,
    read_json_limited,
)
from src.application import (
    MOVSYNERPOS_MAX_DOCUMENTOS,
    SUNAT_REQUEST_MAX,
    SUNAT_SCOPE_NO_ACEPTADOS,
    SUNAT_SCOPES,
    reconcile_pending_sunat_jobs,
)
from src.application.sunat_submission import (
    SunatSubmissionRegistry,
    submission_fingerprint,
)
from src.application.sunat_worker import run_sunat_reconcile_worker
from src.interfaces.wiring import (
    document_detail as clean_document_detail,
    movsynerpos_delete as clean_movsynerpos_delete,
    movsynerpos_send as clean_movsynerpos_send,
    search as clean_search,
    serie_sucursal_create as clean_serie_sucursal_create,
    serie_sucursal_delete as clean_serie_sucursal_delete,
    serie_sucursal_get as clean_serie_sucursal_get,
    serie_sucursal_list as clean_serie_sucursal_list,
    serie_sucursal_update as clean_serie_sucursal_update,
    summary as clean_summary,
    sunat_reconcile as clean_sunat_reconcile,
    sunat_single as clean_sunat_single,
    sunat_status as clean_sunat_status,
    sunat_submit as clean_sunat_submit,
    sunat_worker_pair,
)
from .routers.intelisis_ufe import router as intelisis_ufe_router
from .routers.intelisis_venta import router as intelisis_venta_router
from .routers.observabilidad import router as observabilidad_router
from .routers.pos_logs import router as pos_logs_router
from .config import (
    ALLOWED_ORIGINS,
    BASE_DIR,
    MAX_RANGE_DAYS,
    MAX_REQUEST_BYTES,
    RATE_LIMIT_PER_MINUTE,
    RATE_LIMIT_SUNAT_WRITE_PER_MINUTE,
    SEARCH_FALLBACK_DAYS,
    SESSION_SECRET,
    SESSION_HTTPS_ONLY,
    APP_ENV,
    AUTH_MODE,
)

configure_logging()
logger = logging.getLogger("syner_check")

# Ephemeral UI progress for explicit SUNAT submissions. The cache table and the
# reconcile worker stay authoritative; this only lets the browser poll a long
# batch after the start request has already returned 202.
_sunat_submissions = SunatSubmissionRegistry()
_submission_tasks: set[asyncio.Task] = set()


def _submission_error_message(exc: Exception) -> str:
    if isinstance(exc, HTTPException):
        return str(exc.detail or "No fue posible registrar el lote SUNAT.")
    if isinstance(exc, ValueError):
        return str(exc) or "Solicitud inválida."
    return "No fue posible registrar el lote SUNAT. Inténtalo de nuevo."


def _submission_done(task: asyncio.Task) -> None:
    _submission_tasks.discard(task)
    if task.cancelled():
        return
    error = task.exception()
    if error is not None:
        logger.error("SUNAT submission task crashed", exc_info=error)


async def _run_sunat_submission(
    solicitud_id: str,
    documentos: list[dict],
    usuario: str,
    alcance: str,
) -> None:
    started = time.monotonic()
    short_id = solicitud_id[:8]
    _sunat_submissions.start(solicitud_id)
    logger.info(
        "SUNAT submission %s start docs=%d scope=%s",
        short_id,
        len(documentos),
        alcance,
    )

    def on_progress(payload: dict) -> None:
        _sunat_submissions.progress(solicitud_id, payload)

    try:
        result = await run_blocking(
            clean_sunat_submit,
            documentos,
            usuario,
            on_progress=on_progress,
            alcance=alcance,
        )
    except Exception as exc:  # noqa: BLE001 - background task must not die silently
        _sunat_submissions.fail(solicitud_id, _submission_error_message(exc))
        logger.exception("SUNAT submission %s failed", short_id)
        return

    _sunat_submissions.complete(solicitud_id, result)
    logger.info(
        "SUNAT submission %s done total=%d sent=%d jobs=%d errors=%d "
        "elapsed_ms=%d",
        short_id,
        result.get("total", 0),
        result.get("enviados", 0),
        len(result.get("trabajos") or []),
        len(result.get("errores") or []),
        int((time.monotonic() - started) * 1000),
    )


def _sunat_worker_task(stop: asyncio.Event) -> asyncio.Task | None:
    """Start the reconciliation loop when SUNAT is fully configured."""
    pair = sunat_worker_pair()
    if pair is None:
        logger.info("SUNAT reconcile worker disabled: validator/db not configured")
        return None
    validator, store, settings = pair
    if not settings.get("worker_enabled", True):
        logger.info("SUNAT reconcile worker disabled by configuration")
        return None

    interval = int(settings.get("worker_interval_seconds", 10))
    stale_minutes = int(settings.get("stale_submit_minutes", 10))

    async def tick() -> dict:
        return await run_blocking(
            reconcile_pending_sunat_jobs,
            validator,
            store,
            usuario="sistema",
            max_jobs=10,
            stale_minutes=stale_minutes,
        )

    return asyncio.create_task(
        run_sunat_reconcile_worker(
            tick, interval_seconds=interval, stop=stop
        ),
        name="sunat-reconcile",
    )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Windows: el event loop Proactor registra los cortes de conexión del
    # navegador como ERROR con traceback. Son benignos y no aportan nada al
    # operador; se bajan a DEBUG y se restaura el handler al apagar.
    loop = asyncio.get_running_loop()
    previous_exception_handler = install_asyncio_exception_filter(loop)

    # Antes de aceptar peticiones: si el reenvío manual está habilitado, deja
    # en el log a qué tabla escribe. Es lo que distingue un smoke de QA de una
    # escritura real en producción sin tener que adivinar el .env.
    from syner_check import config as cfg

    if cfg.movsynerpos_enabled():
        logger.info(
            "MovSynerPos writer enabled target=%s login=%s",
            cfg.get_movsynerpos_target() or "<unconfigured>",
            cfg.get_movsynerpos_login() or "<unconfigured>",
        )
    else:
        logger.info("MovSynerPos writer disabled (MOVSYNERPOS_WRITE_ENABLED=false)")

    if cfg.intelisis_resend_enabled():
        logger.info(
            "Intelisis resend enabled target=%s worker=ERP fe_worker.php",
            cfg.FE_REENVIO_TABLE,
        )
    else:
        logger.info("Intelisis resend disabled (INTELISIS_RESEND_ENABLED=false)")

    # La primera consulta a SynerCOM tras un arranque puede tardar >10 s por
    # DNS/TLS. Se calienta en segundo plano con una query trivial (sin logs)
    # para que el primer usuario no pague ese costo.
    from src.interfaces.pos_logs_wiring import precalentar as precalentar_pos_logs

    threading.Thread(
        target=precalentar_pos_logs,
        name="pos-logs-warmup",
        daemon=True,
    ).start()

    stop = asyncio.Event()
    task: asyncio.Task | None = None
    try:
        task = _sunat_worker_task(stop)
        yield
    finally:
        stop.set()
        if task is not None:
            try:
                await asyncio.wait_for(task, timeout=10)
            except asyncio.TimeoutError:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        pending_submissions = list(_submission_tasks)
        for submission in pending_submissions:
            submission.cancel()
        if pending_submissions:
            await asyncio.gather(*pending_submissions, return_exceptions=True)
        shutdown_executor()
        loop.set_exception_handler(previous_exception_handler)


app = FastAPI(
    title="Syner Check",
    docs_url="/docs" if APP_ENV != "production" else None,
    redoc_url="/redoc" if APP_ENV != "production" else None,
    lifespan=lifespan,
)

# Middleware runs in reverse registration order (last added = outermost).
# Session must wrap the rate limiter so it can key buckets by user email.
# GZip is registered first, so it is the innermost: it compresses route
# responses (HTML/JS/CSS) while the security layer still sets the headers.
app.add_middleware(GZipMiddleware, minimum_size=600)
app.add_middleware(
    RateLimitMiddleware,
    limit=RATE_LIMIT_PER_MINUTE,
    sunat_write_limit=RATE_LIMIT_SUNAT_WRITE_PER_MINUTE,
    window_seconds=60,
)
app.add_middleware(OriginCheckMiddleware, allowed_origins=ALLOWED_ORIGINS)
app.add_middleware(BodySizeLimitMiddleware, max_bytes=MAX_REQUEST_BYTES)
app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=SESSION_HTTPS_ONLY,
    max_age=8 * 3600,
)
app.mount("/static", StaticFiles(directory=BASE_DIR / "app" / "static"), name="static")
app.include_router(intelisis_ufe_router)
app.include_router(intelisis_venta_router)
app.include_router(observabilidad_router)
app.include_router(pos_logs_router)


@app.middleware("http")
async def security_and_request_middleware(request: Request, call_next):
    request_id = secrets.token_hex(8)
    request.state.request_id = request_id
    token = request_id_var.set(request_id)
    started = time.perf_counter()
    try:
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("Unhandled error path=%s", request.url.path)
            raise
        elapsed_ms = (time.perf_counter() - started) * 1000
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = (
            "camera=(), microphone=(), geolocation=()"
        )
        # style-src-attr is required: Base UI (Select, Dialog, Sheet, Popover)
        # positions its portals and sets progress widths through the style
        # attribute, which style-src alone would block. Keeping style-src
        # strict still forbids injected <style> elements and external sheets.
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self'; "
            "style-src 'self'; style-src-attr 'unsafe-inline'; "
            "img-src 'self' data: https://*.googleusercontent.com; "
            "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; "
            "form-action 'self'"
        )
        cache_control = cache_control_for(
            request.url.path, response.headers.get("content-type", "")
        )
        if cache_control:
            response.headers["Cache-Control"] = cache_control
        # Docker/Dockploy probe /health every 30s: a successful probe is not
        # worth an INFO line, but a failing one must stay visible. Chrome pide
        # su configuracion de workspace al abrir DevTools: el 404 es la
        # respuesta esperada y tampoco merece una linea.
        ruta = request.url.path
        silencioso = (
            ruta == "/health" and response.status_code < 400
        ) or ruta == "/.well-known/appspecific/com.chrome.devtools.json"
        logger.log(
            logging.DEBUG if silencioso else logging.INFO,
            "%s %s status=%s %.0fms",
            request.method,
            request.url.path,
            response.status_code,
            elapsed_ms,
        )
        return response
    finally:
        request_id_var.reset(token)


_INDEX_HTML: tuple[float, str] | None = None


def _index_html() -> str | None:
    """Read index.html, caching it until the file changes on disk."""
    global _INDEX_HTML
    path = BASE_DIR / "app" / "static" / "frontend" / "index.html"
    try:
        mtime = path.stat().st_mtime
    except FileNotFoundError:
        return None
    cached = _INDEX_HTML
    if cached is not None and cached[0] == mtime:
        return cached[1]
    html = path.read_text(encoding="utf-8")
    _INDEX_HTML = (mtime, html)
    return html


@app.get("/", response_class=HTMLResponse)
async def home():
    html = _index_html()
    if html is None:
        return HTMLResponse(
            "<h1>Frontend no compilado</h1>"
            "<p>Ejecuta <code>npm run build</code> en <code>frontend/</code>.</p>",
            status_code=503,
            headers={"Cache-Control": "no-cache"},
        )
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


@app.get("/health")
async def health():
    return {"status": "ok", "service": "syner-check"}


@app.get("/auth/login")
async def auth_login(request: Request):
    return await login(request)


@app.get("/auth/callback")
async def auth_callback(request: Request):
    if AUTH_MODE == "development":
        return RedirectResponse("/", status_code=303)
    try:
        await callback(request)
    except PermissionError:
        return HTMLResponse(
            "<h2>Acceso denegado</h2>"
            "<p>Tu cuenta no está autorizada para esta aplicación.</p>"
            "<p><a href='/'>Volver</a></p>",
            status_code=403,
        )
    except Exception:
        logger.exception(
            "OAuth callback failed"
        )
        return HTMLResponse(
            "<h2>Error de autenticación</h2>"
            "<p>No fue posible completar el inicio de sesión.</p>"
            "<p><a href='/'>Volver</a></p>",
            status_code=500,
        )
    return RedirectResponse("/", status_code=303)


@app.post("/auth/logout")
async def auth_logout(request: Request):
    logout(request)
    return RedirectResponse("/", status_code=303)


def protected(request: Request):
    user = current_user(request)
    if not user:
        raise HTTPException(401, "Autenticación requerida")
    return user


def parse_types(types: str) -> list[str]:
    allowed = {"FACTURA", "BOLETA", "NOTA DE CREDITO"}
    wanted = [x.strip().upper() for x in types.split(",") if x.strip()]
    # Reject unknown types instead of silently broadening the query.
    invalid = [x for x in wanted if x not in allowed]
    if invalid:
        raise HTTPException(400, "Tipo de documento inválido.")
    if not wanted:
        raise HTTPException(400, "Selecciona al menos un tipo de documento.")
    return list(dict.fromkeys(wanted))


def validate_range(start_date: str, end_date: str):
    try:
        a = date.fromisoformat(start_date)
        b = date.fromisoformat(end_date)
    except ValueError as exc:
        raise HTTPException(400, "Fechas inválidas.") from exc
    if b < a:
        raise HTTPException(400, "La fecha final debe ser mayor o igual a la inicial.")
    if (b - a).days + 1 > MAX_RANGE_DAYS:
        raise HTTPException(400, f"El rango máximo es de {MAX_RANGE_DAYS} días.")
    return a, b


@app.get("/api/me")
async def me(request: Request):
    return {"user": current_user(request)}


@app.get("/api/summary")
async def api_summary(
    request: Request,
    start_date: str,
    end_date: str,
    types: str = "FACTURA,BOLETA,NOTA DE CREDITO",
):
    protected(request)
    validate_range(start_date, end_date)
    tipos = parse_types(types)
    try:
        return await run_blocking(
            clean_summary, start_date, end_date, tipos, MAX_RANGE_DAYS
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Summary failed")
        raise HTTPException(502, "No fue posible consultar los comprobantes.") from exc


@app.get("/api/search")
async def api_search(
    request: Request,
    number: str = Query(..., min_length=1, max_length=80),
):
    protected(request)
    number = number.strip()
    if not number:
        raise HTTPException(400, "Ingresa un número de comprobante.")
    try:
        return await run_blocking(
            clean_search,
            number,
            SEARCH_FALLBACK_DAYS,
            date.today(),
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Number search failed")
        raise HTTPException(502, "No fue posible completar la búsqueda.") from exc


@app.get("/api/document/{tipo}/{oid}")
async def api_document(
    request: Request,
    tipo: str,
    oid: str,
    doc_date: str = Query(..., min_length=10, max_length=40),
    number: str | None = Query(None, max_length=80),
):
    protected(request)
    try:
        return await run_blocking(
            clean_document_detail, tipo, oid, doc_date, number
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Document detail failed")
        raise HTTPException(502, "No fue posible cargar el detalle.") from exc


def _actor_email(request: Request) -> str:
    user = current_user(request) or {}
    if isinstance(user, dict):
        return str(user.get("email", ""))
    return ""


# The browser only sends document identity; 64 KB is plenty for 25 documents.
MOVSYNERPOS_REQUEST_BYTES = 64 * 1024
MOVSYNERPOS_DELETE_REQUEST_BYTES = 16 * 1024


@app.post("/api/movsynerpos/enviar")
async def api_movsynerpos_send(request: Request):
    """Manual, INSERT-only resend of SynerCom documents to ``dbo.MovSynerPos``.

    The backend re-queries each document detail from GraphQL, so amounts and
    lines sent by the browser are never trusted. Writes are disabled unless
    ``MOVSYNERPOS_WRITE_ENABLED=true`` (503 otherwise).
    """
    protected(request)
    body = await read_json_limited(
        request, min(MAX_REQUEST_BYTES, MOVSYNERPOS_REQUEST_BYTES)
    )
    documentos = body.get("documentos", []) if isinstance(body, dict) else []
    if not isinstance(documentos, list):
        raise HTTPException(400, "El campo 'documentos' debe ser una lista.")
    if not documentos:
        raise HTTPException(400, "Sin documentos para enviar.")
    if len(documentos) > MOVSYNERPOS_MAX_DOCUMENTOS:
        raise HTTPException(
            400,
            f"Límite por solicitud: {MOVSYNERPOS_MAX_DOCUMENTOS} documentos.",
        )
    reparar = bool(body.get("reparar", False)) if isinstance(body, dict) else False
    return await run_blocking(
        clean_movsynerpos_send,
        documentos,
        reparar,
        _actor_email(request),
        request_id_var.get(),
    )


@app.post("/api/movsynerpos/borrar")
async def api_movsynerpos_delete(request: Request):
    """Audited DELETE of one wrong/duplicated document from ``MovSynerPos``.

    Exists because SynerCom sometimes duplicates a receipt and migrates the
    wrong one; the series collision then blocks inserting the right document.
    Writes are disabled unless ``MOVSYNERPOS_DELETE_ENABLED=true``.
    """
    protected(request)
    body = await read_json_limited(
        request, min(MAX_REQUEST_BYTES, MOVSYNERPOS_DELETE_REQUEST_BYTES)
    )
    if not isinstance(body, dict):
        raise HTTPException(400, "El cuerpo debe ser un objeto JSON.")
    return await run_blocking(
        clean_movsynerpos_delete,
        str(body.get("oid", "") or ""),
        str(body.get("tipo", "") or ""),
        str(body.get("number", "") or ""),
        str(body.get("motivo", "") or ""),
        bool(body.get("forzar", False)),
        _actor_email(request),
        request_id_var.get(),
    )


@app.post("/api/sunat/lotes", status_code=202)
async def api_sunat_submit(request: Request):
    """Queue a batch and return immediately; poll ``/api/sunat/solicitudes``.

    The SUNAT client can spend minutes submitting chunks. Keeping that work
    inside the request made the browser hit its timeout and hid all progress.
    """
    protected(request)
    body = await read_json_limited(request, MAX_REQUEST_BYTES)
    documentos = body.get("documentos", []) if isinstance(body, dict) else []
    if not isinstance(documentos, list):
        raise HTTPException(400, "El campo 'documentos' debe ser una lista.")
    if not documentos:
        raise HTTPException(400, "Sin documentos para validar.")
    if len(documentos) > SUNAT_REQUEST_MAX:
        raise HTTPException(
            400,
            f"Límite por solicitud: {SUNAT_REQUEST_MAX} documentos.",
        )
    alcance = str(
        (body.get("alcance") if isinstance(body, dict) else "")
        or SUNAT_SCOPE_NO_ACEPTADOS
    ).strip().lower()
    if alcance not in SUNAT_SCOPES:
        raise HTTPException(400, "El campo 'alcance' no es válido.")

    usuario = _actor_email(request)
    submission, reused = _sunat_submissions.create(
        usuario=usuario,
        total=len(documentos),
        fingerprint=submission_fingerprint(documentos, alcance),
        alcance=alcance,
    )
    short_id = submission.id[:8]
    if reused:
        logger.info(
            "SUNAT submission %s reused (active) docs=%d scope=%s",
            short_id,
            len(documentos),
            alcance,
        )
    else:
        submission_task = asyncio.create_task(
            _run_sunat_submission(submission.id, documentos, usuario, alcance),
            name=f"sunat-submit-{short_id}",
        )
        _submission_tasks.add(submission_task)
        submission_task.add_done_callback(_submission_done)
        logger.info(
            "SUNAT submission %s queued docs=%d scope=%s",
            short_id,
            len(documentos),
            alcance,
        )

    state = _sunat_submissions.snapshot(submission.id, usuario=usuario)
    if state is None:
        raise HTTPException(404, "Solicitud de validación no encontrada.")
    state["reutilizada"] = reused
    return state


@app.get("/api/sunat/solicitudes/{solicitud_id}")
async def api_sunat_submission(request: Request, solicitud_id: str):
    protected(request)
    state = _sunat_submissions.snapshot(
        solicitud_id, usuario=_actor_email(request)
    )
    if state is None:
        raise HTTPException(
            404, "Solicitud de validación no encontrada o expirada."
        )
    return state


@app.get("/api/sunat/lotes/{trabajo_id}")
async def api_sunat_status(request: Request, trabajo_id: int):
    protected(request)
    try:
        return await run_blocking(
            clean_sunat_status, trabajo_id, _actor_email(request)
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Sunat status failed")
        raise HTTPException(502, "No fue posible consultar el trabajo SUNAT.") from exc


@app.post("/api/sunat/reconciliar")
async def api_sunat_reconcile(request: Request):
    """Manually reconcile pending jobs; the background worker also does this."""
    protected(request)
    try:
        return await run_blocking(clean_sunat_reconcile, _actor_email(request))
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Sunat reconcile failed")
        raise HTTPException(
            502, "No fue posible reconciliar los lotes SUNAT."
        ) from exc


@app.post("/api/sunat/revalidar")
async def api_sunat_revalidate(request: Request):
    protected(request)
    body = await read_json_limited(request, MAX_REQUEST_BYTES)
    data = body if isinstance(body, dict) else {}
    importe = data.get("importe_sunat")
    if importe is None or importe == "":
        importe = data.get("importe", data.get("crossTotal", ""))
    forzar = data.get("forzar_consulta")
    forzar_consulta = True if forzar is None else bool(forzar)
    try:
        return await run_blocking(
            clean_sunat_single,
            str(data.get("tipo", "")),
            str(data.get("number", "")),
            str(data.get("date", "")),
            importe,
            _actor_email(request),
            forzar_consulta=forzar_consulta,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Sunat revalidate failed")
        raise HTTPException(502, "No fue posible validar en SUNAT.") from exc


# --- SerieSucursal (catálogo y gestión de series por sucursal) -------------


@app.get("/api/series-sucursales")
async def api_series_sucursales_list(request: Request, q: str | None = None):
    """Lista las sucursales con soporte de búsqueda."""
    protected(request)
    return await run_blocking(clean_serie_sucursal_list, q)


@app.get("/api/series-sucursales/{sucursal}")
async def api_series_sucursales_get(request: Request, sucursal: int):
    """Detalle de una sucursal específica."""
    protected(request)
    return await run_blocking(clean_serie_sucursal_get, sucursal)


@app.post("/api/series-sucursales", status_code=201)
async def api_series_sucursales_create(request: Request):
    """Crea una nueva sucursal y asigna su serie."""
    protected(request)
    body = await read_json_limited(request, MAX_REQUEST_BYTES)
    if not isinstance(body, dict):
        raise HTTPException(400, "El cuerpo debe ser un objeto JSON.")
    return await run_blocking(
        clean_serie_sucursal_create,
        body,
        _actor_email(request),
        request_id_var.get(),
    )


@app.put("/api/series-sucursales/{sucursal}")
async def api_series_sucursales_update(request: Request, sucursal: int):
    """Actualiza los datos de una sucursal existente."""
    protected(request)
    body = await read_json_limited(request, MAX_REQUEST_BYTES)
    if not isinstance(body, dict):
        raise HTTPException(400, "El cuerpo debe ser un objeto JSON.")
    return await run_blocking(
        clean_serie_sucursal_update,
        sucursal,
        body,
        _actor_email(request),
        request_id_var.get(),
    )


@app.delete("/api/series-sucursales/{sucursal}")
async def api_series_sucursales_delete(request: Request, sucursal: int):
    """Elimina una sucursal."""
    protected(request)
    return await run_blocking(
        clean_serie_sucursal_delete,
        sucursal,
        _actor_email(request),
        request_id_var.get(),
    )

