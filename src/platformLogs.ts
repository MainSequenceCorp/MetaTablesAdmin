import type { UpdateLog, UpdateLogPage } from "./api";

/**
 * A hosted run's logs, read from the platform as the signed-in person (MetaTables ADR 0035).
 *
 * The MetaTables API answers a hosted log read with `platform` and each run's Job run. The
 * lines are in the platform's log store. This page asks for them through the Command Center
 * host, which sends the request with the person's own credential, so the platform decides
 * whether that person may read the Job run.
 */
export type PlatformSender = (request: Request) => Promise<Response>;
type Query = Record<string, string | number | undefined>;
type Snapshot = {
  signature: string; rows: UpdateLog[]; statuses: Record<string, string>; jobRunUids: Record<string, string>;
  truncated: boolean; startTime: string; endTime: string;
};

export const MAX_PLATFORM_PAGES = 20;
const MAX_ROWS = 10000;
const MAX_SNAPSHOTS = 32;
const CURSOR_PREFIX = "platform:";
const CONTEXT_KEYS = ["data", "operation_uid", "trace_id", "span_id", "exception", "job_run_uid"] as const;
const SPAN_TEXT = ["parent_span_id", "http_method", "route", "outcome", "dependency_type", "dependency_name"] as const;

let sender: PlatformSender | null = null;
const snapshots = new Map<string, Snapshot>();

/** Set once Command Center initialized the embed; null for a direct link, which has no host. */
export function setPlatformSender(next: PlatformSender | null) {
  sender = next;
  snapshots.clear();
}

/** The host's sender for other platform reads made as the signed-in person; null without one. */
export const platformSender = () => sender;

/**
 * Local development outside Command Center: the Vite dev server's platform proxy sends the
 * request with the developer's own sign-in. Only the path, the query and `accept` leave the page.
 */
export const localProxySender: PlatformSender = request => {
  const { pathname, search } = new URL(request.url);
  return fetch(`/__mainsequence__${pathname}${search}`, { headers: { accept: "application/json" }, signal: request.signal });
};

export const isPlatformCursor = (cursor: unknown): cursor is string =>
  typeof cursor === "string" && cursor.startsWith(CURSOR_PREFIX);

