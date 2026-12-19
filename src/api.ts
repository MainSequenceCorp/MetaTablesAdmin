import type { EntitySummary } from "@dev-mainsequence/command-center-sdk/resource";
/** MetaTables API transport. The SDK carries hosted requests to this API only. */
import { StaticSiteFastApiCredentialError } from "@dev-mainsequence/command-center-sdk/embed";
import { continuePlatformLogs, isPlatformCursor, readPlatformLogs } from "./platformLogs";
import { apiErrorDetail, schemaGraphRecord, tableQuery, tableRecord, updateRecord, updateRunRecord, type SchemaGraphApi, type TableApiRecord, type UpdateApiRecord } from "./apiContract";
import { InFlightReads } from "./inFlightReads";
import { withUpdaterNames, type PipelineDirection, type UpdatePipeline, type HistoricalRunGraph } from "./updatePipeline";
import type { AccessMapPayload } from "./accessMap";

export type Page<T> = {
  count: number;
  results: T[];
  next?: string | null;
  previous?: string | null;
};

export type RuntimeSourceInput = {
  display_name: string;
  class_type: "sqlite" | "postgresql" | "timescale_db" | "mysql" | "mssql";
  configuration: Record<string, string | number | boolean | null>;
};
/** The hosted runtime database as the deployment declares it: names, never secret values. */
export type RuntimeDatabaseDeclaration = {
  engine: "postgresql" | "timescale_db" | "mysql" | "mssql";
  uri_secret: string;
  default_schema: string | null;
  tls: {
    mode: "disable" | "require" | "verify-ca" | "verify-full";
    ca_secret: string | null;
    client_certificate_secret: string | null;
    client_key_secret: string | null;
  };
};
export type RuntimeBootstrap = {
  status: "unconfigured" | "migration_required" | "registration_required" | "migrating" | "ready" | "incompatible" | "unavailable";
  active: boolean;
  /** Local mode is configured in Settings; the hosted runtime database is declared by the deployment. */
  managed_by: "settings" | "deployment";
  declaration: RuntimeDatabaseDeclaration | null;
  can_configure: boolean;
  selected_source_uid: string | null;
  candidate: RuntimeSourceInput | null;
  error: string | null;
  current_revisions: string[];
  required_revisions: string[];
  pending_revisions: string[];
  migration_status: "unconfigured" | "up_to_date" | "pending" | "incompatible" | "unavailable" | "migrating" | null;
  migration_error: string | null;
};

export type RuntimeContext = {
  credential_store?: { provider: "unconfigured" | "sdk_secrets" | "local_encrypted";
    status: "uninitialized" | "unavailable" | "ready" | "managed"; error: string | null } | null;
  is_admin: boolean;
  user_uid?: string;
  local_mode: boolean;
  local_mode_available: boolean;
  runtime_instance_id: string | null;
  api_endpoint: string;
  hosted_environment: {
    uid: string | null;
    status: "verified" | "not_found" | "unavailable" | "not_configured";
    name: string | null;
    is_production: boolean | null;
    required_repository_branch: string | null;
  } | null;
  // The Harness Agent the API's branch deploys; older APIs omit it.
  hosted_agent?: {
    uid: string | null;
    status: "verified" | "not_found" | "unavailable" | "not_configured";
    name: string | null;
  } | null;
  git_source: Record<string, string> | null;
  data_source_selection: "local_workspace" | "catalog_default" | "runtime_override" | "runtime_binding";
  bootstrap: RuntimeBootstrap | null;
  data_source_error: string | null;
  data_source: {
    uid: string; class_type: string; status: string;
    display_name: string | null; storage_access_mode: string;
  } | null;
  dialect: "sqlite" | "postgresql" | "mysql" | "mssql" | null;
  paramstyle: "named" | "pyformat" | "qmark" | null;
  default_schema: string | null;
};

export type TableKind = "relational" | "time_index";
export type TableRecord = {
  uid: string;
  identifier?: string | null;
  physical_schema?: string | null;
  physical_table_name: string;
  relation_kind?: "table" | "view";
  description?: string | null;
  kind: TableKind;
  management_mode?: "platform_managed" | "external_registered";
  provisioning_status?: "reserved" | "active";
  /** Every namespace the table is in; a table can be in several (MetaTables ADR 0028). */
  namespaces?: TableNamespace[];
  data_source_uid?: string | null;
  data_source_name?: string | null;
  engine?: string | null;
  cadence?: string | null;
  created_at?: string | null;
  labels?: string[];
  /** Deep search only: columns whose name or logical name matched the query. */
  matched_columns?: string[];
};

export type TableSearchResult = { semantic: boolean; items: TableRecord[] };

type TableSearchApi = {
  semantic: boolean;
  results: { table: TableApiRecord; score: number; matched_columns: string[] }[];
};

