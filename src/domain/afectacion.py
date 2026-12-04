"""Reglas de afectacion de una venta de Intelisis (PUnidas).

Modulo puro: sin base de datos, sin reloj y sin I/O. Explica en lenguaje de
negocio por que una venta esta ``SINAFECTAR`` o ``PENDIENTE`` a partir de:

- ``dbo.Venta`` (estatus, almacen, fechas);
- ``dbo.Mov`` (si se genero el movimiento de venta);
- ``dbo.AfectarBitacora`` + ``dbo.MensajeLista`` (intentos y motivo);
- ``dbo.SerieLoteMov`` + ``dbo.SerieLote`` (lote fuera del almacen o sin stock);
- ``dbo.Inv`` + ``dbo.InvD`` (transitos pendientes hacia el almacen de la venta).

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

CAUSA_TRANSITO_PENDIENTE = "transito_pendiente"
CAUSA_LOTE_FUERA_ALMACEN = "lote_fuera_almacen"
CAUSA_SIN_STOCK_LOTE = "sin_stock_lote"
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


def linea_sin_stock(linea: Mapping[str, Any]) -> bool:
    """True si el lote no existe en el almacen o su existencia no alcanza.

    En Intelisis ``dbo.SerieLote`` conserva filas agotadas con
    ``Existencia = NULL`` (que llega normalizada como ``0.0``), por lo que
    comprobar solo ``existe_en_almacen`` deja pasar lotes sin stock real.
    """
    if not linea.get("existe_en_almacen"):
        return True
    return numero(linea.get("existencia")) < numero(linea.get("cantidad"))


def lineas_con_problema(
    lineas: Sequence[Mapping[str, Any]],
) -> list[Mapping[str, Any]]:
    """Lineas cuyo lote/serie no existe o no tiene existencia suficiente."""
    return [linea for linea in lineas if linea_sin_stock(linea)]


def _formatear_cantidad(valor: Any) -> str:
    cantidad = numero(valor)
    if cantidad.is_integer():
        return str(int(cantidad))
    return f"{cantidad:g}"


def _clave_articulo(valor: Any) -> str:
    return texto(valor).upper()


def asociar_transitos_a_lineas(
    lineas: Sequence[Mapping[str, Any]],
    transitos: Sequence[Mapping[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Cruza tránsitos pendientes (al mismo almacén destino) con líneas sin stock.

    Distingue coincidencia exacta de lote (desbloqueo directo al afectar el
    tránsito) de coincidencia solo por artículo (otro lote: afectar el
    tránsito no cubrirá el lote de la venta sin ajustarlo).
    """
    por_articulo: dict[str, list[Mapping[str, Any]]] = {}
    for transito in transitos:
        clave = _clave_articulo(transito.get("articulo"))
        if clave:
            por_articulo.setdefault(clave, []).append(transito)

    enriquecidas: list[dict[str, Any]] = []
    resumen_por_clave: dict[tuple[int, str, str], dict[str, Any]] = {}

    for linea in lineas:
        sin_stock = linea_sin_stock(linea)
        lote_linea = texto(linea.get("serie_lote")).upper()
        matches: list[dict[str, Any]] = []

        if sin_stock:
            candidatos = por_articulo.get(_clave_articulo(linea.get("articulo")), ())
            for item in candidatos:
                lote_transito = texto(item.get("serie_lote"))
                coincide_lote = bool(
                    lote_linea
                    and lote_transito
                    and lote_linea == lote_transito.upper()
                )
                registro = {
                    "id_inv": entero(item.get("id_inv")),
                    "mov_id": texto(item.get("mov_id")),
                    "fecha_emision": texto(item.get("fecha_emision")),
                    "almacen_origen": texto(item.get("almacen_origen")),
                    "almacen_destino": texto(item.get("almacen_destino")),
                    "articulo": texto(item.get("articulo")),
                    "serie_lote": lote_transito,
                    "cantidad": numero(item.get("cantidad")),
                    "coincide_lote": coincide_lote,
                }
                matches.append(registro)

                dedup_key = (
                    registro["id_inv"],
                    _clave_articulo(registro["articulo"]),
                    registro["serie_lote"].upper(),
                )
                existente = resumen_por_clave.get(dedup_key)
                if existente is None:
                    resumen_por_clave[dedup_key] = dict(registro)
                elif coincide_lote and not existente["coincide_lote"]:
                    existente["coincide_lote"] = True

            matches.sort(
                key=lambda t: (
                    t["coincide_lote"],
                    t["fecha_emision"],
                    t["id_inv"],
                ),
                reverse=True,
            )

        enriquecidas.append(
            {
                **dict(linea),
                "sin_stock": sin_stock,
                "transitos_pendientes": matches,
                "cantidad_en_transito_lote": sum(
                    t["cantidad"] for t in matches if t["coincide_lote"]
                ),
                "cantidad_en_transito_articulo": sum(
                    t["cantidad"] for t in matches
                ),
            }
        )

    resumen_transitos = sorted(
        resumen_por_clave.values(),
        key=lambda t: (t["coincide_lote"], t["fecha_emision"], t["id_inv"]),
        reverse=True,
    )
    return enriquecidas, resumen_transitos


