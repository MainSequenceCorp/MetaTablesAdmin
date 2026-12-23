import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { matchPath, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { createStaticSiteIframeClient, type StaticSiteIframeClient } from "@dev-mainsequence/command-center-sdk/embed";
import { ApplicationStatusScreen } from "@dev-mainsequence/command-center-sdk/feedback";
import { ApplicationPage, ApplicationPageStack } from "@dev-mainsequence/command-center-sdk/layout";
import {
  ApplicationNavigationShell,
  ApplicationNavigationPanelShell,
  findNavigationDestination,
  type NavigationIntent,
} from "@dev-mainsequence/command-center-sdk/navigation";
import { applyThemePresetToRoot, mainSequenceTheme, quartzLightTheme, resolveCommandCenterThemeById } from "@dev-mainsequence/command-center-sdk/theme";
import { setHostedMetaTablesTransport } from "./api";
import { localProxySender, setPlatformSender } from "./platformLogs";
import { ASSISTANT_NAME, assistantConfiguration, hostedAssistant, isAssistantPath } from "./assistant/config";
import { useAssistantRoutes, useDockedRail } from "./assistant/routes";
import { adminNavigation, metatablesNavigation, navigationApplications, userGuideNavigation } from "./metatablesNavigation";
import { adminPaths, resourceForPath, resourceLabels, type Resource } from "./navigation";
import { DataUpdatesPage } from "./pages/DataUpdatesPage";
import { RunsPage } from "./pages/RunsPage";
import { NamespacesPage } from "./pages/NamespacesPage";
import { DataSourcesPage } from "./pages/DataSourcesPage";
import { TablesPage } from "./pages/TablesPage";
import { SecurityPage } from "./pages/SecurityPage";
import { SettingsPage } from "./pages/SettingsPage";
import { CallerIdentity } from "./CallerIdentity";
import { DataSourceConfigurationError, RuntimeContextProvider, useRuntimeContext } from "./runtimeContext";
import { embedOriginMismatch, trustedCommandCenterOrigins } from "./embedOrigin";

type PageResource = Resource;
type RuntimeState = { status: "loading" | "ready" | "error"; message: string; generation: number };
type HostConnection = { client: StaticSiteIframeClient | null; userUid: string | null };
// How the page was opened; the Analyst and its Environment come from the API's runtime context.
type AssistantSetup = { launch: { embedded: boolean; search: string }; host: HostConnection };

const AssistantExperience = lazy(() => import("./assistant/Assistant").then(module => ({ default: module.AssistantExperience })));

function useMetaTablesRuntime(): RuntimeState & { host: HostConnection } {
  const localDirect = import.meta.env.DEV && window.parent === window;
  const [state, setState] = useState<RuntimeState>(localDirect
    ? { status: "ready", message: "", generation: 0 }
    : { status: "loading", message: "Waiting for Command Center context.", generation: 0 });
  const [host, setHost] = useState<HostConnection>({ client: null, userUid: null });
  const userUid = useRef<string | null>(null);

  useEffect(() => {
    if (localDirect) {
      // A developer API can serve as hosted: its runs' logs are read through the Vite platform proxy.
      setPlatformSender(localProxySender);
      return () => setPlatformSender(null);
    }
    if (window.parent === window) {
      setState({ status: "error", message: "This deployed site needs the trusted Command Center embed to reach the MetaTables API.", generation: 0 });
      return;
    }
    const hostOrigins = trustedCommandCenterOrigins(
      import.meta.env.VITE_COMMAND_CENTER_ORIGINS,
      import.meta.env.VITE_COMMAND_CENTER_ORIGIN,
    );
    const releaseUid = import.meta.env.VITE_METATABLES_RESOURCE_RELEASE_UID?.trim();
    if (hostOrigins.length === 0) {
      setState({ status: "error", message: "The platform did not supply a valid Command Center origin for this Vite deployment.", generation: 0 });
      return;
    }
    if (!releaseUid) {
      setState({ status: "error", message: "This site is not bound to a deployed MetaTables API release yet.", generation: 0 });
      return;
    }
    const mismatch = embedOriginMismatch(hostOrigins, window.location.ancestorOrigins);
    if (mismatch) {
      setState({ status: "error", message: mismatch, generation: 0 });
      return;
    }
    let receivedContext = false;
    const client = createStaticSiteIframeClient({
      channel: "mainsequence.metatables-admin",
      hostOrigins,
      parentWindow: window.parent,
      onContext(context) {
        const userChanged = userUid.current !== context.userUid;
        const identityChanged = !receivedContext || userChanged;
        receivedContext = true;
        const theme = resolveCommandCenterThemeById(context.themeId)
          ?? (context.themeMode === "dark" ? mainSequenceTheme : quartzLightTheme);
        applyThemePresetToRoot(document.documentElement, { theme });
        if (identityChanged) {
          setHostedMetaTablesTransport((path, init) => client.fetchFastApi({ resourceReleaseUid: releaseUid, path }, init));
          setPlatformSender(request => client.sendPlatformRequest(request));
          setHost({ client, userUid: context.userUid });
        }
        setState((current) => ({ status: "ready", message: "", generation: current.generation + (userChanged ? 1 : 0) }));
        userUid.current = context.userUid;
      },
    });
    const handleMessage = (event: MessageEvent<unknown>) => client.handleMessage(event);
    window.addEventListener("message", handleMessage);
    const timeout = window.setTimeout(() => {
      if (!receivedContext) setState({ status: "error", message: `Command Center at ${hostOrigins.join(" or ")} did not initialize this embed.`, generation: 0 });
    }, 10000);
    client.announceReady();
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", handleMessage);
      setHostedMetaTablesTransport(null);
      setPlatformSender(null);
      setHost({ client: null, userUid: null });
      client.dispose();
    };
  }, [localDirect]);

  return { ...state, host };
}

