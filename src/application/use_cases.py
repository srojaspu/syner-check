"""Use cases. Orchestrate ports only; no FastAPI/SQL/GraphQL imports."""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from typing import Any, Sequence

from src.domain.entities import FechaRango, TipoDocumento
from src.domain.errors import InvalidRangeError, NotFoundError, UpstreamError

from .key_lock import StripedLock
from .sunat_identidad import (
    norm_numero,
    sunat_cache_key as sunat_cache_key_impl,
    sunat_doc_payload,
    sunat_map_estado,
)
from .ports import (
    GraphqlGateway,
    IntelisisReader,
    SqlDocumentReader,
    SunatCacheStore,
    SunatValidator,
)

logger = logging.getLogger("syner_check.use_cases")


def _iso(d: date) -> str:
    return d.isoformat()


_INTELISIS_TIPO_MAP = {
    "factura": "FACTURA",
    "boleta": "BOLETA",
    "nota_credito": "NOTA DE CREDITO",
    "nota-credito": "NOTA DE CREDITO",
}


def _canon_intelisis_tipo(raw: object) -> str:
    token = str(raw or "").strip().lower().replace(" ", "_")
    if token in ("factura", "boleta", "nota_credito", "nota-credito"):
        return _INTELISIS_TIPO_MAP[token]
    return _INTELISIS_TIPO_MAP.get(token.replace("-", "_"), "")


def _norm_receipt(raw: object) -> str:
    """Canonical receipt key: PREFIX + serie + '-' + correlativo sin ceros.

    'F001-00000123' == 'f001-123' == 'F001-00000123 '. Sin '-' se
    normaliza a UPPER sin espacios (fallback, no colapsa documentos).
    """
    text = str(raw or "").strip().upper().replace(" ", "")
    if not text or "-" not in text:
        return text
    head, _, tail = text.rpartition("-")
    if not head or not tail:
        return text
    prefix = head[:1] if head[:1] in ("F", "B", "N") else ""
    serie = head[1:] if prefix else head
    serie = serie.lstrip("0") or ("0" if serie else "")
    correlativo = tail.lstrip("0") or "0"
    return f"{prefix}{serie}-{correlativo}"


def _flow_key(tipo_canon: str, receipt_norm: str, fecha10: str) -> tuple[str, str, str]:
    return (
        str(tipo_canon or "").strip().upper(),
        receipt_norm,
        str(fecha10 or "")[:10],
    )


# Orden de preferencia del estatus del ERP cuando dos filas comparten la
# misma clave (tipo, documento, fecha).
_PRIORIDAD_ESTATUS_INTELISIS = {
    "CONCLUIDO": 0,
    "PENDIENTE": 1,
    "SINAFECTAR": 2,
    "CANCELADO": 3,
}


def _prioridad_estatus(prow: dict) -> int:
    estatus = str(prow.get("EstatusIntelisis") or "").strip().upper()
    return _PRIORIDAD_ESTATUS_INTELISIS.get(
        estatus, len(_PRIORIDAD_ESTATUS_INTELISIS)
    )


def _intelisis_index(rows: object) -> dict[tuple[str, str, str], dict]:
    """Index Intelisis/Venta headers by (tipo, receipt_norm, fecha)."""
    by_key: dict[tuple[str, str, str], dict] = {}
    for prow in rows or []:
        if not isinstance(prow, dict):
            continue
        tipo_canon = _canon_intelisis_tipo(prow.get("TransactionType"))
        if not tipo_canon:
            continue
        key = _flow_key(
            tipo_canon,
            _norm_receipt(prow.get("ReceiptNumber")),
            str(prow.get("FechaEmision", ""))[:10],
        )
        actual = by_key.get(key)
        # Varias filas del ERP pueden compartir documento (p. ej. la venta
        # original y su cancelacion). Gana la mas avanzada: el badge muestra
        # el estado real de la venta y no la primera fila que llego.
        if actual is None or _prioridad_estatus(prow) < _prioridad_estatus(actual):
            by_key[key] = prow
    return by_key


def _intelisis_payload(prow: dict) -> dict:
    """Minimal Intelisis header attached to a matched voucher."""
    return {
        "IntelisisID": str(prow.get("IntelisisID", "")),
        "Mov": str(prow.get("Mov", "")),
        "MovID": str(prow.get("MovID", "")),
        "ReceiptNumber": str(prow.get("ReceiptNumber", "")),
        "FechaEmision": str(prow.get("FechaEmision", "")),
        "EstatusIntelisis": str(prow.get("EstatusIntelisis", "")),
        "StoreName": str(prow.get("StoreName", "")),
    }


# --- Flow stage breakdown -------------------------------------------------
#
# The summary exposes both the historical per-type counters and a stage
# breakdown used by the flow cards/popover. The breakdown is computed here so
# the UI never has to re-implement MovSynerPos/Intelisis/SUNAT state rules.

FLOW_STAGE_MOV = "mov"
FLOW_STAGE_INTELISIS = "intelisis"
FLOW_STAGE_SUNAT = "sunat"

_MOV_FLOW_STATES: tuple[tuple[str, str], ...] = (
    ("en_mov", "En Mov"),
    ("falta_mov", "Falta en Mov"),
)

_INTELISIS_FLOW_STATES: tuple[tuple[str, str], ...] = (
    ("completo", "Completo"),
    ("pendiente", "Pendiente"),
    ("sin_afectar", "Sin afectar"),
    ("cancelado", "Cancelado"),
    ("ausente", "No encontrado"),
)

_SUNAT_FLOW_STATES: tuple[tuple[str, str], ...] = (
    ("aceptado", "Aceptado"),
    ("no_existe", "No encontrado"),
    ("anulado", "Anulado"),
    ("autorizado", "Autorizado"),
    ("no_autorizado", "No autorizado"),
    ("error", "Error"),
    ("en_proceso", "En proceso"),
    ("sin_consultar", "Sin consultar"),
    ("desconocido", "Desconocido"),
)

_SUNAT_FLOW_BY_STATUS = {
    "ACEPTADO": "aceptado",
    "NO_EXISTE": "no_existe",
    "ANULADO": "anulado",
    "AUTORIZADO": "autorizado",
    "NO_AUTORIZADO": "no_autorizado",
    "ERROR": "error",
    "PENDIENTE": "en_proceso",
    "PROCESANDO": "en_proceso",
    "SIN_CONFIRMAR": "en_proceso",
}


def _intelisis_flow_state(entry: dict) -> str:
    """Collapse Intelisis/Venta statuses into the five states the UI shows.

    ``SINAFECTAR`` es un borrador del ERP (sin FechaRegistro ni documento) y no
    debe confundirse con ``PENDIENTE``, que ya esta registrado y solo espera
    conclusion.
    """
    if not entry.get("in_intelisis"):
        return "ausente"
    payload = entry.get("intelisis")
    status = (
        str(payload.get("EstatusIntelisis", "")).strip().upper()
        if isinstance(payload, dict)
        else ""
    )
    if status == "CONCLUIDO":
        return "completo"
    if status == "SINAFECTAR":
        return "sin_afectar"
    if status == "CANCELADO":
        return "cancelado"
    return "pendiente"


def _sunat_flow_state(entry: dict) -> str:
    """Collapse cached SUNAT statuses into the buckets shown in the UI."""
    payload = entry.get("sunat")
    status = (
        str(payload.get("estado", "")).strip().upper()
        if isinstance(payload, dict)
        else ""
    )
    if not status:
        return "sin_consultar"
    return _SUNAT_FLOW_BY_STATUS.get(status, "desconocido")


def _mov_flow_state(entry: dict) -> str:
    """Presence in MovSynerPos: the document reached the POS staging table."""
    return "en_mov" if entry.get("in_sql") else "falta_mov"


def _flow_classifier(stage: str):
    if stage == FLOW_STAGE_MOV:
        return _mov_flow_state
    if stage == FLOW_STAGE_INTELISIS:
        return _intelisis_flow_state
    return _sunat_flow_state


def _flow_state_definitions(stage: str) -> tuple[tuple[str, str], ...]:
    if stage == FLOW_STAGE_MOV:
        return _MOV_FLOW_STATES
    if stage == FLOW_STAGE_INTELISIS:
        return _INTELISIS_FLOW_STATES
    return _SUNAT_FLOW_STATES


def _attach_flow_states(entries: list[dict]) -> None:
    """Tag each voucher once so counts and client filters cannot drift."""
    for entry in entries:
        entry["flow_states"] = {
            FLOW_STAGE_MOV: _mov_flow_state(entry),
            FLOW_STAGE_INTELISIS: _intelisis_flow_state(entry),
            FLOW_STAGE_SUNAT: _sunat_flow_state(entry),
        }