const signature = (query: Query) => JSON.stringify([query.level ?? "", query.event ?? "", query.run_uid ?? ""]);
const limitOf = (query: Query) => Math.min(500, Math.max(1, Number(query.limit ?? 50) || 50));
const text = (value: unknown) => value === null || value === undefined || value === "" ? null : String(value);
const finite = (value: unknown) => {
  if (value === null || value === undefined || typeof value === "boolean" || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function instant(value: unknown): string | null {
  if (typeof value === "number") return new Date(value > 1e11 ? value : value * 1000).toISOString();
  return typeof value === "string" && value ? value : null;
}

/** One platform line as a log row: the fields the MetaTables API gives a local line. */
function row(record: Record<string, unknown>, uid: string, runUid: string): UpdateLog {
  const context: Record<string, unknown> = {};
  for (const key of CONTEXT_KEYS) if (key in record) context[key] = record[key];
  const status = finite(record.status_code);
  const span = Object.fromEntries(SPAN_TEXT.map(name => [name, text(record[name])])) as Pick<UpdateLog, typeof SPAN_TEXT[number]>;
  return {
    uid, run_uid: runUid,
    timestamp: instant(record.occurred_at) ?? instant(record.timestamp) ?? instant(record.time),
    level: String(record.level ?? record.severity ?? "info").toLowerCase(),
    event: String(record.event ?? ""),
    message: String(record.message ?? record.event ?? "Log entry"),
    source: String(record.component ?? record.application_name ?? "metatables"),
    context, ...span,
    status_code: status !== null && Number.isInteger(status) ? status : null,
    duration_ms: finite(record.duration_ms),
  };
}

function availability(statuses: Record<string, string>) {
  const values = new Set(Object.values(statuses));
  if (!values.size || (values.size === 1 && values.has("available"))) return "available";
  return values.size === 1 ? [...values][0] : "partial";
}

function slice(token: string, snapshot: Snapshot, offset: number, limit: number): UpdateLogPage {
  const end = offset + limit;
  return {
    rows: snapshot.rows.slice(offset, end),
    next_cursor: end < snapshot.rows.length ? `${CURSOR_PREFIX}${token}:${end}` : null,
    availability: availability(snapshot.statuses), run_statuses: snapshot.statuses,
    job_run_uids: snapshot.jobRunUids, truncated: snapshot.truncated,
    start_time: snapshot.startTime, end_time: snapshot.endTime,
  };
}

const aborted = (error: unknown) => error instanceof Error && error.name === "AbortError";
const errorCode = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";

/** Fill the API's `platform` answer with the lines the signed-in person may read. */
export async function readPlatformLogs(page: UpdateLogPage, query: Query, signal?: AbortSignal): Promise<UpdateLogPage> {
  const jobRunUids = page.job_run_uids ?? {};
  // A direct link has no host to send through: the runs keep their `platform` status.
  if (!sender) return page;
  const send = sender;
  const statuses = { ...page.run_statuses };
  const rows: UpdateLog[] = [];
  // A Job run the person may not read, or the host does not serve, is asked for once.
  const refused = new Map<string, string>();
  let pages = 0, truncated = page.truncated;
  for (const [runUid, jobRunUid] of Object.entries(jobRunUids)) {
    if (refused.has(jobRunUid)) { statuses[runUid] = refused.get(jobRunUid)!; continue; }
    let status = "available", cursor: string | null = null, count = 0;
    try {
      do {
        if (pages >= MAX_PLATFORM_PAGES) { truncated = true; break; }
        const params = new URLSearchParams({ operation_uid: runUid, start_time: page.start_time, end_time: page.end_time, limit: "500" });
        if (query.level) params.set("level", String(query.level));
        if (query.event) params.set("event", String(query.event));
        if (cursor) params.set("cursor", cursor);
        const path = `/api/v1/job-runs/${encodeURIComponent(jobRunUid)}/logs/?${params}`;
        const response = await send(new Request(new URL(path, window.location.origin), { headers: { accept: "application/json" }, signal }));
        pages++;
        if (response.status === 403 || response.status === 404) { status = "access_required"; break; }
        if (!response.ok) { status = "error"; break; }
        const body = await response.json() as { rows?: Record<string, unknown>[]; next_cursor?: string | null };
        for (const record of body.rows ?? []) {
          // Never keep a line that lost its correlation filter.
          if (String(record.operation_uid) !== runUid) continue;
          rows.push(row(record, `${runUid}:${count++}`, runUid));
        }
        cursor = body.next_cursor ?? null;
        if (rows.length >= MAX_ROWS) { truncated = truncated || Boolean(cursor); break; }
      } while (cursor);
    } catch (error) {
      if (aborted(error)) throw error;
      status = errorCode(error) === "not_allowed" ? "not_served" : "error";
    }
    if (status === "access_required" || status === "not_served") refused.set(jobRunUid, status);
    statuses[runUid] = status;
    if (rows.length >= MAX_ROWS) { truncated = true; break; }
  }
  const at = (log: UpdateLog) => Date.parse(log.timestamp ?? "") || 0;
  rows.sort((a, b) => at(a) - at(b) || String(a.run_uid).localeCompare(String(b.run_uid))
    || Number(String(a.uid).split(":").at(-1)) - Number(String(b.uid).split(":").at(-1)));
  const snapshot: Snapshot = {
    signature: signature(query), rows: rows.slice(0, MAX_ROWS), statuses, jobRunUids, truncated,
    startTime: page.start_time, endTime: page.end_time,
  };
  while (snapshots.size >= MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!);
  const token = crypto.randomUUID();
  snapshots.set(token, snapshot);
  return slice(token, snapshot, 0, limitOf(query));
}

/** The next page of a platform read: the same filters, from this page's own snapshot. */
export function continuePlatformLogs(query: Query): UpdateLogPage {
  const [token, offsetText] = String(query.cursor).slice(CURSOR_PREFIX.length).split(":");
  const offset = Number(offsetText);
  const snapshot = snapshots.get(token);
  if (!snapshot || !Number.isInteger(offset) || offset < 0 || snapshot.signature !== signature(query))
    throw new Error("These logs changed. Refresh the logs.");
  return slice(token, snapshot, offset, limitOf(query));
}