function ResourceRoute({ resource }: { resource: PageResource }) {
  const { uid } = useParams();
  const [search] = useSearchParams();
  const tab = search.get("tab");
  return <ApplicationPageStack>
    {resource === "data-sources" ? <DataSourcesPage key={uid ?? "list"} uid={uid ?? null} /> : resource === "tables" || resource === "time-index-meta-tables" ? <TablesPage key={resource} resource={resource} uid={uid ?? null} tab={tab} />
      : resource === "data-updates" ? <DataUpdatesPage uid={uid ?? null} tab={tab} />
        : resource === "runs" ? <RunsPage key={uid ?? "list"} uid={uid ?? null} />
        : <NamespacesPage uid={uid ?? null} tab={tab} />}
  </ApplicationPageStack>;
}

function RequireAdministrator() {
  const { runtime } = useRuntimeContext();
  if (runtime.is_admin !== true) return <ApplicationStatusScreen variant="contained" title="Admin access required"
    message="Application Settings and Security require platform admin access. Owners manage access on each table's and namespace's Access panel." state="error" />;
  return <Outlet />;
}

function RuntimeConfiguredRoutes() {
  const { runtime } = useRuntimeContext();
  const navigate = useNavigate();
  if (!runtime.data_source || runtime.data_source_error) {
    return <ApplicationPageStack><DataSourceConfigurationError onSettings={() => navigate(adminPaths.settings)} /></ApplicationPageStack>;
  }
  return <Outlet />;
}

function LegacyRouteRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate replace to={`${to}${search}${hash}`} />;
}

