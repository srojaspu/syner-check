# Contrato de API — Observabilidad

Convenciones heredadas de `syner-check-web`: sesión Google (`current_user`), `Cache-Control: no-store` en `/api/` (`app/http_cache.py`), errores `{"detail": "..."}`, trabajo bloqueante vía `run_blocking` y logs estructurados con `request_id_var` (`app/logging_setup.py`).

Prefijo: `/api/observabilidad`. Todas las rutas son **GET** y **read-only**.

---

## Envoltura común

```json
{
  "request_id": "9f8c2b1a4d",
  "etl_version": 1842,
  "generado_en": "2026-12-14T11:40:00-05:00",
  "ventana": { "desde": "2026-12-08", "hasta": "2026-12-14", "tz": "America/Lima" },
  "datos": { },
  "avisos": ["POS_Eventos: sin registros nuevos desde hace 18 h (límite 60 min); el ETL funciona correctamente."]
}
```

| Campo | Tipo | Regla |
|---|---|---|
| `request_id` | string | correlación con `app/logging_setup.py` para trazabilidad en logs |
| `etl_version` | int | último `id` con `estado='OK'` de `obs.etl_ejecucion` (invalida caché al refrescar) |
| `generado_en` | ISO 8601 con offset `-05:00` | hora de consulta al mart |
| `ventana` | objeto \| null | eco de parámetros normalizados (`null` en endpoints snapshot como `/frescura`) |
| `datos` | objeto | forma definida por endpoint |
| `avisos` | string[] | frescura degradada, truncamiento o fuente sin dato; **nunca** errores HTTP |

Reglas de tipos: fechas `YYYY-MM-DD`; timestamps ISO con offset; duraciones en **ms** (o `seg` donde se indica explícitamente); montos en **PEN** con 2 decimales; porcentajes en **0–100** con 2 decimales; `null` cuando no hay dato (nunca `0`).

---

## Parámetros comunes

| Parámetro | Tipo | Default | Límite / Whitelist | Error |
|---|---|---|---|---|
| `desde` | `YYYY-MM-DD` | hoy − 6 (7 días inclusive) | — | 400 / 422 |
| `hasta` | `YYYY-MM-DD` | hoy | `>= desde` | 400 / 422 |
| rango | días | 7 | ≤ `MAX_RANGE_DAYS` (93) | 400 |
| `limit` | int | 20 | 1–200 | 422 |

Sin búsqueda libre SQL, sin `ORDER BY` arbitrario, sin SQL en query string. Todo ordenamiento o filtro de categoría usa **listas blancas explícitas** en el servidor.

---

## P0 · Endpoints del MVP (12 rutas)

### 1. `GET /api/observabilidad/resumen`

Torre de control. Una sola llamada para el semáforo global, las 4 tarjetas KPI (con deltas e impacto económico en S/) y el resumen de alertas.

```json
{
  "estado_global": "atencion",
  "fe": {
    "ejecuciones": 164,
    "errores": 0,
    "omitidos": 0,
    "en_proceso": 1,
    "bloqueos_activos": 0,
    "zombis_historicos": 7,
    "ms_prom": 2180,
    "ms_max": 16490,
    "incidencias_activas": 21,
    "importe_riesgo": 354861.72,
    "delta_ejecuciones_pct": 4.20,
    "ultimo": "2026-12-14T11:31:11-05:00"
  },
  "sunat": {
    "llamadas": 6606,
    "pct_429": 9.76,
    "delta_pct_429_pp": 2.15,
    "trabajos_error": 13,
    "pct_error_docs": 3.45
  },
  "pos": {
    "pendientes": 4433,
    "delta_pendientes_7d": 12,
    "mas_antiguo_dias": 186,
    "no_enviados": 5,
    "no_enviados_docs": 2,
    "no_enviados_importe": 3578.40,
    "sucursales_afectadas": 1
  },
  "libros": { "ple_error": 20, "sire_estancadas": 6 },
  "worker": { "estado": "EN_ESPERA", "min_sin_latido": 0, "diario_activo": false },
  "alertas": { "abiertas": 2, "critica": 0, "alta": 1, "media": 1 },
  "fuentes_degradadas": 1
}
```