export type TableColumn = {
  name: string;
  logical_name?: string | null;
  ordinal_position?: number;
  ordinal?: number;
  label?: string | null;
  data_type?: string | null;
  backend_type?: string | null;
  nullable?: boolean;
  primary_key?: boolean;
  unique?: boolean;
  description?: string | null;
};
export type TableIndex = {
  name: string;
  columns?: string[];
  unique?: boolean;
  method?: string | null;
  expression?: string | null;
};
export type TableForeignKey = {
  name: string;
  source_columns?: string[];
  target_table_uid?: string | null;
  target_columns?: string[];
  on_delete?: string | null;
};
export type TableDetail = TableRecord & {
  /** The caller's strongest role on the table and the actions it allows (MetaTables ADR 0024). */
  role?: AccessRole | null;
  allowed_actions?: string[];
  columns?: TableColumn[];
  indexes?: TableIndex[];
  foreign_keys?: TableForeignKey[];
  incoming_foreign_keys?: TableForeignKey[];
  protect_from_deletion?: boolean;
  contract_version?: string | null;
  generated_search_document?: boolean;
  capabilities?: {
    stats?: boolean;
    updates?: boolean;
    timescale_policies?: boolean;
    schema_graph?: boolean;
  };
  actions?: ResourceAction[];
};

export type ResourceAction = {
  id: string;
  label: string;
  enabled?: boolean;
  destructive?: boolean;
  confirmation?: string | null;
};

export type DataUpdateRecord = {
  uid: string;
  update_hash: string;
  output_table_uid?: string | null;
  output_table_identifier?: string | null;
  status?: string | null;
  last_update?: string | null;
  next_update?: string | null;
  scheduler?: string | null;
  source_code_hash?: string | null;
  created_at?: string | null;
};
export type DataUpdateDetail = DataUpdateRecord & {
  dependency_links_complete?: boolean;
  active_update?: boolean;
  error_on_last_update?: boolean;
  process_id?: number | null;
  priority?: number | null;
  last_actor_uid?: string | null;
  configuration?: Record<string, unknown> | null;
};
/** One run of a graph of updaters (MetaTables ADR 0031): its timing, outcome and heads. */
export type UpdateInvocation = {
  uid: string;
  started_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  outcome?: string;
  job_run_uid?: string | null;
  /** The heads the caller can read; `head_count` counts them all. */
  heads: { update_uid: string; label: string; update_hash?: string; state: string; run_uid: string | null }[];
  head_count: number;
  node_count: number;
};
export type UpdateRun = {
  uid: string;
  /** The invocation this execution is a node of; none for history without a saved graph. */
  invocation_uid?: string | null;
  /** Whether its node is a head of that invocation: nothing else in the graph depends on it. */
  invocation_head?: boolean;
  table_update_uid?: string;
  updater_label?: string;
  /** Tells apart two updaters of one class, which share `updater_label`. */
  update_hash?: string;
  graph_availability?: string;
  outcome?: string;
  job_run_uid?: string | null;
  started_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  result?: string | null;
  /** The runner's execution UUID, shared by every node of one execution (MetaTables ADR 0034). */
  execution_uid?: string | null;
  /** The platform trace of the request that started the run. */
  trace_id?: string | null;
  actor_uid?: string | null;
};
export type UpdateLogPage = {
  rows: UpdateLog[]; next_cursor: string | null; availability: string; truncated: boolean;
  run_statuses: Record<string, string>; start_time: string; end_time: string;
  /** Run UID to Job run UID, for each run whose lines are in the platform's log store (MetaTables ADR 0035). */
  job_run_uids?: Record<string, string>;
};
export type UpdateLog = {
  run_uid?: string;
  event?: string;
  uid?: string;
  timestamp?: string | null;
  level?: string | null;
  message?: string | null;
  source?: string | null;
  context?: Record<string, unknown> | null;
  /** A span's own fields, null on a line that is not one. `duration_ms` ends at `timestamp`. */
  parent_span_id?: string | null;
  duration_ms?: number | null;
  http_method?: string | null;
  route?: string | null;
  status_code?: number | null;
  outcome?: string | null;
  dependency_type?: string | null;
  dependency_name?: string | null;
};
/** The span fields of a log row, in the order a reader wants them. */
export const SPAN_FIELDS = ["http_method", "route", "status_code", "outcome", "duration_ms", "dependency_type", "dependency_name", "parent_span_id"] as const;

/** One namespace a table is in: `declared` by its application's code, or added by a person (`manual`). */
export type TableNamespace = { uid: string; name: string; source: "declared" | "manual" };
export type TableNamespaceChange = { uid: string; namespaces: TableNamespace[]; namespace_changes: { added: string[]; removed: string[] } };

export type NamespaceRecord = {
  uid: string;
  name: string;
  description?: string | null;
  relational_table_count?: number;
  time_index_table_count?: number;
  created_at?: string | null;
  visibility?: "public" | "private";
};
export type NamespaceTable = {
  uid: string;
  identifier?: string | null;
  physical_table_name?: string | null;
  kind: TableKind;
  created_at?: string | null;
};

