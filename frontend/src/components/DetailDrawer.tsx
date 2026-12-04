import type { ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Copy01Icon,
  Database01Icon,
  Delete02Icon,
  Loading02Icon,
  PrinterIcon,
  ReceiptTextIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TooltipHint } from "./TooltipHint";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatMoney } from "../api/format";
import { desglosarPagos } from "../api/pagos";
import type { AfectacionVenta, Voucher } from "../api/types";
import { AfectacionIntelisis } from "./AfectacionIntelisis";

function sunatBadge(doc: Voucher): {
  label: string;
  variant: "default" | "secondary" | "outline" | "destructive";
} | null {
  const raw = (doc.sunat?.estado ?? "").trim().toUpperCase();
  if (!raw) return null;
  if (raw === "ACEPTADO") return { label: "SUNAT: Aceptado", variant: "default" };
  if (raw === "PENDIENTE" || raw === "PROCESANDO") {
    return { label: "SUNAT: Pendiente", variant: "secondary" };
  }
  if (
    raw === "NO_EXISTE" ||
    raw === "ANULADO" ||
    raw === "ERROR" ||
    raw === "SIN_CONFIRMAR"
  ) {
    return { label: `SUNAT: ${raw}`, variant: "destructive" };
  }
  return { label: `SUNAT: ${raw}`, variant: "outline" };
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{value ?? "—"}</dd>
    </div>
  );
}

/** Estatus de Intelisis en el encabezado (el detalle vive en la ficha). */
const INTELISIS_BADGE: Record<
  string,
  { label: string; variant: "default" | "secondary" | "outline"; className?: string }