- `estado_global ∈ {"normal", "atencion", "critico"}` resuelto en dominio (`critico` si `alertas.critica > 0` o `worker.min_sin_latido > 15`; `atencion` si `alertas.alta > 0` o `fuentes_degradadas > 0`).
- **Fuente:** `obs.vw_resumen` + comparativa de período anterior en el caso de uso.
- **Ventanas:** FE (ejecuciones, errores, incidencias y riesgo) y SUNAT/POS usan los últimos 7 días calendario inclusive; `libros.ple_error` usa los últimos 30 días (mismo rango por defecto de la vista Libros); `libros.sire_estancadas` es el estado actual del histórico de cargas SIRE no exitosas.

---

### 2. `GET /api/observabilidad/frescura`

Banda superior del tablero. Combina frescura de datos con **salud del ETL** para distinguir "sin actividad en origen" vs "falló el ETL".

```json
{
  "fuentes": [
    {
      "fuente": "FE_Ejecucion",
      "ultimo": "2026-12-14T11:34:37-05:00",
      "lag_min": 2,
      "umbral_min": 15,
      "estado": "ok",
      "etl_estado": "OK",
      "etl_ultimo_ok": "2026-12-14T11:35:01-05:00",
      "actualizado": "2026-12-14T11:35:04-05:00",
      "mart_lag_min": 1,
      "mart_estancado": false,
      "motivo": null
    },
    {
      "fuente": "POS_Eventos",
      "ultimo": "2026-12-13T19:15:16-05:00",
      "lag_min": 985,
      "umbral_min": 60,
      "estado": "atrasado",
      "etl_estado": "OK",
      "etl_ultimo_ok": "2026-12-14T11:35:04-05:00",
      "actualizado": "2026-12-14T11:35:04-05:00",
      "mart_lag_min": 1,
      "mart_estancado": false,
      "motivo": "origen_sin_actividad"
    }
  ]
}
```

`estado ∈ {ok, atrasado, sin_dato}`. `motivo ∈ {null, "origen_sin_actividad", "etl_error"}`.

`actualizado` es el último refresh de `obs.frescura`. Si `mart_lag_min` supera `OBS_FRESCURA_STALE_MIN` (15 por defecto), el propio mart dejó de refrescarse: la fuente se marca `atrasado`, `motivo: "etl_error"` y `mart_estancado: true`, aunque el `lag_min` almacenado siguiera siendo bajo (evita un falso verde si el job de SQL Agent se detiene).

---

### 3. `GET /api/observabilidad/fe/serie`

Serie diaria del generador con **promedio ponderado real** (`ms_suma / con_duracion`) y percentiles `ms_p50`/`ms_p95` desde `obs.fe_latencia_dia`.

```json
{
  "puntos": [
    {
      "dia": "2026-12-13",
      "ejecuciones": 979,
      "errores": 0,
      "omitidos": 0,
      "ms_prom": 2003,
      "ms_p50": 1740,
      "ms_p95": 5120,
      "ms_max": 16490
    }
  ],
  "comparativa": {
    "ejecuciones_delta_pct": 3.40,
    "errores_delta": -2,
    "ms_p95_delta_pct": -6.10
  }
}
```

`ms_p50` y `ms_p95` pueden ser `null` si aplica plan B sin percentiles.

---

### 4. `GET /api/observabilidad/fe/embudo`

Embudo oficial de Portal Carvajal sobre **cargas activas (`FE_Carga.Activa = 1`)**.

```json
{
  "total": 5204,
  "importe_total": 7124890.50,
  "importe_riesgo": 28410.20,
  "tasa_aceptacion_pct": 99.94,
  "segmentos": [
    {
      "estado": "Aceptado",
      "procesamiento": "Publicado al Receptor",
      "casos": 5021,
      "pct": 96.48,
      "importe": 6980112.10
    },
    {
      "estado": "Aceptado con observaciones",
      "procesamiento": "Publicado al Receptor",
      "casos": 180,
      "pct": 3.46,
      "importe": 116368.20
    },
    {
      "estado": "Incidencia",
      "procesamiento": "Incidencia",
      "casos": 3,
      "pct": 0.06,
      "importe": 28410.20
    }
  ]
}
```

`pct` y `tasa_aceptacion_pct` los calcula el servidor; el frontend no divide.

---

### 5. `GET /api/observabilidad/fe/incidencias?limit=20&orden=importe`

Top incidencias activas agrupadas por firma normalizada, ordenables por impacto económico o por volumen (`orden ∈ {"importe", "casos"}`, whitelist).

```json
{
  "orden": "importe",
  "importe_total_riesgo": 354861.72,
  "items": [
    {
      "firma_hash": "906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C",
      "firma": "El valor de venta por ítem difiere de los importes consignados.",
      "estado": "Incidencia",
      "procesamiento": "Incidencia",
      "casos": 6,
      "importe": 346493.73,
      "pct_importe": 97.64,
      "primera": "2026-11-18",
      "ultima": "2026-12-12"
    }
  ],
  "truncado": false
}
```