def _flow_stage_summary(stage: str, entries: list[dict], *, enabled: bool) -> dict:
    definitions = _flow_state_definitions(stage)
    counts = {key: 0 for key, _label in definitions}
    classify = _flow_classifier(stage)
    for entry in entries:
        tags = entry.get("flow_states")
        state = tags.get(stage) if isinstance(tags, dict) else None
        if not state:
            state = classify(entry)
        counts[state] = counts.get(state, 0) + 1
    consulted = (
        len(entries) - counts.get("sin_consultar", 0)
        if stage == FLOW_STAGE_SUNAT
        else len(entries)
    )
    return {
        "key": stage,
        "enabled": bool(enabled),
        "total": len(entries),
        "consulted": consulted,
        "states": [
            {"key": key, "label": label, "count": counts[key]}
            for key, label in definitions
        ],
    }


def _fetch_intelisis_dates(
    intelisis: IntelisisReader, dates: set[str] | Sequence[str], limit: int = 10
) -> tuple[list[dict], str | None]:
    """Fetch 1-day Intelisis headers for distinct doc dates (capped).

    Returns (rows, warning). Never raises: failures degrade to ([], warn).
    """
    wanted = sorted({str(d or "")[:10] for d in dates if str(d or "")[:10]})[:limit]
    if not wanted:
        return [], None
    rows: list[dict] = []
    with ThreadPoolExecutor(max_workers=max(1, min(len(wanted), 4))) as pool:
        futures = {d: pool.submit(intelisis.fetch_headers, d, d) for d in wanted}
        for future in futures.values():
            try:
                rows.extend(future.result() or [])
            except Exception as exc:
                logger.warning(
                    "Intelisis fetch failed; continuing degraded: %s",
                    type(exc).__name__,
                )
                return [], "intelisis_unavailable"
    return rows, None


def summarize(
    reader: SqlDocumentReader,
    gateway: GraphqlGateway,
    *,
    start_iso: str,
    end_iso: str,
    tipos: Sequence[TipoDocumento],
    max_range_days: int,
    intelisis: IntelisisReader | None = None,
    sunat_store: SunatCacheStore | None = None,
    sunat_ruc: str = "",
) -> dict:
    FechaRango.from_iso(start_iso, end_iso, max_range_days)
    tipo_values = [t.value for t in tipos]
    # GraphQL, MovSynerPos e Intelisis son independientes: lecturas
    # concurrentes para que la latencia total sea max() y no la suma.
    # Intelisis es opcional: si no esta configurado o falla, se degrada
    # a intelisis_enabled=False sin romper el resumen base.
    workers = 3 if intelisis is not None else 2
    with ThreadPoolExecutor(max_workers=workers) as pool:
        gql_future = pool.submit(gateway.summary, start_iso, end_iso, tipo_values)
        sql_future = pool.submit(reader.fetch_documents, start_iso, end_iso, tipo_values)
        int_future = (
            pool.submit(intelisis.fetch_headers, start_iso, end_iso)
            if intelisis is not None
            else None
        )
        gql = gql_future.result()
        sql = sql_future.result()
        intelisis_rows: list[dict] = []
        intelisis_warning: str | None = None
        if int_future is not None:
            try:
                fetched = int_future.result()
                intelisis_rows = list(fetched or [])
            except Exception as exc:
                logger.warning(
                    "Intelisis fetch failed; continuing degraded: %s",
                    type(exc).__name__,
                )
                intelisis_rows = []
                intelisis_warning = "intelisis_unavailable"

    intelisis_enabled = int_future is not None and intelisis_warning is None

    sql_by_type: dict[str, list[dict]] = {t: [] for t in tipo_values}
    for row in sql:
        sql_by_type.setdefault(str(row.get("TipoDocumento", "")), []).append(row)

    intelisis_by_key: dict[tuple[str, str, str], dict] = _intelisis_index(
        intelisis_rows
    )

    out: dict[str, list[dict]] = {}
    flow_per_tipo: dict[str, dict] = {}
    for tipo in tipo_values:
        docs = gql.get(tipo, [])
        sql_keys = {
            (str(r.get("IDSynerPos", "")).strip().upper(), str(r.get("FechaDocumento", "")))
            for r in sql_by_type.get(tipo, [])
        }
        rows = []
        in_mov = in_int = full = pending = cancelled = unaffected = 0
        for doc in docs:
            sql_key = (str(doc.get("oid", "")).strip().upper(), str(doc.get("date", ""))[:10])
            in_sql = sql_key in sql_keys
            doc_tipo = str(doc.get("tipo", "") or tipo).strip().upper() or tipo
            flow_k = _flow_key(
                doc_tipo,
                _norm_receipt(doc.get("number", "")),
                str(doc.get("date", ""))[:10],
            )
            prow = intelisis_by_key.get(flow_k)
            in_intelisis = prow is not None
            estatus = (
                str(prow.get("EstatusIntelisis", "")).strip().upper()
                if prow is not None
                else ""
            )
            concluded = estatus == "CONCLUIDO"
            is_cancelled = estatus == "CANCELADO"
            in_mov += 1 if in_sql else 0
            in_int += 1 if in_intelisis else 0
            if in_sql and concluded:
                full += 1
            elif in_sql and is_cancelled:
                cancelled += 1
            elif in_sql and in_intelisis and estatus == "SINAFECTAR":
                unaffected += 1
            elif in_sql and in_intelisis:
                pending += 1
            entry = {**doc, "tipo": tipo, "in_sql": in_sql, "in_intelisis": in_intelisis}
            if prow is not None:
                entry["intelisis"] = _intelisis_payload(prow)
            rows.append(entry)
        out[tipo] = rows
        flow_per_tipo[tipo] = {
            "graphql": len(docs),
            "in_mov": in_mov,
            "in_intelisis": in_int,
            "full": full,
            "pending_in_intelisis": pending,
            "unaffected_in_intelisis": unaffected,
            "cancelled_in_intelisis": cancelled,
            "missing_in_mov": len(docs) - in_mov,
            "missing_in_intelisis": len(docs) - in_int,
        }
    totals = {
        "graphql": sum(v["graphql"] for v in flow_per_tipo.values()),
        "in_mov": sum(v["in_mov"] for v in flow_per_tipo.values()),
        "in_intelisis": sum(v["in_intelisis"] for v in flow_per_tipo.values()),
        "full": sum(v["full"] for v in flow_per_tipo.values()),
        "pending_in_intelisis": sum(
            v["pending_in_intelisis"] for v in flow_per_tipo.values()
        ),
        "unaffected_in_intelisis": sum(
            v["unaffected_in_intelisis"] for v in flow_per_tipo.values()
        ),
        "cancelled_in_intelisis": sum(
            v["cancelled_in_intelisis"] for v in flow_per_tipo.values()
        ),
    }
    totals["missing_in_mov"] = totals["graphql"] - totals["in_mov"]
    totals["missing_in_intelisis"] = totals["graphql"] - totals["in_intelisis"]
    all_entries = [e for rows in out.values() for e in rows]

    # SUNAT cache read only (zero live calls on this path). It must run before
    # the stage breakdown: each voucher is classified by its cached status.
    sunat_enabled = False
    try:
        if sunat_store is not None and sunat_ruc:
            sunat_enabled = attach_sunat_status(
                all_entries,
                sunat_store,
                sunat_ruc,
            )
        else:
            for entry in all_entries:
                entry["sunat"] = None
    except Exception:
        for entry in all_entries:
            entry["sunat"] = None
        sunat_enabled = False

    _attach_flow_states(all_entries)
    stages = {
        FLOW_STAGE_MOV: _flow_stage_summary(
            FLOW_STAGE_MOV, all_entries, enabled=True
        ),
        FLOW_STAGE_INTELISIS: _flow_stage_summary(
            FLOW_STAGE_INTELISIS, all_entries, enabled=intelisis_enabled
        ),
        FLOW_STAGE_SUNAT: _flow_stage_summary(
            FLOW_STAGE_SUNAT, all_entries, enabled=sunat_enabled
        ),
    }
    result = {
        "documents": out,
        "sql_count": len(sql),
        "graphql_count": sum(len(v) for v in gql.values()),
        "intelisis_enabled": intelisis_enabled,
        "intelisis_count": len(intelisis_rows) if intelisis_enabled else 0,
        "flow": {
            "per_tipo": flow_per_tipo,
            "totals": totals,
            "stages": stages,
        },
        "range": {"start": start_iso, "end": end_iso},
        "sunat_enabled": sunat_enabled,
    }
    if intelisis_warning is not None:
        result["intelisis_warning"] = intelisis_warning
    return result


def _matches_number(doc: dict, target: str) -> bool:
    """Exact number match; the provider may return prefix matches."""
    return str(doc.get("number", "")).strip().upper() == target


def _normalize_oid(raw: object) -> str:
    """El oid es un identificador opaco: se compara exacto, solo sin espacios."""
    return str(raw or "").strip()


def _normalize_number(raw: object) -> str:
    """El número de comprobante no distingue mayúsculas/minúsculas."""
    return str(raw or "").strip().upper()


