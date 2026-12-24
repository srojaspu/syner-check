import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  useReactTable,
  getCoreRowModel,
  getFacetedRowModel,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type Column,
  type ColumnFiltersState,
  type Header,
  type OnChangeFn,
  type Table,
} from "@tanstack/react-table";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FilterRemoveIcon,
  Loading02Icon,
  SearchXIcon,
  UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table as UiTable,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const TableContext = createContext<{
  table: Table<unknown>;
  showFilters: boolean;
  renderFilter?: (column: Column<unknown>) => ReactNode;
} | null>(null);

function useTableInstance<T>(): Table<T> {
  const ctx = useContext(TableContext);
  if (!ctx) throw new Error("DataTable compound must be used inside Root");
  return ctx.table as Table<T>;
}

function useShowFilters(): boolean {
  const ctx = useContext(TableContext);
  if (!ctx) throw new Error("DataTable compound must be used inside Root");
  return ctx.showFilters;
}

function useRenderFilter():
  | ((column: Column<never>) => ReactNode)
  | undefined {
  const ctx = useContext(TableContext);
  if (!ctx) throw new Error("DataTable compound must be used inside Root");
  return ctx.renderFilter as
    | ((column: Column<never>) => ReactNode)
    | undefined;
}

/** Filtered (all pages) originals are pushed up via onFilteredRowsChange. */

interface RootProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  children: ReactNode;
  initialPageSize?: number;
  onRowClick?: (row: T) => void;
  /** Texto accesible de la fila clicable (por defecto, "Ver detalle..."). */
  rowActionLabel?: (row: T) => string;
  /** Reports filtered (all pages) originals upward; stable unless filters/data change. */
  onFilteredRowsChange?: (rows: T[]) => void;
  /**
   * False when the filters live outside the table (server-side panel): the
   * per-column filter row is not rendered at all.
   */
  showFilters?: boolean;
  /**
   * Dibuja el control de filtro de una columna. Cuando se pasa, la fila de
   * filtros usa estos controles en vez de los internos: sirve para filtros
   * que viven en el servidor (la fila sigue siendo la de la tabla).
   */
  renderFilter?: (column: Column<T>) => ReactNode;
  /**
   * False for tables que se refrescan solas (polling): un sondeo no debe
   * devolver al usuario a la primera pagina. El filtro externo debe remontar
   * el componente (``key``) para volver a empezar.
   */
  resetPageOnDataChange?: boolean;
  /**
   * Filtros por columna controlados desde el padre. Permite sincronizar un
   * filtro externo (p. ej. las tarjetas de flujo) con el selector de la
   * columna de la tabla.
   */
  columnFilters?: ColumnFiltersState;
  onColumnFiltersChange?: OnChangeFn<ColumnFiltersState>;
}

/**
 * Per-column filter configuration read from columnDef.meta.filter.
 *
 * En una columna cuyo accessor devuelve un **numero** hay que fijar
 * `filterFn: "includesString"`: TanStack resuelve `auto` como
 * `inNumberRange` y el texto del filtro se interpreta como rango (no
 * encuentra nada). Ver `intelisisReenvioColumns` (columna Venta).
 */
export interface ColumnFilterConfig {
  variant: "text" | "select";
  placeholder?: string;
  options?: { value: string; label: string }[];
}

/** Lowest viewport width at which a column becomes visible. */
export type ResponsivePriority =
  | "always"
  | "sm"
  | "md"
  | "lg"
  | "xl"
  | "2xl";

/**
 * How a column participates in the table's auto layout. Content columns shrink
 * to their contents; the grow column absorbs the remaining width.
 */
export type ColumnWidth = "content" | "grow";

const COLUMN_WIDTH_CLASS: Record<ColumnWidth, string> = {
  content: "w-[1%]",
  grow: "w-full",
};

