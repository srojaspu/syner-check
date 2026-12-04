"""Lector del diagnostico de afectacion: normalizacion y degradacion."""

from __future__ import annotations

import pytest

from syner_check import intelisis_ufe_client


def _header() -> dict:
    return {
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


def _intento() -> dict:
    return {
        "ID": 21062805,
        "Accion": "AFECTAR",
        "Base": "TODO",
        "GenerarMov": "Todo",
        "Usuario": "CAJABDJK10",
        "FechaRegistro": "2026-12-02 16:10:30",
        "Ok": 20090,
        "Motivo": "El número de Serie/Lote no existe",
        "Tipo": "ERROR",
        "Referencia": "Articulo: E100000103 - 6F03A3",
    }


def _linea() -> dict:
    return {
        "RenglonID": 1,
        "Articulo": "E100000103",
        "SubCuenta": "",
        "SerieLote": "6F03A3",
        "Cantidad": 1,
        "ExisteEnAlmacen": 0,
        "Existencia": 0,
        "SucursalesConLote": "1, 104, 110",
    }


def _transito() -> dict:
    return {
        "InvID": 4216471,
        "MovID": "120-1822",
        "FechaEmision": "2026-10-22",
        "Sucursal": 120,
        "AlmacenOrigen": "A109",
        "AlmacenDestino": "A120",
        "Articulo": "E100000103",
        "SubCuenta": "",
        "SerieLote": "6F03A3",
        "Cantidad": 1.0,
    }


def test_normaliza_la_venta_los_intentos_y_las_lineas(monkeypatch) -> None:
    transito_params: list[tuple] = []

    def _fake(sql: str, *params):
        if "FROM dbo.Venta" in sql:
            return [_header()]
        if "FROM dbo.Mov" in sql:
            return [{"Generado": 1}]
        if "AfectarBitacora" in sql and "MensajeLista" in sql:
            return [_intento()]
        if "FROM dbo.Inv " in sql:
            transito_params.append(params)
            return [_transito()]
        if "SerieLoteMov" in sql:
            return [_linea()]
        if "FROM dbo.Usuario" in sql:
            return [{"Usuario": "CAJABDJK10", "Nombre": "Boutique Dior Cja SynerPos"}]
        raise AssertionError(sql)

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    out = intelisis_ufe_client.fetch_intelisis_afectacion(7548475)

    assert out["disponible"] is True
    assert out["faltantes"] == []
    assert out["movimiento_generado"] is True
    assert out["venta"]["Almacen"] == "A120"
    assert out["venta"]["FechaRegistro"] == "2026-12-02 16:10:30"
    assert out["intentos_disponibles"] is True
    intento = out["intentos"][0]
    assert intento["ok"] == 20090
    assert intento["usuario"] == "CAJABDJK10"
    assert intento["usuario_nombre"] == "Boutique Dior Cja SynerPos"
    assert intento["motivo"].startswith("El número")
    linea = out["lineas"][0]
    assert linea["existe_en_almacen"] is False
    assert linea["sucursales_con_lote"] == "1, 104, 110"
    assert out["transitos_disponibles"] is True
    assert transito_params == [(120, "A120", "E100000103")]
    assert out["transitos"][0]["mov_id"] == "120-1822"
    assert out["transitos"][0]["almacen_origen"] == "A109"
    assert out["transitos"][0]["serie_lote"] == "6F03A3"


def test_sin_permiso_sobre_la_bitacora_devuelve_lo_demas(monkeypatch) -> None:
    def _fake(sql: str, *_params):
        if "FROM dbo.Venta" in sql:
            return [_header()]
        if "FROM dbo.Mov" in sql:
            raise RuntimeError(
                "The SELECT permission was denied on the object 'Mov', "
                "database 'PUnidas', schema 'dbo'."
            )
        if "AfectarBitacora" in sql:
            raise RuntimeError(
                "The SELECT permission was denied on the object "
                "'AfectarBitacora', database 'PUnidas', schema 'dbo'."
            )
        if "FROM dbo.Inv " in sql:
            raise RuntimeError(
                "The SELECT permission was denied on the object 'Inv', "
                "database 'PUnidas', schema 'dbo'."
            )
        if "SerieLoteMov" in sql:
            return [_linea()]
        raise AssertionError(sql)

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    out = intelisis_ufe_client.fetch_intelisis_afectacion(7548475)

    assert out["disponible"] is True
    assert out["venta"]["Estatus"] == "PENDIENTE"
    assert out["movimiento_generado"] is None
    assert out["intentos_disponibles"] is False
    assert out["lineas_disponibles"] is True
    assert out["transitos_disponibles"] is False
    assert out["transitos"] == []
    assert "AfectarBitacora" in out["faltantes"]
    assert "Mov" in out["faltantes"]
    assert "Inv" in out["faltantes"]


def test_sin_mensaje_lista_conserva_el_codigo_ok(monkeypatch) -> None:
    def _fake(sql: str, *_params):
        if "FROM dbo.Venta" in sql:
            return [_header()]
        if "FROM dbo.Mov" in sql:
            return [{"Generado": 1}]
        if "AfectarBitacora" in sql and "MensajeLista" in sql:
            raise RuntimeError(
                "The SELECT permission was denied on the object "
                "'MensajeLista', database 'PUnidas', schema 'dbo'."
            )
        if "AfectarBitacora" in sql:
            return [
                {
                    **_intento(),
                    "Motivo": None,
                    "Tipo": None,
                }
            ]
        if "FROM dbo.Inv " in sql:
            return []
        if "SerieLoteMov" in sql:
            return [_linea()]
        if "FROM dbo.Usuario" in sql:
            return []
        raise AssertionError(sql)

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    out = intelisis_ufe_client.fetch_intelisis_afectacion(7548475)

    assert out["intentos_disponibles"] is True
    assert "MensajeLista" in out["faltantes"]
    assert out["intentos"][0]["ok"] == 20090
    assert out["intentos"][0]["motivo"] == ""
    assert out["intentos"][0]["tipo"] == ""


def test_no_consulta_inv_si_venta_concluida_o_todas_las_lineas_tienen_stock(
    monkeypatch,
) -> None:
    consulto_inv = False

    def _fake(sql: str, *_params):
        nonlocal consulto_inv
        if "FROM dbo.Venta" in sql:
            return [{**_header(), "Estatus": "PENDIENTE"}]
        if "FROM dbo.Mov" in sql:
            return [{"Generado": 1}]
        if "AfectarBitacora" in sql:
            return []
        if "FROM dbo.Inv " in sql:
            consulto_inv = True
            return []
        if "SerieLoteMov" in sql:
            return [{**_linea(), "ExisteEnAlmacen": 1, "Existencia": 5}]
        raise AssertionError(sql)

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    out = intelisis_ufe_client.fetch_intelisis_afectacion(7548475)

    assert consulto_inv is False
    assert out["transitos"] == []
    assert out["transitos_disponibles"] is True


def test_no_consulta_inv_si_venta_esta_concluida(monkeypatch) -> None:
    consulto_inv = False

    def _fake(sql: str, *_params):
        nonlocal consulto_inv
        if "FROM dbo.Venta" in sql:
            return [{**_header(), "Estatus": "CONCLUIDO"}]
        if "FROM dbo.Mov" in sql:
            return [{"Generado": 1}]
        if "AfectarBitacora" in sql:
            return []
        if "FROM dbo.Inv " in sql:
            consulto_inv = True
            return []
        if "SerieLoteMov" in sql:
            return [{**_linea(), "ExisteEnAlmacen": 1, "Existencia": 0}]
        raise AssertionError(sql)

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    out = intelisis_ufe_client.fetch_intelisis_afectacion(7548475)

    assert consulto_inv is False
    assert out["transitos"] == []
    assert out["transitos_disponibles"] is True


def test_venta_inexistente_devuelve_disponible_sin_venta(monkeypatch) -> None:
    monkeypatch.setattr(
        intelisis_ufe_client, "_query_dicts", lambda _sql, *_params: []
    )

    out = intelisis_ufe_client.fetch_intelisis_afectacion(999)

    assert out["disponible"] is True
    assert out["venta"] is None
    assert out["intentos"] == []
    assert out["lineas"] == []


def test_error_no_relacionado_con_permisos_se_propaga(monkeypatch) -> None:
    def _fake(_sql: str, *_params):
        raise RuntimeError("network down")

    monkeypatch.setattr(intelisis_ufe_client, "_query_dicts", _fake)

    with pytest.raises(RuntimeError, match="network down"):
        intelisis_ufe_client.fetch_intelisis_afectacion(7548475)