def _pick_detail_document(
    docs: Sequence[dict],
    *,
    oid: str,
    number: str | None,
    doc_date_iso: str,
) -> dict | None:
    """Selecciona el documento por ``oid``; número/fecha solo desempatan.

    SynerCom puede devolver varias copias del mismo número (borradores
    duplicados con oid distinto). El ``oid`` es la identidad real: si aparece
    uno, se devuelve ese aunque el filtro ``serie`` haya traído más de uno.
    """
    target_oid = _normalize_oid(oid)
    matches = [
        doc
        for doc in docs or []
        if isinstance(doc, dict)
        and _normalize_oid(doc.get("oid")) == target_oid
    ]
    if not matches:
        return None

    target_number = _normalize_number(number)
    if target_number:
        same_number = [
            doc
            for doc in matches
            if _normalize_number(doc.get("number")) == target_number
        ]
        if same_number:
            matches = same_number

    if len(matches) > 1:
        same_date = [
            doc
            for doc in matches
            if str(doc.get("date", ""))[:10] == str(doc_date_iso)[:10]
        ]
        if same_date:
            matches = same_date
        complete = [doc for doc in matches if not doc.get("_graphql_errors")]
        if complete:
            matches = complete
        logger.warning(
            "Detail identity is ambiguous oid=%s matches=%d; using the first "
            "complete document",
            target_oid,
            len(matches),
        )
    return matches[0]


def _credit_notes_for_dates(
    gateway: GraphqlGateway, dates: set[str], target: str
) -> list[dict]:
    """Fetch credit notes for specific dates and keep the exact number.

    ``creditNotes`` has no ``serie``/``number`` filter, so every candidate
    date costs one summary call. The caller caps the dates; four workers is
    the same concurrency used by the range summary.
    """
    if not dates:
        return []
    found: list[dict] = []
    with ThreadPoolExecutor(max_workers=max(1, min(len(dates), 4))) as pool:
        futures = {
            day: pool.submit(gateway.summary, day, day, ["NOTA DE CREDITO"])
            for day in dates
        }
        for future in futures.values():
            for doc in future.result().get("NOTA DE CREDITO", []):
                if _matches_number(doc, target):
                    found.append(doc)
    return found


def _credit_notes_for_range(
    gateway: GraphqlGateway, start: date, end: date, target: str
) -> list[dict]:
    """Bounded fallback used when the number has no indexed NC row."""
    result = gateway.summary(_iso(start), _iso(end), ["NOTA DE CREDITO"])
    return [
        doc
        for doc in result.get("NOTA DE CREDITO", [])
        if _matches_number(doc, target)
    ]


def search_by_number(
    reader: SqlDocumentReader,
    gateway: GraphqlGateway,
    *,
    number: str,
    fallback_days: int,
    today: date,
    intelisis: IntelisisReader | None = None,
    sunat_store: SunatCacheStore | None = None,
    sunat_ruc: str = "",
) -> dict:
    """Find one voucher by number across all document types.

    FACTURA and BOLETA use the server-side `serie` filter (direct number
    lookup, no date range). NOTA DE CREDITO has no `serie` support, so it is
    date-scoped: it uses the dates of indexed NC rows, and when no NC row is
    indexed it always scans the last ``fallback_days`` days — even if the
    number already exists in SQL as a BOLETA/FACTURA. That fallback keeps an
    index lag from hiding a credit note that Syner already has. The local SQL
    index decides `source` and `in_sql`; GraphQL provides the display fields.
    When an Intelisis reader is given, each hit is also matched against Venta
    headers for its own date (1-day fetches, capped), so number search reports
    `in_intelisis` with the same (tipo, number, fecha) key as the range
    summary.

    `SerieNumero` is reused across years, so the same number can return
    several documents; all of them are kept (each with its own date) instead
    of collapsing to the latest one.
    """
    cleaned = (number or "").strip()
    if not cleaned:
        raise InvalidRangeError("Provide a document number.")
    target = cleaned.upper()
    tipo_values = [t.value for t in TipoDocumento]

    rows = reader.fetch_by_number(cleaned, tipo_values, None, None)

    # NOTA DE CREDITO: no `serie` support, so it is date-scoped. Prefer the
    # dates of NC rows already indexed. A number can be indexed only as
    # BOLETA/FACTURA while its NC is still missing (index lag); in that case
    # the bounded GraphQL fallback must run too. Gating the fallback on
    # `rows` being empty hid those NCs.
    nc_dates = {
        str(r.get("FechaDocumento", ""))
        for r in rows
        if str(r.get("TipoDocumento", "")) == "NOTA DE CREDITO"
        and str(r.get("FechaDocumento", ""))
    }
    fallback_range: tuple[date, date] | None = (
        (today - timedelta(days=fallback_days), today) if not nc_dates else None
    )

    # FACTURA/BOLETA: direct `serie` lookup. The NC fallback (when needed)
    # runs in the same pool so the extra GraphQL call does not add a serial
    # round-trip to the search.
    serie_docs: list[tuple[str, dict]] = []
    nc_docs: list[dict] = []
    nc_warning: str | None = None
    fallback_completed = fallback_range is not None
    with ThreadPoolExecutor(max_workers=3) as pool:
        serie_futures = {
            "FACTURA": pool.submit(gateway.search_by_serie, "FACTURA", cleaned),
            "BOLETA": pool.submit(gateway.search_by_serie, "BOLETA", cleaned),
        }
        nc_future = (
            pool.submit(
                _credit_notes_for_range,
                gateway,
                fallback_range[0],
                fallback_range[1],
                target,
            )
            if fallback_range is not None
            else None
        )
        for tipo, future in serie_futures.items():
            for doc in future.result():
                if _matches_number(doc, target):
                    serie_docs.append((tipo, doc))
        if nc_future is not None:
            if rows:
                # The fallback is an extra lookup for a number that already
                # has results: a transient NC failure must not turn a working
                # search into a 502.
                try:
                    nc_docs.extend(nc_future.result())
                except UpstreamError:
                    fallback_completed = False
                    nc_warning = "credit_notes_unavailable"
                    logger.warning(
                        "Number search NC fallback failed number=%s; "
                        "returning indexed results only",
                        cleaned,
                        exc_info=True,
                    )
            else:
                nc_docs.extend(nc_future.result())
        else:
            nc_docs.extend(_credit_notes_for_dates(gateway, nc_dates, target))

    source = "sql_index" if rows else "graphql_fallback"
    searched_range = (
        {"start": _iso(fallback_range[0]), "end": _iso(fallback_range[1])}
        if fallback_completed
        else None
    )

    # Assemble: show every distinct GraphQL doc (do NOT collapse provider
    # duplicates by number). Mark in_sql per doc by oid match against SQL,
    # so the table distinguishes the indexed voucher ("Encontrado") from
    # provider duplicates ("No encontrado").
    sql_by_oid: dict[str, dict] = {}
    for r in rows:
        sql_by_oid[str(r.get("IDSynerPos", "")).strip().upper()] = r

    results: list[dict] = []
    seen: set[tuple[str, str, str]] = set()
    for tipo, doc in serie_docs:
        oid = str(doc.get("oid", "")).strip().upper()
        doc_date = str(doc.get("date", ""))[:10]
        marker = (tipo, oid, doc_date)
        if marker in seen:
            continue
        seen.add(marker)
        sql_row = sql_by_oid.get(oid)
        entry: dict = {**doc, "tipo": tipo, "in_sql": sql_row is not None}
        if sql_row is not None:
            entry["sql"] = sql_row
        results.append(entry)

    for doc in nc_docs:
        tipo = "NOTA DE CREDITO"
        oid = str(doc.get("oid", "")).strip().upper()
        doc_date = str(doc.get("date", ""))[:10]
        marker = (tipo, oid, doc_date)
        if marker in seen:
            continue
        seen.add(marker)
        sql_row = sql_by_oid.get(oid)
        entry = {**doc, "tipo": tipo, "in_sql": sql_row is not None}
        if sql_row is not None:
            entry["sql"] = sql_row
        results.append(entry)

    # Search is user-triggered and low volume: one structured line makes
    # index-lag cases (a hit in SQL, NC found only by fallback) visible.
    logger.info(
        "Number search number=%s source=%s sql_rows=%d nc_dates=%d "
        "nc_fallback=%s results=%d",
        cleaned,
        source,
        len(rows),
        len(nc_dates),
        searched_range is not None,
        len(results),
    )

    # Intelisis (optional, degraded): match each hit against Venta headers
    # fetched for the hits' own dates, same key as the range summary.
    intelisis_enabled = False
    intelisis_warning: str | None = None
    if intelisis is not None:
        doc_dates = {
            str(e.get("date", ""))[:10] for e in results if str(e.get("date", ""))[:10]
        }
        fetched, intelisis_warning = _fetch_intelisis_dates(intelisis, doc_dates)
        if intelisis_warning is None:
            intelisis_enabled = True
            by_key = _intelisis_index(fetched)
            for entry in results:
                key = _flow_key(
                    str(entry.get("tipo", "")),
                    _norm_receipt(entry.get("number", "")),
                    str(entry.get("date", ""))[:10],
                )
                prow = by_key.get(key)
                entry["in_intelisis"] = prow is not None
                if prow is not None:
                    entry["intelisis"] = _intelisis_payload(prow)
        else:
            for entry in results:
                entry["in_intelisis"] = False
    else:
        for entry in results:
            entry["in_intelisis"] = False

    out: dict = {
        "results": results,
        "source": source,
        "intelisis_enabled": intelisis_enabled,
    }
    if searched_range is not None:
        out["searched_range"] = searched_range
    if nc_warning is not None:
        out["nc_warning"] = nc_warning
    if intelisis_warning is not None:
        out["intelisis_warning"] = intelisis_warning
    try:
        if sunat_store is not None and sunat_ruc:
            out["sunat_enabled"] = attach_sunat_status(
                results, sunat_store, sunat_ruc
            )
        else:
            out["sunat_enabled"] = False
    except Exception:
        out["sunat_enabled"] = False
    return out


