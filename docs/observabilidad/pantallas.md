# Pantallas y flujos de diagnóstico — MVP

Principio: **cada pantalla responde una pregunta operativa y conduce a una acción concreta**. Si un bloque no ayuda a diagnosticar, trazar o decidir, no entra.

---

## Integración con `syner-check-web`

- **Navegación primaria (`PrimaryNav`):** se agrega **una sola entrada** (`Observabilidad` → `#/observabilidad`) cargada con `lazy()` y mantenida montada tras la primera visita (igual que `IntelisisUfePage` y `TerminalesPage`), sin saturar la barra superior.
- **Subnavegación interna:** barra de pestañas dentro de `ObservabilidadPage` sincronizada con el hash:
  - `Torre` (`#/observabilidad`)
  - `FE / Carvajal` (`#/observabilidad/fe`)
  - `SUNAT` (`#/observabilidad/sunat`)
  - `POS` (`#/observabilidad/pos`)
  - `Historial` (`#/observabilidad/alertas`)
  - *(Fase 1.1: `Libros / SIRE` y `Almacén`)*
- **Extensión mínima de `useHashRoute.ts`:** pasar de `RUTAS[hash]` exacto a parseo de `(seccion, subruta, params)` para soportar `#/observabilidad/<vista>` y **deep-links reales** hacia las pantallas operativas existentes:
  - `#/intelisis-ufe?documento=<SerieNumero>` → abre `Intelisis UFE` en modo búsqueda por documento y ejecuta la consulta del caso atascado.
  - `#/terminales?desde=<YYYY-MM-DD>&hasta=<YYYY-MM-DD>` → abre `Terminales` ya filtrado en la ventana analizada.

---

## Inventario de vistas

| # | Vista | Ruta | Pregunta operativa | Endpoints |
|---|---|---|---|---|
| P1 | Torre de control | `#/observabilidad` | ¿Qué está roto ahora, cuánto impacta (S/) y dónde actúo? | `/resumen`, `/frescura`, `/alertas?estado=abierta` |
| P2 | FE / Carvajal | `#/observabilidad/fe` | ¿Cómo rinde el generador, qué está atascado y qué incidencia concentra el riesgo? | `/fe/serie`, `/fe/embudo`, `/fe/incidencias`, `/fe/incidencias/documentos`, `/fe/diagnostico` |
| P3 | SUNAT | `#/observabilidad/sunat` | ¿Saturamos con sondeos y qué `ErrorTipo` explica los fallos? | `/sunat/uso`, `/sunat/trabajos` |
| P4 | POS / Integración | `#/observabilidad/pos` | ¿El backlog baja o crece, y qué sucursal concentra lo no enviado? | `/pos/backlog`, `/pos/envios`, `/pos/firmas` |
| P5 | Historial de alertas | `#/observabilidad/alertas` | ¿Qué incidentes se repiten y cuál es nuestro MTTR? | `/alertas?estado=todas` |
| P6 | Libros / SIRE (1.1) | `#/observabilidad/libros` | ¿Se generó el período y hay cargas SIRE estancadas? | `/libros` |
| P7 | Almacén (1.1) | `#/observabilidad/almacen` | ¿Hay lotes sin cerrar, fechas imposibles o picos de login fallido? | `/almacen` |

---

## Reglas comunes a todas las vistas

| Regla | Implementación |
|---|---|
| Actualización de datos + salud ETL visible | `BandaFrescura` siempre en la parte superior; muestra texto (`actualizado` / `desactualizado` / `sin datos`) + `TooltipHint` con `etl_estado`, `etl_ultimo_ok` y `umbral_min` |
| Filtro de fechas | Un solo control compartido (`7d` / `30d` / `90d`); el servidor valida ≤ 93 días |
| Carga | Skeleton con altura fija por tarjeta (sin salto de layout ni spinner global) |
| Error parcial | Tarjeta con mensaje claro y botón **Reintentar**; el resto de la vista sigue operativa |
| Dato atrasado | Borde ámbar + `avisos` explícitos; **nunca** se oculta ni se reemplaza por error 503 |
| Sin dato | `—` explícito, nunca `0` |
| Tooltips | **Siempre `TooltipHint`** (`@/components/TooltipHint`), nunca `title` nativo del navegador |
| Gráficos | Componentes SVG/Tailwind livianos alineados a `PosTimeline` / `PosRankingBars` / `IntelisisUfeFlujo` (sin sumar librerías pesadas de charting en el MVP) |
| Exportación y reporte | Botón **Copiar resumen** (Markdown sin PII listo para Teams/correo) en Torre y **Exportar Excel** (`xlsx`, ya instalado en `frontend/package.json`) en tablas de incidencias, trabajos e historial |
| Auto-refresh | Cada 60 s cuando la pestaña está visible; pausado automáticamente al ocultarla (`visibilitychange`) + botón manual **Actualizar** con marca `Actualizado hace X min` |

