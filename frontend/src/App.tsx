import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Loading02Icon } from "@hugeicons/core-free-icons";
import { Account, AppShell, LoginCard, TopBar } from "./components/AppShell";
import { PrimaryNav } from "./components/PrimaryNav";
import { useHashUbicacion } from "./hooks/useHashRoute";
import { useSession } from "./hooks/useSession";
import { NotificationProvider } from "./components/NotificationCenter";
import { OperationsHost } from "./operations/OperationsHost";
import { OperationsProvider } from "./operations/OperationsContext";
import ComprobantesPage from "./pages/ComprobantesPage";
import type { IntelisisUfeDeepLink } from "./pages/IntelisisUfePage";
import type { TerminalesDeepLink } from "./pages/TerminalesPage";
import { ThemeProvider } from "./theme/ThemeContext";
import { TooltipProvider } from "@/components/ui/tooltip";

// La pantalla nueva entra por separado: el bundle del flujo actual no crece
// y, si el backend de Intelisis falla, la pantalla 1 ni se entera (D4).
const IntelisisUfePage = lazy(() => import("./pages/IntelisisUfePage"));
const SerieSucursalPage = lazy(() => import("./pages/SerieSucursalPage"));
const TerminalesPage = lazy(() => import("./pages/TerminalesPage"));
const ObservabilidadPage = lazy(() => import("./pages/ObservabilidadPage"));

function PageSkeleton() {
  return (
    <div
      className="flex items-center justify-center gap-2 py-16 text-muted-foreground"
      role="status"
      aria-busy="true"
    >
      <HugeiconsIcon
        icon={Loading02Icon}
        size={22}
        strokeWidth={2}
        className="animate-spin"
        aria-hidden
      />
      <b>Cargando…</b>
    </div>
  );
}