def get_detail(
    gateway: GraphqlGateway,
    *,
    tipo: TipoDocumento,
    oid: str,
    doc_date_iso: str,
    number: str | None = None,
) -> dict:
    FechaRango.from_iso(doc_date_iso, doc_date_iso, 1_000_000)
    cleaned_number = (number or "").strip()
    series_lookup = bool(cleaned_number) and tipo.value in ("FACTURA", "BOLETA")
    if series_lookup:
        docs = gateway.detail_by_serie(tipo.value, cleaned_number)
    else:
        docs = gateway.detail(tipo.value, doc_date_iso, doc_date_iso)

    doc = _pick_detail_document(
        docs,
        oid=oid,
        number=cleaned_number or None,
        doc_date_iso=doc_date_iso,
    )

    # El filtro `serie` es un prefijo del proveedor y puede no devolver una
    # copia concreta (o cambiar de comportamiento entre versiones). El oid
    # sigue siendo la identidad: se reintenta con el rango exacto del día.
    if doc is None and series_lookup:
        docs = gateway.detail(tipo.value, doc_date_iso, doc_date_iso)
        doc = _pick_detail_document(
            docs,
            oid=oid,
            number=cleaned_number or None,
            doc_date_iso=doc_date_iso,
        )
        if doc is not None:
            logger.warning(
                "Detail oid=%s was not returned by the serie filter for "
                "number=%s; resolved by date range instead",
                _normalize_oid(oid),
                cleaned_number,
            )

    if doc is None:
        raise NotFoundError("Document not found.")

    target_number = _normalize_number(cleaned_number)
    found_number = _normalize_number(doc.get("number"))
    if target_number and found_number != target_number:
        # El número pedido no coincide, pero el oid sí existe. Se prioriza la
        # identidad del proveedor y se deja rastro para diagnosticar la UI.
        logger.warning(
            "Detail oid=%s number mismatch requested=%s found=%s",
            _normalize_oid(oid),
            cleaned_number,
            doc.get("number"),
        )
    return {"document": {**doc, "tipo": tipo.value}}


# --- SUNAT validation (4th stage, on-demand only) ---
#
# Never inline in the range summary path: SUNAT calls are slow, quota
# limited and worker-paced. The summary only READS this cache (zero SUNAT
# calls); live validation happens through submit_sunat_batch (explicit
# batch jobs) and sunat_revalidate (manual single doc).

_SUNAT_TIPO_CODES = {
    "FACTURA": "01",
    "BOLETA": "03",
    "NOTA DE CREDITO": "07",
}

_SUNAT_FINAL = ("ACEPTADO", "ANULADO")
_SUNAT_SETTLED = (
    "ACEPTADO",
    "ANULADO",
    "NO_EXISTE",
    "AUTORIZADO",
    "NO_AUTORIZADO",
)
_SUNAT_JOB_TERMINAL = ("COMPLETADO", "COMPLETADO_ERROR", "CANCELADO", "ERROR")
SUNAT_SCOPE_NO_ACEPTADOS = "no_aceptados"
SUNAT_SCOPE_TODOS = "todos"
SUNAT_SCOPES = (SUNAT_SCOPE_NO_ACEPTADOS, SUNAT_SCOPE_TODOS)
# A lost/ambiguous batch POST may have created a job we cannot identify.
# Resending it would duplicate SUNAT work because the API has no idempotency key.
SUNAT_UNCONFIRMED = "SIN_CONFIRMAR"
SUNAT_REQUEST_MAX = 2000

# Process-wide: covers concurrent browser sessions inside one app process.
# This locks a document chunk only while it is claimed, submitted and stamped
# with its job id, so two sessions cannot create duplicate SUNAT jobs.
# Multiple uvicorn workers or instances would need a distributed lock.
_SUNAT_SUBMIT_LOCK = StripedLock(8192)

_SUNAT_KNOWN = (
    "ACEPTADO",
    "NO_EXISTE",
    "ANULADO",
    "AUTORIZADO",
    "NO_AUTORIZADO",
    "DESCONOCIDO",
)


def _norm_numero(raw: object) -> str:
    """Cache-key numero: leading zeros are insignificant ('00000152'='152').

    Delegado a ``src.application.sunat_identidad`` (modulo compartido con el
    flujo Intelisis UFE).
    """
    return norm_numero(raw)


def _sunat_key(
    ruc: str, tipo_value: str, number: str
) -> tuple[str, str, str, str] | None:
    """SUNAT identity key (ruc, tipo_code, serie, numero), or None if bad."""
    return sunat_cache_key_impl(ruc, tipo_value, number)


def sunat_cache_key(
    ruc: str, tipo_value: str, number: str
) -> tuple[str, str, str, str] | None:
    """Clave del cache SUNAT ``(ruc, tipo, serie, numero)`` o None.

    Ver ``src.application.sunat_identidad`` (modulo compartido con el flujo
    Intelisis UFE, que arma la identidad desde el documento oficial).
    """
    return sunat_cache_key_impl(ruc, tipo_value, number)


def _sunat_doc_payload(
    ruc: str, tipo_value: str, number: str, date_iso: str, importe: object
) -> dict[str, Any]:
    """Validator payload for one voucher; raises ValueError when invalid."""
    return sunat_doc_payload(ruc, tipo_value, number, date_iso, importe)


def _sunat_estado(row: dict | None) -> str:
    return str((row or {}).get("Estado", "")).strip().upper()


def _sunat_job_id(row: dict | None) -> int | None:
    try:
        value = int((row or {}).get("TrabajoID") or 0)
    except (TypeError, ValueError):
        return None
    return value or None


def _sunat_job_terminal(estado: object) -> bool:
    return str(estado or "").strip().upper() in _SUNAT_JOB_TERMINAL


def _sunat_scope(raw: object) -> str:
    """Normalize the user-selected batch scope."""
    scope = str(raw or SUNAT_SCOPE_NO_ACEPTADOS).strip().lower()
    if scope not in SUNAT_SCOPES:
        raise ValueError("Alcance SUNAT inválido.")
    return scope


def _sunat_row_age(row: dict, now: datetime) -> timedelta | None:
    """Age since the last local write, or None when the store did not tell us."""
    raw = str(row.get("FechaActualizacion", "") or row.get("FechaConsulta", ""))
    try:
        seen = datetime.fromisoformat(raw[:19])
    except ValueError:
        return None
    return now - seen


def _sunat_pending_rows(
    chunk: list[tuple[dict[str, Any], tuple[str, str, str, str]]],
    cached: dict[tuple[str, str, str, str], dict],
    usuario: str,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for payload, key in chunk:
        previous = cached.get(key, {})
        rows.append(
            {
                "Ruc": key[0],
                "Tipo": key[1],
                "Serie": key[2],
                "Numero": key[3],
                "Estado": "PENDIENTE",
                "Importe": payload["importe"],
                "FechaEmision": payload["fecha_emision"],
                "TrabajoID": None,
                "Intentos": int(previous.get("Intentos") or 0) + 1,
                "CorrelationID": previous.get("CorrelationID") or None,
                "UsuarioOrigen": (usuario or "")[:100],
            }
        )
    return rows


def _sunat_reconcile_cached_jobs(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    keys: list[tuple[str, str, str, str]],
    cached: dict[tuple[str, str, str, str], dict],
    usuario: str,
) -> set[int]:
    """Reconcile existing jobs before deciding what to submit.

    Returns the set of job ids whose documents are still running. Those keys
    must NOT be resubmitted: the validator has no idempotency key, and the
    old code created duplicate work when a retry happened while a job was
    still queued/running.
    """
    job_ids = sorted(
        {
            job_id
            for key in keys
            if _sunat_estado(cached.get(key)) in ("PENDIENTE", "PROCESANDO")
            for job_id in [_sunat_job_id(cached.get(key))]
            if job_id is not None
        }
    )
    running: set[int] = set()
    for job_id in job_ids:
        job_started = time.monotonic()
        logger.info("SUNAT submit reconcile job %s start", job_id)
        try:
            result = sunat_job_status(
                validator, store, trabajo_id=job_id, usuario=usuario
            )
        except UpstreamError as exc:
            if getattr(exc, "http_status", None) == 404:
                try:
                    store.mark_job_missing(
                        job_id,
                        "Trabajo SUNAT no encontrado; se puede reintentar.",
                    )
                except Exception as store_exc:  # noqa: BLE001
                    logger.warning(
                        "SUNAT job %s cleanup failed: %s",
                        job_id,
                        type(store_exc).__name__,
                    )
                continue
            # Validator outage: never duplicate a job we cannot inspect.
            running.add(job_id)
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "SUNAT job %s reconciliation failed: %s",
                job_id,
                type(exc).__name__,
            )
            running.add(job_id)
        else:
            if not _sunat_job_terminal(result.get("estado")):
                running.add(job_id)
        finally:
            logger.info(
                "SUNAT submit reconcile job %s done elapsed_ms=%d",
                job_id,
                int((time.monotonic() - job_started) * 1000),
            )
    return running


