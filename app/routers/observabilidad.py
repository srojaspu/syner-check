"""Endpoints read-only del módulo de Observabilidad.

Router delgado: autentica, valida la forma de la query y delega en el wiring.
Ni SQL ni reglas de negocio viven aquí.
"""

from __future__ import annotations

import logging
from typing import Any, Callable

from fastapi import APIRouter, HTTPException, Query, Request

from app.auth import current_user
from app.executor import run_blocking
from src.domain.errors import InvalidRangeError
from src.interfaces import observabilidad_wiring as wiring

logger = logging.getLogger("syner_check.observabilidad.api")

router = APIRouter(prefix="/api/observabilidad", tags=["observabilidad"])


def _protected(request: Request) -> dict[str, Any]:
    user = current_user(request)
    if not user:
        raise HTTPException(401, "Autenticación requerida")
    return user


async def _call(fn: Callable[..., dict[str, Any]], /, **kwargs: Any) -> dict[str, Any]:
    try:
        return await run_blocking(fn, **kwargs)
    except InvalidRangeError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.get("/resumen")
async def resumen(request: Request):
    _protected(request)
    return await _call(wiring.resumen)


@router.get("/frescura")
async def frescura(request: Request):
    _protected(request)
    return await _call(wiring.frescura)


@router.get("/fe/serie")
async def fe_serie(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.fe_serie, desde=desde, hasta=hasta)


@router.get("/fe/embudo")
async def fe_embudo(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.fe_embudo, desde=desde, hasta=hasta)


@router.get("/fe/incidencias")
async def fe_incidencias(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
    limit: int = Query(20, ge=1, le=200),
    orden: str = Query("importe", max_length=10),
):
    _protected(request)
    return await _call(
        wiring.fe_incidencias,
        desde=desde,
        hasta=hasta,
        limit=limit,
        orden=orden,
    )


@router.get("/fe/incidencias/documentos")
async def fe_incidencia_documentos(
    request: Request,
    firma_hash: str = Query(..., min_length=64, max_length=64),
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
    limit: int = Query(100, ge=1, le=200),
):
    _protected(request)
    return await _call(
        wiring.fe_incidencia_documentos,
        desde=desde,
        hasta=hasta,
        firma_hash=firma_hash,
        limit=limit,
    )


@router.get("/fe/diagnostico")
async def fe_diagnostico(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.fe_diagnostico, desde=desde, hasta=hasta)


@router.get("/sunat/uso")
async def sunat_uso(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.sunat_uso, desde=desde, hasta=hasta)


@router.get("/sunat/trabajos")
async def sunat_trabajos(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
    limit: int = Query(20, ge=1, le=200),
):
    _protected(request)
    return await _call(
        wiring.sunat_trabajos,
        desde=desde,
        hasta=hasta,
        limit=limit,
    )


@router.get("/pos/backlog")
async def pos_backlog(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.pos_backlog, desde=desde, hasta=hasta)


@router.get("/pos/backlog/detalle")
async def pos_backlog_detalle(
    request: Request,
    tipo: str = Query(..., min_length=1, max_length=1),
    limit: int = Query(100, ge=1, le=200),
):
    _protected(request)
    return await _call(wiring.pos_backlog_detalle, tipo=tipo, limit=limit)


@router.get("/pos/envios")
async def pos_envios(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.pos_envios, desde=desde, hasta=hasta)


@router.get("/pos/envios/{sucursal}/detalle")
async def pos_envios_detalle(
    request: Request,
    sucursal: str,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
    limit: int = Query(100, ge=1, le=200),
):
    _protected(request)
    return await _call(
        wiring.pos_envios_detalle,
        desde=desde,
        hasta=hasta,
        sucursal=sucursal,
        limit=limit,
    )


@router.get("/pos/firmas")
async def pos_firmas(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
    limit: int = Query(10, ge=1, le=200),
):
    _protected(request)
    return await _call(
        wiring.pos_firmas,
        desde=desde,
        hasta=hasta,
        limit=limit,
    )


@router.get("/pos/firmas/{firma_hash}/detalle")
async def pos_firma_detalle(
    request: Request,
    firma_hash: str,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(
        wiring.pos_firma_detalle,
        desde=desde,
        hasta=hasta,
        firma_hash=firma_hash,
    )


@router.get("/libros")
async def libros(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.libros, desde=desde, hasta=hasta)


@router.get("/almacen")
async def almacen(
    request: Request,
    desde: str | None = Query(None, min_length=10, max_length=10),
    hasta: str | None = Query(None, min_length=10, max_length=10),
):
    _protected(request)
    return await _call(wiring.almacen, desde=desde, hasta=hasta)


@router.get("/alertas")
async def alertas(
    request: Request,
    estado: str = Query("abierta", max_length=10),
    limit: int = Query(50, ge=1, le=200),
):
    _protected(request)
    return await _call(wiring.alertas, estado=estado, limit=limit)