**Nunca** devuelve `Respuesta` cruda (PII). `firma_hash` es el SHA-256 de la firma normalizada y alimenta el drill-down documental del endpoint siguiente.

---

### 6. `GET /api/observabilidad/fe/incidencias/documentos?firma_hash=<64hex>&desde=&hasta=&limit=100`

Comprobantes individuales que componen una fila de `/fe/incidencias` (mismo `firma_hash` en la ventana). Permite abrir el motivo agregado y ver qué comprobantes corregir.

```json
{
  "firma_hash": "906BD4D14FCD6619A7DE2C4D8AA2999409A970CF15E4A3030587BC89014C326C",
  "items": [
    {
      "comprobante": "B970-00026239",
      "tipo": "03",
      "codigo": "2017",
      "dia": "2026-12-14",
      "importe": 153.50
    }
  ],
  "truncado": false
}
```

- `firma_hash` obligatorio: 64 caracteres hexadecimales (se valida con whitelist; hash mal formado → 400, ausente → 422).
- `limit`: 1–200 (default 100); `truncado` avisa si hay más comprobantes que el límite.
- Solo devuelve `comprobante`, `tipo`, `codigo`, `dia` e `importe`: cero PII y nunca `Respuesta` cruda.
- Origen: `obs.fe_incidencia_doc` (mismo predicado de incidencia y `FE_Carga.Activa = 1`).

---

### 7. `GET /api/observabilidad/fe/diagnostico`

Diagnóstico operativo del generador (causa raíz de errores + bloqueos activos/zombis + salud de reenvíos K05).

```json
{
  "errores_generador": [
    {
      "error_numero": 50000,
      "error_procedimiento": "SPPUFE_UBL21",
      "etapa": "GENERACION_FE",
      "sucursal": 105,
      "casos": 12,
      "ultimo": "2026-12-05T12:03:31-05:00"
    }
  ],
  "bloqueos": {
    "recientes": [],
    "zombis_historicos": [
      {
        "log_id": 60371,
        "id_venta": 7541909,
        "documento": "110-00063776",
        "sucursal": 110,
        "etapa": "ESPERANDO_HASH",
        "fecha_inicio": "2026-11-29T17:36:46-05:00",
        "min_en_proceso": 21260
      }
    ]
  },
  "reenvios": {
    "total": 48,
    "ok": 47,
    "revision_manual": 1,
    "pct_revision": 2.08,
    "seg_prom": 4
  }
}
```

- `documento` e `id_venta` permiten abrir el caso exacto en `#/intelisis-ufe?documento=110-00063776` (cero PII).
- Conecta K05 (`obs.fe_reenvio_dia`) directamente a P2 FE / Carvajal.

---

### 8. `GET /api/observabilidad/sunat/uso`

Uso HTTP del validador SUNAT agrupado por ruta/método/código (en hora `America/Lima`) + señal de decisión de backoff.

```json
{
  "total": 6606,
  "pct_sondeo": 98.27,
  "pct_429": 9.76,
  "razon_sondeo_validacion": 57.5,
  "recomendacion": "Aumentar intervalo de sondeo de estado.php: 98,3% del tráfico son sondeos y la tasa 429 supera el 5%.",
  "items": [
    { "ruta": "/api/v1/trabajos/estado.php", "metodo": "GET", "codigo": 200,
      "llamadas": 5847, "pct": 88.51, "ms_prom": 12 },
    { "ruta": "/api/v1/trabajos/estado.php", "metodo": "GET", "codigo": 429,
      "llamadas": 645, "pct": 9.76, "ms_prom": 9 },
    { "ruta": "/api/v1/comprobantes/validar.php", "metodo": "POST", "codigo": 202,
      "llamadas": 113, "pct": 1.71, "ms_prom": 62 }
  ]
}
```

`recomendacion` es una regla determinista pura de dominio (`null` cuando `pct_429 <= 5`).

---

### 9. `GET /api/observabilidad/sunat/trabajos?limit=20`

Trabajos SUNAT por estado + **causa raíz por `ErrorTipo`** (`obs.sunat_error_dia`) + **últimos trabajos con error** para trazabilidad inmediata.