def _sunat_emit(
    on_progress: Callable[[dict[str, Any]], None] | None,
    **payload: Any,
) -> None:
    """Send a progress update without letting a UI callback break the batch."""
    if on_progress is None:
        return
    try:
        on_progress(payload)
    except Exception as exc:  # noqa: BLE001
        logger.warning("SUNAT progress callback failed: %s", type(exc).__name__)


def _sunat_submit_failure(exc: Exception) -> tuple[str, str]:
    """Classify a failed batch POST without ever blindly resubmitting.

    The validator has no idempotency key. A timeout or 5xx might have created
    a job before the response was lost, so that state must be reviewed instead
    of retried automatically. A definitive 4xx did not create a job.
    """
    code = str(getattr(exc, "code", "") or "").upper()
    try:
        status = int(getattr(exc, "http_status", 0) or 0)
    except (TypeError, ValueError):
        status = 0
    ambiguous = (
        status == 0
        or status >= 500
        or code in ("NETWORK_ERROR", "READ_TIMEOUT", "MISSING_JOB_ID")
        or (code == "INVALID_JSON" and status in (200, 202))
    )
    if ambiguous:
        return (
            SUNAT_UNCONFIRMED,
            "Envío no confirmado: no se reintentará automáticamente para "
            "evitar duplicar el trabajo en SUNAT.",
        )
    return (
        "ERROR",
        "SUNAT rechazó el lote; revisa los datos antes de reintentar.",
    )


def _sunat_submit_chunk(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    chunk: list[tuple[dict[str, Any], tuple[str, str, str, str]]],
    cached: dict[tuple[str, str, str, str], dict],
    usuario: str,
    forzar_consulta: bool = False,
) -> dict[str, Any]:
    """Claim and submit one chunk while the caller holds its key lock.

    Returns ``trabajo``, ``error``, ``enviados`` and ``stop``. A submit
    failure is final for the request (``stop=True``); a claim failure raises
    because no SUNAT call may be spent without a local checkpoint.
    """
    claim_rows = _sunat_pending_rows(chunk, cached, usuario)
    try:
        # Claim first: if this write fails we must not spend a SUNAT call
        # whose result we could never reconcile locally.
        store.upsert_many(claim_rows)
    except Exception as exc:
        raise UpstreamError(
            "No se pudo registrar el estado local del lote SUNAT."
        ) from exc

    try:
        body = validator.submit_batch(
            [
                {**payload, "forzar_consulta": forzar_consulta}
                for payload, _ in chunk
            ],
            usuario=usuario,
            origen="syner-check",
            forzar_consulta=forzar_consulta,
        )
        trabajo_id = int(body["trabajo_id"])
    except Exception as exc:
        failure_state, failure_message = _sunat_submit_failure(exc)
        error_rows = [
            {
                **row,
                "Estado": failure_state,
                "UltimoError": failure_message,
                "TrabajoID": None,
            }
            for row in claim_rows
        ]
        try:
            store.upsert_many(error_rows)
        except Exception as store_exc:  # noqa: BLE001
            logger.exception(
                "SUNAT submit failed and error state could not be saved: %s",
                type(store_exc).__name__,
            )
        logger.warning(
            "SUNAT submit chunk failed state=%s: %s",
            failure_state,
            type(exc).__name__,
        )
        return {
            "trabajo": None,
            "error": {
                "cantidad": len(chunk),
                "mensaje": failure_message,
                "sin_confirmar": failure_state == SUNAT_UNCONFIRMED,
            },
            "enviados": 0,
            "stop": True,
        }

    job_rows = [
        {
            **row,
            "TrabajoID": trabajo_id,
            "CorrelationID": (
                str(body.get("correlation_id") or "")[:100]
                or row.get("CorrelationID")
            ),
        }
        for row in claim_rows
    ]
    saved = False
    for attempt in range(3):
        try:
            store.upsert_many(job_rows)
            saved = True
            break
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "SUNAT job %s id save attempt %d failed: %s",
                trabajo_id,
                attempt + 1,
                type(exc).__name__,
            )
            if attempt < 2:
                time.sleep(0.2)
    error = None
    if not saved:
        error = {
            "cantidad": len(chunk),
            "mensaje": (
                f"El lote SUNAT {trabajo_id} fue creado, pero no se "
                "pudo guardar su ID local. Espera unos minutos antes "
                "de reintentar para no duplicar la validación."
            ),
        }
    return {
        "trabajo": {
            "trabajo_id": trabajo_id,
            "cantidad": len(chunk),
            "estado": "EN_COLA",
        },
        "error": error,
        "enviados": len(chunk),
        "stop": False,
    }