export type GraphNode = { id: string; label: string; kind?: string; href?: string | null };
export type GraphEdge = { source: string; target: string; label?: string | null; on_delete?: string | null };
export type ResourceGraph = { nodes: GraphNode[]; edges: GraphEdge[] };

/** A user or Team as the caller sees it in the platform directory. A workload User has no name of its own. */
export type Principal = { uid: string; name: string; email?: string | null; identity_type?: "person" | "workload"; managed_by_caller?: boolean };
export type PrincipalSearch = { users: Principal[]; teams: Principal[] };
/** Roles are nested, weakest first; each includes every action of the roles before it. */
export const ACCESS_ROLES = ["metadata_viewer", "data_viewer", "data_writer", "editor", "owner"] as const;
export type AccessRole = typeof ACCESS_ROLES[number];
export type AccessObjectKind = "table" | "namespace";
/** A branch is a code repository branch: its role goes to every workload deployed from it (MetaTables ADR 0029). */
export type PrincipalKind = "user" | "team" | "branch";
/** How a binding was made: by a person, by registering the object, from the earlier model, or by its application's migration. */
export type GrantSource = "explicit" | "creator" | "converted" | "declared";
export type AccessAction = { action: string; level: "read" | "use" | "write" | "permissions"; covers: string };
/** What a role allows, what it can cause and what it does not include: shown before it is granted. */
export type AccessRoleDefinition = {
  role: AccessRole; actions: string[]; principals: ("user" | "workload" | "team" | "branch")[];
  summary: string; impact: string; not_included: string;
};
/** `GET /access/roles/`: object types, actions and roles with their texts. */
export type AccessRoleCatalog = {
  metatables: { actions: AccessAction[]; roles: { role: string; holder: string; actions: string[]; implicit: boolean; summary: string; impact: string; not_included: string }[] };
  namespaces: { actions: AccessAction[]; roles: AccessRoleDefinition[]; inheritance: string };
  tables: { actions: AccessAction[]; roles: AccessRoleDefinition[] };
};
/** One role granted to one principal on one object; `namespace` bindings are inherited by a table. */
export type AccessBinding = {
  uid: string; source: "direct" | "namespace"; principal_kind: PrincipalKind; principal_uid: string; role: AccessRole;
  granted_by_user_uid: string | null; created_at: string | null; updated_at: string | null; namespace_uid?: string;
  /** Older APIs omit it. */
  grant_source?: GrantSource;
};
/**
 * A binding that gives the caller (or an explained User) access; `admin` and `manager` are computed, never
 * stored. `manager`: the caller manages the namespace's creating workload, which gives `actions` and no role.
 */
export type AccessSource = {
  source: "direct" | "namespace" | "admin" | "manager"; role: AccessRole | null; principal_kind?: PrincipalKind; principal_uid?: string;
  grant_uid?: string; namespace_uid?: string | null; actions?: string[]; workload_user_uid?: string; grant_source?: GrantSource;
};
/** `GET .../access/me/`: anyone who can see the object. */
export type MyAccess = { role: AccessRole | null; allowed_actions: string[]; sources: AccessSource[]; revision: string };
/** `GET .../access/`: needs `get_access` (editor or owner). */
export type AccessDocument = {
  kind: AccessObjectKind; uid: string; revision: string; can_manage: boolean;
  bindings: AccessBinding[]; inherited: AccessBinding[]; me: MyAccess;
  /** The workload User whose registration created the namespace; null for tables and namespaces people created. */
  created_by_workload_uid: string | null;
  candidate_users: Principal[]; candidate_teams: Principal[];
};
export type PrincipalRef = { principal_kind: PrincipalKind; principal_uid: string };
/** Grants and revokes applied together, against the revision the caller read. */
export type AccessChanges = { revision: string; grant: (PrincipalRef & { role: AccessRole })[]; revoke: PrincipalRef[] };
export type AccessExplanation = {
  user_uid: string; action: string; allowed: boolean; role: AccessRole | null; sources: AccessSource[];
  unreadable_team_uids: string[]; admin_status: boolean | string; manager_status: boolean | string;
};
/** `GET /caller/`: the User the API admitted for the request, named as that User sees the directory. */
export type AdmittedCaller = {
  user_uid: string; name: string | null; email: string | null; identity_type: "person" | "workload" | null;
  is_admin: boolean; teams: { uid: string; name: string | null }[];
  identified_by: "caller_assertion" | "local_sdk_session" | "developer_sdk_session";
};
export type AccessEvent = { uid: string; actor_user_uid: string | null; principal_kind: string; principal_uid: string; previous_access: string | null; new_access: string | null; created_at: string; reason: string };

