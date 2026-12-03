"""Wiring del diagnostico de afectacion: 404/502/503 y degradacion."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app import intelisis_db
from src.domain.errors import UpstreamError
from src.infrastructure.afectacion import AfectacionReaderAdapter
from src.interfaces import wiring


def test_sin_configuracion_es_503(monkeypatch) -> None:
    monkeypatch.setattr(intelisis_db, "intelisis_enabled", lambda: False)

    with pytest.raises(HTTPException) as exc:
        wiring.intelisis_afectacion_detail(7548475)

    assert exc.value.status_code == 503


def test_venta_inexistente_es_404(monkeypatch) -> None:
    monkeypatch.setattr(intelisis_db, "intelisis_enabled", lambda: True)
    monkeypatch.setattr(
        AfectacionReaderAdapter,
        "fetch_afectacion",
        lambda _self, _id: {"disponible": True, "venta": None},
    )

    with pytest.raises(HTTPException) as exc:
        wiring.intelisis_afectacion_detail(999)

    assert exc.value.status_code == 404


def test_upstream_es_502(monkeypatch) -> None:
    monkeypatch.setattr(intelisis_db, "intelisis_enabled", lambda: True)

    def _boom(_self, _id):
        raise UpstreamError("Intelisis caido")

    monkeypatch.setattr(AfectacionReaderAdapter, "fetch_afectacion", _boom)

    with pytest.raises(HTTPException) as exc:
        wiring.intelisis_afectacion_detail(7548475)

    assert exc.value.status_code == 502


def test_devuelve_el_payload_del_caso_real(monkeypatch) -> None:
    monkeypatch.setattr(intelisis_db, "intelisis_enabled", lambda: True)
    monkeypatch.setattr(
        AfectacionReaderAdapter,
        "fetch_afectacion",
        lambda _self, _id: {
            "disponible": True,
            "venta": {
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
            },
            "movimiento_generado": True,
            "intentos": [
                {
                    "id": 1,
                    "fecha": "2026-12-02 16:10:30",
                    "ok": 20090,
                    "usuario": "CAJABDJK10",
                    "usuario_nombre": "Boutique Dior Cja SynerPos",
                    "motivo": "El número de Serie/Lote no existe",
                    "tipo": "ERROR",
                    "referencia": "Articulo: E100000103 - 6F03A3",
                }
            ],
            "intentos_disponibles": True,
            "lineas": [
                {
                    "renglon": 1,
                    "articulo": "E100000103",
                    "serie_lote": "6F03A3",
                    "cantidad": 1,
                    "existe_en_almacen": False,
                    "existencia": 0,
                    "sucursales_con_lote": "1, 104, 110",
                }
            ],
            "lineas_disponibles": True,
            "faltantes": [],
        },
    )

    out = wiring.intelisis_afectacion_detail(7548475)

    assert out["disponible"] is True
    assert out["estado"] == "pendiente"
    assert out["causa"] == "lote_fuera_almacen"
    assert out["intentos"] == 1
    assert out["ultimo_usuario"] == "CAJABDJK10"
    assert out["lineas_con_problema"] == 1
    assert "6F03A3" in out["diagnostico"]
