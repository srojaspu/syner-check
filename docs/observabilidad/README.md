# Observabilidad de procesos — diseño del MVP

Torre de control read-only para los procesos de **PUnidas** (FE, SUNAT, libros electrónicos/SIRE), **PU_SynerPOS** (integración POS) y **Rmand2** (almacén), integrada dentro de `syner-check-web`.

> **Decisión:** extender `syner-check-web` con un módulo `observabilidad` y un mart analítico propio (`PU_Observabilidad.obs`). No se crea una aplicación nueva, no se consulta producción en el request del usuario y no se habilita IA en el MVP.

---

## Pilares del módulo

1. **Diagnóstico accionable:** cada métrica y alerta apunta a una causa raíz concreta (código de error, `ErrorTipo`, sucursal afectada, documento atascado) y trae su primer paso de acción embebido.
2. **Trazabilidad extremo a extremo:** conexión directa desde la Torre → subpantalla del proceso → documento/terminal en `Intelisis UFE` o `Terminales`, más historial de episodios de alerta con MTTR y `request_id` en logs.
3. **Soporte a decisiones:** cada indicador se muestra con contexto (delta vs período anterior, tendencia diaria e impacto económico en S/ en riesgo), no como cifras aisladas.
4. **Integración profesional en `syner-check-web`:** reutiliza OAuth Google, arquitectura hexagonal, `TTLCache`, `TooltipHint`, `logging_setup` (JSON + `request_id`) y tokens visuales del design system existente.

---

## Camino rápido (para el revisor)

1. Leer **Decisiones (ADR resumido)** y **Alcance** (abajo).
2. Revisar el catálogo de KPIs en [`kpis.md`](kpis.md) — definición, fuente, SQL validado contra producción y hallazgos reales.
3. Revisar las pantallas y flujos de diagnóstico en [`pantallas.md`](pantallas.md).
4. Revisar el contrato HTTP en [`api.md`](api.md) y el DDL/ETL en [`mart.sql`](mart.sql).
5. Validar reglas, umbrales y runbooks en [`alertas.md`](alertas.md).
6. Revisar la forma de las capas en [`esqueleto.md`](esqueleto.md).
7. Aprobar las **Decisiones abiertas con TI/DBA** antes de iniciar la fase 1.

**Criterio de éxito del MVP:** 4 vistas operativas P0 + vista de historial de alertas, 10 KPIs + 3 señales transversales (frescura, salud ETL y worker FE), 12 endpoints P0, 9 alertas con runbook embebido, frescura ≤ 5 min, p95 de pantalla < 2 s y cero escrituras a las bases de origen.

---

## Decisiones (ADR resumido)

| # | Decisión | Evidencia |
|---|---|---|
| D1 | **Extender `syner-check-web`**, no crear app nueva | Ya tiene OAuth Google, arquitectura hexagonal, `run_blocking`, `TTLCache`, rate limit, Docker, `Intelisis UFE` y `Terminales` |
| D2 | **Mart en base nueva `PU_Observabilidad` (compat 140)** | `PERCENTILE_CONT`, `TRY_CONVERT` y `AT TIME ZONE` fallan contra PUnidas (compat < 110); el mart necesita percentiles, JSON y zonas horarias |
| D3 | **La app solo lee el mart**; nunca las bases de origen | Un `GROUP BY` de 7 días sobre `SynerLogPU` tardó **7,6 s** vía linked server |
| D4 | **ETL fuera del request** (SQL Agent cada 5 min) | Evita degradar producción y desacopla la web del esquema operativo |
| D5 | **Sin IA en el MVP**; primero capa semántica y datos limpios | Los logs tienen ruido estructural (547k mensajes GraphQL repetidos) y decisiones deterministas ya cubren el 90% del triage |
| D6 | **PII enmascarada por defecto** | `SPPUFE_EjecucionLog` guarda `DniPU`/`NombrePU`; `MovSynerPos` guarda `email` y `NombreCliente`; jamás entran al mart ni a alertas |
| D7 | **Reutilizar el vocabulario de `intelisis_ufe`** | Ya existe la clasificación por documento; Observabilidad agrega flota, tendencia y causa raíz sin duplicar detalle |
| D8 | **Sin SQL dinámico con input del usuario** | Solo filtros whitelisteados y parámetros `?`; el router valida y delega |
| D9 | **Solo cargas activas en `FE_Portal` (`FE_Carga.Activa = 1`)** | Verificado en BD: `FE_Portal` tiene 200.769 filas totales pero solo **55.952 comprobantes únicos** (= 100% de filas con `Activa = 1`). Sin este filtro, el embudo y las incidencias se inflan 3,6× con casos históricos ya resueltos |
| D10 | **Zona horaria única `America/Lima` en el mart** | Verificado en BD: `SunatApiUsoHttp.FechaSolicitudUtc` está en UTC (+5 h frente a `SYSDATETIME()`). Compararla directo contra `SYSDATETIME()` generaba lag negativo (−208 min) y ocultaba caídas reales; toda métrica/alerta UTC se evalúa con `SYSUTCDATETIME()` o se convierte con `AT TIME ZONE` |
| D11 | **Handoff real con subrutas y deep-links** | Se extiende `useHashRoute.ts` para admitir `#/observabilidad/<vista>` y query params (`#/intelisis-ufe?documento=...`, `#/terminales?desde=...`), permitiendo pasar de una alerta al caso exacto en un clic |
| D12 | **Reutilizar piezas del repo** | Caché con `TTLCache` (`pos_logs_cache.py`), tooltips con `TooltipHint` (cero `title` nativos), gráficos SVG/Tailwind livianos sin librerías nuevas y logs JSON con `request_id_var` (`app/logging_setup.py`) |