```json
{
  "resumen_estados": [
    { "estado": "COMPLETADO", "trabajos": 97, "documentos": 4378,
      "errores": 0, "pct_error": 0.00, "ultimo": "2026-12-14T10:09:43-05:00" },
    { "estado": "COMPLETADO_ERROR", "trabajos": 13, "documentos": 637,
      "errores": 22, "pct_error": 3.45, "ultimo": "2026-12-14T09:14:23-05:00" }
  ],
  "errores_por_tipo": [
    { "error_tipo": "RESPUESTA_INCOMPLETA", "casos": 20, "pct": 90.91 },
    { "error_tipo": "ERROR_TECNICO", "casos": 2, "pct": 9.09 }
  ],
  "trabajos_recientes_error": [
    {
      "trabajo_id": 681,
      "correlation_id": "sc-9a3f21...",
      "aplicacion_origen": "syner-check",
      "total": 50,
      "errores": 4,
      "duracion_s": 38,
      "solicitado": "2026-12-14T09:14:23-05:00"
    }
  ]
}
```

---

### 10. `GET /api/observabilidad/pos/backlog`

Snapshot vigente ordenado por antigüedad + **serie diaria de tendencia** (responde si la deuda está bajando o creciendo).

```json
{
  "actual": [
    { "tipo": "U", "pendientes": 4326, "mas_antiguo": "2026-06-11T12:47:46-05:00", "dias_max": 186 },
    { "tipo": "I", "pendientes": 107,  "mas_antiguo": "2026-07-10T14:32:54-05:00", "dias_max": 157 }
  ],
  "tendencia_diaria": [
    { "dia": "2026-12-08", "pendientes": 4410 },
    { "dia": "2026-12-14", "pendientes": 4433 }
  ],
  "delta_periodo": 23,
  "no_enviados_docs": 2,
  "no_enviados_importe": 3578.40
}
```

#### 10.1 `GET /api/observabilidad/pos/backlog/detalle?tipo=U&limit=100`

Detalle del snapshot actual de la cola `EventoD` pendiente (`Estatus='P'`) para un tipo (`U` = actualización, `I` = inserción). Lee `obs.pos_evento_pendiente` (mart, sin linked server en el request). `tipo` inválido → 400; `limit` 1–200 (default 100).

```json
{
  "tipo": "U",
  "total": 4347,
  "truncado": true,
  "por_parametro": [
    { "parametro": "Categoria", "eventos": 434, "articulos": 420, "primero": "2026-06-11T12:47:46-05:00", "ultimo": "2026-12-14T09:47:27-05:00" }
  ],
  "items": [
    { "id": 557403, "sec": 557403, "tipo": "U", "fecha": "2026-06-11T12:47:46-05:00", "llave": "LG083001", "parametro": "Codigo_SKU", "valor": "LG083001" }
  ]
}
```

- `por_parametro`: explica qué campos/atributos están pendientes y cuántos artículos distintos afectan.
- `items`: primeros eventos (más antiguos primero) con artículo, campo y valor pendiente.

---

### 11. `GET /api/observabilidad/pos/envios`

No enviados a Intelisis: comprobantes de `MovSynerPos` que no existen en `PUnidas.dbo.Venta` (misma llave `ReceiptNumber` + fecha que la pestaña SynerPos), desglosados por **sucursal real** (derivada del prefijo del `SerieNumero` vía `Sucursal.MapaUbicacion`) y por **día** (serie operativa). El importe se cuenta una vez por documento (`MAX(CrossTotal)`), no por línea.

```json
{
  "total_lineas": 5,
  "total_documentos": 2,
  "total_importe": 3578.40,
  "por_sucursal": [
    { "sucursal": "104", "no_enviados": 5, "documentos": 2, "importe": 3578.40, "pct_docs": 100.00 }
  ],
  "serie_diaria": [
    { "dia": "2026-12-21", "sucursal": "104", "no_enviados": 5, "documentos": 2, "importe": 3578.40 }
  ]
}
```

#### 11.1 `GET /api/observabilidad/pos/envios/{sucursal}/detalle?desde=&hasta=&limit=100`

Detalle de comprobantes pendientes de una sucursal. Se lee del mart `obs.pos_envio_doc` (el request web nunca consulta el linked server) y se agrupa por día/sucursal/`SerieNumero`. `sucursal` es la sucursal real (prefijo del `SerieNumero`), no el `'104'` fijo que trae `MovSynerPos.Sucursal`.

```json
{
  "sucursal": "104",
  "datos": [
    { "dia": "2026-12-23", "sucursal": "104", "serie_numero": "B004-00000572", "importe": 411.75 }
  ],
  "truncado": false,
  "avisos": []
}
```

