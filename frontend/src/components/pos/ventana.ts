import { formatLimaIso } from "./posCatalog";
import { horasDeRango, type RangoId } from "./rangos";

/**
 * Reglas de la ventana de consulta de logs POS.
 *
 * Todo aquí es puro (sin React ni red) para poder probarlo y para que la UI
 * valide exactamente lo mismo que el backend: fechas ISO con offset de Perú,
 * fin posterior al inicio y un máximo de 31 días.
 */

export const MAX_VENTANA_DIAS = 31;
const MINUTO_MS = 60_000;
const DIA_MS = 24 * 60 * MINUTO_MS;
const OFFSET_LIMA = "-05:00";
const MESES = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "set",
  "oct",
  "nov",
  "dic",
] as const;

export interface Ventana {
  desde: string;
  hasta: string;
}

export type SeleccionVentana =
  | { tipo: "preset"; rango: RangoId }
  | { tipo: "personalizada" };

export type ResultadoVentana =
  | { ok: true; ventana: Ventana }
  | { ok: false; error: string };

/**
 * Ventana de un preset que termina ahora, redondeada al minuto para que
 * peticiones cercanas compartan la misma entrada de caché del backend.
 */
export function ventanaDeRango(
  rango: RangoId,
  ahora: Date = new Date(),
): Ventana {
  const hasta = new Date(ahora);
  hasta.setSeconds(0, 0);
  const desde = new Date(hasta.getTime() - horasDeRango(rango) * 3_600_000);
  return { desde: formatLimaIso(desde), hasta: formatLimaIso(hasta) };
}

/** Convierte un ISO con offset a la hora de pared de Perú (`YYYY-MM-DDTHH:mm`). */
export function isoAHoraLocal(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return formatLimaIso(parsed).slice(0, 16);
}

/**
 * Interpreta un valor de `datetime-local` como hora de Perú y lo serializa con
 * offset fijo. A propósito no usa `new Date(valor)`: eso aplicaría la zona del
 * navegador y correría la ventana cinco horas fuera de Lima.
 */
export function horaLocalAIso(valor: string): string | null {
  const texto = valor.trim();
  const conSegundos = texto.length === 16 ? `${texto}:00` : texto;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(conSegundos)) return null;

  const iso = `${conSegundos}${OFFSET_LIMA}`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  // Rechaza fechas que el motor normaliza (p. ej. 31 de febrero).
  if (isoAHoraLocal(iso) !== conSegundos.slice(0, 16)) return null;
  return iso;
}

/** Valida dos extremos ya serializados en ISO con offset. */
export function validarVentana(
  desde: string,
  hasta: string,
): ResultadoVentana {
  const inicio = Date.parse(desde);
  const fin = Date.parse(hasta);
  if (Number.isNaN(inicio) || Number.isNaN(fin)) {
    return { ok: false, error: "Usa una fecha y hora válidas." };
  }
  if (fin <= inicio) {
    return { ok: false, error: "La fecha final debe ser posterior a la inicial." };
  }
  if (fin - inicio > MAX_VENTANA_DIAS * DIA_MS) {
    return {
      ok: false,
      error: `El rango no puede superar ${MAX_VENTANA_DIAS} días.`,
    };
  }
  return { ok: true, ventana: { desde, hasta } };
}

export function resolverVentanaPersonalizada(
  desdeLocal: string,
  hastaLocal: string,
): ResultadoVentana {
  if (!desdeLocal.trim() || !hastaLocal.trim()) {
    return { ok: false, error: "Indica la fecha y hora de inicio y fin." };
  }

  const desde = horaLocalAIso(desdeLocal);
  const hasta = horaLocalAIso(hastaLocal);
  if (!desde || !hasta) {
    return { ok: false, error: "Usa una fecha y hora válidas." };
  }
  return validarVentana(desde, hasta);
}

/**
 * Día del calendario (medianoche local del navegador) correspondiente a un
 * instante ISO. Se construye con los componentes de fecha de Lima para que el
 * calendario muestre el día correcto aunque el navegador esté en otra zona.
 */
export function isoADiaLima(iso: string): Date | null {
  const local = isoAHoraLocal(iso);
  if (!local) return null;
  const [anio, mes, dia] = local.slice(0, 10).split("-").map(Number);
  return new Date(anio, mes - 1, dia);
}

/** Día actual de Perú como fecha de calendario (medianoche local). */
export function hoyLima(ahora: Date = new Date()): Date {
  return isoADiaLima(ahora.toISOString()) ?? new Date();
}

export function isoAHoraMinutoLima(
  iso: string,
): { hora: string; minuto: string } | null {
  const local = isoAHoraLocal(iso);
  if (!local) return null;
  return { hora: local.slice(11, 13), minuto: local.slice(14, 16) };
}

export interface HorasDeUnDia {
  inicio: { hora: string; minuto: string };
  fin: { hora: string; minuto: string };
}

/**
 * Horas propuestas al elegir un solo día en el calendario.
 *
 * Un día pasado ya ocurrió completo (00:00–23:59). Si el día es hoy, el fin
 * es la hora actual de Perú para no consultar el futuro. El caso 00:00 cae a
 * 23:59 porque un rango de duración cero es inválido.
 */