def _describir_transito(transito: Mapping[str, Any]) -> str:
    mov_id = texto(transito.get("mov_id")) or f"ID {entero(transito.get('id_inv'))}"
    origen = texto(transito.get("almacen_origen"))
    fecha = texto(transito.get("fecha_emision"))
    detalles = [parte for parte in (f"desde {origen}" if origen else "", fecha) if parte]
    if detalles:
        return f"{mov_id} ({', '.join(detalles)})"
    return mov_id


def _diagnosticar_problemas_stock(
    problemas: Sequence[Mapping[str, Any]],
    *,
    almacen: Any,
    sucursal: Any,
) -> tuple[str, str]:
    """Diagnostico cuando hay lineas sin lote o sin existencia suficiente."""
    almacen_txt = texto(almacen) or "—"

    # Prioridad 1: linea sin stock que tiene transito pendiente del MISMO lote.
    for linea in problemas:
        mismo_lote = [
            t
            for t in (linea.get("transitos_pendientes") or ())
            if t.get("coincide_lote")
        ]
        if mismo_lote:
            transito_p = mismo_lote[0]
            lote = texto(linea.get("serie_lote")) or "(vacio)"
            articulo = texto(linea.get("articulo")) or "(sin articulo)"
            cant_transito = _formatear_cantidad(
                linea.get("cantidad_en_transito_lote")
                or transito_p.get("cantidad")
            )
            base = (
                f"Falta existencia del lote/serie {lote} del articulo {articulo} "
                f"en el almacen {almacen_txt} (sucursal {entero(sucursal)}), "
                f"pero existe el transito pendiente {_describir_transito(transito_p)} "
                f"con {cant_transito} unid. del mismo lote. "
                "Afecta el transito en Intelisis para liberar la venta."
            )
            if len(problemas) > 1:
                base += f" Hay {len(problemas)} lineas con falta de existencia."
            return base, CAUSA_TRANSITO_PENDIENTE

    primero = problemas[0]
    lote = texto(primero.get("serie_lote")) or "(vacio)"
    articulo = texto(primero.get("articulo")) or "(sin articulo)"
    otras = texto(primero.get("sucursales_con_lote"))
    transitos_otro_lote = [
        t
        for t in (primero.get("transitos_pendientes") or ())
        if not t.get("coincide_lote")
    ]

    if not primero.get("existe_en_almacen"):
        base = (
            f"El lote/serie {lote} del articulo {articulo} no existe en el "
            f"almacen {almacen_txt} (sucursal {entero(sucursal)})."
        )
        causa = CAUSA_LOTE_FUERA_ALMACEN
        cierre = (
            " Intelisis rechaza la afectacion hasta que el lote exista en "
            "ese almacen."
        )
    else:
        existencia_txt = _formatear_cantidad(primero.get("existencia"))
        cantidad_txt = _formatear_cantidad(primero.get("cantidad"))
        base = (
            f"No hay existencia suficiente del lote/serie {lote} del articulo "
            f"{articulo} en el almacen {almacen_txt} (sucursal {entero(sucursal)}: "
            f"existencia {existencia_txt}, requiere {cantidad_txt})."
        )
        causa = CAUSA_SIN_STOCK_LOTE
        cierre = (
            " Intelisis rechaza la afectacion hasta regularizar la existencia "
            "en ese almacen."
        )

    if otras:
        base += f" Ese lote esta registrado en las sucursales {otras}."
    if transitos_otro_lote:
        t_otro = transitos_otro_lote[0]
        lote_otro = texto(t_otro.get("serie_lote")) or "(sin lote)"
        base += (
            f" Existe transito pendiente {_describir_transito(t_otro)} de este "
            f"articulo hacia {almacen_txt}, pero con otro lote ({lote_otro}): "
            f"afectarlo no cubrira el lote {lote}."
        )
    base += cierre
    if len(problemas) > 1:
        base += f" Hay {len(problemas)} lineas con este problema."
    return base, causa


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

    El orden importa:
    1. Si la venta ya esta concluida o cancelada, no se alarman faltantes
       de stock actuales (la propia venta pudo haber agotado el lote).
    2. Si hay lineas sin stock con un transito pendiente del **mismo lote**
       hacia el almacen de la venta, la accion directa es afectar el transito.
    3. Luego lote fuera del almacen / sin existencia suficiente (anotando si
       existe transito pendiente de otro lote).
    4. Despues manda el ultimo fallo registrado en la bitacora.
    Si la bitacora no se pudo leer, no se inventa una causa.
    """
    if estado == ESTADO_CONCLUIDA:
        return ("La venta esta afectada y concluida en Intelisis.", CAUSA_OK)

    if estado == ESTADO_CANCELADA:
        return ("La venta esta cancelada en Intelisis.", CAUSA_OK)

    problemas = lineas_con_problema(lineas)
    if problemas:
        return _diagnosticar_problemas_stock(
            problemas, almacen=almacen, sucursal=sucursal
        )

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

    return (
        "No se pudo determinar la causa con los datos disponibles.",
        CAUSA_DESCONOCIDA,
    )
