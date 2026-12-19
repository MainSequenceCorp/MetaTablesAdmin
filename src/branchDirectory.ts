/**
 * Code repository branches, named as the signed-in person sees them on the platform
 * (MetaTables ADR 0029). The MetaTables API takes a branch by its UID and cannot name it, so
 * the page reads the platform's branch list through the Command Center host, as it reads run
 * logs, with the host's sender (`platformSender()`). Where the host does not serve that read, a
 * branch stays known by its UID.
 */
import type { PlatformSender } from "./platformLogs";

export type BranchName = { uid: string; repository: string; branch: string; environment: string | null };
/** `unavailable`: the host does not serve the read, or the person may not list branches. */
export type BranchLookup = { status: "found"; branches: BranchName[] } | { status: "unavailable" };

const BRANCHES = "/api/v1/code-repository-branches/";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isBranchUid = (text: string) => uuid.test(text.trim());
/** "orders-service · main"; a branch the platform did not name is shown by its UID. */
export const branchLabel = (uid: string, name?: BranchName) => name ? `${name.repository} · ${name.branch}` : uid;

function branchOf(row: Record<string, unknown>): BranchName | null {
  const uid = typeof row.uid === "string" ? row.uid : null;
  if (!uid) return null;
  return { uid, repository: String(row.code_repository_name ?? "Repository"), branch: String(row.repository_branch ?? ""),
    environment: typeof row.organization_environment_name === "string" ? row.organization_environment_name : null };
}

async function list(send: PlatformSender | null, query: Record<string, string>, signal?: AbortSignal): Promise<BranchLookup> {
  if (!send) return { status: "unavailable" };
  try {
    const url = new URL(`${BRANCHES}?${new URLSearchParams(query)}`, window.location.origin);
    const response = await send(new Request(url, { headers: { accept: "application/json" }, signal }));
    if (!response.ok) return { status: "unavailable" };
    const body = await response.json() as Record<string, unknown>[] | { results?: Record<string, unknown>[] };
    const rows = Array.isArray(body) ? body : body.results ?? [];
    return { status: "found", branches: rows.map(branchOf).filter((branch): branch is BranchName => branch !== null) };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    return { status: "unavailable" };
  }
}

/**
 * Branches whose repository or git branch name contains `text`. `environmentUid` keeps the
 * API's own Environment: a branch of another Environment never matches its callers.
 */
export function searchBranches(send: PlatformSender | null, text: string, environmentUid?: string | null, signal?: AbortSignal) {
  return list(send, { search: text.trim(), limit: "50", ...(environmentUid ? { organization_environment_uid: environmentUid } : {}) }, signal);
}

/** Names for the branches `uids` the person can see, in one read. */
export async function describeBranches(send: PlatformSender | null, uids: readonly string[], signal?: AbortSignal): Promise<Map<string, BranchName>> {
  const wanted = [...new Set(uids)].sort();
  if (!wanted.length) return new Map();
  const result = await list(send, { uid__in: wanted.join(","), limit: String(wanted.length) }, signal);
  return new Map(result.status === "found" ? result.branches.map(branch => [branch.uid, branch]) : []);
}