export function horasPorDefectoDeUnDia(
  dia: Date,
  ahora: Date = new Date(),
): HorasDeUnDia {
  const inicio = { hora: "00", minuto: "00" };
  const hoy = hoyLima(ahora);
  const esHoy =
    dia.getFullYear() === hoy.getFullYear() &&
    dia.getMonth() === hoy.getMonth() &&
    dia.getDate() === hoy.getDate();
  const hora = isoAHoraMinutoLima(ahora.toISOString());
  if (esHoy && hora && !(hora.hora === "00" && hora.minuto === "00")) {
    return { inicio, fin: hora };
  }
  return { inicio, fin: { hora: "23", minuto: "59" } };
}

/** Compone un día del calendario y una hora de Perú en ISO con offset. */
export function diaHoraLimaAIso(
  dia: Date,
  hora: string,
  minuto: string,
): string | null {
  if (!/^\d{2}$/.test(hora) || !/^\d{2}$/.test(minuto)) return null;
  const anio = dia.getFullYear();
  const mes = String(dia.getMonth() + 1).padStart(2, "0");
  const numeroDia = String(dia.getDate()).padStart(2, "0");
  return horaLocalAIso(`${anio}-${mes}-${numeroDia}T${hora}:${minuto}`);
}

/** Duración compacta para el resumen: `45 min`, `6 h 30 min`, `8 d 3 h`. */
export function duracionLegible(desde: string, hasta: string): string {
  const inicio = Date.parse(desde);
  const fin = Date.parse(hasta);
  if (Number.isNaN(inicio) || Number.isNaN(fin) || fin <= inicio) return "";

  const minutos = Math.round((fin - inicio) / MINUTO_MS);
  const dias = Math.floor(minutos / 1440);
  const horas = Math.floor((minutos % 1440) / 60);
  const resto = minutos % 60;

  if (dias > 0) return horas > 0 ? `${dias} d ${horas} h` : `${dias} d`;
  if (horas > 0) return resto > 0 ? `${horas} h ${resto} min` : `${horas} h`;
  return `${resto} min`;
}

interface PartesLima {
  anio: number;
  mes: number;
  dia: number;
  hora: string;
}

function partesLima(iso: string): PartesLima | null {
  const local = isoAHoraLocal(iso);
  if (!local) return null;
  const [fecha, hora] = local.split("T");
  const [anio, mes, dia] = fecha.split("-").map(Number);
  return { anio, mes, dia, hora };
}

/** Etiqueta del rango visible, en hora de Perú: `24 nov, 08:15 → 24 nov, 11:45`. */
export function etiquetaVentana(ventana: Ventana): string {
  const inicio = partesLima(ventana.desde);
  const fin = partesLima(ventana.hasta);
  if (!inicio || !fin) return "";

  const mismoAnio = inicio.anio === fin.anio;
  const formatear = (parte: PartesLima) =>
    `${parte.dia} ${MESES[parte.mes - 1]}${
      mismoAnio ? "" : ` ${parte.anio}`
    }, ${parte.hora}`;
  return `${formatear(inicio)} → ${formatear(fin)}`;
}

const FECHA_SOLA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Construye una ventana válida para Terminales a partir de query params
 * (`desde` y `hasta` en `YYYY-MM-DD` o ISO con offset). Si el tramo supera
 * `MAX_VENTANA_DIAS`, lo recorta desde el final para no rechazar el deep-link.
 */
export function ventanaDesdeParametros(
  desdeRaw: string,
  hastaRaw: string,
  ahora: Date = new Date(),
): { ventana: Ventana; acotado: boolean } | null {
  const d = desdeRaw.trim();
  const h = hastaRaw.trim();
  if (!d || !h) return null;

  let desdeIso: string | null = null;
  let hastaIso: string | null = null;

  if (FECHA_SOLA.test(d)) {
    desdeIso = horaLocalAIso(`${d}T00:00`);
  } else if (!Number.isNaN(Date.parse(d))) {
    desdeIso = d;
  }

  if (FECHA_SOLA.test(h)) {
    const [anio, mes, dia] = h.split("-").map(Number);
    const fechaFin = new Date(anio, mes - 1, dia);
    const horasFin = horasPorDefectoDeUnDia(fechaFin, ahora).fin;
    hastaIso = diaHoraLimaAIso(fechaFin, horasFin.hora, horasFin.minuto);
  } else if (!Number.isNaN(Date.parse(h))) {
    hastaIso = h;
  }

  if (!desdeIso || !hastaIso) return null;

  const inicioMs = Date.parse(desdeIso);
  const finMs = Date.parse(hastaIso);
  if (Number.isNaN(inicioMs) || Number.isNaN(finMs) || finMs <= inicioMs) {
    return null;
  }

  const maxMs = MAX_VENTANA_DIAS * DIA_MS;
  if (finMs - inicioMs > maxMs) {
    const inicioAcotado = new Date(finMs - maxMs);
    const desdeAcotado = formatLimaIso(inicioAcotado);
    const validado = validarVentana(desdeAcotado, hastaIso);
    return validado.ok ? { ventana: validado.ventana, acotado: true } : null;
  }

  const validado = validarVentana(desdeIso, hastaIso);
  return validado.ok ? { ventana: validado.ventana, acotado: false } : null;
}
