"""Reglas puras del diagnostico de afectacion."""

from __future__ import annotations

from src.domain import afectacion as dominio


def _intento(
    *,
    id: int,
    fecha: str,
    ok: int | None,
    usuario: str = "CAJABDJK10",
    motivo: str = "",
    tipo: str = "",
    referencia: str = "",
) -> dict:
    return {
        "id": id,
        "fecha": fecha,
        "ok": ok,
        "usuario": usuario,
        "usuario_nombre": "Boutique Dior Cja SynerPos",
        "motivo": motivo,
        "tipo": tipo,
        "referencia": referencia,
    }


def _linea(**overrides) -> dict:
    base = {
        "renglon": 1,
        "articulo": "E100000103",
        "serie_lote": "6F03A3",
        "cantidad": 1.0,
        "existe_en_almacen": False,
        "existencia": 0.0,
        "sucursales_con_lote": "1, 104, 110",
    }
    base.update(overrides)
    return base


def test_clasifica_los_cuatro_estados_del_erp() -> None:
    assert dominio.clasificar_estado("CONCLUIDO", True) == "concluida"
    assert dominio.clasificar_estado("PENDIENTE", True) == "pendiente"
    assert dominio.clasificar_estado("SINAFECTAR", False) == "sin_afectar"
    assert dominio.clasificar_estado("CANCELADO", True) == "cancelada"
    assert dominio.clasificar_estado("RARO", None) == "desconocida"


def test_resumen_separa_exitos_de_fallos() -> None:
    resumen = dominio.resumir_intentos(
        [
            _intento(id=3, fecha="2026-12-03 10:00", ok=None),
            _intento(
                id=2,
                fecha="2026-12-03 09:00",
                ok=20090,
                motivo="El número de Serie/Lote no existe",
                tipo="ERROR",
                referencia="Articulo: E100000103 - 6F03A3",
            ),
            _intento(id=1, fecha="2026-12-03 08:00", ok=20090),
        ]
    )

    assert resumen["intentos"] == 3
    assert resumen["intentos_fallidos"] == 2
    assert resumen["intentos_exitosos"] == 1
    assert resumen["primer_intento"] == "2026-12-03 08:00"
    assert resumen["ultimo_intento"] == "2026-12-03 10:00"
    assert resumen["ultimo_fallo_ok"] == 20090
    assert resumen["ultimo_fallo_motivo"] == "El número de Serie/Lote no existe"


def test_un_lote_fuera_del_almacen_es_la_causa_principal() -> None:
    resumen = dominio.resumir_intentos(
        [_intento(id=1, fecha="2026-12-02 16:10", ok=20090)]
    )

    diagnostico, causa = dominio.construir_diagnostico(
        "pendiente",
        almacen="A120",
        sucursal=120,
        lineas=[_linea()],
        resumen=resumen,
        movimiento_generado=True,
    )

    assert causa == "lote_fuera_almacen"
    assert "6F03A3" in diagnostico
    assert "A120" in diagnostico
    assert "1, 104, 110" in diagnostico


def test_un_fallo_sin_problema_de_lote_usa_el_codigo() -> None:
    resumen = dominio.resumir_intentos(
        [
            _intento(
                id=1,
                fecha="2026-12-02 16:10",
                ok=20510,
                motivo="La cantidad indicada excede a la existencia Serie/Lote",
                tipo="ERROR",
            )
        ]
    )

    diagnostico, causa = dominio.construir_diagnostico(
        "pendiente",
        almacen="A120",
        sucursal=120,
        lineas=[_linea(existe_en_almacen=True)],
        resumen=resumen,
        movimiento_generado=True,
    )

    assert causa == "error_afectacion"
    assert "20510" in diagnostico
    assert "excede" in diagnostico


def test_concluida_sin_intentos_no_alarma() -> None:
    resumen = dominio.resumir_intentos([])

    diagnostico, causa = dominio.construir_diagnostico(
        "concluida",
        almacen="A120",
        sucursal=120,
        lineas=[],
        resumen=resumen,
        movimiento_generado=True,
    )

    assert causa == "ok"
    assert "concluida" in diagnostico


def test_sinafectar_sin_intentos_lo_dice() -> None:
    resumen = dominio.resumir_intentos([])

    _, causa = dominio.construir_diagnostico(
        "sin_afectar",
        almacen="A169",
        sucursal=169,
        lineas=[],
        resumen=resumen,
        movimiento_generado=False,
    )

    assert causa == "sin_intentos"


def test_sin_bitacora_no_inventa_el_motivo() -> None:
    resumen = dominio.resumir_intentos([])

    diagnostico, causa = dominio.construir_diagnostico(
        "pendiente",
        almacen="A120",
        sucursal=120,
        lineas=[],
        resumen=resumen,
        movimiento_generado=True,
        intentos_disponibles=False,
    )

    assert causa == "desconocida"
    assert "bitacora" in diagnostico