### Decisiones abiertas (bloquean la fase 1)

- [ ] DBA: crear `PU_Observabilidad` a compatibilidad 140 en `172.0.1.156`.
- [ ] DBA (acceso web — **0 logins nuevos**): mapear el login existente de `syner-check-web` en `172.0.1.156` (`INTELISIS_USER`, p. ej. `syner_fe`) dentro de `PU_Observabilidad` con `GRANT SELECT ON SCHEMA::obs` y `DENY EXECUTE` (`OBS_USER`/`OBS_PASSWORD` quedan opcionales con fallback a `INTELISIS_*`).
- [ ] DBA (acceso ETL — **`pu_reader` NO se toca**, queda 100% read-only para el MCP): ejecutar `obs.sp_refresh_all` con el dueño del job de SQL Agent (0 logins nuevos si ya tiene mapeo al linked server `172.0.2.162`), o bien crear **1 solo login dedicado** `obs_etl` (`SELECT` en `PUnidas`, `Rmand2` y linked server `172.0.2.162`; escritura/EXECUTE solo en `PU_Observabilidad.obs`).
- [ ] DBA: confirmar SQL Agent disponible (si no, Windows Task Scheduler + `sqlcmd` con `obs_etl`).
- [ ] TI: retención acordada (propuesta: 400 días agregados, 90 días logs de ETL).
- [ ] TI: canal de alertas (correo vs Teams) y lista de destinatarios por severidad.

---

## Alcance

### Dentro del MVP (P0)

| Vista | Ruta | Pregunta que responde |
|---|---|---|
| **Torre de control** | `#/observabilidad` | ¿Qué está fallando ahora, qué tan grave es (en casos y S/) y dónde actúo? |
| **FE / Carvajal** | `#/observabilidad/fe` | ¿Cómo rinde el generador, qué comprobantes están atascados y qué incidencias activas concentran el riesgo? |
| **SUNAT** | `#/observabilidad/sunat` | ¿Estamos saturando el validador con sondeos y qué tipo de error causa los trabajos fallidos? |
| **POS / Integración** | `#/observabilidad/pos` | ¿El backlog está bajando o creciendo, y qué sucursal concentra lo no enviado? |
| **Historial de alertas** | `#/observabilidad/alertas` | ¿Qué incidentes ocurrieron, con qué frecuencia se repiten y cuál es nuestro MTTR? |

### Fase 1.1 (P1)

- **Libros / SIRE (`#/observabilidad/libros`)**: cargas por período, PLE por tipo, cargas estancadas.
- **Almacén (`#/observabilidad/almacen`)**: lotes por estado, calidad de fechas, logins fallidos.
- **Silenciar alertas por mantenimiento** (`silenciada_hasta` con motivo y usuario) y **webhook de Teams** agrupado.
- **Roles diferenciados** (`obs.view` agregados vs `obs.detail` drill-down).