def submit_sunat_batch(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    documentos: list[dict[str, Any]],
    usuario: str,
    ruc: str,
    alcance: str = SUNAT_SCOPE_NO_ACEPTADOS,
    now: datetime | None = None,
    batch_max: int = 50,
    request_max: int = SUNAT_REQUEST_MAX,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict:
    """Validate vouchers against SUNAT via async batch jobs (explicit only).

    ``alcance`` controls the user decision made in the confirmation modal:
    - ``no_aceptados`` (default): skip documents already ACEPTADO. Every other
      document is consulted with the validator's own cache enabled.
    - ``todos``: resubmit every document, including ACEPTADO, with
      ``forzar_consulta=True`` to bypass the validator cache.

    The validator owns the SUNAT cache; the local table is for display and
    job reconciliation. This avoids duplicating cache TTL rules here.

    Design:
    - First reconcile jobs already tracked in the cache. A retry while a job
      is queued/running must not create duplicates.
    - PENDIENTE/ERROR/DESCONOCIDO are never treated as fresh.
    - Each chunk is claimed in the local cache *before* the HTTP call, then
      stamped with its TrabajoID. A lost response leaves an honest
      SIN_CONFIRMAR row, never a silent duplicate submit.
    - Chunks are small (default 50) so progress is persisted often and one
      lost response cannot hide a large batch.
    - ``on_progress`` receives UI-safe snapshots after each stage/chunk; a UI
      callback failure is logged but never aborts a quota-spending submit.
    """
    current = now if isinstance(now, datetime) else datetime.now()
    scope = _sunat_scope(alcance)
    forzar_consulta = scope == SUNAT_SCOPE_TODOS
    docs = list(documentos or [])
    if len(docs) > request_max:
        raise ValueError(f"Límite por solicitud: {request_max} documentos.")
    if not (ruc or "").strip() or not ruc.strip().isdigit():
        raise ValueError("RUC emisor inválido.")
    chunk_size = max(1, min(int(batch_max), 500))
    started = time.monotonic()
    logger.info(
        "SUNAT submit start docs=%d chunk_size=%d scope=%s forzar_consulta=%s",
        len(docs),
        chunk_size,
        scope,
        forzar_consulta,
    )
    _sunat_emit(
        on_progress,
        fase="preparando",
        mensaje="Preparando documentos…",
        total=len(docs),
        chunks_total=0,
        chunks_done=0,
        enviados=0,
    )

    payloads: list[dict[str, Any]] = []
    keys: list[tuple[str, str, str, str]] = []
    invalidos: list[dict[str, str]] = []
    for item in docs:
        data = item if isinstance(item, dict) else {}
        # El monto que viaja a SUNAT es el declarado por el generador; el
        # total de cabecera queda como respaldo para filas antiguas.
        importe = data.get("importe_sunat")
        if importe is None:
            importe = data.get("crossTotal", data.get("importe", ""))
        try:
            payload = _sunat_doc_payload(
                ruc.strip(),
                data.get("tipo", ""),
                data.get("number", ""),
                data.get("date", ""),
                importe,
            )
        except ValueError:
            invalidos.append(
                {
                    "tipo": str(data.get("tipo", "")),
                    "number": str(data.get("number", "")),
                    "reason": "datos insuficientes para SUNAT",
                }
            )
            continue
        payloads.append(payload)
        keys.append(
            (
                payload["ruc"],
                payload["tipo"],
                str(payload["serie"]).strip().upper(),
                _norm_numero(payload["numero"]),
            )
        )

    _sunat_emit(
        on_progress,
        fase="preparando",
        mensaje="Consultando caché local…",
        total=len(docs),
    )
    cache_started = time.monotonic()
    logger.info(
        "SUNAT submit cache read start docs=%d keys=%d",
        len(docs),
        len(keys),
    )
    cached = store.fetch_many(keys)
    logger.info(
        "SUNAT submit cache read done rows=%d elapsed_ms=%d",
        len(cached),
        int((time.monotonic() - cache_started) * 1000),
    )
    # Any tracked job may finish during reconciliation. Refresh the snapshot
    # afterwards, not only when a job is still running; otherwise the local
    # PENDIENTE copy would look like work to submit again.
    tracked_jobs = {
        job_id
        for key in keys
        if _sunat_estado(cached.get(key)) in ("PENDIENTE", "PROCESANDO")
        for job_id in [_sunat_job_id(cached.get(key))]
        if job_id is not None
    }
    tracked = bool(tracked_jobs)
    if tracked:
        logger.info(
            "SUNAT submit reconcile start jobs=%d", len(tracked_jobs)
        )
        _sunat_emit(
            on_progress,
            fase="reconciliando",
            mensaje=(
                f"Reconciliando {len(tracked_jobs)} lote(s) existente(s) "
                "en SUNAT…"
            ),
            total=len(docs),
        )
    reconcile_started = time.monotonic()
    running = _sunat_reconcile_cached_jobs(
        validator,
        store,
        keys=keys,
        cached=cached,
        usuario=usuario,
    )
    if tracked:
        logger.info(
            "SUNAT submit reconcile done running=%d elapsed_ms=%d",
            len(running),
            int((time.monotonic() - reconcile_started) * 1000),
        )
        refresh_started = time.monotonic()
        cached = store.fetch_many(keys)
        logger.info(
            "SUNAT submit cache refresh done rows=%d elapsed_ms=%d",
            len(cached),
            int((time.monotonic() - refresh_started) * 1000),
        )

    aceptados = 0
    sin_confirmar = 0
    en_proceso = 0
    pendientes: list[tuple[dict[str, Any], tuple[str, str, str, str]]] = []
    for payload, key in zip(payloads, keys):
        row = cached.get(key)
        estado = _sunat_estado(row)
        if estado == SUNAT_UNCONFIRMED:
            # Do not resend a batch whose POST response was lost: it may
            # already exist in SUNAT and there is no idempotency key.
            sin_confirmar += 1
            continue
        if scope == SUNAT_SCOPE_NO_ACEPTADOS and estado == "ACEPTADO":
            aceptados += 1
            continue
        job_id = _sunat_job_id(row)
        if estado in ("PENDIENTE", "PROCESANDO") and job_id is not None:
            if job_id in running:
                en_proceso += 1
                continue
        if estado in ("PENDIENTE", "PROCESANDO") and job_id is None:
            age = _sunat_row_age(row, current) if row else None
            # A very recent row without TrabajoID means another submit may
            # still be in flight. Do not create a second job.
            if age is not None and age < timedelta(minutes=2):
                en_proceso += 1
                continue
        pendientes.append((payload, key))

    chunks_total = (
        (len(pendientes) + chunk_size - 1) // chunk_size if pendientes else 0
    )
    logger.info(
        "SUNAT submit classified total=%d accepted=%d "
        "unconfirmed=%d in_process=%d invalid=%d to_submit=%d chunks=%d",
        len(docs),
        aceptados,
        sin_confirmar,
        en_proceso,
        len(invalidos),
        len(pendientes),
        chunks_total,
    )
    _sunat_emit(
        on_progress,
        fase="enviando" if pendientes else "finalizando",
        mensaje=(
            f"Enviando {chunks_total} lote(s) a SUNAT…"
            if pendientes
            else "No hay documentos nuevos para enviar."
        ),
        total=len(docs),
        por_enviar=len(pendientes),
        chunks_total=chunks_total,
        chunks_done=0,
        enviados=0,
        omitidos={
            "aceptados": aceptados,
            "en_proceso": en_proceso,
            "sin_confirmar": sin_confirmar,
            "invalidos": invalidos,
        },
        trabajos=[],
        errores=[],
    )

    trabajos: list[dict[str, Any]] = []
    errores: list[dict[str, Any]] = []
    enviados = 0
    chunks_done = 0
    for pos in range(0, len(pendientes), chunk_size):
        chunk = pendientes[pos : pos + chunk_size]
        chunk_keys = [key for _payload, key in chunk]
        chunk_number = chunks_done + 1
        chunk_started = time.monotonic()
        logger.info(
            "SUNAT submit chunk %d/%d start docs=%d",
            chunk_number,
            chunks_total,
            len(chunk),
        )
        _sunat_emit(
            on_progress,
            fase="enviando",
            mensaje=f"Enviando lote {chunk_number} de {chunks_total}…",
            total=len(docs),
            por_enviar=len(pendientes),
            chunks_total=chunks_total,
            chunks_done=chunks_done,
            enviados=enviados,
            omitidos={
                "aceptados": aceptados,
                "en_proceso": en_proceso,
                "sin_confirmar": sin_confirmar,
                "invalidos": invalidos,
            },
            trabajos=list(trabajos),
            errores=list(errores),
        )

        # The snapshot check above can race with another browser session.
        # Re-check under a per-document lock and hold it until the job id is
        # persisted; otherwise both sessions could create a SUNAT job.
        with _SUNAT_SUBMIT_LOCK.hold(chunk_keys):
            chunk_cached = store.fetch_many(chunk_keys)
            eligible: list[
                tuple[dict[str, Any], tuple[str, str, str, str]]
            ] = []
            for payload, key in chunk:
                row = chunk_cached.get(key)
                estado = _sunat_estado(row)
                if estado == SUNAT_UNCONFIRMED:
                    sin_confirmar += 1
                    continue
                if scope == SUNAT_SCOPE_NO_ACEPTADOS and estado == "ACEPTADO":
                    aceptados += 1
                    continue
                if estado in ("PENDIENTE", "PROCESANDO"):
                    if _sunat_job_id(row) is not None:
                        en_proceso += 1
                        continue
                    age = _sunat_row_age(row, current) if row else None
                    if age is not None and age < timedelta(minutes=2):
                        en_proceso += 1
                        continue
                eligible.append((payload, key))

            outcome = (
                _sunat_submit_chunk(
                    validator,
                    store,
                    chunk=eligible,
                    cached=chunk_cached,
                    usuario=usuario,
                    forzar_consulta=forzar_consulta,
                )
                if eligible
                else None
            )

        chunks_done += 1
        chunk_elapsed_ms = int((time.monotonic() - chunk_started) * 1000)
        if outcome is None:
            logger.info(
                "SUNAT submit chunk %d/%d skipped (already settled) "
                "elapsed_ms=%d",
                chunk_number,
                chunks_total,
                chunk_elapsed_ms,
            )
        else:
            enviados += int(outcome["enviados"])
            if outcome["trabajo"] is not None:
                trabajos.append(outcome["trabajo"])
            if outcome["error"] is not None:
                errores.append(outcome["error"])
            logger.info(
                "SUNAT submit chunk %d/%d done job=%s sent=%d elapsed_ms=%d",
                chunk_number,
                chunks_total,
                (outcome["trabajo"] or {}).get("trabajo_id"),
                int(outcome["enviados"]),
                chunk_elapsed_ms,
            )

        stopped = outcome is not None and bool(outcome["stop"])
        _sunat_emit(
            on_progress,
            fase=(
                "enviando"
                if not stopped and chunks_done < chunks_total
                else "finalizando"
            ),
            mensaje=(
                f"Lote {chunk_number} de {chunks_total} enviado; "
                "preparando el siguiente…"
                if not stopped and chunks_done < chunks_total
                else (
                    "El envío se detuvo; revisando el estado local…"
                    if stopped
                    else "Lotes enviados; consultando SUNAT…"
                )
            ),
            total=len(docs),
            por_enviar=len(pendientes),
            chunks_total=chunks_total,
            chunks_done=chunks_done,
            enviados=enviados,
            omitidos={
                "aceptados": aceptados,
                "en_proceso": en_proceso,
                "sin_confirmar": sin_confirmar,
                "invalidos": invalidos,
            },
            trabajos=list(trabajos),
            errores=list(errores),
        )
        if stopped:
            logger.warning(
                "SUNAT submit stopped after chunk %d/%d", chunk_number, chunks_total
            )
            break

    result = {
        "trabajos": trabajos,
        "enviados": enviados,
        "omitidos": {
            "aceptados": aceptados,
            "en_proceso": en_proceso,
            "sin_confirmar": sin_confirmar,
            "invalidos": invalidos,
        },
        "errores": errores,
        "total": len(docs),
        "por_enviar": len(pendientes),
    }
    logger.info(
        "SUNAT submit done total=%d sent=%d jobs=%d errors=%d elapsed_ms=%d",
        result["total"],
        result["enviados"],
        len(trabajos),
        len(errores),
        int((time.monotonic() - started) * 1000),
    )
    return result


def _sunat_map_estado(raw: object) -> str:
    """Estado del validador normalizado (delegado, ver sunat_identidad)."""
    return sunat_map_estado(raw)


def _sunat_error_text(item: dict) -> str:
    """Real per-document error only; SUNAT says 'Operation Success!' on OK."""
    tipo = str(item.get("ErrorTipo") or "").strip()
    mensaje = str(item.get("Mensaje") or "").strip()
    if str(item.get("Estado", "")).strip().upper() == "ERROR":
        return (mensaje or tipo or "ERROR")[:500]
    if not tipo and mensaje.lower() in ("", "operation success!", "operation success"):
        return ""
    if not tipo and not mensaje:
        return ""
    return f"{tipo or 'ERROR'}: {mensaje}".strip(": ")[:500]


def _sunat_value(item: dict, prev: dict, key: str):
    """Prefer a non-empty value from SUNAT, else keep the local one."""
    value = item.get(key)
    if value is None or value == "":
        return prev.get(key)
    return value


def _sunat_job_progress(store: SunatCacheStore, trabajo_id: int) -> dict:
    try:
        return store.job_progress(int(trabajo_id)) or {}
    except Exception as exc:  # noqa: BLE001
        logger.warning("Sunat job progress read failed: %s", type(exc).__name__)
        return {}


def _sunat_local_complete(local: dict) -> bool:
    """True when the cache already holds a terminal answer for every row."""
    return int(local.get("total") or 0) > 0 and int(local.get("pendientes") or 0) == 0


def _persist_sunat_job_detail(
    store: SunatCacheStore,
    body: dict,
    *,
    trabajo_id: int,
    usuario: str,
) -> list[dict[str, str]]:
    """Persist terminal per-document results from one detail payload.

    The previous version rebuilt each row from scratch, which overwrote
    Importe/FechaEmision with NULL and incremented Intentos on every poll.
    Here we merge with the previous row and only advance the state when the
    new state is at least as authoritative.
    """
    trabajo = body.get("trabajo", {}) if isinstance(body, dict) else {}
    detalle = body.get("detalle", []) if isinstance(body, dict) else []
    parsed: list[tuple[tuple[str, str, str, str], str, dict]] = []
    for item in detalle if isinstance(detalle, list) else []:
        if not isinstance(item, dict):
            continue
        item_estado = str(item.get("Estado", "")).strip().upper()
        if item_estado == "OK":
            estado = _sunat_map_estado(item.get("ResultadoEstado"))
        elif item_estado == "ERROR":
            estado = "ERROR"
        else:
            continue  # PENDIENTE/PROCESANDO: the worker has not finished
        key = (
            str(item.get("RUCEmisor", item.get("Ruc", ""))).strip(),
            str(item.get("TipoComprobante", item.get("Tipo", ""))).strip(),
            str(item.get("Serie", "")).strip().upper(),
            _norm_numero(item.get("Numero", "")),
        )
        if all(key):
            parsed.append((key, estado, item))

    keys = [key for key, _estado, _item in parsed]
    # Read is strict: if we cannot load the previous row we must not write a
    # partial row (that is exactly how Importe/FechaEmision were lost before).
    previous = store.fetch_many(keys) if keys else {}
    rows: list[dict[str, Any]] = []
    resultados: list[dict[str, str]] = []
    for key, estado, item in parsed:
        prev = previous.get(key, {})
        prev_estado = _sunat_estado(prev)
        # A late poll must never downgrade a settled result.
        if prev_estado in _SUNAT_FINAL:
            continue
        if prev_estado in _SUNAT_SETTLED and estado not in _SUNAT_SETTLED:
            continue
        rows.append(
            {
                "Ruc": key[0],
                "Tipo": key[1],
                "Serie": key[2],
                "Numero": key[3],
                "Estado": estado,
                "CodigoSunat": _sunat_value(item, prev, "CodigoSunat"),
                "RucEstado": _sunat_value(item, prev, "RucEstado"),
                "RucCondicion": _sunat_value(item, prev, "RucCondicion"),
                "Observaciones": _sunat_value(item, prev, "Observaciones"),
                "Importe": _sunat_value(item, prev, "Importe"),
                "FechaEmision": _sunat_value(item, prev, "FechaEmision"),
                "ConsultaID": _sunat_value(item, prev, "ConsultaID"),
                "CorrelationID": _sunat_value(item, prev, "CorrelationID"),
                "TrabajoID": int(trabajo_id),
                # One submit = one attempt. Polling is not another attempt.
                "Intentos": int(prev.get("Intentos") or 1),
                "UltimoError": _sunat_error_text(item),
                # Keep the original submitter for audit; a poll (or the
                # background worker) is not the origin of the validation.
                "UsuarioOrigen": (prev.get("UsuarioOrigen") or usuario or "")[:100],
            }
        )
        resultados.append(
            {
                "serie": key[2],
                "numero": key[3],
                "estado": estado,
            }
        )
    if rows:
        # A DB failure must surface: silently swallowing it left the cache
        # PENDIENTE while the API reported success.
        store.upsert_many(rows)
    if _sunat_job_terminal(trabajo.get("Estado")):
        try:
            store.mark_job_missing(
                int(trabajo_id),
                "SUNAT no devolvió resultado para este comprobante.",
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "SUNAT job %s missing-row cleanup failed: %s",
                trabajo_id,
                type(exc).__name__,
            )
    return resultados


def sunat_job_status(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    trabajo_id: int,
    usuario: str = "",
    persist: bool = True,
    now: datetime | None = None,
) -> dict:
    """Poll one batch job. Summary while running; detail only when terminal.

    Polling the full detail on every tick was expensive for 458 documents and
    caused 30 s frontend timeouts. The summary endpoint is enough for the
    progress bar; the detail is fetched once, after the job is terminal, and
    persisted in one transaction.
    """
    job_id = int(trabajo_id)
    local = _sunat_job_progress(store, job_id)
    summary: dict = {}
    try:
        summary = validator.job_status(job_id, detalle=False)
    except UpstreamError as exc:
        if getattr(exc, "http_status", None) == 404:
            if int(local.get("pendientes") or 0) > 0:
                try:
                    store.mark_job_missing(
                        job_id,
                        "Trabajo SUNAT no encontrado; reintentar.",
                    )
                except Exception as store_exc:  # noqa: BLE001
                    logger.warning(
                        "SUNAT job %s cleanup failed: %s",
                        job_id,
                        type(store_exc).__name__,
                    )
                local = _sunat_job_progress(store, job_id)
        elif _sunat_local_complete(local):
            summary = {}  # validator down but local results are complete
        else:
            raise

    trabajo = summary.get("trabajo", {}) if isinstance(summary, dict) else {}
    estado = str(trabajo.get("Estado", "")).strip().upper()
    if not estado and _sunat_local_complete(local):
        estado = "COMPLETADO"
    terminal = _sunat_job_terminal(estado)

    resultados: list[dict[str, str]] = []
    if persist and terminal and not _sunat_local_complete(local):
        detail = validator.job_status(job_id, detalle=True)
        detail_trabajo = (
            detail.get("trabajo", {}) if isinstance(detail, dict) else {}
        )
        if isinstance(detail_trabajo, dict) and detail_trabajo:
            trabajo = detail_trabajo
            estado = str(trabajo.get("Estado", estado)).strip().upper() or estado
        resultados = _persist_sunat_job_detail(
            store, detail, trabajo_id=job_id, usuario=usuario
        )
        local = _sunat_job_progress(store, job_id)

    total = max(
        int(trabajo.get("Total") or 0) if isinstance(trabajo, dict) else 0,
        int(local.get("total") or 0),
    )
    exitosos = int(local.get("exitosos") or 0)
    errores = int(local.get("errores") or 0)
    local_pending = int(local.get("pendientes") or 0)
    # Every local row that is no longer PENDIENTE/PROCESANDO already has an
    # answer, including DESCONOCIDO (which is neither success nor error).
    settled = max(total - local_pending, 0) if local else exitosos + errores
    procesados = max(
        int(trabajo.get("Procesados") or 0) if isinstance(trabajo, dict) else 0,
        settled,
    )
    if total:
        procesados = min(procesados, total)
    pendientes = local_pending if local else max(total - procesados, 0)
    porcentaje = (
        round(min(100.0, max(0.0, (procesados / total) * 100)), 1)
        if total
        else 0.0
    )
    if terminal:
        if estado == "CANCELADO":
            mensaje = "Validación cancelada."
        elif estado in ("ERROR", "COMPLETADO_ERROR") or errores:
            mensaje = "Validación completada con errores."
        else:
            mensaje = "Validación completada."
    elif estado in ("EN_COLA", "PENDIENTE"):
        mensaje = "Lote en cola de SUNAT."
    elif estado:
        mensaje = "Consultando SUNAT…"
    else:
        mensaje = "Esperando estado de SUNAT…"
    return {
        "trabajo_id": job_id,
        "estado": estado,
        "total": total,
        "procesados": procesados,
        "exitosos": exitosos,
        "errores": errores,
        "pendientes": pendientes,
        "porcentaje": porcentaje,
        "mensaje": mensaje,
        "resultados": resultados,
        "actualizado_en": (
            now if isinstance(now, datetime) else datetime.now()
        ).isoformat(timespec="seconds"),
    }


_FAILURE_DETAIL_LIMIT = 360
# An outage must leave a trail, not a flood: SUNAT_WORKER_INTERVAL_SECONDS=10
# with a 30 s login timeout produced two warnings per minute while the DB was
# unreachable. Keep one WARNING per operation per outage (DEBUG for retries)
# and close it with a single INFO when the store answers again.
_failing_operations_lock = threading.Lock()
_failing_operations: set[str] = set()


def _root_exception(exc: BaseException) -> BaseException:
    """Deepest ``raise ... from`` cause: the driver error, not its wrapper."""
    seen: set[int] = set()
    current = exc
    while current.__cause__ is not None and id(current) not in seen:
        seen.add(id(current))
        current = current.__cause__
    return current


def _failure_detail(exc: BaseException) -> str:
    """Single-line, bounded reason: exception class + driver message."""
    root = _root_exception(exc)
    name = type(root).__name__
    message = " ".join(str(root).split())
    if len(message) > _FAILURE_DETAIL_LIMIT:
        message = f"{message[:_FAILURE_DETAIL_LIMIT]}…"
    return f"{name}: {message}" if message else name


def _report_store_failure(operation: str, exc: BaseException) -> None:
    """Warn on the first failure of an outage, then keep retries at DEBUG."""
    with _failing_operations_lock:
        first_failure = operation not in _failing_operations
        _failing_operations.add(operation)
    detail = _failure_detail(exc)
    if first_failure:
        logger.warning("SUNAT %s failed: %s", operation, detail)
    else:
        logger.debug("SUNAT %s failed again: %s", operation, detail)


def _report_store_recovery(operation: str) -> None:
    """Close an open outage with one INFO line instead of a silent cliff."""
    with _failing_operations_lock:
        was_failing = operation in _failing_operations
        _failing_operations.discard(operation)
    if was_failing:
        logger.info("SUNAT %s recovered", operation)


def reconcile_pending_sunat_jobs(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    usuario: str = "",
    max_jobs: int = 50,
    stale_minutes: int = 10,
    now: datetime | None = None,
) -> dict:
    """Close the loop for jobs whose client stopped polling.

    This is the server-side safety net: the validator finishes a batch even
    when the browser is closed, so every pending TrabajoID is reconciled here
    and the local cache is updated without a user request.
    """
    current = now if isinstance(now, datetime) else datetime.now()
    stale = 0
    try:
        stale = int(
            store.mark_stale_unsubmitted(
                stale_minutes,
                "Envío no confirmado; reintentar.",
            )
        )
    except Exception as exc:  # noqa: BLE001
        _report_store_failure("stale submit cleanup", exc)
    else:
        _report_store_recovery("stale submit cleanup")
    try:
        jobs = store.pending_jobs(max(1, int(max_jobs)))
    except Exception as exc:  # noqa: BLE001
        _report_store_failure("pending jobs read", exc)
        jobs = []
    else:
        _report_store_recovery("pending jobs read")
    resumen = {
        "jobs": len(jobs),
        "reconciliados": 0,
        "pendientes": 0,
        "errores": stale,
    }
    for job in jobs:
        try:
            job_id = int(job.get("TrabajoID"))
        except (TypeError, ValueError):
            continue
        try:
            result = sunat_job_status(
                validator,
                store,
                trabajo_id=job_id,
                usuario=usuario,
                now=current,
            )
        except UpstreamError as exc:
            if getattr(exc, "http_status", None) == 404:
                try:
                    resumen["errores"] += int(
                        store.mark_job_missing(
                            job_id,
                            "Trabajo SUNAT no encontrado; reintentar.",
                        )
                    )
                except Exception as store_exc:  # noqa: BLE001
                    logger.warning(
                        "SUNAT job %s cleanup failed: %s",
                        job_id,
                        _failure_detail(store_exc),
                    )
            else:
                logger.warning(
                    "SUNAT job %s reconcile failed: %s",
                    job_id,
                    _failure_detail(exc),
                )
            continue
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "SUNAT job %s reconcile failed: %s",
                job_id,
                _failure_detail(exc),
            )
            continue
        resumen["reconciliados"] += 1
        resumen["pendientes"] += int(result.get("pendientes") or 0)
    return resumen


