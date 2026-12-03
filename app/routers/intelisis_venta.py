"""Endpoints del diagnostico de afectacion de una venta de Intelisis.

La misma ficha la consumen la pestana SynerPos (detalle de un comprobante) y
la pestana Intelisis UFE. Es solo lectura: no ejecuta procedimientos.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Request

from app.auth import current_user
from app.executor import run_blocking
from app.logging_setup import request_id_var
from src.interfaces.wiring import (
    intelisis_afectacion_detail as clean_intelisis_afectacion_detail,
)

logger = logging.getLogger("syner_check")

router = APIRouter(prefix="/api/intelisis/ventas", tags=["intelisis-ventas"])


def _protected(request: Request):
    user = current_user(request)
    if not user:
        raise HTTPException(401, "Autenticación requerida")
    return user


@router.get("/{id_venta}/afectacion")
async def afectacion_venta(request: Request, id_venta: int):
    """Por que la venta esta SINAFECTAR / PENDIENTE, con intentos y usuario."""
    _protected(request)
    if id_venta <= 0:
        raise HTTPException(400, "Identificador de venta inválido.")
    try:
        return await run_blocking(
            clean_intelisis_afectacion_detail,
            id_venta,
            request_id_var.get(),
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Intelisis afectacion failed")
        raise HTTPException(
            502, "No fue posible consultar la afectación en Intelisis."
        ) from exc
