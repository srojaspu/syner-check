"""Application ports. Depends only on the domain and the stdlib."""

from __future__ import annotations

from typing import Protocol, Sequence

from src.domain.pos_logs import PosLogEvent, TimeWindow


class SqlDocumentReader(Protocol):
    def fetch_by_number(
        self,
        number: str,
        tipos: Sequence[str],
        start_iso: str | None,
        end_iso: str | None,
    ) -> list[dict]:
        ...

    def fetch_documents(
        self, start_iso: str, end_iso: str, tipos: Sequence[str]
    ) -> list[dict]:
        ...


class IntelisisReader(Protocol):
    """Reads Intelisis/Venta headers (SynerPOS origin only: SE-* Movs)."""

    def fetch_headers(self, start_iso: str, end_iso: str) -> list[dict]:
        ...


class IntelisisUfeReader(Protocol):
    """Reads the Intelisis universe that goes through the UFE generator.

    One row per document in ``dbo.Venta`` (origin Intelisis, ``E-*``) with
    its last attempt in ``dbo.SPPUFE_EjecucionLog`` already attached.
    Read-only: no stored procedure is executed.
    """

    def fetch_rows(self, start_iso: str, end_iso: str) -> list[dict]:
        ...

    def fetch_row(self, id_venta: int) -> list[dict]:
        """One document of the UFE universe (empty list if unknown)."""
        ...

    def fetch_attempts(self, id_venta: int) -> list[dict]:
        """Every bitacora attempt of one document, newest first."""
        ...

    def buscar_por_correlativo(self, correlativo: str) -> list[dict]:
        """Candidates whose correlativo matches (document search)."""
        ...

    def fetch_resumen_erp(self, start_iso: str, end_iso: str) -> list[dict]:
        """Ventas del eje agrupadas por ``Venta.Estatus`` (los 4 estados).

        Universo completo del periodo, sin joins de cliente ni de bitacora:
        incluye las ventas que no tienen comprobante electronico.
        """
        ...

    def fetch_sin_documento(self, start_iso: str, end_iso: str) -> list[dict]:
        """Ventas SINAFECTAR del periodo (sin comprobante emitido)."""
        ...

    def fetch_afectacion(self, id_venta: int) -> dict:
        """Diagnostico de afectacion (venta, intentos y lotes)."""
        ...


class AfectacionReader(Protocol):
    """Lectura del diagnostico de afectacion de una venta de Intelisis.

    Devuelve un dict con la venta, los intentos de ``dbo.AfectarBitacora``
    (``Accion='AFECTAR'``) y las lineas con su lote. Los objetos a los que el
    login no tenga acceso se informan en ``faltantes``; el puerto nunca
    inventa datos.
    """

    def fetch_afectacion(self, id_venta: int) -> dict:
        ...


class IntelisisReenvioQueue(Protocol):
    """Cola de reenvios del ERP (``dbo.FE_Reenvio`` de PUnidas).

    La cola es compartida: el worker PHP del ERP ejecuta el generador y esta
    aplicacion solo encola, consulta y cierra casos. Implementar este puerto
    nunca debe ejecutar ``SPPUFE_UBL21`` / ``SPPUFE_UBL21_NCND``.
    """

    def encolar(
        self,
        *,
        id_venta: int,
        usuario: str,
        motivo: str,
        token: str,
        correlation_id: str = "",
    ) -> dict:
        """Inserta la fila en la cola y devuelve ``{"id", "duplicado"}``.

        El tipo y el procedimiento los resuelve la implementacion contra
        ``dbo.Venta``; nunca llegan desde el navegador.
        """
        ...

    def panel(self, *, limit: int = 20, estado: str = "") -> dict:
        """Foto de la cola: worker, pendientes, activos, historial y conteos."""
        ...

    def resolver(self, queue_id: int, *, actor: str, nota: str) -> dict:
        """Cierra a mano un ``NO_CONFIRMADO`` (paridad ``feop_resolve``)."""
        ...


class SunatValidator(Protocol):
    """SUNAT Validator microservice (batch submit + job polling)."""

    def submit_batch(
        self,
        documentos: list[dict],
        usuario: str = "",
        origen: str = "",
        forzar_consulta: bool = False,
    ) -> dict:
        ...

    def job_status(self, trabajo_id: int, detalle: bool = False) -> dict:
        ...

    def validate_single(
        self, documento: dict, usuario: str = "", origen: str = ""
    ) -> dict:
        ...


