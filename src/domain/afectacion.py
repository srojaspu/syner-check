"""Reglas de afectacion de una venta de Intelisis (PUnidas).

Modulo puro: sin base de datos, sin reloj y sin I/O. Explica en lenguaje de
negocio por que una venta esta ``SINAFECTAR`` o ``PENDIENTE`` a partir de:

- ``dbo.Venta`` (estatus, almacen, fechas);
- ``dbo.Mov`` (si se genero el movimiento de venta);
- ``dbo.AfectarBitacora`` + ``dbo.MensajeLista`` (intentos y motivo);
- ``dbo.SerieLoteMov`` + ``dbo.SerieLote`` (lote fuera del almacen).

La UI nunca interpreta las columnas crudas de la bitacora: consume el
resultado de estas funciones.
"""

from __future__ import annotations

from typing import Any, Mapping, Sequence

# --- Vocabulario -----------------------------------------------------------

ESTADO_CONCLUIDA = "concluida"
ESTADO_PENDIENTE = "pendiente"
ESTADO_SIN_AFECTAR = "sin_afectar"
ESTADO_CANCELADA = "cancelada"
ESTADO_DESCONOCIDA = "desconocida"

CAUSA_LOTE_FUERA_ALMACEN = "lote_fuera_almacen"
CAUSA_ERROR_AFECTACION = "error_afectacion"
CAUSA_SIN_INTENTOS = "sin_intentos"
CAUSA_PARCIAL = "parcial"
CAUSA_OK = "ok"
CAUSA_DESCONOCIDA = "desconocida"


def texto(valor: Any) -> str:
    """Texto normalizado (sin espacios sobrantes)."""
    return str(valor if valor is not None else "").strip()


def entero(valor: Any, por_defecto: int = 0) -> int:
    try:
        return int(valor)
    except (TypeError, ValueError):
        return por_defecto


def numero(valor: Any) -> float:
    try:
        return float(valor)
    except (TypeError, ValueError):
        return 0.0


# --- Clasificacion ---------------------------------------------------------


def clasificar_estado(estatus: Any, movimiento_generado: bool | None) -> str:
    """Estado de afectacion derivado de ``Venta.Estatus``.

    ``movimiento_generado`` no cambia el estatus (lo decide el ERP), pero se
    usa para distinguir una venta que nunca se intento afectar de una que
    quedo a medias. Se conserva como argumento para que la firma documente
    esa relacion y para poder endurecer la regla sin tocar la UI.
    """
    token = texto(estatus).upper()
    if token == "CONCLUIDO":
        return ESTADO_CONCLUIDA
    if token == "PENDIENTE":
        return ESTADO_PENDIENTE
    if token == "SINAFECTAR":
        return ESTADO_SIN_AFECTAR
    if token == "CANCELADO":
        return ESTADO_CANCELADA
    return ESTADO_DESCONOCIDA


def es_intento_fallido(intento: Mapping[str, Any]) -> bool:
    """True si el intento dejo un codigo en ``AfectarBitacora.Ok``.

    En Intelisis el exito de ``Accion='AFECTAR'`` se registra con ``Ok``
    NULL; cualquier codigo (20090, 20510, ...) es un rechazo o una
    advertencia.
    """
    return intento.get("ok") is not None


def resumir_intentos(
    intentos: Sequence[Mapping[str, Any]],
) -> dict[str, Any]:
    """Cuenta y resume los intentos de afectacion (mas reciente primero).

    El orden se impone aqui para que el resumen no dependa del ``ORDER BY``
    del SQL: la lista llega del lector y una prueba puede construirla en
    cualquier orden.
    """
    filas = sorted(
        intentos,
        key=lambda item: (
            texto(item.get("fecha")),
            entero(item.get("id")),
        ),
        reverse=True,
    )
    fallidos = [fila for fila in filas if es_intento_fallido(fila)]
    ultimo = filas[0] if filas else {}
    primero = filas[-1] if filas else {}
    ultimo_fallo = fallidos[0] if fallidos else {}
    return {
        "intentos": len(filas),
        "intentos_fallidos": len(fallidos),
        "intentos_exitosos": len(filas) - len(fallidos),
        "primer_intento": texto(primero.get("fecha")) or None,
        "ultimo_intento": texto(ultimo.get("fecha")) or None,
        "ultimo_usuario": texto(ultimo.get("usuario")),
        "ultimo_usuario_nombre": texto(ultimo.get("usuario_nombre")),
        "ultimo_ok": ultimo.get("ok"),
        "ultimo_motivo": texto(ultimo.get("motivo")),
        "ultimo_tipo": texto(ultimo.get("tipo")),
        "ultimo_ref": texto(ultimo.get("referencia")),
        "ultimo_fallo_ok": ultimo_fallo.get("ok"),
        "ultimo_fallo_motivo": texto(ultimo_fallo.get("motivo")),
        "ultimo_fallo_tipo": texto(ultimo_fallo.get("tipo")),
        "ultimo_fallo_ref": texto(ultimo_fallo.get("referencia")),
        "ultimo_fallo_fecha": texto(ultimo_fallo.get("fecha")) or None,
    }


