"""Caso de uso del diagnostico de afectacion (sin SQL real)."""

from __future__ import annotations

import pytest

from src.application.afectacion import (
    construir_afectacion,
    detalle_afectacion,
)
from src.domain.errors import NotFoundError


class _Reader:
    def __init__(self, data: dict) -> None:
        self.data = data
        self.calls: list[int] = []

    def fetch_afectacion(self, id_venta: int) -> dict:
        self.calls.append(id_venta)
        return self.data


def _venta(**overrides) -> dict:
    base = {
        "IDVenta": 7548475,
        "Mov": "SE-Factura",
        "MovID": "120-00001695",
        "Estatus": "PENDIENTE",
        "Sucursal": 120,
        "Almacen": "A120",
        "FechaEmision": "2026-12-02",
        "FechaRegistro": "2026-12-02 16:10:30",
        "FechaConclusion": None,
        "SucursalNombre": "Boutique Dior Jockey Plaza",
    }
    base.update(overrides)
    return base


def _intento(ok: int | None = 20090) -> dict:
    return {
        "id": 21062805,
        "accion": "AFECTAR",
        "base": "TODO",
        "generar_mov": "Todo",
        "usuario": "CAJABDJK10",
        "usuario_nombre": "Boutique Dior Cja SynerPos",
        "fecha": "2026-12-02 16:10:30",
        "ok": ok,
        "motivo": "El número de Serie/Lote no existe",
        "tipo": "ERROR",
        "referencia": "Articulo: E100000103 - 6F03A3",
    }


def _linea(**overrides) -> dict:
    base = {
        "renglon": 1,
        "articulo": "E100000103",
        "sub_cuenta": "",
        "serie_lote": "6F03A3",
        "cantidad": 1.0,
        "existe_en_almacen": False,
        "existencia": 0.0,
        "sucursales_con_lote": "1, 104, 110",
    }
    base.update(overrides)
    return base


def _data(**overrides) -> dict:
    base = {
        "disponible": True,
        "venta": _venta(),
        "movimiento_generado": True,
        "intentos": [_intento()],
        "intentos_disponibles": True,
        "lineas": [_linea()],
        "lineas_disponibles": True,
        "faltantes": [],
    }
    base.update(overrides)
    return base


def test_construye_el_diagnostico_completo() -> None:
    out = construir_afectacion(
        {
            "id_venta": 7548475,
            "estatus": "PENDIENTE",
            "mov": "SE-Factura",
            "mov_id": "120-00001695",
            "sucursal": 120,
            "sucursal_nombre": "Boutique Dior Jockey Plaza",
            "almacen": "A120",
            "fecha_emision": "2026-12-02",
            "fecha_registro": "2026-12-02 16:10:30",
            "fecha_conclusion": None,
        },
        [_intento()],
        [_linea()],
        movimiento_generado=True,
    )

    assert out["estado"] == "pendiente"
    assert out["causa"] == "lote_fuera_almacen"
    assert out["intentos"] == 1
    assert out["intentos_fallidos"] == 1
    assert out["ultimo_usuario"] == "CAJABDJK10"
    assert out["ultimo_usuario_nombre"] == "Boutique Dior Cja SynerPos"
    assert out["lineas_con_problema"] == 1
    assert out["intentos_detalle"][0]["exito"] is False
    assert "6F03A3" in out["diagnostico"]
    assert out["datos_completos"] is True


def test_sin_lote_problematico_usa_el_codigo_de_error() -> None:
    out = construir_afectacion(
        {
            "id_venta": 1,
            "estatus": "PENDIENTE",
            "almacen": "A120",
            "sucursal": 120,
        },
        [_intento(ok=20510)],
        [_linea(existe_en_almacen=True, existencia=5.0)],
        movimiento_generado=True,
    )

    assert out["causa"] == "error_afectacion"
    assert out["ultimo_fallo_ok"] == 20510


