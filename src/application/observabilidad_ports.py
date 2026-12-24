"""Puertos del módulo de Observabilidad.

La capa de aplicación solo necesita leer métricas agregadas del mart; no sabe
si vive en SQL Server, en un archivo o en un fake de pruebas.
"""

from __future__ import annotations

from typing import Any, Protocol


class MetricReader(Protocol):
    """Superficie de lectura del mart ``PU_Observabilidad.obs``.

    Todos los métodos devuelven estructuras JSON-serializables (fechas ISO,
    montos ``float``) porque el adaptador normaliza los tipos de la base.
    """

    def etl_version(self) -> int:
        """Último ``id`` de ``obs.etl_ejecucion`` con estado ``OK``."""
        ...

    def resumen(self) -> dict[str, Any]:
        """Fila única de ``obs.vw_resumen`` (métricas del día y 7 días)."""
        ...

    def comparativa(self, dias: int = 7) -> dict[str, Any]:
        """Métricas de la ventana actual vs la anterior (para deltas)."""
        ...

    def frescura(self) -> list[dict[str, Any]]:
        """Filas de ``obs.vw_frescura`` con salud del ETL y ``actualizado``."""
        ...

    def serie_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        """Serie diaria del generador (ejecuciones, errores, p50/p95)."""
        ...

    def embudo_fe(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        """Portal Carvajal por estado/procesamiento (solo cargas activas)."""
        ...

    def incidencias_fe(
        self, desde: str, hasta: str, *, limit: int, orden: str
    ) -> dict[str, Any]:
        """Top incidencias por firma + totales del período completo."""
        ...

    def incidencia_fe_documentos(
        self, desde: str, hasta: str, *, firma_hash: str, limit: int
    ) -> list[dict[str, Any]]:
        """Comprobantes individuales que componen una firma de incidencia."""
        ...

    def diagnostico_fe(self, desde: str, hasta: str) -> dict[str, Any]:
        """Causa raíz de errores, bloqueos activos/zombis y reenvíos."""
        ...

    def uso_sunat(self, desde: str, hasta: str) -> list[dict[str, Any]]:
        """Llamadas HTTP del validador agrupadas por ruta/método/código."""
        ...

    def trabajos_sunat(
        self, desde: str, hasta: str, *, limit: int
    ) -> dict[str, Any]:
        """Trabajos por estado, causa raíz por ``ErrorTipo`` y últimos fallos."""
        ...

    def backlog_pos(self, desde: str, hasta: str) -> dict[str, Any]:
        """Snapshot actual del backlog, tendencia diaria y no enviados."""
        ...

    def backlog_pos_detalle(
        self, tipo: str, *, limit: int
    ) -> dict[str, Any]:
        """Eventos EventoD pendientes del snapshot actual, agrupados y detallados."""
        ...

    def envios_pos(self, desde: str, hasta: str) -> dict[str, Any]:
        """No enviados por sucursal y su serie diaria."""
        ...

    def envios_pos_detalle(
        self, desde: str, hasta: str, sucursal: str, *, limit: int
    ) -> list[dict[str, Any]]:
        """Detalle de comprobantes pendientes (SerieNumero, importe, fecha) por sucursal."""
        ...

    def firmas_pos(
        self, desde: str, hasta: str, *, limit: int
    ) -> dict[str, Any]:
        """Top firmas de ``SynerLogPU`` + total de eventos del período."""
        ...

    def firma_pos_detalle(
        self, desde: str, hasta: str, firma_hash: str
    ) -> dict[str, Any]:
        """Serie diaria y artículos más afectados de una firma POS."""
        ...

    def alertas(self, estado: str, *, limit: int) -> dict[str, Any]:
        """Episodios de alerta + resumen de MTTR."""
        ...

    def libros(self, desde: str, hasta: str) -> dict[str, Any]:
        """PLE por tipo/estado en la ventana + cargas SIRE no exitosas."""
        ...

    def almacen(self, desde: str, hasta: str) -> dict[str, Any]:
        """Lotes del último snapshot + intentos de login por día."""
        ...