function columnWidthClass<T>(column: Column<T>): string {
  const width =
    (column.columnDef.meta as { width?: ColumnWidth } | undefined)?.width ??
    "content";
  return COLUMN_WIDTH_CLASS[width];
}

const BREAKPOINTS = ["base", "sm", "md", "lg", "xl", "2xl"] as const;
type Breakpoint = (typeof BREAKPOINTS)[number];

function breakpointForWidth(width: number): Breakpoint {
  if (width >= 1536) return "2xl";
  if (width >= 1280) return "xl";
  if (width >= 1024) return "lg";
  if (width >= 768) return "md";
  if (width >= 640) return "sm";
  return "base";
}

function useViewportBreakpoint(): Breakpoint {
  const [breakpoint, setBreakpoint] = useState<Breakpoint>(() =>
    typeof window === "undefined"
      ? "base"
      : breakpointForWidth(window.innerWidth),
  );

  useEffect(() => {
    const update = () => setBreakpoint(breakpointForWidth(window.innerWidth));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  return breakpoint;
}

function columnVisibilityId<T>(column: ColumnDef<T, unknown>): string {
  if (column.id) return column.id;
  if ("accessorKey" in column && typeof column.accessorKey === "string") {
    return column.accessorKey;
  }
  throw new Error("DataTable columns need an id or a string accessorKey");
}

function columnVisibilityFor<T>(
  columns: ColumnDef<T, unknown>[],
  breakpoint: Breakpoint,
): Record<string, boolean> {
  const current = BREAKPOINTS.indexOf(breakpoint);
  return Object.fromEntries(
    columns.map((column) => {
      const priority =
        (column.meta as { priority?: ResponsivePriority } | undefined)
          ?.priority ?? "always";
      const required =
        priority === "always" ? 0 : BREAKPOINTS.indexOf(priority);
      return [columnVisibilityId(column), current >= required];
    }),
  );
}

function Root<T>({
  data,
  columns,
  children,
  initialPageSize = 25,
  onRowClick,
  rowActionLabel,
  onFilteredRowsChange,
  showFilters = true,
  renderFilter,
  resetPageOnDataChange = true,
  columnFilters: controlledColumnFilters,
  onColumnFiltersChange: onControlledFiltersChange,
}: RootProps<T>) {
  // All interactive table state is controlled here: nothing implicit,
  // nothing shared between searches, nothing that can go stale.
  const [uncontrolledColumnFilters, setUncontrolledColumnFilters] =
    useState<ColumnFiltersState>([]);
  const columnFilters = controlledColumnFilters ?? uncontrolledColumnFilters;
  const setColumnFilters =
    controlledColumnFilters !== undefined
      ? (onControlledFiltersChange ?? (() => {}))
      : setUncontrolledColumnFilters;
  const [pagination, setPagination] = useState({
    pageIndex: 0,
    pageSize: initialPageSize,
  });
  const breakpoint = useViewportBreakpoint();
  const columnVisibility = useMemo(
    () => columnVisibilityFor(columns, breakpoint),
    [columns, breakpoint],
  );

  // A filter on a now-hidden column would keep narrowing the results with no
  // visible control to explain why. Drop those filters when a column hides.
  useEffect(() => {
    setColumnFilters((current) => {
      const next = current.filter(
        (filter) => columnVisibility[filter.id] !== false,
      );
      return next.length === current.length ? current : next;
    });
  }, [columnVisibility]);

  const table = useReactTable({
    data,
    columns,
    state: { columnFilters, pagination, columnVisibility },
    onColumnFiltersChange: setColumnFilters,
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getFacetedRowModel: getFacetedRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    autoResetPageIndex: resetPageOnDataChange,
    // Rows are data-only; clicks open the detail drawer.
    meta: { onRowClick, rowActionLabel },
  });

  useResetPageOnDataChange(data, setPagination, resetPageOnDataChange);

  // Cambiar un filtro siempre vuelve a la primera pagina; el refresco de los
  // datos (sondeo) no, para no expulsar al usuario de la pagina donde esta.
  const filtrosPrevios = useRef(columnFilters);
  useEffect(() => {
    if (filtrosPrevios.current === columnFilters) return;
    filtrosPrevios.current = columnFilters;
    setPagination((current) =>
      current.pageIndex === 0 ? current : { ...current, pageIndex: 0 },
    );
  }, [columnFilters]);

  // Push filtered originals up (all pages). getFilteredRowModel() memoizes on
  // filters/data, so `filteredRows` keeps a stable identity between renders.
  // Mapping inside useMemo is required: a fresh array on every render made the
  // effect fire every render, and a parent that stores the callback result in
  // state re-rendered us forever (render loop).
  const filteredRows = table.getFilteredRowModel().rows;
  const filteredOriginals = useMemo(
    () => filteredRows.map((row) => row.original),
    [filteredRows],
  );
  useEffect(() => {
    onFilteredRowsChange?.(filteredOriginals);
  }, [filteredOriginals, onFilteredRowsChange]);

  // The table instance is a stable mutable object (useReactTable stores it in a
  // ref). Passing it straight as the context value would never change reference,
  // so the compound children (Toolbar/View/Pagination) would never re-render on
  // sorting, filtering, or pagination changes. Wrapping it in a fresh object on
  // every render makes the context value change identity, which re-renders the
  // consumers while they still read the same underlying table.
  return (
    <TableContext.Provider
      value={{
        table: table as Table<unknown>,
        showFilters,
        renderFilter: renderFilter as
          | ((column: Column<unknown>) => ReactNode)
          | undefined,
      }}
    >
      <div className="w-full">{children}</div>
    </TableContext.Provider>
  );
}

/** New result sets always restart from the first page. */
function useResetPageOnDataChange<T>(
  data: T[],
  setPagination: Dispatch<
    SetStateAction<{ pageIndex: number; pageSize: number }>
  >,
  enabled: boolean,
) {
  const previous = useRef(data);
  useEffect(() => {
    if (!enabled) {
      previous.current = data;
      return;
    }
    if (previous.current !== data) {
      previous.current = data;
      setPagination((current) => ({ ...current, pageIndex: 0 }));
    }
  }, [data, setPagination, enabled]);
}

function Toolbar({
  action,
  active,
  onClear,
}: {
  action?: ReactNode;
  /** Filtros activos cuando el estado no vive en TanStack (filtros externos). */
  active?: number;
  /** Como limpiarlos cuando no son column filters de la tabla. */
  onClear?: () => void;
}) {
  const table = useTableInstance();
  const count = active ?? table.getState().columnFilters.length;
  const clear = onClear ?? (() => table.resetColumnFilters());
  if (!action && count === 0) return null;
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 py-2">
      {count > 0 ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={clear}
        >
          <HugeiconsIcon icon={FilterRemoveIcon} size={15} strokeWidth={2} aria-hidden /> Limpiar filtros ({count})
        </Button>
      ) : (
        <span />
      )}
      {action}
    </div>
  );
}

