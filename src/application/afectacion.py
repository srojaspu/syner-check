"""Caso de uso: diagnostico de afectacion de una venta de Intelisis.

El **lector** (puerto ``AfectacionReader``) trae la venta, los intentos de
``dbo.AfectarBitacora`` y las lineas con lote; este modulo aplica las reglas
del dominio y arma el objeto que consumen las dos pantallas (SynerPOS y
Intelisis UFE).
"""

from __future__ import annotations

import logging
import time
from typing import Any, Mapping, Sequence

from src.application.ports import AfectacionReader
from src.domain import afectacion as dominio
from src.domain.errors import NotFoundError

logger = logging.getLogger("syner_check.afectacion")


def _normalizar_venta(row: Mapping[str, Any]) -> dict[str, Any]:
    """Traduce la cabecera del lector (PascalCase) al modelo del dominio."""
    return {
        "id_venta": row.get("IDVenta"),
        "estatus": row.get("Estatus"),
        "mov": row.get("Mov"),
        "mov_id": row.get("MovID"),
        "sucursal": row.get("Sucursal"),
        "sucursal_nombre": row.get("SucursalNombre"),
        "almacen": row.get("Almacen"),
        "fecha_emision": row.get("FechaEmision"),
        "fecha_registro": row.get("FechaRegistro"),
        "fecha_conclusion": row.get("FechaConclusion"),
    }


def _normalizar_intento(row: Mapping[str, Any]) -> dict[str, Any]:
    ok = row.get("ok")
    return {
        "id": dominio.entero(row.get("id")),
        "accion": dominio.texto(row.get("accion")),
        "base": dominio.texto(row.get("base")),
        "generar_mov": dominio.texto(row.get("generar_mov")),
        "usuario": dominio.texto(row.get("usuario")),
        "usuario_nombre": dominio.texto(row.get("usuario_nombre")),
        "fecha": dominio.texto(row.get("fecha")),
        "ok": None if ok is None else dominio.entero(ok),
        "motivo": dominio.texto(row.get("motivo")),
        "tipo": dominio.texto(row.get("tipo")),
        "referencia": dominio.texto(row.get("referencia")),
        "exito": ok is None,
    }


def _normalizar_linea(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "renglon": dominio.entero(row.get("renglon")),
        "articulo": dominio.texto(row.get("articulo")),
        "sub_cuenta": dominio.texto(row.get("sub_cuenta")),
        "serie_lote": dominio.texto(row.get("serie_lote")),
        "cantidad": dominio.numero(row.get("cantidad")),
        "existe_en_almacen": bool(row.get("existe_en_almacen")),
        "existencia": dominio.numero(row.get("existencia")),
        "sucursales_con_lote": dominio.texto(row.get("sucursales_con_lote")),
    }


def _normalizar_transito(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "id_inv": dominio.entero(row.get("id_inv")),
        "mov_id": dominio.texto(row.get("mov_id")),
        "fecha_emision": dominio.texto(row.get("fecha_emision")),
        "sucursal": dominio.entero(row.get("sucursal")),
        "almacen_origen": dominio.texto(row.get("almacen_origen")),
        "almacen_destino": dominio.texto(row.get("almacen_destino")),
        "articulo": dominio.texto(row.get("articulo")),
        "sub_cuenta": dominio.texto(row.get("sub_cuenta")),
        "serie_lote": dominio.texto(row.get("serie_lote")),
        "cantidad": dominio.numero(row.get("cantidad")),
    }