- `limit`: 1–200 (default 100); `truncado` indica si existen más comprobantes que el límite.

---

### 12. `GET /api/observabilidad/pos/firmas?limit=10`

Top firmas normalizadas de `SynerLogPU` con tasa diaria y etiqueta explícita de ruido estructural conocido. La UI excluye del listado las firmas con `ruido_conocido = true` y muestra solo un pie con el conteo excluido.

```json
{
  "total_eventos": 547120,
  "items": [
    {
      "firma_hash": "A...",
      "firma": "No valid instance could be evaluated",
      "tipo": "GraphQL",
      "eventos": 427423,
      "pct": 78.12,
      "ruido_conocido": true,
      "primera": "2026-12-07T00:01:12-05:00",
      "ultima": "2026-12-14T04:10:00-05:00"
    }
  ],
  "truncado": false
}
```

#### 12.1 `GET /api/observabilidad/pos/firmas/{firma_hash}/detalle?desde=&hasta=`

Detalle accionable de una firma POS no ruidosa: serie diaria (`obs.pos_firma`) y artículos más afectados (`obs.pos_firma_articulo`, top 5 por firma/día y luego top 10 agregado en la ventana). `firma_hash` obligatorio: 64 caracteres hexadecimales (hash inválido → 400).

```json
{
  "firma_hash": "B...",
  "firma": "A product with '##' already exists",
  "tipo": "QR",
  "eventos": 106,
  "dias_activos": 2,
  "promedio_diario": 53.0,
  "primera": "2026-12-13T10:00:00-05:00",
  "ultima": "2026-12-14T18:00:00-05:00",
  "por_dia": [
    { "dia": "2026-12-13", "eventos": 53, "primera": "2026-12-13T10:00:00-05:00", "ultima": "2026-12-13T18:00:00-05:00" }
  ],
  "articulos": [
    { "pu_articulo": "ART-001", "eventos": 60, "primera": "2026-12-13T10:00:00-05:00", "ultima": "2026-12-14T11:00:00-05:00" }
  ]
}
```

---

### 13. `GET /api/observabilidad/alertas?estado=abierta&limit=50`

Bandeja activa e **historial de episodios** con runbook embebido y MTTR.

```json
{
  "resumen_mttr": { "episodios_resueltos": 14, "mttr_prom_min": 27 },
  "items": [
    {
      "id": 41,
      "clave": "pos_backlog",
      "proceso": "POS",
      "severidad": "media",
      "valor_actual": "4.433 pend. · 186 días",
      "umbral": "> 200 pendientes o > 7 días",
      "mensaje": "POS: 4.433 eventos pendientes en EventoD; el más antiguo tiene 186 días.",
      "accion_sugerida": "Verificar tendencia diaria del backlog y proceso sincronizador de EventoD.",
      "ruta_ui": "#/observabilidad/pos",
      "primera": "2026-12-14T11:30:00-05:00",
      "ultima": "2026-12-14T11:35:00-05:00",
      "resuelta_en": null,
      "mttr_min": null,
      "veces": 2,
      "estado": "abierta"
    }
  ]
}
```

`estado ∈ {"abierta", "resuelta", "todas"}` (whitelist). `silenciada` entra en fase 1.1.

---

## P1 · Fase 1.1

### 14. `GET /api/observabilidad/libros?desde=&hasta=`

PLE por tipo/estado en la ventana + cargas SIRE no exitosas ordenadas por antigüedad.

```json
{
  "ple": [
    { "tipo": "VENTAS", "estado": "OK", "ejecuciones": 250, "seg_prom": 12, "ultimo": "2026-12-14T06:00:00-05:00" }
  ],
  "sire": [
    {
      "id_carga": 77, "tipo": "RVIE", "periodo": "202507", "estado": "Procesando",
      "procesados": 100, "con_errores": 2, "fecha_carga": "2026-12-01T08:00:00-05:00",
      "mensaje": "En proceso", "dias_estancada": 13, "estancada": true
    }
  ]
}
```

### 15. `GET /api/observabilidad/almacen?desde=&hasta=`

Lotes del último snapshot por estado y calidad de fechas + intentos de login por día (`pico` lo decide el servidor con el umbral de 15 fallos/día).