/** Sentinel for the "all values" option: Base UI items need a real value. */
const ALL = "__all";

function ColumnFilter<T>({ column }: { column: Column<T> }) {
  const config = (
    column.columnDef.meta as { filter?: ColumnFilterConfig } | undefined
  )?.filter;
  if (!config) return null;
  const label = `Filtrar por ${String(column.id)}`;
  if (config.variant === "select") {
    const value = (column.getFilterValue() ?? "") as string;
    return (
      <Select
        value={value || ALL}
        onValueChange={(next) =>
          column.setFilterValue(next === ALL ? undefined : next)
        }
      >
        <SelectTrigger
          size="sm"
          className="h-8 w-full min-w-0 sm:min-w-28"
          aria-label={label}
        >
          <SelectValue>
            {(current) => {
              if (!current || current === ALL) return "Todos";
              return (
                config.options?.find((option) => option.value === current)
                  ?.label ?? String(current)
              );
            }}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todos</SelectItem>
          {(config.options ?? []).map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <Input
      value={(column.getFilterValue() ?? "") as string}
      onChange={(event) =>
        column.setFilterValue(event.target.value || undefined)
      }
      onClick={(event) => event.stopPropagation()}
      placeholder={config.placeholder ?? "Filtrar…"}
      aria-label={label}
      className="h-8"
    />
  );
}

const SKELETON_ROWS = 8;

function SkeletonRows<T>({ table }: { table: Table<T> }) {
  return (
    <div role="status" aria-busy="true" aria-label="Cargando resultados">
      <UiTable>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  scope="col"
                  className={`px-2 sm:px-3 ${columnWidthClass(header.column)}`}
                >
                  {flexRender(
                    header.column.columnDef.header,
                    header.getContext(),
                  )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {Array.from({ length: SKELETON_ROWS }).map((_, r) => (
            <TableRow key={r} aria-hidden="true">
              {table.getVisibleLeafColumns().map((column) => (
                <TableCell
                  key={column.id}
                  className={`p-2 sm:p-3 ${columnWidthClass(column)}`}
                >
                  <Skeleton className="h-4 w-full" />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </UiTable>
    </div>
  );
}

function sortDirection<T>(column: Column<T>): "ascending" | "descending" | "none" {
  if (column.getIsSorted() === "asc") return "ascending";
  if (column.getIsSorted() === "desc") return "descending";
  return "none";
}

function headerLabel<T>(header: Header<T, unknown>): string {
  const value = header.column.columnDef.header;
  return typeof value === "string" ? value : header.column.id;
}

function defaultRowActionLabel<T>(row: T): string {
  const number = (row as { number?: string }).number;
  return number
    ? `Ver detalle del comprobante ${number}`
    : "Ver detalle del comprobante";
}

function View<T>({
  loading,
  empty,
  label = "Comprobantes",
}: {
  loading?: boolean;
  /** Contenido para cuando no hay filas (por defecto, el de comprobantes). */
  empty?: ReactNode;
  label?: string;
}) {
  const table = useTableInstance<T>();
  const showFilters = useShowFilters();
  const renderFilter = useRenderFilter();
  if (loading) {
    return <SkeletonRows table={table} />;
  }
  const rows = table.getRowModel().rows;
  const onRowClick = (table.options.meta as { onRowClick?: (row: T) => void })
    ?.onRowClick;
  const actionLabel = (
    table.options.meta as { rowActionLabel?: (row: T) => string }
  )?.rowActionLabel;
  return (
    <UiTable aria-label={label}>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id}>
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                scope="col"
                className={`px-2 sm:px-3 ${columnWidthClass(header.column)}`}
                aria-sort={
                  header.column.getCanSort()
                    ? sortDirection(header.column)
                    : undefined
                }
              >
                {header.column.getCanSort() ? (
                  <button
                    type="button"
                    onClick={header.column.getToggleSortingHandler()}
                    className="inline-flex items-center gap-1 rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    aria-label={`Ordenar por ${headerLabel(header)}`}
                  >
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                    <span aria-hidden>
                      {header.column.getIsSorted() === "asc" ? (
                        <HugeiconsIcon icon={ArrowUp01Icon} size={13} strokeWidth={2} />
                      ) : header.column.getIsSorted() === "desc" ? (
                        <HugeiconsIcon icon={ArrowDown01Icon} size={13} strokeWidth={2} />
                      ) : (
                        <HugeiconsIcon icon={UnfoldMoreIcon} size={13} strokeWidth={2} />
                      )}
                    </span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    {flexRender(
                      header.column.columnDef.header,
                      header.getContext(),
                    )}
                  </span>
                )}
              </TableHead>
            ))}
          </TableRow>
        ))}
        {showFilters ? (
          <TableRow>
            {table.getHeaderGroups()[0]?.headers.map((header) => (
              <TableHead
                key={`filter-${header.id}`}
                className={`px-2 sm:px-3 ${columnWidthClass(header.column)}`}
              >
                {renderFilter ? (
                  renderFilter(header.column as unknown as Column<never>)
                ) : (
                  <ColumnFilter column={header.column} />
                )}
              </TableHead>
            )) ?? null}
          </TableRow>
        ) : null}
      </TableHeader>
      <TableBody>
        {rows.length ? (
          rows.map((row) => (
            <TableRow
              key={row.id}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              onKeyDown={
                onRowClick
                  ? (event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      onRowClick(row.original);
                    }
                  : undefined
              }
              tabIndex={onRowClick ? 0 : undefined}
              aria-label={
                onRowClick
                  ? (actionLabel?.(row.original) ??
                    defaultRowActionLabel(row.original))
                  : undefined
              }
              className={
                onRowClick
                  ? "cursor-pointer outline-none focus-visible:bg-muted/60"
                  : undefined
              }
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={`p-2 sm:p-3 ${columnWidthClass(cell.column)}`}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : (
          // La cabecera (y su fila de filtros) se mantiene visible: si no,
          // un filtro sin resultados deja la pantalla sin forma de limpiarlo.
          <TableRow>
            <TableCell
              colSpan={table.getVisibleLeafColumns().length}
              className="px-3 py-10 text-center"
            >
              <div className="flex flex-col items-center gap-1.5">
                {empty ?? (
                  <>
                    <HugeiconsIcon
                      icon={SearchXIcon}
                      size={20}
                      strokeWidth={2}
                      className="text-muted-foreground"
                      aria-hidden
                    />
                    <p className="font-medium">No encontramos comprobantes</p>
                    <p className="text-sm text-muted-foreground">
                      Ajusta o limpia los filtros para ver otros documentos.
                    </p>
                  </>
                )}
              </div>
            </TableCell>
          </TableRow>
        )}
      </TableBody>
    </UiTable>
  );
}

function Pagination({
  loading,
  pageSizeOptions = [25, 50, 100],
}: {
  loading?: boolean;
  pageSizeOptions?: number[];
}) {
  const table = useTableInstance();
  if (loading) {
    return (
      <div
        className="flex items-center gap-2 py-2 text-sm text-muted-foreground"
        aria-busy="true"
      >
        <HugeiconsIcon
          icon={Loading02Icon}
          size={16}
          strokeWidth={2}
          className="animate-spin"
          aria-hidden
        />
        <span>Cargando resultados…</span>
      </div>
    );
  }
  const { pageIndex, pageSize } = table.getState().pagination;
  const total = table.getFilteredRowModel().rows.length;
  const from = total === 0 ? 0 : pageIndex * pageSize + 1;
  const to = Math.min(from + table.getRowModel().rows.length - 1, total);
  return (
    <div className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between">
      <span
        className="text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        Mostrando {from}–{to} de {total}
      </span>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Filas{" "}
          <Select
            value={String(pageSize)}
            onValueChange={(next) => table.setPageSize(Number(next))}
          >
            <SelectTrigger size="sm" className="h-8" aria-label="Filas">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeOptions.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <Button
          variant="outline"
          size="icon"
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
          aria-label="Anterior"
        >
          <HugeiconsIcon icon={ChevronLeftIcon} size={16} strokeWidth={2} />
        </Button>
        <span className="text-sm font-medium tabular-nums">
          {table.getPageCount() === 0 ? 0 : pageIndex + 1} /{" "}
          {table.getPageCount()}
        </span>
        <Button
          variant="outline"
          size="icon"
          onClick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
          aria-label="Siguiente"
        >
          <HugeiconsIcon icon={ChevronRightIcon} size={16} strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}

/** Compound table: Root composes Toolbar + View + Pagination. */
export const DataTable = { Root, Toolbar, View, Pagination };