/** TimescaleDB stores each policy as a background job; `after: null` removes it. */
export type TimescalePolicy = {
  after: string | null;
  schedule_interval?: string | null;
  initial_start?: string | null;
  timezone?: string | null;
};
export type TimescalePolicyState = TimescalePolicy & { job_id: number | null };
export type TimescaleJob = {
  job_id: number;
  kind: "compression" | "retention" | "other";
  proc_name: string;
  table_uid: string | null;
  table_identifier: string | null;
  hypertable_schema: string | null;
  hypertable_name: string | null;
  scheduled: boolean;
  status: "Scheduled" | "Running" | "Paused" | "Failed";
  schedule_interval: string | null;
  last_run_status: string | null;
  last_run_started_at: string | null;
  last_successful_finish: string | null;
  next_start: string | null;
  total_runs: number | null;
  total_failures: number | null;
  last_error: string | null;
};
export type TimescaleTablePolicies = {
  table_uid: string;
  can_edit: boolean;
  /** `reason`: timescale_extension_missing, timescale_version_unsupported or timescale_not_hypertable. */
  eligibility: { eligible: boolean; reason: string | null; timescale_version: string | null };
  compression: TimescalePolicyState;
  retention: TimescalePolicyState;
  compression_settings: { segmentby: string[]; orderby: string };
  compression_stats: { total_chunks: number | null; compressed_chunks: number | null; before_bytes: number | null; after_bytes: number | null } | null;
  jobs: TimescaleJob[];
};
export type TimescalePoliciesUpdate = { compression: TimescalePolicy; retention: TimescalePolicy };
export type TimescaleJobsPage = {
  data_source_uid: string;
  timescale_version: string | null;
  policy_count: number;
  failed_count: number;
  jobs: TimescaleJob[];
};

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly missingRoute = false,
    /** The API's `detail`, for refusals that carry context such as a namespace's owners. */
    public readonly detail: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type HostedTransport = (path: string, init: RequestInit) => Promise<Response>;
let hostedTransport: HostedTransport | null = null;
let runtimeInstance: string | null = null;
// The API rejects requests stamped with a runtime instance it has replaced,
// for example after another tab activated a DataSource.
const RUNTIME_CHANGED = "API runtime changed; reload its context before continuing.";
const runtimeChangeListeners = new Set<() => void>();

/** Called when the API now serves a newer runtime than this page has loaded. */
export function onRuntimeChanged(listener: () => void) {
  runtimeChangeListeners.add(listener);
  return () => { runtimeChangeListeners.delete(listener); };
}
const inFlightReads = new InFlightReads();
let transportGeneration = 0;

/** Set only after the SDK validates a Command Center iframe handshake. */
export function setHostedMetaTablesTransport(transport: HostedTransport | null) {
  inFlightReads.invalidate();
  transportGeneration++;
  runtimeInstance = null;
  hostedTransport = transport;
}

function apiPath(path: string, query?: Record<string, string | number | boolean | undefined>) {
  const url = new URL(`/api/${path.replace(/^\//, "")}`, window.location.origin);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
  }
  return url.pathname + url.search;
}

async function request<T>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  options: {
    query?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const transport = hostedTransport;
  const instance = runtimeInstance;
  if (method === "GET") {
    const key = JSON.stringify([transportGeneration, instance, apiPath(path, options.query)]);
    return inFlightReads.run(key,
      signal => sendRequest<T>(method, path, { ...options, signal }, transport, instance), options.signal);
  }
  inFlightReads.invalidate();
  try {
    return await sendRequest<T>(method, path, options, transport, instance);
  } finally {
    inFlightReads.invalidate();
  }
}