### Accesibilidad

- El estado **nunca** depende solo del color: siempre icono/punto + texto (`al día`, `atrasado`, `crítico`, `en atención`).
- Contraste mínimo AA en badges y texto; toda ayuda contextual accesible por teclado vía `TooltipHint`.
- Tablas con `<caption>`, `scope="col"` y controles interactivos enfocables con `focus-visible:ring`.
- Gráficos acompañados de resumen textual accesible (`aria-label` o tabla `sr-only` con los valores).
- Sin animaciones gratuitas; respetar `prefers-reduced-motion`.

---

## Dirección visual

**Intención:** panel de instrumentos de operaciones (estilo sala de control), no dashboard decorativo. El usuario es TI en turno o Jefatura evaluando prioridades en menos de 10 segundos.

**Restricciones:** design system existente (`shadcn` + Tailwind v4, tipografía `Figtree`, radios `--radius-*`, iconos `@hugeicons/react`). El color semántico ya existe en el repo (`emerald` = ok, `amber` = advertencia, `destructive` = fallo, como en `IntelisisUfeFlujo` y `FlowBar`) y se reutiliza tal cual.

| Decisión | Por qué |
|---|---|
| Fondo `background`, tarjetas `card` con borde `border` de 1 px | El contenedor no compite con el estado; jerarquía limpia sin sombras decorativas |
| Cifra KPI `text-3xl font-semibold tabular-nums` | Dígitos alineados verticalmente para comparar métricas y deltas de un vistazo |
| Delta junto al KPI (`+4.2% vs 7d ant.` con flecha e intención semántica) | Un número sin referencia no permite decidir si la situación mejora o empeora |
| Etiqueta `text-xs uppercase tracking-wide text-muted-foreground` | Jerarquía por escala y peso, no por ruido cromático |
| Series temporales con tokens `chart-1` (volumen) y `chart-5` (errores) | Consistencia con el tema claro/oscuro existente |
| Estado en badge/indicador, nunca pintando el fondo completo de la tarjeta | 4 tarjetas con fondos saturados impiden leer los números |
| Formato `es-PE` consistente con `frontend/src/api/format.ts` | `toLocaleString("es-PE")` y `formatMoney(v, "PEN")` → `1,769` y `S/ 354,861.72` (mismo formato que `SynerPos` e `Intelisis UFE`) |

**Jerarquía visual fija en cada vista:**
1. **Confianza (`BandaFrescura`):** ¿los datos y el ETL están al día?
2. **Estado e impacto (Semáforo + KPIs con delta y S/):** ¿qué tan grave es y hacia dónde va?
3. **Diagnóstico y acción (Causa raíz + Alertas con runbook + Deep-link):** ¿por qué ocurre y dónde actúo?

---

## Responsive

| Breakpoint | Comportamiento |
|---|---|
| `≥ 1280px` | 4 tarjetas KPI en fila; gráfico y embudo/causa raíz lado a lado; tablas a ancho completo |
| `768–1279px` | 2×2 tarjetas KPI; bloques apilados; tablas con scroll horizontal contenido |
| `< 768px` | 1 tarjeta por fila; embudo como lista compacta; tablas de firmas como tarjetas con `importe` y `casos` a la derecha |

- Ancho mínimo soportado: **320 px**; cero scroll horizontal en página.
- `BandaFrescura` colapsa a un pill resumen (`9 fuentes · 1 atrasada`) desplegable en móvil.
- Filtro de rango pasa de segmented control a `<select>` en móvil.

---

## P1 · Torre de control (`#/observabilidad`)