```json
{
  "lotes": [
    { "estado": "REGISTRADO", "lotes": 120, "venc_pre2000": 3, "venc_lejanos": 1, "venc_nulos": 2 }
  ],
  "lotes_dia": "2026-12-14",
  "logins": [
    { "dia": "2026-12-14", "intentos": 80, "fallos": 20, "pico": true }
  ],
  "nota": "La tabla de lotes no registra fecha de creación; la antigüedad exacta de un lote no está disponible."
}
```

---

## Errores

| HTTP | Cuándo | `detail` |
|---|---|---|
| 400 | Fecha con forma válida pero inválida, `hasta < desde`, rango > 93 días, `estado`/`orden` fuera de whitelist | Mensaje accionable |
| 422 | Validación de forma en FastAPI (`limit` fuera de 1–200, fecha con longitud ≠ 10) | Detalle de FastAPI |
| 401 | Sin sesión | `Autenticación requerida` |
| 503 | `OBS_ENABLED=false` o mart inaccesible (`UpstreamError`) | `Observabilidad no configurada.` / `Mart no disponible.` |

**Ventana por defecto:** `desde` = hoy − 6, `hasta` = hoy → **7 días calendario inclusivos** (coincide con la comparativa "vs 7d anteriores").

**Regla de degradación:** el 503 por frescura **no existe**. Un dato atrasado se entrega siempre con `avisos`, `estado: "atrasado"` y `motivo` (`origen_sin_actividad` vs `etl_error`).

---

## Autorización y PII

- MVP: cualquier usuario autenticado del dominio corporativo (`ALLOWED_EMAIL_DOMAIN`).
- Fase 1.1: roles `obs.view` (agregados) y `obs.detail` (drill-down).
- **Cero PII:** jamás se devuelven `DniPU`, `NombrePU`, `email`, `NombreCliente` ni `Respuesta` cruda.
- El drill-down por documento navega a `Intelisis UFE`, que ya aplica su propio control de sesión y auditoría.

---

## Caché y rendimiento

| Capa | Política |
|---|---|
| Navegador | `Cache-Control: no-store` (política global de `/api/` en `app/http_cache.py`) |
| Servidor | Reutiliza `TTLCache` (`src/application/pos_logs_cache.py`: LRU + TTL 60 s + single-flight) con clave `(ruta, params, etl_version)` |
| Mart | Consultas solo sobre vistas/tablas indexadas de `obs`; sin `SELECT *`; `TOP` acotado |
| SLA | p95 < 2 s con 400 días de datos |

---

## Mapa endpoint → caso de uso → objeto del mart

| Endpoint | Caso de uso | Objeto del mart |
|---|---|---|
| `/resumen` | `obtener_resumen` | `obs.vw_resumen` + `obs.fe_ejecucion_dia` / `obs.sunat_uso_dia` / `obs.pos_evento_backlog` (deltas) |
| `/frescura` | `obtener_frescura` | `obs.vw_frescura` |
| `/fe/serie` | `serie_fe` | `obs.fe_ejecucion_dia` + `obs.fe_latencia_dia` |
| `/fe/embudo` | `embudo_fe` | `obs.fe_portal_dia` |
| `/fe/incidencias` | `incidencias_fe` | `obs.fe_incidencia` |
| `/fe/incidencias/documentos` | `documentos_incidencia_fe` | `obs.fe_incidencia_doc` |
| `/fe/diagnostico` | `diagnostico_fe` | `obs.fe_error_dia` + `obs.fe_bloqueo_activo` + `obs.fe_reenvio_dia` |
| `/sunat/uso` | `uso_sunat` | `obs.sunat_uso_dia` |
| `/sunat/trabajos` | `trabajos_sunat` | `obs.sunat_trabajo` + `obs.sunat_error_dia` |
| `/pos/backlog` | `backlog_pos` | `obs.pos_evento_backlog` + `obs.pos_envio_dia` |
| `/pos/backlog/detalle` | `detalle_backlog_pos` | `obs.pos_evento_pendiente` |
| `/pos/envios` | `envios_pos` | `obs.pos_envio_dia` |
| `/pos/envios/{sucursal}/detalle` | `envios_pos_detalle` | `obs.pos_envio_doc` |
| `/pos/firmas` | `firmas_pos` | `obs.pos_firma` |
| `/pos/firmas/{firma_hash}/detalle` | `detalle_firma_pos` | `obs.pos_firma` + `obs.pos_firma_articulo` |
| `/alertas` | `listar_alertas` | `obs.vw_alertas_abiertas` / `obs.vw_alertas_historial` |

Un solo puerto (`MetricReader`) expone estos métodos; un solo adaptador (`ObservabilidadSqlAdapter`) implementa el SQL parametrizado.