function Workspace() {
  const { user, ready, onAuthFailure } = useSession();
  const ubicacion = useHashUbicacion();
  const ruta = ubicacion.seccion;

  // Intelisis UFE y Series Sucursal se montan la primera vez que se visitan
  // y se quedan montadas (ocultas) para no abortar estado ni refetches.
  const [visitedUfe, setVisitedUfe] = useState(ruta === "intelisis-ufe");
  const [visitedSeries, setVisitedSeries] = useState(
    ruta === "series-sucursal",
  );
  const [visitedTerminales, setVisitedTerminales] = useState(
    ruta === "terminales",
  );
  const [visitedObservabilidad, setVisitedObservabilidad] = useState(
    ruta === "observabilidad",
  );
  const deepLinkSeq = useRef(0);
  const [ufeDeepLink, setUfeDeepLink] = useState<IntelisisUfeDeepLink | null>(
    () => {
      if (ruta !== "intelisis-ufe") return null;
      const doc = ubicacion.params.get("documento")?.trim() || undefined;
      const rawId = ubicacion.params.get("id_venta")?.trim();
      const idVenta = rawId && /^\d+$/.test(rawId) ? Number(rawId) : undefined;
      const desde = ubicacion.params.get("desde")?.trim() || undefined;
      const hasta = ubicacion.params.get("hasta")?.trim() || undefined;
      if (!doc && !idVenta && !(desde && hasta)) return null;
      deepLinkSeq.current += 1;
      return { documento: doc, idVenta, desde, hasta, seq: deepLinkSeq.current };
    },
  );
  const [terminalesDeepLink, setTerminalesDeepLink] =
    useState<TerminalesDeepLink | null>(() => {
      if (ruta !== "terminales") return null;
      const desde = ubicacion.params.get("desde")?.trim();
      const hasta = ubicacion.params.get("hasta")?.trim();
      if (!desde || !hasta) return null;
      deepLinkSeq.current += 1;
      return { desde, hasta, seq: deepLinkSeq.current };
    });

  const primeraUbicacion = useRef(true);
  useEffect(() => {
    if (ruta === "intelisis-ufe") setVisitedUfe(true);
    if (ruta === "series-sucursal") setVisitedSeries(true);
    if (ruta === "terminales") setVisitedTerminales(true);
    if (ruta === "observabilidad") setVisitedObservabilidad(true);

    if (primeraUbicacion.current) {
      primeraUbicacion.current = false;
      return;
    }

    if (ruta === "intelisis-ufe") {
      const doc = ubicacion.params.get("documento")?.trim() || undefined;
      const rawId = ubicacion.params.get("id_venta")?.trim();
      const idVenta = rawId && /^\d+$/.test(rawId) ? Number(rawId) : undefined;
      const desde = ubicacion.params.get("desde")?.trim() || undefined;
      const hasta = ubicacion.params.get("hasta")?.trim() || undefined;
      if (doc || idVenta || (desde && hasta)) {
        deepLinkSeq.current += 1;
        setUfeDeepLink({
          documento: doc,
          idVenta,
          desde,
          hasta,
          seq: deepLinkSeq.current,
        });
      }
    } else if (ruta === "terminales") {
      const desde = ubicacion.params.get("desde")?.trim();
      const hasta = ubicacion.params.get("hasta")?.trim();
      if (desde && hasta) {
        deepLinkSeq.current += 1;
        setTerminalesDeepLink({ desde, hasta, seq: deepLinkSeq.current });
      }
    }
  }, [ruta, ubicacion]);

  if (!ready) {
    return (
      <AppShell topbar={<TopBar actions={null} />}>
        <PageSkeleton />
      </AppShell>
    );
  }

  if (!user) {
    return (
      <AppShell topbar={<TopBar actions={null} />}>
        <LoginCard />
      </AppShell>
    );
  }

  const enComprobantes = ruta === "comprobantes";
  const enUfe = ruta === "intelisis-ufe";
  const enSeries = ruta === "series-sucursal";
  const enTerminales = ruta === "terminales";
  const enObservabilidad = ruta === "observabilidad";

  return (
    <OperationsProvider onAuthFailure={onAuthFailure}>
      <AppShell
        topbar={
          <TopBar
            nav={<PrimaryNav ruta={ruta} />}
            actions={<Account user={user} />}
          />
        }
      >
        {/*
          Las páginas quedan montadas al visitarse: cambiar de pestaña ya no
          desmonta los hooks de operación y no aborta procesos en curso.
        */}
        <div hidden={!enComprobantes} aria-hidden={!enComprobantes || undefined}>
          <ComprobantesPage onAuthFailure={onAuthFailure} />
        </div>

        {visitedUfe ? (
          <div hidden={!enUfe} aria-hidden={!enUfe || undefined}>
            <Suspense fallback={<PageSkeleton />}>
              <IntelisisUfePage
                onAuthFailure={onAuthFailure}
                activo={enUfe}
                deepLink={ufeDeepLink}
              />
            </Suspense>
          </div>
        ) : null}

        {visitedSeries ? (
          <div hidden={!enSeries} aria-hidden={!enSeries || undefined}>
            <Suspense fallback={<PageSkeleton />}>
              <SerieSucursalPage onAuthFailure={onAuthFailure} />
            </Suspense>
          </div>
        ) : null}

        {visitedTerminales ? (
          <div hidden={!enTerminales} aria-hidden={!enTerminales || undefined}>
            <Suspense fallback={<PageSkeleton />}>
              <TerminalesPage
                onAuthFailure={onAuthFailure}
                activo={enTerminales}
                deepLink={terminalesDeepLink}
              />
            </Suspense>
          </div>
        ) : null}

        {visitedObservabilidad ? (
          <div
            hidden={!enObservabilidad}
            aria-hidden={!enObservabilidad || undefined}
          >
            <Suspense fallback={<PageSkeleton />}>
              <ObservabilidadPage
                onAuthFailure={onAuthFailure}
                activo={enObservabilidad}
                vista={ubicacion.vista}
              />
            </Suspense>
          </div>
        ) : null}

        <OperationsHost />
      </AppShell>
    </OperationsProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <TooltipProvider delay={180}>
        <NotificationProvider>
          <Workspace />
        </NotificationProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