```text
┌ Frescura: ● FE ok · ● SUNAT ok · ▲ POS atrasado (18h · ETL OK) · ● Worker ok ─── [Actualizar] [Copiar resumen] ┐
├ Estado global: ▲ ATENCIÓN REQUERIDA · 1 alerta alta · 1 media · S/ 1,427,319.57 en riesgo (FE + POS) ──────────┤
├ 4 tarjetas KPI (clic navega a su vista) ───────────────────────────────────────────────────────────────────────┤
│ FE hoy             │ SUNAT (7d)         │ POS                │ Libros & Worker                                 │
│ 164 ejec. (+4.2%)  │ 6,606 llam.        │ 4,433 pend. (+12)  │ Worker: EN_ESPERA (0 min)                       │
│ 0 err · 21 inc.    │ 9.76% 429 (+2.1pp) │ 186 días · Suc 104 │ Diario: apagado · 6 SIRE estanc.                │
│ S/ 354,861 riesgo  │ 13 trab. con error │ 730 docs · S/ 1.07M│ 20 PLE error                                    │
├ Alertas abiertas (2) ──────────────────────────────────────────────────────────────────────── [Ver historial →] ┤
│ ● ALTA  FE: 1 bloqueo en PROCESANDO > 30 min   Valor: 1 (42 min) · Umbral: > 30 min                           │
│         Acción: Verificar etapa y locks con DBA; no relanzar en caliente.                      [Investigar →]  │
│ ● MEDIA POS: 4,433 eventos pendientes; máx 186 días  Valor: 4,433 pend. · 186 d                               │
│         Acción: Verificar tendencia del backlog y sincronizador de EventoD.                    [Investigar →]  │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Composición:** `BandaFrescura`, `SemaforoGlobal`, 4× `TarjetaKpi`, `ListaAlertas`, botón `CopiarResumen`.

**Reglas:**
- La severidad de cada tarjeta viene precalculada del servidor (nunca comparando umbrales en React).
- Cada alerta muestra **valor actual vs umbral**, la **acción sugerida embebida** y `[Investigar →]` apuntando a `ruta_ui`.
- Si `alertas.abiertas === 0`, muestra estado vacío positivo (*"Sin alertas abiertas — todos los procesos dentro de umbral"*).
- **Copiar resumen** genera un bloque Markdown limpio con estado global, alertas abiertas y montos en riesgo (cero PII) para compartir en Teams/correo.

---

## P2 · FE / Carvajal (`#/observabilidad/fe`)

Organizada en **dos carriles claros** para no mezclar fallos del generador interno con incidencias del portal externo:

```text
┌ Rango: [7d] [30d] [90d]   Ordenar incidencias: [Monto S/ ▾] ────────────────────────── [Exportar Excel] ───────┐
├ 1. Generador Intelisis (SPPUFE_EjecucionLog + FE_Reenvio) ─────────────────────────────────────────────────────┤
│ Serie diaria: ejecuciones (+3.4%) · errores (0) · p50 1.7s · p95 5.1s (-6.1%)                                 │
│ Tarjeta Reenvíos (K05): 48 reenvíos · 97.9% OK · 2.1% revisión manual · prom 4 s                               │
│ Bloqueos activos (0 recientes · 7 zombis históricos > 24 h) [ver lista → abrir documento en Intelisis UFE]     │
│ Errores del generador: ErrorNumero · Procedimiento · Etapa · Sucursal · Casos · Último                         │
├ 2. Portal Carvajal — solo cargas activas (Activa = 1) ─────────────────────────────────────────────────────────┤
│ Embudo (5,204 docs · 99.94% aceptación · S/ 28,410.20 en riesgo)                                               │
│   Aceptado (Publicado)      96.48% ███████████████████████  5,021 · S/ 6,980,112.10                            │
│   Aceptado con obs.          3.46% ██                         180 · S/   116,368.20                            │
│   Incidencia                 0.06% ▏                            3 · S/    28,410.20                            │
│ Incidencias activas por firma (ordenadas por S/ en riesgo o Casos)                                             │
│   S/ 346,493.73 (97.6%) · 6 casos · El valor de venta por ítem difiere…           18/11→12/12  [Ver comprobantes] │
│   S/   2,914.76 ( 0.8%) · 4 casos · Tipo de documento de identidad no permitido…  19/11→05/12  [Ver comprobantes] │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

Al pulsar **[Ver comprobantes]** se abre un `Sheet` lateral con los documentos concretos que componen la incidencia en la ventana: `Comprobante`, `Tipo`, `Fecha`, `Monto S/`, `Código SUNAT` y enlace `[Ver en Intelisis UFE]` por comprobante (`#/intelisis-ufe?documento=<Comprobante>`). La fuente es `obs.fe_incidencia_doc` y nunca incluye `Respuesta` cruda ni PII.

