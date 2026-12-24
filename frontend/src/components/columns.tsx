import type { ColumnDef, Row } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { TooltipHint } from "./TooltipHint";
import { formatDateTime, formatMoney } from "../api/format";
import { estadoFlujoIntelisis } from "../api/intelisisFlujo";
import type { FlowStageKey, TipoDocumento, Voucher } from "../api/types";
import type {
  ColumnFilterConfig,
  ColumnWidth,
  ResponsivePriority,
} from "./DataTable";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    filter?: ColumnFilterConfig;
    priority?: ResponsivePriority;
    width?: ColumnWidth;
  }
}

const TIPO_LABEL: Record<TipoDocumento, string> = {
  FACTURA: "Factura",
  BOLETA: "Boleta",
  "NOTA DE CREDITO": "Nota de crédito",
};

type FlowBadgeVariant = "default" | "secondary" | "outline";

/** Short label on phones; the full status remains available from sm upward. */
function FlowBadge({
  variant,
  short,
  full,
}: {
  variant: FlowBadgeVariant;
  short: string;
  full: string;
}) {
  return (
    <TooltipHint content={full}>
      <Badge variant={variant} aria-label={full}>
        <span className="sm:hidden">{short}</span>
        <span className="hidden sm:inline">{full}</span>
      </Badge>
    </TooltipHint>
  );
}

/** Clave única de un comprobante de SynerPOS para la selección de la tabla. */
export function voucherSelectionKey(doc: Voucher): string {
  return `${doc.tipo}:${doc.oid || doc.number || ""}`;
}

export interface VoucherSelection {
  seleccionados: ReadonlySet<string>;
  onToggle: (key: string, seleccionado: boolean) => void;
  onTogglePagina: (filas: Voucher[], seleccionado: boolean) => void;
}

const FLOW_FILTER_PREFIX = "flow";

/**
 * Valor de filtro por etapa del flujo (MovSynerPos, Intelisis o SUNAT) para
 * la columna que corresponde a la etapa (Flujo o SUNAT).
 */
export function flowFiltroValue(stage: FlowStageKey, state: string): string {
  return `${FLOW_FILTER_PREFIX}:${stage}:${state}`;
}

/** Parsea un valor de filtro de flujo por etapa; null si es un valor combinado. */
export function parseFlowFiltroValue(
  value: unknown,
): { stage: FlowStageKey; state: string } | null {
  if (
    typeof value !== "string" ||
    !value.startsWith(`${FLOW_FILTER_PREFIX}:`)
  ) {
    return null;
  }
  const [, stage, ...rest] = value.split(":");
  if (
    (stage !== "mov" && stage !== "intelisis" && stage !== "sunat") ||
    rest.length === 0
  ) {
    return null;
  }
  return { stage, state: rest.join(":") };
}

function flowFiltroFn(
  row: Row<Voucher>,
  columnId: string,
  filterValue: unknown,
): boolean {
  const porEtapa = parseFlowFiltroValue(filterValue);
  if (porEtapa) {
    return row.original.flow_states?.[porEtapa.stage] === porEtapa.state;
  }
  return (
    String(row.getValue(columnId) ?? "").toLowerCase() ===
    String(filterValue ?? "").toLowerCase()
  );
}