def sunat_revalidate(
    validator: SunatValidator,
    store: SunatCacheStore,
    *,
    tipo: str,
    number: str,
    date_iso: str,
    importe: object,
    usuario: str,
    ruc: str,
    forzar_consulta: bool = True,
) -> dict:
    """Synchronous single-doc validation against SUNAT.

    Manual revalidations force a fresh SUNAT query (``forzar_consulta=True``);
    1-document submissions with ``no_aceptados`` scope can allow the validator
    cache when appropriate (``forzar_consulta=False``).
    """
    payload = _sunat_doc_payload(ruc.strip(), tipo, number, date_iso, importe)
    if forzar_consulta:
        payload["forzar_consulta"] = True
    body = validator.validate_single(payload, usuario=usuario, origen="syner-check")
    resultado = body.get("resultado", {}) if isinstance(body, dict) else {}
    estado = _sunat_map_estado(resultado.get("estado"))
    # La clave del cache va sin ceros a la izquierda (como la del lote y la
    # de las consultas): el payload conserva el numero tal como se imprimio.
    key = (
        payload["ruc"],
        payload["tipo"],
        payload["serie"],
        _norm_numero(payload["numero"]),
    )
    try:
        previous = store.fetch_many([key]).get(key, {})
        prev_estado = _sunat_estado(previous)
        # Never downgrade a settled result if SUNAT returns a transient
        # DESCONOCIDO/ERROR on a manual retry.
        persisted_estado = estado
        if prev_estado in _SUNAT_FINAL and estado not in _SUNAT_FINAL:
            persisted_estado = prev_estado
        elif prev_estado in _SUNAT_SETTLED and estado not in _SUNAT_SETTLED:
            persisted_estado = prev_estado
        store.upsert(
            {
                "Ruc": key[0],
                "Tipo": key[1],
                "Serie": key[2],
                "Numero": key[3],
                "Estado": persisted_estado,
                "CodigoSunat": str(
                    resultado.get("codigo_sunat", "")
                    or previous.get("CodigoSunat", "")
                ),
                "RucEstado": str(
                    resultado.get("ruc_estado", "")
                    or previous.get("RucEstado", "")
                ),
                "RucCondicion": str(
                    resultado.get("ruc_condicion", "")
                    or previous.get("RucCondicion", "")
                ),
                "Observaciones": (
                    resultado.get("observaciones")
                    if resultado.get("observaciones") is not None
                    else previous.get("Observaciones", [])
                ),
                "Importe": payload["importe"],
                "FechaEmision": payload["fecha_emision"],
                "ConsultaID": body.get("consulta_id") or previous.get("ConsultaID"),
                "CorrelationID": (
                    str(body.get("correlation_id", ""))
                    or previous.get("CorrelationID", "")
                ),
                "Intentos": int(previous.get("Intentos") or 0) + 1,
                "UsuarioOrigen": (usuario or "")[:100],
            }
        )
    except Exception as exc:
        logger.warning(
            "Sunat cache upsert failed for %s: %s", key[2:], type(exc).__name__
        )
    return {"estado": estado, "resultado": resultado if isinstance(resultado, dict) else {}}


