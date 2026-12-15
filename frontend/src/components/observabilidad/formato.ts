const numero = new Intl.NumberFormat("es-PE");

export function fmtNum(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return numero.format(value);
}

export function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${value.toLocaleString("es-PE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
}

export function fmtMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (value < 1000) return `${fmtNum(value)} ms`;
  return `${(value / 1000).toLocaleString("es-PE", {
    maximumFractionDigits: 2,
  })} s`;
}

export function fmtHora(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const fecha = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "—";
  return fecha.toLocaleTimeString("es-PE", {
    hour: "2-digit",
    minute: "2-digit",
    // La hora operativa es la de Lima aunque el navegador esté en otra zona.
    timeZone: "America/Lima",
  });
}

export function fmtFechaHora(iso: string | null | undefined): string {
  if (!iso) return "—";
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return "—";
  return fecha.toLocaleString("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "America/Lima",
  });
}

export function fmtFechaCorta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const day = iso.slice(0, 10);
  const parsed = new Date(`${day}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return day;
  return parsed.toLocaleDateString("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function fmtCompuesto(
  valor: number,
  factor: number,
  mayor: string,
  menor: string,
): string {
  const entero = Math.floor(valor / factor);
  const resto = valor % factor;
  return resto ? `${fmtNum(entero)} ${mayor} ${resto} ${menor}` : `${fmtNum(entero)} ${mayor}`;
}

export function fmtDuracion(minutos: number | null | undefined): string {
  if (minutos === null || minutos === undefined) return "—";
  if (minutos < 60) return `${minutos} min`;
  if (minutos < 1440) return fmtCompuesto(minutos, 60, "h", "min");
  return fmtCompuesto(Math.floor(minutos / 60), 24, "d", "h");
}

export function fmtSegundos(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined) return "—";
  if (segundos < 60) return `${fmtNum(segundos)} s`;
  if (segundos < 3600) return fmtCompuesto(segundos, 60, "min", "s");
  return fmtCompuesto(Math.floor(segundos / 60), 60, "h", "min");
}

export function fmtPeriodo(periodo: string | null | undefined): string {
  if (!periodo) return "—";
  const limpio = periodo.trim();
  if (/^\d{6}$/.test(limpio)) {
    return `${limpio.slice(0, 4)}-${limpio.slice(4, 6)}`;
  }
  return limpio;
}

/** `YYYY-MM-DD` en la zona operativa America/Lima. */
export function fechaLima(ahora = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ahora);
  const valor = (tipo: string) =>
    partes.find((parte) => parte.type === tipo)?.value ?? "";
  return `${valor("year")}-${valor("month")}-${valor("day")}`;
}

/** Ventana inclusiva de `dias` calendario que termina hoy (America/Lima). */
export function rangoDeDias(
  dias: number,
  ahora = new Date(),
): { desde: string; hasta: string } {
  const hasta = fechaLima(ahora);
  const [year, month, day] = hasta.split("-").map(Number);
  const fin = new Date(Date.UTC(year, month - 1, day));
  fin.setUTCDate(fin.getUTCDate() - (dias - 1));
  return { desde: fin.toISOString().slice(0, 10), hasta };
}