export function voucherColumns(
  opts: {
    intelisisEnabled?: boolean;
    selection?: VoucherSelection;
    /**
     * Estado de flujo activo (popover de tarjetas): se refleja en la columna
     * Flujo (mov/intelisis) o SUNAT según la etapa.
     */
    flujoFiltro?: { stage: FlowStageKey; state: string; label: string } | null;
  } = {},
): ColumnDef<Voucher>[] {
  const intelisisEnabled = opts.intelisisEnabled ?? true;
  const selection = opts.selection;
  const flujoFiltro = opts.flujoFiltro ?? null;
  const flowFiltroToken = flujoFiltro
    ? flowFiltroValue(flujoFiltro.stage, flujoFiltro.state)
    : null;
  const tokenOption =
    flowFiltroToken && flujoFiltro
      ? [{ value: flowFiltroToken, label: flujoFiltro.label }]
      : [];
  const esFiltroSunat = flujoFiltro?.stage === "sunat";
  const flujoFiltroOptions = [
    ...(esFiltroSunat ? [] : tokenOption),
    ...[
      { value: "COMPLETO", label: "Completo" },
      { value: "PENDIENTE", label: "Pendiente en Intelisis" },
      { value: "SIN_AFECTAR", label: "Sin afectar en Intelisis" },
      { value: "CANCELADO", label: "Cancelado en Intelisis" },
      { value: "FALTA_INTELISIS", label: "Falta en Intelisis" },
      { value: "FALTA_MOV", label: "Falta en Mov" },
      { value: "EN_MOV", label: "En Mov (sin Intelisis)" },
    ].filter(
      (option) =>
        esFiltroSunat ||
        !flujoFiltro ||
        option.label.toLowerCase() !== flujoFiltro.label.toLowerCase(),
    ),
  ];
  const sunatFiltroOptions = [
    ...(esFiltroSunat ? tokenOption : []),
    ...[
      { value: "ACEPTADO", label: "Aceptado" },
      { value: "PENDIENTE", label: "Pendiente" },
      { value: "NO_EXISTE", label: "No existe" },
      { value: "ANULADO", label: "Anulado" },
      { value: "AUTORIZADO", label: "Autorizado" },
      { value: "NO_AUTORIZADO", label: "No autorizado" },
      { value: "DESCONOCIDO", label: "Desconocido" },
      { value: "SIN_CONFIRMAR", label: "Sin confirmar" },
      { value: "ERROR", label: "Error" },
      { value: "—", label: "Sin consultar" },
    ].filter(
      (option) =>
        !esFiltroSunat ||
        !flujoFiltro ||
        option.label.toLowerCase() !== flujoFiltro.label.toLowerCase(),
    ),
  ];
  const columnas: ColumnDef<Voucher>[] = [
    {
      id: "documento",
      header: "Documento",
      accessorFn: (doc) => `${doc.number ?? ""} ${doc.seller ?? ""}`,
      meta: {
        filter: { variant: "text", placeholder: "Nº o vendedor…" },
        priority: "always",
      },
      cell: ({ row }) => {
        const doc = row.original;
        return (
          <span className="flex flex-col">
            <span className="docnum font-medium">{doc.number || "—"}</span>
            {doc.seller ? (
              <small className="hidden text-muted-foreground sm:block">
                {doc.seller}
              </small>
            ) : null}
          </span>
        );
      },
    },
    {
      accessorKey: "oid",
      header: "OID",
      meta: {
        filter: { variant: "text", placeholder: "OID…" },
        priority: "lg",
      },
      cell: ({ row }) => (
        <code className="oid font-mono text-xs">
          {row.original.oid || "—"}
        </code>
      ),
    },
    {
      accessorKey: "tipo",
      header: "Tipo",
      filterFn: "equalsString",
      meta: {
        filter: {
          variant: "select",
          options: [
            { value: "FACTURA", label: "Factura" },
            { value: "BOLETA", label: "Boleta" },
            { value: "NOTA DE CREDITO", label: "Nota de crédito" },
          ],
        },
        priority: "2xl",
      },
      cell: ({ row }) => (
        <Badge variant="secondary">{TIPO_LABEL[row.original.tipo]}</Badge>
      ),
    },
    {
      id: "fechaHora",
      header: "Fecha / hora",
      accessorFn: (doc) =>
        doc.createdDate || String(doc.date ?? "").slice(0, 10),
      meta: {
        filter: { variant: "text", placeholder: "AAAA-MM-DD…" },
        priority: "md",
      },
      sortingFn: (a, b) =>
        String(a.original.createdDate ?? a.original.date ?? "").localeCompare(
          String(b.original.createdDate ?? b.original.date ?? ""),
        ),
      cell: ({ row }) => {
        const doc = row.original;
        const { text, iso } = formatDateTime(doc.createdDate, doc.date);
        const hasTime = Boolean((doc.createdDate ?? "").trim());
        return (
          <TooltipHint
            render={<span className="datetime cursor-help tabular-nums" />}
            content={`Fecha completa: ${iso}`}
          >
            {text}
            {hasTime ? null : (
              <small className="no-time ml-1 text-muted-foreground">s/h</small>
            )}
          </TooltipHint>
        );
      },
    },
    {
      id: "cliente",
      header: "Cliente",
      accessorFn: (doc) => doc.contactName ?? doc.contact?.name ?? "",
      meta: {
        filter: { variant: "text", placeholder: "Cliente…" },
        priority: "xl",
        width: "grow",
      },
      cell: ({ row }) => {
        const name = row.original.contactName || row.original.contact?.name;
        if (!name) {
          return (
            <span className="block w-full truncate [contain:inline-size]">
              —
            </span>
          );
        }
        return (
          <TooltipHint
            render={
              <span className="block w-full cursor-help truncate [contain:inline-size]" />
            }
            content={name}
          >
            {name}
          </TooltipHint>
        );
      },
    },
    {
      accessorKey: "crossTotal",
      header: "Total",
      meta: { priority: "lg" },
      cell: ({ row }) => (
        <span className="amount text-right font-medium tabular-nums">
          {formatMoney(
            row.original.crossTotal,
            row.original.currency?.isoCode,
          )}
        </span>
      ),
    },
    {
      id: "flujo",
      header: "Flujo",
      accessorFn: (doc) => {
        // Intelisis se alimenta solo desde Mov vía job, por lo que un doc
        // en Intelisis implica en Mov: sin estado "Solo Intelisis".
        // Con EstatusIntelisis se distingue concluido / pendiente de
        // conclusión / cancelado / ausente real.
        if (doc.in_intelisis === undefined || !intelisisEnabled) {
          return doc.in_sql ? "EN_MOV" : "FALTA_MOV";
        }
        if (doc.in_sql && doc.in_intelisis) {
          return estadoFlujoIntelisis(doc);
        }
        if (doc.in_sql) return "FALTA_INTELISIS";
        return "FALTA_MOV";
      },
      filterFn: flowFiltroFn,
      meta: {
        filter: {
          variant: "select",
          options: flujoFiltroOptions,
        },
        priority: "always",
      },
      cell: ({ row }) => {
        const doc = row.original;
        if (doc.in_intelisis === undefined || !intelisisEnabled) {
          return doc.in_sql ? (
            <FlowBadge variant="secondary" short="En Mov" full="En Mov" />
          ) : (
            <FlowBadge
              variant="secondary"
              short="Falta Mov"
              full="Falta en Mov"
            />
          );
        }
        if (doc.in_sql && doc.in_intelisis) {
          const est = estadoFlujoIntelisis(doc);
          if (est === "COMPLETO") {
            return (
              <FlowBadge
                variant="default"
                short="Completo"
                full="Completo"
              />
            );
          }
          if (est === "CANCELADO") {
            return (
              <FlowBadge
                variant="outline"
                short="Cancelado"
                full="Cancelado en Intelisis"
              />
            );
          }
          if (est === "SIN_AFECTAR") {
            return (
              <FlowBadge
                variant="outline"
                short="Sin afectar"
                full="Sin afectar en Intelisis"
              />
            );
          }
          return (
            <FlowBadge
              variant="secondary"
              short="Pendiente"
              full="Pendiente en Intelisis"
            />
          );
        }
        if (doc.in_sql) {
          return (
            <FlowBadge
              variant="outline"
              short="Falta Intelisis"
              full="Falta en Intelisis"
            />
          );
        }
        return (
          <FlowBadge
            variant="outline"
            short="Falta Mov"
            full="Falta en Mov"
          />
        );
      },
    },
    {
      id: "sunat",
      header: "SUNAT",
      accessorFn: (doc) => doc.sunat?.estado?.trim().toUpperCase() || "—",
      filterFn: flowFiltroFn,
      meta: {
        filter: {
          variant: "select",
          options: sunatFiltroOptions,
        },
        priority: "always",
      },
      cell: ({ row }) => {
        const estado = (
          row.original.sunat?.estado ?? ""
        ).trim().toUpperCase();
        if (!estado) {
          return <Badge variant="outline">—</Badge>;
        }
        if (estado === "ACEPTADO") {
          return <Badge variant="default">Aceptado</Badge>;
        }
        if (estado === "PENDIENTE") {
          return <Badge variant="secondary">Pendiente</Badge>;
        }
        if (estado === "SIN_CONFIRMAR") {
          return <Badge variant="destructive">Sin confirmar</Badge>;
        }
        return <Badge variant="outline">{estado}</Badge>;
      },
    },
  ];

  if (selection) {
    const columnaSeleccion: ColumnDef<Voucher> = {
      id: "seleccion",
      header: ({ table }) => {
        const pagina = table.getRowModel().rows.map((row) => row.original);
        const marcados = pagina.filter((fila) =>
          selection.seleccionados.has(voucherSelectionKey(fila)),
        ).length;
        const todos = pagina.length > 0 && marcados === pagina.length;
        return (
          <Checkbox
            checked={todos}
            indeterminate={marcados > 0 && !todos}
            disabled={pagina.length === 0}
            aria-label={
              todos
                ? "Quitar la selección de esta página"
                : "Seleccionar los documentos de esta página"
            }
            onClick={(event) => event.stopPropagation()}
            onCheckedChange={(checked) =>
              selection.onTogglePagina(pagina, checked === true)
            }
          />
        );
      },
      enableSorting: false,
      meta: { priority: "always" },
      cell: ({ row }) => {
        const doc = row.original;
        const key = voucherSelectionKey(doc);
        return (
          <span
            className="flex items-center"
            onClick={(event) => event.stopPropagation()}
          >
            <Checkbox
              checked={selection.seleccionados.has(key)}
              aria-label={`Seleccionar ${doc.number || doc.oid || "documento"}`}
              onCheckedChange={(checked) =>
                selection.onToggle(key, checked === true)
              }
            />
          </span>
        );
      },
    };
    columnas.unshift(columnaSeleccion);
  }

  return columnas;
}