### Fuera de alcance (explícito)

- Escritura, reintentos o corrección de datos desde el tablero (eso ocurre en `Intelisis UFE`, `SynerPos` o ERP).
- Reemplazar `Intelisis UFE` (diagnóstico por documento) o `Terminales` (logs POS vía GraphQL).
- Copiloto NL→SQL, triage con LLM y detección de anomalías ML (fase 2).
- Monitoreo de infraestructura SQL Server (CPU, waits, blocking) sin service account con `VIEW SERVER STATE`.

---

## Arquitectura

```text
Navegador
   │  HTTPS + OAuth Google (ya existe)
   ▼
FastAPI (syner-check-web)
   │  router → wiring (TTLCache + ODD logs) → caso de uso → puerto
   ▼
Mart  PU_Observabilidad.obs   (SELECT read-only, compat 140)
   ▲
   │  ETL incremental cada 5 min (SQL Agent → obs.sp_refresh_all)
   │
   ├── PUnidas      (mismo servidor, 3-part names; FE_Portal filtrado por FE_Carga.Activa = 1)
   ├── Rmand2       (mismo servidor, 3-part names)
   └── PU_SynerPOS  (linked server 172.0.2.162, 4-part names, aislado con TRY/CATCH por fuente)
```

**Por qué un mart y no consultas directas:** el tablero necesita agregados por día, comparativas contra período anterior, impacto económico y percentiles; hacerlo en caliente sobre el linked server mezcla latencia de red con carga transaccional y rompe el SLA de 2 s. El mart además aísla fallos (si el linked server cae, FE y SUNAT siguen actualizándose normalmente) y permite retención histórica sin tocar producción.

### Mapa de archivos (backend)

```text
src/domain/observabilidad.py             # reglas puras: severidad, frescura, deltas, porcentajes, whitelists
src/application/observabilidad.py        # casos de uso (resumen, frescura, FE, SUNAT, POS, alertas)
src/application/observabilidad_ports.py  # Protocol: MetricReader
src/infrastructure/observabilidad_sql.py # adaptador del mart (única capa con SQL; parametrizado)
src/interfaces/observabilidad_wiring.py  # wiring HTTP, TTLCache por etl_version, logs ODD, traducción de errores
app/routers/observabilidad.py            # router delgado: auth + validación + run_blocking
```

### Mapa de archivos (frontend)

```text
frontend/src/hooks/useHashRoute.ts                 # subrutas #/observabilidad/* y query params
frontend/src/api/observabilidad.ts                 # cliente tipado, sin lógica de negocio
frontend/src/hooks/useObservabilidadRecurso.ts     # fetch, auto-refresh con visibilitychange, abort y stale state
frontend/src/pages/ObservabilidadPage.tsx          # shell con subnavegación interna y filtros compartidos
frontend/src/components/observabilidad/*.tsx       # BandaFrescura, TarjetaKpi, SerieBarras, VistaFe/Sunat/Pos/Alertas/Libros/Almacen…
```

En `PrimaryNav` se agrega **una sola entrada** (`Observabilidad` → `#/observabilidad`) cargada con `lazy()`, manteniendo la barra superior limpia; las subvistas se navegan con una barra secundaria interna sincronizada con el hash.

### Fronteras (regla dura)

- **Dominio**: sin I/O, sin SQL, sin FastAPI. Recibe datos tipados y decide severidad, frescura, deltas y clasificaciones.
- **Aplicación**: orquesta el puerto `MetricReader`; no conoce `pyodbc` ni HTTP.
- **Infraestructura**: todo el SQL vive aquí; nunca concatena input del usuario; usa parámetros `?` y listas blancas.
- **Interfaces/HTTP**: maneja caché (`TTLCache`), logs estructurados ODD y traduce excepciones a HTTP; no calcula KPIs.
- **Frontend**: no recalcula umbrales, deltas ni porcentajes; solo formatea (`es-PE`) y pinta estados recibidos del servidor.

---

## Contrato de datos del mart

El detalle de tablas, índices, vistas y ETL está en [`mart.sql`](mart.sql). Resumen:

| Tabla / Vista | Grano | Origen |
|---|---|---|
| `obs.fe_ejecucion_dia` | día + estado + etapa (con `ms_suma` y `con_duracion` para promedio ponderado real) | `SPPUFE_EjecucionLog` |
| `obs.fe_latencia_dia` | día (`Estado='OK'`, `DuracionMs IS NOT NULL`: p50, p95, prom, max) | `SPPUFE_EjecucionLog` |
| `obs.fe_error_dia` | día + `error_numero` + `error_procedimiento` + etapa + sucursal | `SPPUFE_EjecucionLog` |
| `obs.fe_bloqueo_activo` | snapshot de ejecuciones en `PROCESANDO` (recientes ≤ 24 h vs zombis > 24 h, sin PII) | `SPPUFE_EjecucionLog` |
| `obs.fe_worker_estado` | snapshot único (estado, latido, `diario_activo`, configuración) | `FE_Worker` + `FE_Automatizacion` |
| `obs.fe_portal_dia` | día + estado + procesamiento (solo `FE_Carga.Activa = 1`) | `FE_Portal` + `FE_Carga` |
| `obs.fe_incidencia` | día + firma normalizada (incluye `casos` e `importe` en riesgo; solo `Activa = 1`) | `FE_Portal` + `FE_Carga` |
| `obs.fe_incidencia_doc` | día + `firma_hash` + tipo + comprobante (`codigo`, `importe`, `estado`, `procesamiento`; solo `Activa = 1`) | `FE_Portal` + `FE_Carga` |
| `obs.fe_reenvio_dia` | día + estado (`FINALIZADO_OK`, `REVISADO_MANUAL`, etc.) | `FE_Reenvio` |
| `obs.sunat_uso_dia` | día Lima + ruta + método + código HTTP | `SunatApiUsoHttp` (UTC → Lima) |
| `obs.sunat_trabajo` | trabajo (`trabajo_id`, `correlation_id`, `aplicacion_origen`, conteos, tiempos) | `SunatApiTrabajo` |
| `obs.sunat_error_dia` | día + `error_tipo` (causa raíz de documentos fallidos) | `SunatApiTrabajoDetalle` |
| `obs.libro_ple` | ejecución (P1) | `LogGeneracionPLE` |
| `obs.sire_carga` | carga (P1) | `SIRE_ControlCargas` |
| `obs.pos_evento_backlog` | snapshot diario por tipo (`U`/`I`) — permite medir tendencia del backlog | `PU_SynerPOS.EventoD` |
| `obs.pos_evento_pendiente` | snapshot actual de eventos `EventoD` pendientes (`Estatus='P'`: `llave`, `parametro`, `valor`, fecha) — detalle accionable de la cola | `PU_SynerPOS.EventoD` |
| `obs.pos_envio_dia` | día + sucursal real (prefijo `SerieNumero` → `Sucursal.MapaUbicacion`): `no_enviados` líneas, `documentos` únicos, `importe` (total del documento una vez, `MAX(CrossTotal)`) — **flujo diario**, no snapshot; pendiente = ausente en `PUnidas.dbo.Venta` por `ReceiptNumber` + fecha | `PU_SynerPOS.MovSynerPos` + `PUnidas.dbo.Venta` |
| `obs.pos_envio_doc` | día + sucursal + `SerieNumero` (`importe` del documento, `MAX(CrossTotal)`) — detalle del drill-down sin consultar el linked server | `PU_SynerPOS.MovSynerPos` + `PUnidas.dbo.Venta` |
| `obs.pos_firma` | día + firma normalizada | `PU_SynerPOS.SynerLogPU` |
| `obs.pos_firma_articulo` | día + firma + `puArticulo` (top 5 por firma/día) — artículos afectados para corregir | `PU_SynerPOS.SynerLogPU` |
| `obs.almacen_lote_dia` | snapshot diario + estado + calidad de fechas (P1) | `Rmand2.entradaLote` |
| `obs.acceso_login_dia` | día (P1) | `Rmand2.LoginAttempt` |
| `obs.frescura` | fuente (incluye último dato, lag, umbral, estado + salud del último ETL) | todas + `obs.etl_ejecucion` |
| `obs.alerta_evento` | episodio (`primera`, `ultima`, `resuelta_en`, `veces`, `valor_actual`) | `obs.sp_evaluar_alertas` |
| `obs.regla_alerta` | regla + severidad + cooldown + `umbral_texto` + `accion_sugerida` + `ruta_ui` | configuración TI |