def construir_afectacion(
    venta: Mapping[str, Any],
    intentos: Sequence[Mapping[str, Any]],
    lineas: Sequence[Mapping[str, Any]],
    *,
    movimiento_generado: bool | None = None,
    faltantes: Sequence[str] = (),
    intentos_disponibles: bool = True,
    lineas_disponibles: bool = True,
    transitos: Sequence[Mapping[str, Any]] = (),
    transitos_disponibles: bool = True,
) -> dict[str, Any]:
    """Arma el diagnostico completo (funcion pura, testeable sin SQL)."""
    estatus = dominio.texto(venta.get("estatus"))
    estado = dominio.clasificar_estado(estatus, movimiento_generado)
    resumen = dominio.resumir_intentos(intentos)
    lineas_base = [_normalizar_linea(linea) for linea in lineas]
    transitos_normalizados = (
        [_normalizar_transito(t) for t in transitos]
        if estado not in (dominio.ESTADO_CONCLUIDA, dominio.ESTADO_CANCELADA)
        else []
    )
    lineas_normalizadas, transitos_pendientes = dominio.asociar_transitos_a_lineas(
        lineas_base, transitos_normalizados
    )
    problemas = (
        []
        if estado in (dominio.ESTADO_CONCLUIDA, dominio.ESTADO_CANCELADA)
        else dominio.lineas_con_problema(lineas_normalizadas)
    )
    lineas_con_transito = sum(
        1 for linea in problemas if linea.get("transitos_pendientes")
    )
    lineas_con_transito_lote = sum(
        1
        for linea in problemas
        if any(
            t.get("coincide_lote")
            for t in (linea.get("transitos_pendientes") or ())
        )
    )
    diagnostico, causa = dominio.construir_diagnostico(
        estado,
        almacen=venta.get("almacen"),
        sucursal=venta.get("sucursal"),
        lineas=lineas_normalizadas,
        resumen=resumen,
        movimiento_generado=movimiento_generado,
        intentos_disponibles=intentos_disponibles,
    )
    return {
        "disponible": True,
        "datos_completos": not faltantes,
        "faltantes": list(faltantes),
        "id_venta": dominio.entero(venta.get("id_venta")),
        "estatus": estatus,
        "estado": estado,
        "causa": causa,
        "diagnostico": diagnostico,
        "mov": dominio.texto(venta.get("mov")),
        "mov_id": dominio.texto(venta.get("mov_id")),
        "sucursal": dominio.entero(venta.get("sucursal")),
        "sucursal_nombre": dominio.texto(venta.get("sucursal_nombre")),
        "almacen": dominio.texto(venta.get("almacen")),
        "fecha_emision": dominio.texto(venta.get("fecha_emision")),
        "fecha_registro": dominio.texto(venta.get("fecha_registro")) or None,
        "fecha_conclusion": dominio.texto(venta.get("fecha_conclusion")) or None,
        "movimiento_generado": movimiento_generado,
        "intentos": resumen["intentos"],
        "intentos_fallidos": resumen["intentos_fallidos"],
        "intentos_exitosos": resumen["intentos_exitosos"],
        "intentos_disponibles": intentos_disponibles,
        "lineas_disponibles": lineas_disponibles,
        "transitos_disponibles": transitos_disponibles,
        "primer_intento": resumen["primer_intento"],
        "ultimo_intento": resumen["ultimo_intento"],
        "ultimo_usuario": resumen["ultimo_usuario"],
        "ultimo_usuario_nombre": resumen["ultimo_usuario_nombre"],
        "ultimo_ok": resumen["ultimo_ok"],
        "ultimo_motivo": resumen["ultimo_motivo"],
        "ultimo_tipo": resumen["ultimo_tipo"],
        "ultimo_ref": resumen["ultimo_ref"],
        "ultimo_fallo_ok": resumen["ultimo_fallo_ok"],
        "ultimo_fallo_motivo": resumen["ultimo_fallo_motivo"],
        "ultimo_fallo_tipo": resumen["ultimo_fallo_tipo"],
        "ultimo_fallo_ref": resumen["ultimo_fallo_ref"],
        "ultimo_fallo_fecha": resumen["ultimo_fallo_fecha"],
        "lineas": lineas_normalizadas,
        "lineas_con_problema": len(problemas),
        "lineas_con_transito": lineas_con_transito,
        "lineas_con_transito_lote": lineas_con_transito_lote,
        "transitos_pendientes": transitos_pendientes,
        "intentos_detalle": [
            _normalizar_intento(intento) for intento in intentos
        ],
    }


def detalle_afectacion(
    reader: AfectacionReader,
    *,
    id_venta: int,
    correlation_id: str = "",
) -> dict[str, Any]:
    """Diagnostico de afectacion de una venta (puede degradar por permisos).

    Si el login de lectura no tiene acceso a la bitacora, a los lotes o a los
    transitos, el lector devuelve lo que si pudo leer y la lista de objetos
    faltantes. La pantalla muestra el estatus del ERP y avisa que falta el
    detalle; nunca se inventa un motivo.
    """
    started = time.perf_counter()
    datos = reader.fetch_afectacion(int(id_venta))
    if not datos.get("disponible", True):
        logger.warning(
            "Afectacion no disponible correlation_id=%s id_venta=%d motivo=%s",
            correlation_id,
            int(id_venta),
            datos.get("motivo", ""),
        )
        return {
            "disponible": False,
            "id_venta": int(id_venta),
            "motivo": datos.get("motivo", "sin_permiso"),
            "detalle": datos.get("detalle", ""),
        }

    venta = datos.get("venta")
    if not venta:
        raise NotFoundError("Venta no encontrada en Intelisis.")

    resultado = construir_afectacion(
        _normalizar_venta(venta),
        datos.get("intentos") or [],
        datos.get("lineas") or [],
        movimiento_generado=datos.get("movimiento_generado"),
        faltantes=datos.get("faltantes") or (),
        intentos_disponibles=datos.get("intentos_disponibles", True),
        lineas_disponibles=datos.get("lineas_disponibles", True),
        transitos=datos.get("transitos") or (),
        transitos_disponibles=datos.get("transitos_disponibles", True),
    )
    logger.info(
        "Afectacion correlation_id=%s id_venta=%d estatus=%s estado=%s "
        "intentos=%d transitos=%d faltantes=%s duracion_ms=%d",
        correlation_id,
        int(id_venta),
        resultado["estatus"],
        resultado["estado"],
        resultado["intentos"],
        len(resultado["transitos_pendientes"]),
        ",".join(resultado["faltantes"]) or "-",
        int((time.perf_counter() - started) * 1000),
    )
    return resultado