async function sendRequest<T>(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  options: {
    query?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
    signal?: AbortSignal;
  },
  transport: HostedTransport | null,
  instance: string | null,
): Promise<T> {
  let response: Response;
  try {
    const resolvedPath = apiPath(path, options.query);
    const init: RequestInit = {
      method,
      headers: { Accept: "application/json", ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(instance && path !== "runtime-context/" ? { "X-MetaTables-Runtime-Instance": instance } : {}) },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    };
    response = transport
      ? await transport(resolvedPath.replace(/^\/api(?=\/|$)/, ""), init)
      : await fetch(resolvedPath, { ...init, credentials: "include" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if (error instanceof StaticSiteFastApiCredentialError) {
      const messages = {
        access_denied: "The hosted session cannot access the MetaTables API.",
        origin_not_allowed: "This site origin is not allowed to access the MetaTables API release.",
        release_unavailable: "The MetaTables API release is unavailable.",
        runtime_starting: "The MetaTables API runtime is starting. Retry in a moment.",
        temporarily_unavailable: "The MetaTables API is temporarily unavailable. Retry in a moment.",
        invalid_request: "The MetaTables API release configuration is invalid.",
        unsupported: "The Command Center host does not support delegated MetaTables API access.",
      };
      throw new ApiError(messages[error.code], 0);
    }
    throw new ApiError(transport
      ? "Could not reach the delegated MetaTables API release."
      : "Could not reach the MetaTables API. Check that the local API is running.", 0);
  }

  const raw = await response.text();
  let payload: unknown;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    throw new ApiError("The MetaTables API returned a response that is not JSON.", response.status);
  }
  if (!response.ok) {
    const detail = payload && typeof payload === "object" && "detail" in payload
      ? (payload as { detail: unknown }).detail
      : null;
    if (response.status === 409 && detail === RUNTIME_CHANGED) {
      // Adopt the API's current runtime instead of asking the user to reload.
      inFlightReads.invalidate();
      runtimeChangeListeners.forEach(listener => listener());
      throw new ApiError("The API runtime changed; reloading its context.", response.status);
    }
    const missingRoute = response.status === 404 && detail === "Not Found";
    const apiMessage = apiErrorDetail(detail);
    const message = missingRoute
      ? "The MetaTables API endpoint for this view is unavailable."
      : apiMessage !== null
        ? apiMessage
      : response.status === 502 || response.status === 503 || response.status === 504
        ? transport ? "The MetaTables API release is unavailable." : "The MetaTables API is unavailable. Check that the local service is running."
        : response.status === 401
          ? "The MetaTables API did not admit this request. Check its local or hosted authentication setup."
          : response.status === 403
            ? "You do not have permission to view this resource."
            : `MetaTables API request failed (${response.status}).`;
    throw new ApiError(message, response.status, missingRoute, detail);
  }
  return payload as T;
}

function page<T>(value: unknown): Page<T> {
  if (!value || typeof value !== "object") throw new ApiError("Invalid page response from MetaTables API.", 200);
  const result = value as Partial<Page<T>>;
  if (!Array.isArray(result.results) || typeof result.count !== "number") {
    throw new ApiError("Invalid page response from MetaTables API.", 200);
  }
  return result as Page<T>;
}

function mapPage<T, U>(value: Page<T>, project: (row: T) => U): Page<U> {
  return { ...value, results: value.results.map(project) };
}

export type { SourceConfiguration, SourceEngine } from "./sourceConfiguration";
import type { SourceConfiguration, SourceEngine } from "./sourceConfiguration";
export type SourcePatch = {
  display_name?: string; configuration?: SourceConfiguration;
  storage_access_mode?: string; is_default?: boolean;
  password?: string;
};
export type SourceCreate = SourcePatch & {
  display_name: string; class_type: SourceEngine; configuration: SourceConfiguration;
};
export type SourceSummary = EntitySummary & { extensions?: { runtime_managed?: boolean } };
export type DatabasePermissionStatus = {
  status: "ready" | "pending" | "repair_required";
  sql_enabled: boolean;
  synchronization_pending: boolean;
  data_source_uid: string;
  data_source_name: string;
  engine: string;
  enforcement: "sqlite_authorizer" | "database_roles";
  last_check?: SecurityCheck | null;
  active_tables: number;
  covered_tables: number;
  missing_policies: number;
  tables: { uid: string; name: string; schema: string | null; policy_present: boolean; writes_supported: boolean }[];
};
/** The last full security check: daily, or run by an admin (MetaTables ADR 0023). */
export type SecurityCheck = {
  trigger: "schedule" | "admin";
  outcome: "running" | "passed" | "repaired" | "failed";
  started_at: string;
  finished_at?: string;
  statements?: number;
  error?: string;
};
/** Hosted starts the check Job; Local runs the check in the request. */
export type SecurityCheckRun =
  | { status: "started"; job_uid: string; requested_at: string }
  | { status: "finished"; last_check: SecurityCheck };
export type SourceQueryResult = {
  ok: boolean; results: Record<string, unknown>[]; row_count: number;
  truncated: boolean; max_rows: number; error: string | null;
};
export type SourceRecord = {
  uid: string; display_name: string; class_type: string; status: string;
  storage_access_mode: string; is_default: boolean; can_manage: boolean; can_import?: boolean;
  configuration: SourceConfiguration | null;
};
export type RelationImportRequest = {
  data_source_uid: string; physical_schema?: string | null; namespace?: string | null;
  relation_names?: string[]; exclude_relation_names?: string[]; include_views?: boolean;
  follow_foreign_keys?: boolean; refresh_existing?: boolean; dry_run?: boolean; strict?: boolean;
};
export type DiscoveredRelation = {
  name: string; relation_kind: "table" | "view"; meta_table_uid: string | null;
  importable: boolean; blocked_reason: string | null;
};
export type RelationDiscovery = { data_source_uid: string; physical_schema: string; relations: DiscoveredRelation[] };
export type RelationImportResult = {
  ok: boolean; committed: boolean; dry_run: boolean; counts: Record<string, number>;
  relations: { name: string; relation_kind: string | null; status: string; error?: string; meta_table_uid: string | null }[];
  warnings: { code: string; name: string }[]; stale: { name: string; meta_table_uid: string; reason: string }[];
};
export type RelationReadRequest = {
  columns?: string[]; filters?: { column: string; operator?: "eq" | "ne" | "lt" | "le" | "gt" | "ge" | "in" | "is_null"; value: unknown }[];
  order_by?: { column: string; direction: "asc" | "desc" }[]; limit?: number; offset?: number;
};
export type RelationRowsResult = { rows: Record<string, unknown>[]; columns: string[]; has_more: boolean; limit: number; offset: number };
const accessBase = (kind: AccessObjectKind, uid: string) => `${kind === "table" ? "meta-tables" : "namespaces"}/${encodeURIComponent(uid)}`;

/**
 * A page of logs. The API returns a local runtime's rows itself. For a hosted run it returns the
 * run's Job run, and the lines are read from the platform as the signed-in person (ADR 0035).
 */
async function logPage(path: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) {
  if (isPlatformCursor(query.cursor)) return continuePlatformLogs(query);
  const page = await request<UpdateLogPage>("GET", path, { query, signal });
  return Object.keys(page.job_run_uids ?? {}).length ? readPlatformLogs(page, query, signal) : page;
}

export const metaTablesApi = {
  discoverSourceRelations: (uid: string, physicalSchema?: string, signal?: AbortSignal) => request<RelationDiscovery>("GET", `data-sources/${encodeURIComponent(uid)}/relations/`, { query: { physical_schema: physicalSchema || undefined }, signal }),
  importRelations: (body: RelationImportRequest, signal?: AbortSignal) => request<RelationImportResult>("POST", "meta-tables/import-from-data-source/", { body, signal }),
  refreshRelation: (uid: string) => request<{ ok: boolean }>("POST", `meta-tables/${encodeURIComponent(uid)}/introspect/`, { body: {} }),
  readRelation: (uid: string, body: RelationReadRequest, signal?: AbortSignal) => request<RelationRowsResult>("POST", `meta-tables/${encodeURIComponent(uid)}/read/`, { body, signal }),
  configureRuntimeSource: (body: RuntimeSourceInput) => request<RuntimeBootstrap>("POST", "runtime-bootstrap/configure/", { body }),
  migrateRuntimeSource: () => request<RuntimeBootstrap>("POST", "runtime-bootstrap/migrate/"),
  activateRuntimeSource: () => request<RuntimeBootstrap>("POST", "runtime-bootstrap/activate/"),
  destroyLocalRuntime: (path: string, confirmation: string) => request<RuntimeBootstrap>("POST", "runtime-bootstrap/destroy-local/", { body: { path, confirmation } }),
  runtimeContext: async (signal?: AbortSignal) => {
    const generation = transportGeneration;
    const context = await request<RuntimeContext>("GET", "runtime-context/", { signal });
    if (!signal?.aborted && generation === transportGeneration && runtimeInstance !== context.runtime_instance_id) {
      inFlightReads.invalidate();
      runtimeInstance = context.runtime_instance_id;
    }
    return context;
  },
  caller: (signal?: AbortSignal) => request<AdmittedCaller>("GET", "caller/", { signal }),
  sources: (search: string, offset: number, signal?: AbortSignal, limit = 25) => request<Page<SourceRecord>>("GET", "data-sources/", { query: { search, limit, offset }, signal }),
  sourceSummary: (uid: string, signal?: AbortSignal) => request<SourceSummary>("GET", `data-sources/${encodeURIComponent(uid)}/summary/`, { signal }),
  source: (uid: string, signal?: AbortSignal) => request<SourceRecord>("GET", `data-sources/${encodeURIComponent(uid)}/`, { signal }),
  createSource: (body: SourceCreate) => request<SourceRecord>("POST", "data-sources/", { body }),
  testSourceConnection: async (body: SourceCreate) => {
    try {
      return await request<{ ok: boolean; message: string }>("POST", "data-sources/test-connection/", { body });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
        throw new ApiError("The running MetaTables API does not support this connection test. Restart or update the API, then retry.", error.status);
      }
      throw error;
    }
  },
  updateSource: (uid: string, body: SourcePatch) => request<SourceRecord>("PATCH", `data-sources/${encodeURIComponent(uid)}/`, { body }),
  validateSource: (uid: string) => request<SourceRecord>("POST", `data-sources/${encodeURIComponent(uid)}/validate/`, { body: {} }),
  deleteSource: (uid: string) => request<null>("DELETE", `data-sources/${encodeURIComponent(uid)}/`),
  timescaleJobs: (uid: string, signal?: AbortSignal) => request<TimescaleJobsPage>("GET", `data-sources/${encodeURIComponent(uid)}/timescale-jobs/`, { signal }),
  runSourceQuery: (uid: string, sql: string, maxRows: number, offset = 0, signal?: AbortSignal) =>
    request<SourceQueryResult>("POST", "meta-tables/run-query/", {
      body: { data_source_uid: uid, sql, limits: { max_rows: maxRows, offset, statement_timeout_ms: 15000 } }, signal,
    }),
  listTables: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    mapPage(page<TableApiRecord>(await request("GET", "meta-tables/", { query: tableQuery(query), signal })), tableRecord),
  table: async (uid: string, signal?: AbortSignal) => tableRecord(await request<TableApiRecord>("GET", `meta-tables/${encodeURIComponent(uid)}/`, { signal })),
  listTimeIndexTables: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) =>
    mapPage(page<TableApiRecord>(await request("GET", "time-index-meta-tables/", { query: tableQuery(query), signal })), tableRecord),
  timeIndexTable: async (uid: string, signal?: AbortSignal) => tableRecord(await request<TableApiRecord>("GET", `time-index-meta-tables/${encodeURIComponent(uid)}/`, { signal })),
  /** Deep search: ranks visible tables by meaning and columns (ADR 0018), in rank order. */
  searchTables: async (query: Record<string, string | number | undefined>, timeIndexOnly: boolean, signal?: AbortSignal): Promise<TableSearchResult> => {
    const { offset: _offset, ordering: _ordering, ...rest } = query;
    const response = await request<TableSearchApi>("GET", `${timeIndexOnly ? "time-index-meta-tables" : "meta-tables"}/search/`, { query: tableQuery(rest), signal });
    return {
      semantic: response.semantic,
      items: response.results.map(hit => ({ ...tableRecord(hit.table), matched_columns: hit.matched_columns })),
    };
  },
  tableDescription: (uid: string, signal?: AbortSignal) => request<{ content: string }>("GET", `meta-tables/${encodeURIComponent(uid)}/search-document/`, { signal }),
  tableGraph: async (uid: string, depth: number, incoming: boolean, signal?: AbortSignal) => schemaGraphRecord(await request<SchemaGraphApi>("GET", `meta-tables/${encodeURIComponent(uid)}/schema-graph`, { query: { depth, include_incoming: incoming }, signal })),
  tableSchemaGraph: (uid: string, depth: number, incoming: boolean, signal?: AbortSignal) => request<SchemaGraphApi>("GET", `meta-tables/${encodeURIComponent(uid)}/schema-graph`, { query: { depth, include_incoming: incoming }, signal }),
  tableStats: (uid: string, signal?: AbortSignal) => request<Record<string, unknown>>("GET", `meta-tables/${encodeURIComponent(uid)}/stats`, { signal }),
  tableUpdates: async (uid: string, offset: number, signal?: AbortSignal, limit = 25) => mapPage(page<UpdateApiRecord>(await request("GET", "time-index-table-updates/", { query: { output_table__uid: uid, limit, offset }, signal })), updateRecord),
  tableUpdatePipeline: async (uid: string, signal?: AbortSignal, options: { direction?: PipelineDirection; updateUid?: string } = {}) => withUpdaterNames(await request<UpdatePipeline>("GET", `meta-tables/${encodeURIComponent(uid)}/update-graph/`, { query: { direction: options.direction, update_uid: options.updateUid }, signal })),
  timescalePolicies: (uid: string, signal?: AbortSignal) => request<TimescaleTablePolicies>("GET", `meta-tables/${encodeURIComponent(uid)}/timescale-policies/`, { signal }),
  saveTimescalePolicies: (uid: string, body: TimescalePoliciesUpdate) => request<TimescaleTablePolicies>("PUT", `meta-tables/${encodeURIComponent(uid)}/timescale-policies/`, { body }),
  securityResources: (search: string, offset: number, signal?: AbortSignal) => request<{ tables: Principal[]; namespaces: Principal[] }>("GET", "security/resources/", { query: { search, offset }, signal }),
  databasePermissionStatus: (signal?: AbortSignal) => request<DatabasePermissionStatus>("GET", "security/database-permissions/", { signal }),
  runSecurityCheck: () => request<SecurityCheckRun>("POST", "security/checks/"),
  searchPrincipals: (search: string, signal?: AbortSignal) => request<PrincipalSearch>("GET", "security/principals/", { query: { search }, signal }),
  accessRoles: (signal?: AbortSignal) => request<AccessRoleCatalog>("GET", "access/roles/", { signal }),
  access: (kind: AccessObjectKind, uid: string, signal?: AbortSignal) => request<AccessDocument>("GET", `${accessBase(kind, uid)}/access/`, { signal }),
  myAccess: (kind: AccessObjectKind, uid: string, signal?: AbortSignal) => request<MyAccess>("GET", `${accessBase(kind, uid)}/access/me/`, { signal }),
  changeAccess: (kind: AccessObjectKind, uid: string, changes: AccessChanges) => request<AccessDocument>("POST", `${accessBase(kind, uid)}/access/changes/`, { body: changes }),
  explainAccess: (kind: AccessObjectKind, uid: string, action: string, userUid?: string, signal?: AbortSignal) => request<AccessExplanation>("GET", `${accessBase(kind, uid)}/access/explain/`, { query: { action, user_uid: userUid }, signal }),
  tableAccessHistory: (uid: string, signal?: AbortSignal) => request<AccessEvent[]>("GET", `meta-tables/${encodeURIComponent(uid)}/access-history/`, { signal }),
  /** Admin only; history survives the object's deletion. */
  securityAccessHistory: (kind: AccessObjectKind, uid: string, signal?: AbortSignal) => request<AccessEvent[]>("GET", "security/access-history/", { query: { kind, uid }, signal }),
  preflightTableAction: (uid: string, action: string) => request<{ summary: string; affected_count?: number }>("POST", `meta-tables/${encodeURIComponent(uid)}/actions/${encodeURIComponent(action)}/preflight`),
  executeTableAction: (uid: string, action: string) => request<{ message?: string }>("POST", `meta-tables/${encodeURIComponent(uid)}/actions/${encodeURIComponent(action)}/execute`),
  listUpdates: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) => mapPage(page<UpdateApiRecord>(await request("GET", "time-index-table-updates/", { query, signal })), updateRecord),
  update: async (uid: string, signal?: AbortSignal) => updateRecord(await request<UpdateApiRecord>("GET", `time-index-table-updates/${encodeURIComponent(uid)}/`, { signal })),
  updateRuns: async (uid: string, offset: number, signal?: AbortSignal, limit = 25) => mapPage(page<Parameters<typeof updateRunRecord>[0]>(await request("GET", "table-update-runs/", { query: { table_update_uid: uid, limit, offset }, signal })), updateRunRecord),
  tableRuns: async (uid: string, offset: number, signal?: AbortSignal, limit = 25) => mapPage(page<Parameters<typeof updateRunRecord>[0]>(await request("GET", "table-update-runs/", { query: { output_table_uid: uid, limit, offset }, signal })), updateRunRecord),
  listRuns: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) => mapPage(page<Parameters<typeof updateRunRecord>[0]>(await request("GET", "table-update-runs/", { query, signal })), updateRunRecord),
  run: async (uid: string, signal?: AbortSignal) => updateRunRecord(await request<Parameters<typeof updateRunRecord>[0]>("GET", `table-update-runs/${encodeURIComponent(uid)}/`, { signal })),
  /**
   * End a run whose process stopped without reporting its end: it is recorded as failed and
   * its updater is free to run again. The API asks for editor or owner on the updater's table.
   */
  endRunAsFailed: (updateUid: string, runUid: string) => request<unknown>("PATCH",
    `time-index-table-updates/${encodeURIComponent(updateUid)}/set-end-of-execution/`,
    { body: { table_update_run_uid: runUid, error_on_update: true, reason: "process_stopped" } }),
  runGraph: async (uid: string, signal?: AbortSignal) => withUpdaterNames(await request<HistoricalRunGraph>("GET", `table-update-runs/${encodeURIComponent(uid)}/graph/`, { signal })),
  listInvocations: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) => page<UpdateInvocation>(await request("GET", "update-invocations/", { query, signal })),
  /** The same whole graph a run of the invocation returns, with no run selected. */
  invocationGraph: async (uid: string, signal?: AbortSignal) => withUpdaterNames(await request<HistoricalRunGraph>("GET", `update-invocations/${encodeURIComponent(uid)}/graph/`, { signal })),
  invocationLogs: (uid: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) => logPage(
    `table-update-runs/${encodeURIComponent(uid)}/invocation-logs/`, query, signal),
  updateLogs: async (uid: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) => logPage(
    `time-index-table-updates/${encodeURIComponent(uid)}/logs/`, { limit: 50, ...query }, signal),
  listNamespaces: async (query: Record<string, string | number | undefined>, signal?: AbortSignal) => page<NamespaceRecord>(await request("GET", "namespaces/", { query, signal })),
  namespace: (uid: string, signal?: AbortSignal) => request<NamespaceRecord>("GET", `namespaces/${encodeURIComponent(uid)}/`, { signal }),
  namespaceTables: async (uid: string, query: Record<string, string | number | undefined>, signal?: AbortSignal) => mapPage(page<TableApiRecord>(await request("GET", `namespaces/${encodeURIComponent(uid)}/tables/`, { query, signal })), tableRecord),
  /** Any person creates a namespace whose name is free and becomes its owner. */
  createNamespace: (body: { name: string; description?: string | null }) => request<NamespaceRecord>("POST", "namespaces/", { body }),
  /** Add the table to existing namespaces and remove it from others, in one request. */
  changeTableNamespaces: (uid: string, body: { add?: string[]; remove?: string[] }) =>
    request<TableNamespaceChange>("POST", `meta-tables/${encodeURIComponent(uid)}/namespaces/changes/`, { body }),
  namespaceAccessMap: (uid: string, relationships: boolean, signal?: AbortSignal) => request<AccessMapPayload>("GET", `namespaces/${encodeURIComponent(uid)}/access-map/`, { query: { relationships: relationships || undefined }, signal }),
};