**Claves de correlación y trazabilidad:** `Documento` / `IDVenta` (FE Intelisis ↔ Portal ↔ `Intelisis UFE`), `TrabajoID` / `CorrelationID` (SUNAT), `Sucursal` / `SerieNumero` (POS ↔ `SynerPos` / `Terminales`), `EAN` (Almacén). No existe un trace ID único entre ERP, Carvajal y POS: el MVP enlaza por documento/sucursal/trabajo y lo declara explícitamente.

---

## Frescura esperada y salud del ETL

| Fuente | Cadencia real | Umbral de alerta | Zona horaria origen |
|---|---|---|---|
| `FE_Ejecucion` (`SPPUFE_EjecucionLog`) | continua | 15 min | `America/Lima` |
| `SUNAT_Http` (`SunatApiUsoHttp`) | continua | 15 min | **UTC** (convertida en ETL) |
| `FE_Worker` (`FE_Worker`) | latido cada minuto | 15 min | `America/Lima` |
| `POS_Eventos` (`EventoD`) | continua | 60 min | `America/Lima` |
| `Syner_LogPU` (`SynerLogPU`) | diaria (madrugada) | 26 h | `America/Lima` |
| `FE_Portal` (`FE_Portal` / `FE_Carga`) | por carga de XLSX (días hábiles) | 72 h | `America/Lima` |
| `PLE` (`LogGeneracionPLE`) | periódica (días hábiles) | 72 h | `America/Lima` |
| `Almacen` (`entradaLote`) | diaria | 24 h | `America/Lima` |
| `SIRE` (`SIRE_ControlCargas`) | mensual | 40 días | `America/Lima` |

Una fuente dentro de su cadencia **no** se pinta en rojo. Además, cada fuente expone el estado de su último ETL (`etl_estado`: `OK` / `ERROR` / `DEGRADADA`) para distinguir en 1 segundo **“origen sin actividad”** de **“falló el ETL / linked server caído”**.

---

## Observabilidad del propio módulo (ODD)

El módulo cumple el mismo estándar que el resto de `syner-check-web` (`app/logging_setup.py`):

- **Correlación:** cada respuesta HTTP devuelve `request_id` (tomado de `request_id_var`) y `etl_version` (último ID `OK` de `obs.etl_ejecucion`).
- **Logs estructurados JSON** en el logger `syner_check.observabilidad`: registra por consulta `endpoint`, `ventana`, `cache_hit`, `mart_ms`, `filas`, `avisos_count` y `etl_version` — **nunca** PII ni datos crudos de clientes.
- **Métricas de ETL:** `obs.etl_ejecucion` registra `inicio`, `fin`, `duracion_ms`, `filas`, `estado` (`OK`/`ERROR`/`DEGRADADA`) y `error` por cada proceso independiente, evitando que un fallo en el linked server tumbe la carga de `PUnidas`.

---

## Plan de implementación

| Semana | Entregable | Verificación |
|---|---|---|
| 1 | DDL del mart (`mart.sql`) + `sp_refresh_fe_ejecucion` + `sp_refresh_fe_portal` (con `Activa=1`) + reconciliación | conteos mart = origen ±0,5%; cero duplicados en `FE_Portal` |
| 2 | ETL de SUNAT (UTC→Lima + `ErrorTipo`), POS (backlog + envíos por sucursal + firmas), `sp_refresh_frescura` y `sp_evaluar_alertas` | 9 alertas disparan sin falsos positivos (zombis filtrados, lag UTC exacto) |
| 3 | Backend completo: dominio, casos de uso, adaptador SQL, `TTLCache`, 12 endpoints P0 + pruebas por capa | 200/400/401/503, contratos golden JSON y logs ODD verificados |
| 4 | Frontend: extensión `useHashRoute.ts`, Torre + FE + SUNAT + POS + Historial de alertas, deep-links y verificación visual | p95 < 2 s, frescura ≤ 5 min, 320 px / teclado / `TooltipHint` verificados |