function AuthorizedApplication({ assistant }: { assistant?: AssistantSetup }) {
  const { runtime } = useRuntimeContext();
  const isAdmin = runtime.is_admin === true;
  const applications = isAdmin ? navigationApplications : [metatablesNavigation];
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const resource = resourceForPath(location.pathname);
  const adminRoute = Boolean(matchPath("/admin/*", location.pathname));
  const adminDestination = matchPath(`${adminPaths.security}/*`, location.pathname) ? "security" : "settings";
  const activeApplicationId = isAdmin && adminRoute ? adminNavigation.id : metatablesNavigation.id;
  const activeDestinationId = `metatables.${isAdmin && adminRoute ? adminDestination : resource}`;
  const [openApplicationId, setOpenApplicationId] = useState<string | null>(activeApplicationId);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const assistantRoute = isAssistantPath(location.pathname);
  const assistantRoutes = useAssistantRoutes();
  const dockedRail = useDockedRail();
  const [assistantPageSlot, setAssistantPageSlot] = useState<HTMLElement | null>(null);
  const [assistantRailSlot, setAssistantRailSlot] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setOpenApplicationId(activeApplicationId);
  }, [activeApplicationId]);

  useEffect(() => {
    const title = assistantRoute ? ASSISTANT_NAME : adminRoute ? !isAdmin ? "Admin access required" : adminDestination === "security" ? "Security"
      : "Settings" : resourceLabels[resource];
    document.title = `${title} · MetaTables Admin`;
  }, [resource, adminRoute, adminDestination, isAdmin, assistantRoute]);

  function handleNavigate(intent: NavigationIntent) {
    const application = applications.find(item => item.id === intent.applicationId);
    const selected = application && findNavigationDestination(application, intent.destinationId);
    if (selected?.destination.href) {
      setOpenApplicationId(intent.applicationId);
      navigate(selected.destination.href);
    }
  }

  const content = <ApplicationPage as="main" maxWidth="full" className="metatables-page">
    <CallerIdentity hostUserUid={assistant?.host.userUid ?? null} />
    <Routes>
      <Route path="/" element={<Navigate replace to="/tables" />} />
      <Route path="/settings" element={<LegacyRouteRedirect to={adminPaths.settings} />} />
      <Route path="/security" element={<LegacyRouteRedirect to={adminPaths.security} />} />
      <Route path="/admin" element={<RequireAdministrator />}>
        <Route index element={<Navigate replace to={adminPaths.settings} />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route element={<RuntimeConfiguredRoutes />}>
          <Route path="security" element={<SecurityPage />} />
        </Route>
        <Route path="*" element={<ApplicationStatusScreen variant="contained" title="Page not found" message="This page does not exist." state="error" />} />
      </Route>
      <Route element={<RuntimeConfiguredRoutes />}>
        <Route path="/tables" element={<ResourceRoute resource="tables" />} />
        <Route path="/tables/:uid" element={<ResourceRoute resource="tables" />} />
        <Route path="/time-index-meta-tables" element={<ResourceRoute resource="time-index-meta-tables" />} />
        <Route path="/time-index-meta-tables/:uid" element={<ResourceRoute resource="time-index-meta-tables" />} />
        <Route path="/data-updates" element={<ResourceRoute resource="data-updates" />} />
        <Route path="/data-updates/:uid" element={<ResourceRoute resource="data-updates" />} />
        <Route path="/runs" element={<ResourceRoute resource="runs" />} />
        <Route path="/runs/:uid" element={<ResourceRoute resource="runs" />} />
        <Route path="/namespaces" element={<ResourceRoute resource="namespaces" />} />
        <Route path="/namespaces/:uid" element={<ResourceRoute resource="namespaces" />} />
      </Route>
      <Route path="/data-sources" element={<ResourceRoute resource="data-sources" />} />
      <Route path="/data-sources/:uid" element={<ResourceRoute resource="data-sources" />} />
      <Route path="*" element={<ApplicationStatusScreen variant="contained" title="Page not found" message="This page does not exist." state="error" />} />
    </Routes>
  </ApplicationPage>;

  // A non-admin has one work area. Do not mount an Admin rail, panel or destination.
  const renderShell = (page: ReactNode) => !isAdmin ? <ApplicationNavigationPanelShell application={metatablesNavigation}
    activeDestinationId={activeDestinationId} menuOpen={menuOpen} onMenuOpenChange={setMenuOpen}
    onNavigate={handleNavigate} panelWidth="254px" presentation="auto" showDestinationDescriptions>
    {page}
  </ApplicationNavigationPanelShell> : <ApplicationNavigationShell
    activeApplicationId={activeApplicationId}
    activeDestinationId={activeDestinationId}
    applications={applications}
    footerApplications={[userGuideNavigation]}
    collapsed={railCollapsed}
    onCollapsedChange={setRailCollapsed}
    expandedWidth="160px"
    menuOpen={menuOpen}
    onMenuOpenChange={setMenuOpen}
    onNavigate={handleNavigate}
    openApplicationId={openApplicationId === null || applications.some(item => item.id === openApplicationId) ? openApplicationId : activeApplicationId}
    onOpenApplicationChange={applicationId => {
      if (applicationId === userGuideNavigation.id) window.location.assign(userGuideNavigation.href);
      else setOpenApplicationId(applicationId);
    }}
    overlayTrigger="floating"
    panelWidth="254px"
    presentation="auto"
    showDestinationDescriptions
  >
    {page}
  </ApplicationNavigationShell>;

  // The page keeps one place in the tree whatever the assistant does: loading its module, connecting,
  // or opening its rail never remounts the page or refetches its data. The assistant draws into slots.
  const railShown = assistantRoutes.railOpen && !assistantRoutes.expanded;
  const slots = { page: assistantRoute ? assistantPageSlot : null, rail: assistantRailSlot };
  return <>
    <div className={`metatables-assistant-layout${railShown && dockedRail ? " metatables-assistant-layout--rail" : ""}`}>
      <div className="metatables-assistant-layout__app">
        {renderShell(assistant && assistantRoute ? <div ref={setAssistantPageSlot} className="metatables-assistant-slot" /> : content)}
      </div>
      <div ref={setAssistantRailSlot} className="metatables-assistant-slot" />
    </div>
    {/* The MetaTables Analyst reads as the person it serves, so every person gets the assistant. */}
    {assistant && <Suspense fallback={slots.page && createPortal(<ApplicationStatusScreen variant="contained" state="loading"
      title="Preparing the assistant" message={`Loading the ${ASSISTANT_NAME}.`} />, slots.page)}>
      <AssistantExperience config={assistantConfiguration(assistant.launch.embedded, assistant.launch.search, hostedAssistant(runtime))}
        hostClient={assistant.host.client} hostUserUid={assistant.host.userUid} runtimeUserUid={runtime.user_uid ?? null}
        routes={assistantRoutes} docked={dockedRail} slots={slots} />
    </Suspense>}
  </>;
}

export default function App() {
  const runtime = useMetaTablesRuntime();
  const [assistantLaunch] = useState(() => ({ embedded: window.parent !== window, search: window.location.search }));
  if (runtime.status !== "ready") return <ApplicationStatusScreen
    variant="viewport"
    title={runtime.status === "error" ? "MetaTables Admin unavailable" : "Preparing MetaTables Admin"}
    message={runtime.message}
    state={runtime.status === "error" ? "error" : "loading"}
    action={runtime.status === "error" ? { label: "Retry", onSelect: () => window.location.reload() } : undefined}
  />;
  return <RuntimeContextProvider key={runtime.generation}><AuthorizedApplication assistant={{ launch: assistantLaunch, host: runtime.host }} /></RuntimeContextProvider>;
}