def test_construye_diagnostico_con_transito_pendiente_del_mismo_lote() -> None:
    out = construir_afectacion(
        {
            "id_venta": 7521642,
            "estatus": "PENDIENTE",
            "mov": "SE-Boleta",
            "mov_id": "120-00033907",
            "sucursal": 120,
            "almacen": "A120",
        },
        [],
        [
            _linea(
                articulo="E100000066",
                serie_lote="5L02",
                cantidad=1.0,
                existe_en_almacen=True,
                existencia=0.0,
                sucursales_con_lote="",
            )
        ],
        movimiento_generado=True,
        transitos=[
            {
                "id_inv": 4216471,
                "mov_id": "120-1822",
                "fecha_emision": "2026-10-22",
                "sucursal": 120,
                "almacen_origen": "A109",
                "almacen_destino": "A120",
                "articulo": "E100000066",
                "serie_lote": "5L02",
                "cantidad": 1.0,
            }
        ],
    )

    assert out["causa"] == "transito_pendiente"
    assert out["lineas_con_problema"] == 1
    assert out["lineas_con_transito"] == 1
    assert out["lineas_con_transito_lote"] == 1
    assert out["transitos_disponibles"] is True
    assert len(out["transitos_pendientes"]) == 1
    assert out["transitos_pendientes"][0]["mov_id"] == "120-1822"
    assert out["lineas"][0]["transitos_pendientes"][0]["coincide_lote"] is True
    assert "120-1822" in out["diagnostico"]


def test_faltante_de_inv_degrada_transitos_sin_romper_diagnostico() -> None:
    reader = _Reader(
        _data(
            faltantes=["Inv"],
            transitos=[],
            transitos_disponibles=False,
        )
    )

    out = detalle_afectacion(reader, id_venta=7548475)

    assert out["datos_completos"] is False
    assert out["faltantes"] == ["Inv"]
    assert out["transitos_disponibles"] is False
    assert out["transitos_pendientes"] == []
    assert out["causa"] == "lote_fuera_almacen"


def test_venta_concluida_queda_en_ok() -> None:
    out = construir_afectacion(
        {"id_venta": 1, "estatus": "CONCLUIDO", "almacen": "A120"},
        [],
        [],
        movimiento_generado=True,
    )

    assert out["estado"] == "concluida"
    assert out["causa"] == "ok"
    assert out["intentos"] == 0


def test_degradacion_por_permisos_no_inventa_motivo() -> None:
    reader = _Reader(
        {
            "disponible": False,
            "motivo": "sin_permiso",
            "detalle": "El login de lectura no tiene SELECT sobre AfectarBitacora.",
        }
    )

    out = detalle_afectacion(reader, id_venta=7548475)

    assert out["disponible"] is False
    assert out["motivo"] == "sin_permiso"
    assert "AfectarBitacora" in out["detalle"]
    assert "diagnostico" not in out
    assert reader.calls == [7548475]


def test_venta_inexistente_es_404() -> None:
    reader = _Reader({"disponible": True, "venta": None})

    with pytest.raises(NotFoundError):
        detalle_afectacion(reader, id_venta=999)


def test_faltantes_marcan_los_datos_como_incompletos() -> None:
    reader = _Reader(_data(faltantes=["SerieLote"], lineas=[], lineas_disponibles=False))

    out = detalle_afectacion(reader, id_venta=7548475)

    assert out["datos_completos"] is False
    assert out["faltantes"] == ["SerieLote"]
    assert out["lineas_disponibles"] is False
    # Sin lineas, el motivo sigue saliendo del ultimo fallo de la bitacora.
    assert out["causa"] == "error_afectacion"
    assert out["ultimo_fallo_ok"] == 20090


def test_sin_bitacora_la_causa_queda_desconocida() -> None:
    reader = _Reader(
        _data(
            intentos=[],
            intentos_disponibles=False,
            lineas=[],
            lineas_disponibles=False,
            faltantes=["AfectarBitacora", "SerieLote"],
        )
    )

    out = detalle_afectacion(reader, id_venta=7548475)

    assert out["datos_completos"] is False
    assert out["causa"] == "desconocida"
    assert "No se pudo leer la bitacora" in out["diagnostico"]
    # El estatus del ERP se conoce aunque falte la bitacora.
    assert out["estado"] == "pendiente"