Detalle de pruebas en **Testing** y reglas en [`alertas.md`](alertas.md).

---

## Testing (TDD)

| Nivel | Archivo | Qué prueba |
|---|---|---|
| Dominio | `tests/test_observabilidad_domain.py` | severidad, frescura, deltas, promedio ponderado, porcentajes, whitelists (tabla de casos) |
| Aplicación | `tests/test_observabilidad_use_cases.py` | los 12 casos de uso con `FakeMetricReader`; ventanas, avisos y comparativas |
| Infraestructura | `tests/test_observabilidad_infra.py` | SQL parametrizado `?`, whitelist de orden/estado, mapeo de filas, `UpstreamError` |
| API | `tests/test_observabilidad_api.py` | 200/400/401/503, límites de rango (≤ 93 d), `Cache-Control: no-store`, `request_id` |
| Contrato | `tests/fixtures/observabilidad/*.json` | golden JSON por endpoint |
| Reconciliación | `sql/04_reconciliacion.sql` (job QA) | mart vs origen del día anterior (incluyendo `FE_Carga.Activa = 1` y conversión UTC) |
| Frontend | `frontend/src/components/observabilidad/*.test.tsx` | estados `ok`/`atrasado`/`sin_dato`, `null` → `—`, `TooltipHint`, sin recálculo en UI, deep-links |
| Rendimiento | `tests/test_observabilidad_perf.py` (`@pytest.mark.slow`) | p95 < 2 s con 400 días de mart |

Reglas: ningún test toca producción; los de integración usan `OBS_TEST_DSN` y se saltan si no existe.

---

## Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| Compatibilidad < 110 en PUnidas | Alto | Mart en 140; SQL remoto simple y percentiles/`AT TIME ZONE`/JSON locales en el mart |
| Doble conteo en `FE_Portal` por recargas XLSX | Alto | `JOIN FE_Carga c ON c.ID = p.CargaID WHERE c.Activa = 1` obligatorio + prueba de reconciliación |
| Desfase horario UTC en `SunatApiUsoHttp` | Alto | Conversión explícita UTC→Lima en ETL y `SYSUTCDATETIME()` en alertas/frescura |
| Falsos positivos por zombis `PROCESANDO` antiguos | Medio | Alerta acotada a últimas 24 h sin `OK` posterior; zombis > 24 h en panel de diagnóstico separado |
| Linked server SynerPOS lento o caído | Alto | `TRY/CATCH` aislado por proceso en `sp_refresh_all`; el ETL marca `etl_estado='ERROR'` y el resto sigue al día |
| Logs ruidosos (`SynerLogPU`) | Medio | Firma normalizada, agregado diario; el ruido estructural conocido se excluye del listado operativo y solo se reporta como conteo omitido |
| PII | Alto | Enmascarado/exclusión en el ETL, en la API y en el texto de alertas; prohibido exportar datos personales |
| Alcance elástico | Medio | P0 congelado (4 vistas + historial); Libros/Almacén/Teams/silencios a fase 1.1 |
| Dependencia de una persona | Medio | Documentación viva + tests + runbook embebido en cada alerta |

---

## Checklist de aprobación

- [ ] DBA aprueba base `PU_Observabilidad` (compat 140), permisos `SELECT` en `obs` para `INTELISIS_USER` (0 logins web nuevos), estrategia ETL (SQL Agent owner o `obs_etl`, manteniendo `pu_reader` 100% read-only para MCP) y linked server.
- [ ] TI aprueba los 10 KPIs, las 3 señales transversales y los 9 umbrales con sus runbooks.
- [ ] Legal/seguridad aprueba la política de cero PII en mart, API, alertas y exportaciones.
- [ ] Se confirma que el MVP es read-only y sin IA.
- [ ] Se acuerda la ventana de piloto y los destinatarios de alertas.

## Siguiente paso

Aprobadas las decisiones abiertas, implementar en orden vertical (slice funcional temprano):
`mart.sql` → `sp_refresh_fe_ejecucion` + `sp_refresh_fe_portal` → `GET /api/observabilidad/resumen` + `/frescura` → vista **Torre de control**.