**Reglas:**
- Las incidencias permiten alternar orden entre **Monto en riesgo (S/)** (default para decisiones) y **Casos** (whitelist servidor).
- Cada incidencia activa abre su detalle documental; si la carga activa se corrige o recarga, la fila y sus comprobantes desaparecen del mart al siguiente refresh (solo `FE_Carga.Activa = 1`).
- Panel de bloqueos separa claramente **Atascados recientes (≤ 24 h)** de **Zombis históricos (> 24 h)**, y cada fila tiene acción directa `[Abrir en Intelisis UFE]` (`#/intelisis-ufe?documento=<Documento>`).
- `OMITIDO_VALIDACION` se presenta atenuado y fuera de errores.
- Si `ms_p95` es `null` (plan B), muestra `—`.

---

## P3 · SUNAT (`#/observabilidad/sunat`)

```text
┌ Rango: [7d] [30d] [90d] ────────────────────────────────────────────────────────────── [Exportar Excel] ───────┐
├ Tarjeta de decisión de backoff ────────────────────────────────────────────────────────────────────────────────┤
│ Sondeos: 98.27% · Tasa 429: 9.76% · Razón sondeo/validación: 57.5×                                             │
│ Recomendación: Aumentar intervalo de sondeo de estado.php (tasa 429 > 5% con 98.3% de tráfico en sondeos).     │
├ Uso HTTP (America/Lima) ───────────────────────────────┬ Causas raíz de documentos fallidos (ErrorTipo) ───────┤
│ GET  /trabajos/estado.php   200  5,847  88.51%  12 ms  │ RESPUESTA_INCOMPLETA  ████████████  90.9%  (20 docs)  │
│ GET  /trabajos/estado.php   429    645   9.76%   9 ms  │ ERROR_TECNICO         ██             9.1%  ( 2 docs)  │
│ POST /comprobantes/validar  202    113   1.71%  62 ms  │                                                       │
├ Trabajos por estado + Últimos trabajos con error (trazabilidad) ───────────────────────────────────────────────┤
│ COMPLETADO: 97 (4,378 docs, 0 err)  ·  COMPLETADO_ERROR: 13 (637 docs, 22 err · 3.45%)                         │
│ Trabajo #681 · syner-check · 4/50 err · 38 s · 14/12 09:14 · CorrelationID: sc-9a3f21 [Copiar ID]              │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Reglas:**
- El `429` se resalta en ámbar (límite respetado, no caída), nunca como error crítico.
- `ErrorTipo` explica en 1 segundo si el fallo proviene de SUNAT (`RESPUESTA_INCOMPLETA`, `HTTP_SUNAT`) o del servicio local (`ERROR_TECNICO`).
- Cada trabajo fallido permite copiar `TrabajoID` / `CorrelationID` con un clic para auditoría o soporte.

---

## P4 · POS / Integración (`#/observabilidad/pos`)

```text
┌ Rango: [7d] [30d] [90d] ──────────────────────────────────────────────────── [Abrir Terminales en ventana →] ──┐
├ Backlog EventoD (ordenado por antigüedad) ─────────────┬ Tendencia diaria del backlog (¿baja o crece?) ────────┤
│ U  4,326 pend.  desde 11/06/2026  186 días  ● atención │  4,433 ▂▃▃▄▅▆▇  (+23 eventos en el período)           │
│ I    107 pend.  desde 10/07/2026  157 días  ● atención │                                                       │
├ No enviados a Intelisis por sucursal (730 comprobantes · 1,257 líneas · S/ 1,072,457.85) ──────────────────────┤
│ Sucursal 104   730 docs (100%)   1,257 líneas   S/ 1,072,457.85   [Serie diaria ▾]                             │
├ Firmas SynerLogPU (top operativo, excluye ruido conocido) ───────────────────────── [Ver en Terminales →] ───┤
│ 1.42% (87)  no available server  · Categoría: QR  · 14/12 00:01→04:10  [Ver detalle]                         │
└────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Reglas:**
- El backlog se ordena por **antigüedad máxima**, no por volumen.
- Cada tipo de la cola (**Actualización (U)** / **Inserción (I)**) tiene `[Ver detalle]`: abre un `Sheet` con los campos pendientes (`Parametro`, artículos afectados y más antiguo) y los eventos más antiguos (`Llave`/artículo, campo y valor pendiente) desde el mart `obs.pos_evento_pendiente`, para saber qué corregir o reenviar en SynerPOS/Intelisis.
- La **curva diaria de tendencia** responde inmediatamente si el trabajo de saneamiento está drenando la deuda o si el backlog sigue creciendo.
- La tabla de no enviados prioriza **sucursales con mayor impacto (comprobantes + S/)** antes del detalle diario. Al pulsar la sucursal (fila o botón accesible por teclado) se abre un `Sheet` con los comprobantes del mart `obs.pos_envio_doc` (fecha, `SerieNumero`, importe) con límite y aviso de truncado.
- En **Registros de eventos POS (SynerLogPU)** el ruido estructural conocido (`No valid instance could be evaluated`, etc.) se excluye del listado y solo se informa cuántos eventos se omitieron. Cada firma operativa tiene `[Ver detalle]`, que abre un `Sheet` con eventos totales, días con actividad, promedio diario, primera/última ocurrencia exacta, artículos más afectados (`puArticulo`) y evolución diaria.
- El enlace `[Abrir Terminales en ventana →]` pasa `desde` y `hasta` en la URL hacia `#/terminales` y avisa si se acota a 31 días.

