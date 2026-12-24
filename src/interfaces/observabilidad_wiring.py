"""Wiring HTTP del módulo de Observabilidad.

Traduce los casos de uso a la envoltura común del contrato
(``request_id``, ``etl_version``, ``generado_en``, ``ventana``, ``datos``,
``avisos``), aplica caché en proceso con ``TTLCache`` invalidada por
``etl_version``, registra métricas ODD en JSON y convierte errores a HTTP.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from datetime import date, datetime, timedelta
from typing import Any, Callable

from fastapi import HTTPException

from app.logging_setup import request_id_var
from src.application import observabilidad as casos
from src.application.observabilidad_ports import MetricReader
from src.application.pos_logs_cache import TTLCache
from src.domain.errors import InvalidRangeError, UpstreamError
from src.domain.observabilidad import (
    DEFAULT_RANGE_DAYS,
    FRESCURA_MART_STALE_MIN,
    validar_estado_alerta,
    validar_firma_hash,
    validar_limit,
    validar_orden_incidencia,
    validar_rango,
    validar_tipo_evento_pos,
)
from src.domain.pos_logs import LIMA_TZ
from src.infrastructure.observabilidad_sql import ObservabilidadSqlAdapter

logger = logging.getLogger("syner_check.observabilidad")

_lock = threading.Lock()
_cache: TTLCache | None = None
_reader: MetricReader | None = None
_reader_initialized = False


def _env_int(name: str, default: int) -> int:
    raw = (os.getenv(name, "") or "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        return default


def _ttl() -> float:
    raw = (os.getenv("OBS_CACHE_TTL_SECONDS", "") or "").strip()
    try:
        value = float(raw) if raw else 60.0
    except ValueError:
        value = 60.0
    return max(1.0, value)


# La versión del ETL solo cambia al cerrar un ciclo (~5 min): 5 s de caché
# evitan un viaje a BD por request sin retrasar la invalidación.
_VERSION_TTL = 5.0


def _stale_min() -> int:
    """Margen sin refresh del mart antes de declarar el ETL caído."""
    return max(1, _env_int("OBS_FRESCURA_STALE_MIN", FRESCURA_MART_STALE_MIN))


def _build_reader() -> MetricReader | None:
    from syner_check.config import is_obs_configured

    if not is_obs_configured():
        return None
    return ObservabilidadSqlAdapter()


def _deps() -> tuple[MetricReader | None, TTLCache]:
    """Singletons perezosos: una caché y un lector por proceso."""
    global _cache, _reader, _reader_initialized
    with _lock:
        if _cache is None:
            _cache = TTLCache(
                max_entries=max(1, _env_int("OBS_CACHE_MAX_ENTRIES", 64)),
                max_bytes=max(
                    1024 * 1024, _env_int("OBS_CACHE_MAX_BYTES", 16 * 1024 * 1024)
                ),
            )
        if not _reader_initialized:
            _reader = _build_reader()
            _reader_initialized = True
    return _reader, _cache


def reset_deps() -> None:
    """Limpia singletons (pruebas o cambio de configuración)."""
    global _cache, _reader, _reader_initialized
    with _lock:
        _cache = None
        _reader = None
        _reader_initialized = False


def _ahora() -> datetime:
    return datetime.now(LIMA_TZ)


def _ventana(desde: date, hasta: date) -> dict[str, str]:
    return {
        "desde": desde.isoformat(),
        "hasta": hasta.isoformat(),
        "tz": "America/Lima",
    }


def _rango(desde: str | None, hasta: str | None) -> tuple[date, date, dict[str, str]]:
    hoy = _ahora().date()
    desde_txt = desde or (hoy - timedelta(days=DEFAULT_RANGE_DAYS - 1)).isoformat()
    hasta_txt = hasta or hoy.isoformat()
    inicio, fin = validar_rango(desde_txt, hasta_txt)
    return inicio, fin, _ventana(inicio, fin)


def _version(reader: MetricReader, cache: TTLCache) -> int:
    """``etl_version`` con caché de 5 s: evita un round-trip por request.

    La versión solo cambia cuando termina un ciclo del ETL (cada ~5 min), así
    que un margen corto no retrasa la invalidación de forma perceptible.
    """
    return int(
        cache.get_or_load("obs:etl_version", reader.etl_version, _VERSION_TTL)
        or 0
    )


def _duracion_legible(minutos: int) -> str:
    """Duración humana: 45 min, 1 h 17 min, 2 d 23 h."""
    if minutos < 60:
        return f"{minutos} min"
    if minutos < 1440:
        horas, resto = divmod(minutos, 60)
        return f"{horas} h" if resto == 0 else f"{horas} h {resto} min"
    dias, resto_h = divmod(minutos, 1440)
    horas = resto_h // 60
    return f"{dias} d" if horas == 0 else f"{dias} d {horas} h"


def _aviso_frescura(fila: dict[str, Any]) -> str:
    fuente = fila.get("fuente") or "Fuente"
    lag = fila.get("lag_min")
    umbral = fila.get("umbral_min")
    if not isinstance(lag, int):
        return f"{fuente}: sin datos registrados (límite {umbral} min)."
    edad = _duracion_legible(lag)
    if fila.get("motivo") == "origen_sin_actividad":
        return (
            f"{fuente}: sin registros nuevos desde hace {edad} "
            f"(límite {umbral} min); el ETL funciona correctamente."
        )
    return (
        f"{fuente}: el ETL falló; el último dato disponible es de hace {edad} "
        f"(límite {umbral} min)."
    )


def _cache_frescura(version: int) -> str:
    """Clave única compartida por ``/frescura`` y los avisos de cada respuesta."""
    return f"obs:frescura:{version}"


def _cargar_frescura(reader: MetricReader) -> dict[str, Any]:
    return casos.obtener_frescura(reader, stale_min=_stale_min())


def _avisos(
    reader: MetricReader, cache: TTLCache, version: int
) -> list[str]:
    datos = cache.get_or_load(
        _cache_frescura(version),
        lambda: _cargar_frescura(reader),
        _ttl(),
    )
    fuentes = (datos or {}).get("fuentes") or []
    avisos: list[str] = []
    estancadas = [
        fila
        for fila in fuentes
        if fila.get("mart_estancado") and isinstance(fila.get("mart_lag_min"), int)
    ]
    if estancadas:
        mart_lag = max(int(fila["mart_lag_min"]) for fila in estancadas)
        etl_error = any(
            (fila.get("etl_estado") or "").upper() == "ERROR" for fila in fuentes
        )
        estado_etl = (
            "el ETL reporta error" if etl_error else "el ETL no registra una ejecución OK reciente"
        )
        avisos.append(
            "Los datos de observabilidad no se actualizan desde hace "
            f"{_duracion_legible(mart_lag)} ({estado_etl}). "
            "La información mostrada puede estar desactualizada."
        )
        # Con el mart detenido, todas las fuentes parecen atrasadas por el
        # mismo motivo: un solo aviso global evita repetir la misma frase.
        return avisos

    for fila in fuentes:
        estado_atrasado = fila.get("estado") == "atrasado"
        etl_error = (fila.get("etl_estado") or "").upper() == "ERROR"
        if estado_atrasado or etl_error:
            avisos.append(_aviso_frescura(fila))
    return avisos


def _envolver(
    endpoint: str,
    ventana: dict[str, Any] | None,
    loader: Callable[[MetricReader], Any],
    *,
    cache_params: dict[str, Any] | None = None,
    cache_key: Callable[[int], str] | None = None,
    incluir_avisos: bool = True,
) -> dict[str, Any]:
    reader, cache = _deps()
    if reader is None:
        raise HTTPException(503, "Observabilidad no configurada.")

    started = time.perf_counter()
    try:
        version = _version(reader, cache)
        params = cache_params if cache_params is not None else ventana
        key = (
            cache_key(version)
            if cache_key is not None
            else (
                f"obs:{endpoint}:{version}:"
                f"{json.dumps(params, sort_keys=True, default=str)}"
            )
        )
        cache_hit = cache.get(key) is not None
        datos = cache.get_or_load(key, lambda: loader(reader), _ttl())
    except InvalidRangeError as exc:
        raise HTTPException(400, str(exc)) from exc
    except UpstreamError as exc:
        logger.warning(
            "obs.upstream_error endpoint=%s code=%s err=%s cause=%s",
            endpoint,
            exc.code,
            exc,
            exc.__cause__,
        )
        raise HTTPException(
            503, exc.public_message or "Mart no disponible."
        ) from exc

    mart_ms = round((time.perf_counter() - started) * 1000)
    avisos: list[str] = []
    if incluir_avisos:
        try:
            avisos = _avisos(reader, cache, version)
        except Exception:  # noqa: BLE001 - la frescura no tumba el endpoint
            logger.debug("obs.avisos_unavailable endpoint=%s", endpoint, exc_info=True)

    logger.info(
        "obs.query endpoint=%s cache_hit=%s mart_ms=%d etl_version=%d avisos=%d",
        endpoint,
        cache_hit,
        mart_ms,
        version,
        len(avisos),
    )
    return {
        "request_id": request_id_var.get(),
        "etl_version": version,
        "generado_en": _ahora().isoformat(timespec="seconds"),
        "ventana": ventana,
        "datos": datos,
        "avisos": avisos,
    }


# --- endpoints --------------------------------------------------------------
def resumen() -> dict[str, Any]:
    return _envolver("resumen", None, casos.obtener_resumen)


def frescura() -> dict[str, Any]:
    return _envolver(
        "frescura",
        None,
        _cargar_frescura,
        cache_key=_cache_frescura,
        incluir_avisos=False,
    )


def fe_serie(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "fe.serie",
        ventana,
        lambda reader: casos.serie_fe(reader, inicio, fin),
    )


def fe_embudo(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "fe.embudo",
        ventana,
        lambda reader: casos.embudo_fe(reader, inicio, fin),
    )


def fe_incidencias(
    desde: str | None,
    hasta: str | None,
    *,
    limit: Any = None,
    orden: Any = None,
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    limite = validar_limit(limit)
    orden_v = validar_orden_incidencia(orden)
    return _envolver(
        "fe.incidencias",
        ventana,
        lambda reader: casos.incidencias_fe(
            reader, inicio, fin, limit=limite, orden=orden_v
        ),
        cache_params={**ventana, "limit": limite, "orden": orden_v},
    )


def fe_incidencia_documentos(
    desde: str | None,
    hasta: str | None,
    firma_hash: str,
    *,
    limit: Any = None,
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    hash_v = validar_firma_hash(firma_hash)
    limite = validar_limit(limit, default=100)
    return _envolver(
        "fe.incidencia_documentos",
        ventana,
        lambda reader: casos.documentos_incidencia_fe(
            reader, inicio, fin, firma_hash=hash_v, limit=limite
        ),
        cache_params={**ventana, "firma_hash": hash_v, "limit": limite},
    )


def fe_diagnostico(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "fe.diagnostico",
        ventana,
        lambda reader: casos.diagnostico_fe(reader, inicio, fin),
    )


def sunat_uso(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "sunat.uso",
        ventana,
        lambda reader: casos.uso_sunat(reader, inicio, fin),
    )


def sunat_trabajos(
    desde: str | None, hasta: str | None, *, limit: Any = None
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    limite = validar_limit(limit)
    return _envolver(
        "sunat.trabajos",
        ventana,
        lambda reader: casos.trabajos_sunat(
            reader, inicio, fin, limit=limite
        ),
        cache_params={**ventana, "limit": limite},
    )


def pos_backlog(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "pos.backlog",
        ventana,
        lambda reader: casos.backlog_pos(reader, inicio, fin),
    )


def pos_backlog_detalle(
    tipo: str, *, limit: Any = None
) -> dict[str, Any]:
    tipo_v = validar_tipo_evento_pos(tipo)
    limite = validar_limit(limit, default=100)
    return _envolver(
        "pos.backlog_detalle",
        None,
        lambda reader: casos.detalle_backlog_pos(
            reader, tipo=tipo_v, limit=limite
        ),
        cache_params={"tipo": tipo_v, "limit": limite},
    )


def pos_envios(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "pos.envios",
        ventana,
        lambda reader: casos.envios_pos(reader, inicio, fin),
    )


def pos_envios_detalle(
    desde: str | None,
    hasta: str | None,
    sucursal: str,
    *,
    limit: Any = None,
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    if not sucursal or not sucursal.strip():
        raise HTTPException(400, "Sucursal es requerida.")
    limite = validar_limit(limit, default=100)
    sucursal_norm = sucursal.strip()[:10]
    reader, cache = _deps()
    if reader is None:
        raise HTTPException(503, "Observabilidad no configurada.")
    started = time.perf_counter()
    try:
        version = _version(reader, cache)
        cache_params = {**ventana, "sucursal": sucursal_norm, "limit": limite}
        key = (
            f"obs:pos.envios_detalle:{version}:"
            f"{json.dumps(cache_params, sort_keys=True, default=str)}"
        )
        cache_hit = cache.get(key) is not None
        resultado = cache.get_or_load(
            key,
            lambda: casos.envios_pos_detalle(
                reader, inicio, fin, sucursal_norm, limit=limite
            ),
            _ttl(),
        )
    except InvalidRangeError as exc:
        raise HTTPException(400, str(exc)) from exc
    except UpstreamError as exc:
        logger.warning(
            "obs.upstream_error endpoint=pos.envios_detalle code=%s err=%s cause=%s",
            exc.code,
            exc,
            exc.__cause__,
        )
        raise HTTPException(
            503, exc.public_message or "Mart no disponible."
        ) from exc

    items = (resultado or {}).get("items") or []
    truncado = bool((resultado or {}).get("truncado"))
    avisos: list[str] = []
    try:
        avisos = _avisos(reader, cache, version)
    except Exception:  # noqa: BLE001 - la frescura no tumba el endpoint
        logger.debug(
            "obs.avisos_unavailable endpoint=pos.envios_detalle", exc_info=True
        )

    mart_ms = round((time.perf_counter() - started) * 1000)
    logger.info(
        "obs.query endpoint=pos.envios_detalle cache_hit=%s mart_ms=%d "
        "etl_version=%d sucursal=%s docs=%d",
        cache_hit,
        mart_ms,
        version,
        sucursal_norm,
        len(items),
    )
    return {
        "request_id": request_id_var.get(),
        "etl_version": version,
        "generado_en": _ahora().isoformat(timespec="seconds"),
        "ventana": ventana,
        "sucursal": sucursal_norm,
        "datos": items,
        "truncado": truncado,
        "avisos": avisos,
    }


def pos_firmas(
    desde: str | None, hasta: str | None, *, limit: Any = None
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    limite = validar_limit(limit)
    return _envolver(
        "pos.firmas",
        ventana,
        lambda reader: casos.firmas_pos(reader, inicio, fin, limit=limite),
        cache_params={**ventana, "limit": limite},
    )


def pos_firma_detalle(
    desde: str | None, hasta: str | None, firma_hash: str
) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    hash_v = validar_firma_hash(firma_hash)
    return _envolver(
        "pos.firma_detalle",
        ventana,
        lambda reader: casos.detalle_firma_pos(
            reader, inicio, fin, firma_hash=hash_v
        ),
        cache_params={**ventana, "firma_hash": hash_v},
    )


def libros(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "libros",
        ventana,
        lambda reader: casos.libros(reader, inicio, fin),
    )


def almacen(desde: str | None, hasta: str | None) -> dict[str, Any]:
    inicio, fin, ventana = _rango(desde, hasta)
    return _envolver(
        "almacen",
        ventana,
        lambda reader: casos.almacen(reader, inicio, fin),
    )


def alertas(*, estado: Any = None, limit: Any = None) -> dict[str, Any]:
    estado_v = validar_estado_alerta(estado)
    limite = validar_limit(limit, default=50)
    return _envolver(
        "alertas",
        None,
        lambda reader: casos.listar_alertas(
            reader, estado=estado_v, limit=limite
        ),
        cache_params={"estado": estado_v, "limit": limite},
        incluir_avisos=False,
    )
