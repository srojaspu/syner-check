import type { ReactElement, ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const DEFAULT_TRIGGER = (
  <span className="inline-flex cursor-help items-center" />
);

/**
 * Ayuda contextual con el tooltip de la app (Base UI + tokens de shadcn).
 *
 * Reemplaza el `title` nativo del navegador con el mismo borde, sombra y
 * tipografía del resto de la interfaz. Comparte el `TooltipProvider` raíz
 * montado en `App.tsx` (sin crear un provider por celda/barra) y también
 * funciona de forma aislada en pruebas.
 */
export function TooltipHint({
  content,
  children,
  render = DEFAULT_TRIGGER,
  side = "top",
  align = "start",
  delay,
  className,
  open,
  defaultOpen,
}: {
  content: ReactNode;
  children: ReactNode;
  /** Elemento que recibe el hover/focus (por defecto, un `span` inline). */
  render?: ReactElement;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Retardo puntual (si se omite, hereda el del `TooltipProvider` raíz). */
  delay?: number;
  className?: string;
  /** Abierto controlado (útil para pruebas o ayuda guiada). */
  open?: boolean;
  /** Abierto al montar (útil para pruebas o ayuda guiada). */
  defaultOpen?: boolean;
}) {
  return (
    <Tooltip open={open} defaultOpen={defaultOpen}>
      <TooltipTrigger render={render} delay={delay}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} align={align} className={className}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