---

## P5 · Historial de alertas (`#/observabilidad/alertas`)

- KPIs superiores de confiabilidad: **Alertas abiertas hoy**, **Episodios resueltos en el período**, **MTTR promedio (min)** y **Regla más recurrente**.
- Filtro por estado (`abierta` / `resuelta` / `todas`), severidad y proceso.
- Tabla con clave, proceso, severidad, `valor_actual`, `primera`, `resuelta_en`, `mttr_min`, `veces` y botón `[Exportar Excel]`.
- Da trazabilidad histórica para postmortems y reuniones semanales de TI.

---

## P6 · Libros / SIRE y P7 · Almacén (Fase 1.1)

- **P6 Libros / SIRE:** tabla de PLE por tipo/estado con duración y último inicio (filtrada por el período seleccionado) + tarjetas de cargas SIRE no exitosas ordenadas por antigüedad en días (incluye el histórico completo, sin filtro de período; así se ven las cargas atascadas antiguas). Sin botón de reintento.
- **P7 Almacén (`Rmand2`):** lotes por estado con desglose de calidad de fecha (`pre2000`, `lejanos`, `nulos`) + logins fallidos por día (resalta picos > 15/día). Nota visible declarando que `entradaLote` no tiene `created_at`.

---

## Verificación visual y funcional (antes de cerrar Fase 4)

1. Con datos reales: los KPIs de Torre, FE (`Activa=1`), SUNAT (Lima) y POS (Sucursal 104) coinciden 1 a 1 con los endpoints sin recálculos en UI.
2. Con `POS_Eventos` atrasado o ETL en `ERROR`: `BandaFrescura` muestra el texto y motivo en `TooltipHint`; la tarjeta POS conserva el dato sin ocultarlo.
3. Con el mart caído (503): cada bloque muestra su estado de error + **Reintentar**; la navegación al resto de `syner-check-web` sigue intacta.
4. Deep-links: clic en bloqueo FE abre `#/intelisis-ufe?documento=...`; clic en enlace POS abre `#/terminales?desde=...&hasta=...`.
5. 200% de zoom y 320 px de ancho: sin scroll horizontal de página ni texto truncado sin tooltip.
6. Navegación solo con teclado: foco visible en pestañas, tarjetas, filtros y tablas; contraste AA en tema claro y oscuro.
7. Captura comparada contra `IntelisisUfePage` y `TerminalesPage` para validar cohesión de tipografía, radios y espaciado.

---

## Mapa componente → datos → test

| Componente | Props clave | Test unitario |
|---|---|---|
| `BandaFrescura` | `fuentes[]` con `estado`, `etl_estado`, `motivo` | renderiza 3 estados con texto + `TooltipHint` (sin `title` nativo) |
| `SemaforoGlobal` | `estado_global`, `alertas`, `importe_riesgo` | muestra los 3 estados y total en `es-PE` |
| `TarjetaKpi` | `valor`, `delta?`, `subtexto`, `severidad`, `sinDato` | `null` → `—` (nunca `0`); clic dispara navegación |
| `Embudo` | `segmentos[]` con `pct` e `importe` del servidor | no recalcula porcentajes; respeta `total` |
| `TablaFirmas` | `items[]`, `orden`, `truncado` | muestra aviso de truncamiento; alterna `importe`/`casos` |
| `ListaAlertas` | `items[]`, `estado` | muestra `accion_sugerida`, `valor_actual` y vacío positivo |
| `FiltroRango` | `dias`, `onChange` | 7/30/90; cambia a `<select>` en móvil |

Todos los componentes son **presentacionales**: reciben métricas, deltas y severidades decididos en el servidor. La única lógica en frontend es formateo `es-PE` (`formatMoney` / `formatDate`), manejo de estado de carga/error y construcción de enlaces.