def lineas_con_problema(
    lineas: Sequence[Mapping[str, Any]],
) -> list[Mapping[str, Any]]:
    """Lineas cuyo lote/serie no existe en el almacen del documento."""
    return [linea for linea in lineas if not linea.get("existe_en_almacen")]


# --- Diagnostico -----------------------------------------------------------


def construir_diagnostico(
    estado: str,
    *,
    almacen: Any,
    sucursal: Any,
    lineas: Sequence[Mapping[str, Any]],
    resumen: Mapping[str, Any],
    movimiento_generado: bool | None,
    intentos_disponibles: bool = True,
) -> tuple[str, str]:
    """(explicacion, causa) que la UI muestra como motivo principal.

    El orden importa: un lote ausente explica el rechazo 20090 aunque la
    bitacora tenga otros codigos; despues manda el ultimo fallo registrado.
    Si la bitacora no se pudo leer, no se inventa una causa.
    """
    problemas = lineas_con_problema(lineas)
    if problemas:
        primero = problemas[0]
        lote = texto(primero.get("serie_lote")) or "(vacio)"
        articulo = texto(primero.get("articulo")) or "(sin articulo)"
        almacen_txt = texto(almacen) or "—"
        base = (
            f"El lote/serie {lote} del articulo {articulo} no existe en el "
            f"almacen {almacen_txt} (sucursal {entero(sucursal)})."
        )
        otras = texto(primero.get("sucursales_con_lote"))
        if otras:
            base += f" Ese lote esta registrado en las sucursales {otras}."
        base += (
            " Intelisis rechaza la afectacion hasta que el lote exista en "
            "ese almacen."
        )
        if len(problemas) > 1:
            base += f" Hay {len(problemas)} lineas con este problema."
        return base, CAUSA_LOTE_FUERA_ALMACEN

    ultimo_ok = resumen.get("ultimo_fallo_ok")
    if ultimo_ok is not None:
        motivo = texto(resumen.get("ultimo_fallo_motivo")) or "sin detalle"
        return (
            f"La afectacion fallo con el codigo {ultimo_ok}: {motivo}.",
            CAUSA_ERROR_AFECTACION,
        )

    if not intentos_disponibles and estado in (
        ESTADO_SIN_AFECTAR,
        ESTADO_PENDIENTE,
    ):
        return (
            "No se pudo leer la bitacora de afectacion (AfectarBitacora): "
            "sin ese dato no se puede confirmar el motivo.",
            CAUSA_DESCONOCIDA,
        )

    if estado == ESTADO_SIN_AFECTAR:
        if entero(resumen.get("intentos")) == 0:
            return (
                "La venta no esta afectada y no tiene intentos en la "
                "bitacora: la afectacion nunca se ejecuto.",
                CAUSA_SIN_INTENTOS,
            )
        if movimiento_generado is False:
            return (
                "La venta no esta afectada: no se genero el movimiento de "
                "venta.",
                CAUSA_PARCIAL,
            )
        return (
            "La venta no esta afectada aunque tiene movimiento de venta "
            "generado.",
            CAUSA_PARCIAL,
        )

    if estado == ESTADO_PENDIENTE:
        return (
            "La venta esta afectada parcialmente: el movimiento de venta "
            "existe pero no se concluyo en el ERP.",
            CAUSA_PARCIAL,
        )

    if estado == ESTADO_CONCLUIDA:
        return ("La venta esta afectada y concluida en Intelisis.", CAUSA_OK)

    if estado == ESTADO_CANCELADA:
        return ("La venta esta cancelada en Intelisis.", CAUSA_OK)

    return (
        "No se pudo determinar la causa con los datos disponibles.",
        CAUSA_DESCONOCIDA,
    )