class SunatCacheStore(Protocol):
    """Persistent SUNAT validation cache (dbo.SunatValidacion).

    Keys are the SUNAT identity (Ruc, Tipo, Serie, Numero) — always 4-tuples.
    """

    def fetch_many(
        self, keys: Sequence[tuple[str, str, str, str]]
    ) -> dict[tuple[str, str, str, str], dict]:
        ...

    def fetch_by_series(
        self, ruc: str, series: Sequence[str]
    ) -> dict[tuple[str, str, str, str], dict]:
        """Cache rows of one RUC for a set of series (one query).

        Resuelve miles de comprobantes en una consulta; el llamador
        filtra por la llave completa.
        """
        ...

    def upsert(self, row: dict) -> None:
        ...

    def upsert_many(self, rows: Sequence[dict]) -> None:
        """Write several rows over one connection/transaction."""
        ...

    def job_progress(self, trabajo_id: int) -> dict:
        """Durable counts for one validator job (local cache)."""
        ...

    def pending_jobs(self, limit: int = 50) -> list[dict]:
        """Jobs that still have PENDIENTE/PROCESANDO rows."""
        ...

    def mark_job_missing(self, trabajo_id: int, message: str) -> int:
        """Mark pending rows of a job SUNAT no longer knows as ERROR."""
        ...

    def mark_stale_unsubmitted(self, older_than_minutes: int, message: str) -> int:
        """Mark pending rows whose submit never got a TrabajoID as ERROR."""
        ...


class MovSynerPosWriter(Protocol):
    """Escritura idempotente en dbo.MovSynerPos (SELECT + INSERT + DELETE)."""

    def existing_lines(self, oid: str, tipo: str) -> dict[int, str]:
        """``Idx`` existentes para el documento -> ``SerieNumero``."""
        ...

    def serie_conflicts(
        self, tipo: str, serie: str, idxs: Sequence[int]
    ) -> dict[int, str]:
        """``Idx`` que ya existen con la misma serie/tipo y otro ``IDSynerPos``."""
        ...

    def insert_lines(self, documento: object, lineas: Sequence[dict]) -> int:
        """Inserta las líneas en una transacción; devuelve cuántas insertó."""
        ...

    def document_lines(self, oid: str, tipo: str) -> list[dict]:
        """Líneas actuales del documento (identidad + snapshot de auditoría)."""
        ...

    def delete_document(self, oid: str, tipo: str, serie: str) -> int:
        """Borra las líneas del documento en una transacción.

        El ``WHERE`` incluye la serie como salvaguarda extra: un ``oid``
        correcto con una serie equivocada no borra nada. Devuelve el número
        de filas eliminadas.
        """
        ...


class GraphqlGateway(Protocol):
    def detail(
        self,
        tipo: str,
        start_iso: str,
        end_iso: str,
        number: str | None = None,
    ) -> list[dict]:
        ...

    def summary(
        self, start_iso: str, end_iso: str, tipos: Sequence[str]
    ) -> dict[str, list[dict]]:
        ...

    def search_by_serie(self, tipo: str, number: str) -> list[dict]:
        """Light docs filtered server-side by `serie` (<number>%).

        Only FACTURA and BOLETA support it.
        """
        ...

    def detail_by_serie(self, tipo: str, number: str) -> list[dict]:
        """Full detail docs filtered server-side by `serie` (<number>%).

        Only FACTURA and BOLETA support it.
        """
        ...


class SerieSucursalRepository(Protocol):
    """Acceso y mutación a la tabla dbo.SerieSucursal."""

    def list_all(self) -> list[dict]:
        """Devuelve todas las sucursales ordenadas por Sucursal."""
        ...

    def get_by_sucursal(self, sucursal: int) -> dict | None:
        """Busca una sucursal por su ID numérico."""
        ...

    def get_by_serie(self, serie: str) -> dict | None:
        """Busca si una serie ya está asignada a alguna sucursal."""
        ...

    def create(self, item: dict) -> dict:
        """Inserta una nueva sucursal y devuelve el registro insertado."""
        ...

    def update(self, sucursal: int, item: dict) -> dict:
        """Actualiza una sucursal existente y devuelve el registro actualizado."""
        ...

    def delete(self, sucursal: int) -> bool:
        """Elimina una sucursal por su ID. Devuelve True si se eliminó."""
        ...


class PosLogSource(Protocol):
    """Fuente de solo lectura de eventos de terminales POS (GraphQL SynerCOM).

    Devuelve eventos ya normalizados, ordenados por fecha y sin ``oid``
    repetidos. El adaptador decide si incluye ``value`` según la ventana.
    """

    def fetch(
        self,
        window: TimeWindow,
        *,
        key: str | None = None,
        message: str | None = None,
    ) -> list[PosLogEvent]:
        ...
