"""Adaptador de lectura del diagnostico de afectacion (PUnidas).

Solo lectura. El acceso a la bitacora y a los lotes depende de los grants del
login ``INTELISIS_USER``; si falta alguno, ``app.intelisis_db`` devuelve lo
que si pudo leer y la lista de objetos faltantes (no lanza).
"""

from __future__ import annotations

from typing import Any

from src.domain.errors import UpstreamError


class AfectacionReaderAdapter:
    """Adapts ``app.intelisis_db`` to the AfectacionReader port."""

    def fetch_afectacion(self, id_venta: int) -> dict[str, Any]:
        from app import intelisis_db

        try:
            return intelisis_db.fetch_afectacion(id_venta)
        except UpstreamError:
            raise
        except Exception as exc:
            raise UpstreamError(
                f"Intelisis afectacion read failed: {type(exc).__name__}."
            ) from exc