def attach_sunat_status(
    entries: list[dict],
    store: SunatCacheStore,
    ruc: str,
) -> bool:
    """Attach cached {estado, fecha_consulta} to voucher entries in place.

    Cache reads only: zero SUNAT calls. Missing rows leave sunat=None.
    Returns True only when the cache read succeeded; callers use that to
    avoid presenting a failed read as "nothing consulted".
    """
    if store is None or not (ruc or "").strip():
        for entry in entries:
            entry["sunat"] = None
        return False
    keys: list[tuple[str, str, str, str]] = []
    order: list[tuple[str, str, str, str] | None] = []
    for entry in entries:
        data = entry if isinstance(entry, dict) else {}
        key = _sunat_key(
            ruc.strip(), data.get("tipo", ""), data.get("number", "")
        )
        order.append(key)
        if key is not None:
            keys.append(key)
    try:
        cached = store.fetch_many(keys)
    except Exception as exc:
        logger.warning(
            "Sunat cache read failed; continuing without status: %s",
            type(exc).__name__,
        )
        for entry in entries:
            entry["sunat"] = None
        return False
    for entry, key in zip(entries, order):
        row = cached.get(key) if key is not None else None
        if row is None:
            entry["sunat"] = None
        else:
            entry["sunat"] = {
                "estado": str(row.get("Estado", "")),
                "fecha_consulta": str(row.get("FechaConsulta", "")),
            }
    return True