> = {
  CONCLUIDO: { label: "Concluida", variant: "default" },
  PENDIENTE: {
    label: "Pendiente",
    variant: "outline",
    className:
      "border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  },
  SINAFECTAR: { label: "Sin afectar", variant: "secondary" },
  CANCELADO: { label: "Cancelada", variant: "outline", className: "text-muted-foreground" },
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function ItemsTable({ doc }: { doc: Voucher }) {
  if (!doc.items?.length) return null;
  const currency = doc.currency?.isoCode ?? "PEN";
  return (
    <Section title={`Productos (${doc.items.length})`}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>SKU</TableHead>
            <TableHead>Descripción</TableHead>
            <TableHead>Cant.</TableHead>
            <TableHead>Precio</TableHead>
            <TableHead>Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {doc.items.map((item, index) => (
            <TableRow key={index}>
              <TableCell>{item.sku || item.skuPu || "—"}</TableCell>
              <TableCell>
                {item.description || "—"}
                {!!(item.promotion?.crossDiscount ||
                  item.promotion?.netDiscount) && (
                  <small className="block text-muted-foreground">
                    {item.promotion?.label ||
                      item.promotion?.name ||
                      "Promo"}
                    : −
                    {formatMoney(
                      item.promotion?.crossDiscount ??
                        item.promotion?.netDiscount,
                      currency,
                    )}
                  </small>
                )}
              </TableCell>
              <TableCell>{item.quantity ?? "—"}</TableCell>
              <TableCell className="tabular-nums">
                {formatMoney(item.crossUnitPrice, currency)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatMoney(item.crossPrice, currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

function TaxesTable({ doc }: { doc: Voucher }) {
  if (!doc.taxes?.length) return null;
  const currency = doc.currency?.isoCode ?? "PEN";
  return (
    <Section title="Impuestos">
      <Table>
        <TableBody>
          {doc.taxes.map((tax, index) => (
            <TableRow key={index}>
              <TableCell>{tax.name}</TableCell>
              <TableCell className="tabular-nums">
                {formatMoney(tax.base, currency)}
              </TableCell>
              <TableCell className="tabular-nums">
                {formatMoney(tax.amount, currency)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

function PaymentsTable({ doc }: { doc: Voucher }) {
  if (!doc.payments?.length) return null;
  const currency = doc.currency?.isoCode ?? "PEN";
  const { pagos, vuelto } = desglosarPagos(doc.tipo, doc.payments);
  if (pagos.length === 0 && vuelto <= 0) return null;
  return (
    <Section title="Pagos">
      {pagos.length > 0 ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Medio</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Referencia</TableHead>
              <TableHead>Importe</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pagos.map((pago, index) => (
              <TableRow key={index}>
                <TableCell>{pago.medio}</TableCell>
                <TableCell>{pago.proveedor}</TableCell>
                <TableCell>
                  <div className="flex flex-col">
                    <span>{pago.referencia}</span>
                    {pago.autorizacion &&
                    pago.autorizacion !== pago.referencia ? (
                      <span className="text-xs text-muted-foreground">
                        Aut. {pago.autorizacion}
                      </span>
                    ) : null}
                  </div>
                </TableCell>
                <TableCell className="tabular-nums">
                  {formatMoney(pago.importe, pago.moneda ?? currency)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : null}
      {vuelto > 0 ? (
        <p className="text-xs text-muted-foreground">
          Vuelto:{" "}
          <span className="font-medium tabular-nums text-foreground">
            {formatMoney(vuelto, currency)}
          </span>{" "}
          · efectivo devuelto; en MovSynerPos no ocupa un medio de pago.
        </p>
      ) : null}
    </Section>
  );
}

export function DetailDrawer({
  open,
  document,
  loading,
  copied,
  validatingSunat = false,
  sendingMovSynerPos = false,
  deletingMovSynerPos = false,
  afectacion = null,
  afectacionLoading = false,
  afectacionError = null,
  onCopy,
  onValidateSunat,
  onSendMovSynerPos,
  onDeleteMovSynerPos,
  onClose,
}: {
  open: boolean;
  document: Voucher | null;
  loading: boolean;
  error?: string | null;
  copied: boolean;
  validatingSunat?: boolean;
  sendingMovSynerPos?: boolean;
  deletingMovSynerPos?: boolean;
  /** Diagnostico de afectacion en Intelisis (solo si el doc esta alla). */
  afectacion?: AfectacionVenta | null;
  afectacionLoading?: boolean;
  afectacionError?: string | null;
  onCopy: () => void;
  onValidateSunat?: (doc: Voucher) => void;
  onSendMovSynerPos?: (doc: Voucher) => void;
  onDeleteMovSynerPos?: (doc: Voucher) => void;
  onClose: () => void;
}) {
  const currency = document?.currency?.isoCode ?? "PEN";
  const emitted = formatDateTime(document?.createdDate, document?.date);
  const sunat = document ? sunatBadge(document) : null;
  const intelisisRaw = (document?.intelisis ?? null) as Record<
    string,
    unknown
  > | null;
  const intelisisId = Number(intelisisRaw?.IntelisisID ?? 0);
  const estatusIntelisis = String(
    intelisisRaw?.EstatusIntelisis ?? "",
  )
    .trim()
    .toUpperCase();
  const intelisisBadge = INTELISIS_BADGE[estatusIntelisis];
  const isSunatAccepted =
    (document?.sunat?.estado ?? "").trim().toUpperCase() === "ACEPTADO";
  const isInMovSynerPos = document?.in_sql === true;
  const showValidateSunat = Boolean(onValidateSunat) && !isSunatAccepted;
  const showSendMovSynerPos = Boolean(onSendMovSynerPos) && !isInMovSynerPos;
  const showDeleteMovSynerPos =
    Boolean(onDeleteMovSynerPos) && isInMovSynerPos;
  const actionsBusy =
    validatingSunat || sendingMovSynerPos || deletingMovSynerPos;
  return (
    <Sheet
      open={open}
      onOpenChange={(value, eventDetails) => {
        // The detail only closes from its X button: backdrop clicks are
        // ignored so an accidental outside press never loses the view.
        if (eventDetails?.reason === "outside-press") return;
        if (!value) onClose();
      }}
    >
      {/* sm:max-w-2xl needs `!`: the base sheet caps right panels at
          sm:max-w-sm with a higher-specificity data-attribute selector. */}
      <SheetContent
        side="right"
        className="w-full overflow-y-auto sm:max-w-2xl!"
        aria-label="Detalle del documento"
      >
        {loading ? (
          <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
            <HugeiconsIcon
              icon={Loading02Icon}
              size={16}
              strokeWidth={2}
              className="animate-spin"
              aria-hidden
            />
            Cargando detalle…
          </div>
        ) : document ? (
          <div id="detail" className="flex flex-col gap-6">
            <SheetHeader className="items-start text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{document.tipo}</Badge>
                {typeof document.in_sql === "boolean" ? (
                  <Badge variant={document.in_sql ? "secondary" : "outline"}>
                    {document.in_sql ? "En MovSynerPos" : "Falta en MovSynerPos"}
                  </Badge>
                ) : null}
                {intelisisBadge ? (
                  <TooltipHint content={`Estatus en Intelisis: ${estatusIntelisis}`}>
                    <Badge
                      variant={intelisisBadge.variant}
                      className={intelisisBadge.className}
                    >
                      Intelisis: {intelisisBadge.label}
                    </Badge>
                  </TooltipHint>
                ) : null}
                {sunat ? (
                  <Badge variant={sunat.variant}>{sunat.label}</Badge>
                ) : null}
              </div>
              <SheetTitle className="flex items-center gap-2 text-lg">
                <HugeiconsIcon icon={ReceiptTextIcon} size={20} strokeWidth={2} aria-hidden />{" "}
                {document.number || "Sin número"}
              </SheetTitle>
              <SheetDescription>
                {emitted.text} ·{" "}
                {document.contactName ||
                  document.contact?.name ||
                  "Cliente no informado"}
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-wrap items-center gap-2 px-6 print:hidden">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onCopy}
              >
                <HugeiconsIcon icon={Copy01Icon} size={15} strokeWidth={2} aria-hidden />{" "}
                {copied ? "Copiado ✓" : "Copiar número"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => window.print()}
              >
                <HugeiconsIcon icon={PrinterIcon} size={15} strokeWidth={2} aria-hidden /> Imprimir
              </Button>
              {showValidateSunat && onValidateSunat ? (
                <TooltipHint content="Consulta este comprobante en SUNAT">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionsBusy}
                    onClick={() => onValidateSunat(document)}
                  >
                    {validatingSunat ? (
                      <HugeiconsIcon
                        icon={Loading02Icon}
                        size={15}
                        strokeWidth={2}
                        className="animate-spin"
                        aria-hidden
                      />
                    ) : (
                      <HugeiconsIcon icon={Search01Icon} size={15} strokeWidth={2} aria-hidden />
                    )}{" "}
                    {validatingSunat ? "Validando…" : "Validar en SUNAT"}
                  </Button>
                </TooltipHint>
              ) : null}
              {showSendMovSynerPos && onSendMovSynerPos ? (
                <TooltipHint content="Envía este comprobante a MovSynerPos">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={actionsBusy}
                    onClick={() => onSendMovSynerPos(document)}
                  >
                    {sendingMovSynerPos ? (
                      <HugeiconsIcon
                        icon={Loading02Icon}
                        size={15}
                        strokeWidth={2}
                        className="animate-spin"
                        aria-hidden
                      />
                    ) : (
                      <HugeiconsIcon icon={Database01Icon} size={15} strokeWidth={2} aria-hidden />
                    )}{" "}
                    {sendingMovSynerPos ? "Enviando…" : "Reenviar a MovSynerPos"}
                  </Button>
                </TooltipHint>
              ) : null}
              {showDeleteMovSynerPos && onDeleteMovSynerPos ? (
                <TooltipHint content="Elimina este comprobante de MovSynerPos (acción auditada)">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={actionsBusy}
                    onClick={() => onDeleteMovSynerPos(document)}
                  >
                    {deletingMovSynerPos ? (
                      <HugeiconsIcon
                        icon={Loading02Icon}
                        size={15}
                        strokeWidth={2}
                        className="animate-spin"
                        aria-hidden
                      />
                    ) : (
                      <HugeiconsIcon
                        icon={Delete02Icon}
                        size={15}
                        strokeWidth={2}
                        aria-hidden
                      />
                    )}{" "}
                    {deletingMovSynerPos
                      ? "Eliminando…"
                      : "Eliminar de MovSynerPos"}
                  </Button>
                </TooltipHint>
              ) : null}
            </div>
            <dl className="grid grid-cols-2 gap-3 px-6">
              <Field label="OID" value={document.oid} />
              <Field
                label="Cliente"
                value={document.contact?.name || document.contactName}
              />
              <Field label="Documento cliente" value={document.contact?.idNumber} />
              <Field label="Correo" value={document.contact?.email} />
              <Field
                label="Subtotal"
                value={formatMoney(document.netTotal, currency)}
              />
              {!!document.netTotalDiscount && (
                <Field
                  label="Dscto. subtotal"
                  value={formatMoney(document.netTotalDiscount, currency)}
                />
              )}
              <Field
                label="Total"
                value={formatMoney(document.crossTotal, currency)}
              />
              {!!document.crossTotalDiscount && (
                <Field
                  label="Descuento"
                  value={formatMoney(document.crossTotalDiscount, currency)}
                />
              )}
              <Field label="Moneda" value={document.currency?.name || currency} />
              <Field label="Vendedor" value={document.seller} />
              {!!document.taxNumber && (
                <Field label="RUC" value={document.taxNumber} />
              )}
            </dl>
            <div className="flex flex-col gap-2 px-6">
              {document.docRef ? (
                <Alert>
                  <AlertDescription>
                    Nota de crédito relacionada: <b>{document.docRef}</b>
                  </AlertDescription>
                </Alert>
              ) : null}
              {!!document.motivo && (
                <Alert>
                  <AlertDescription>
                    Motivo: <b>{document.motivo}</b>
                  </AlertDescription>
                </Alert>
              )}
              {!!document.motivoAnulacion && (
                <Alert>
                  <AlertDescription>
                    Motivo anulación: <b>{document.motivoAnulacion}</b>
                  </AlertDescription>
                </Alert>
              )}
            </div>
            {intelisisId > 0 ? (
              <div className="border-t border-border/60 px-6 pt-4">
                <AfectacionIntelisis
                  key={intelisisId}
                  data={afectacion}
                  loading={afectacionLoading}
                  error={afectacionError}
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-6 px-6 pb-6">
              <ItemsTable doc={document} />
              <TaxesTable doc={document} />
              <PaymentsTable doc={document} />
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
