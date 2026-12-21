import assert from "node:assert/strict";
import test from "node:test";
import { branchLabel, describeBranches, isBranchUid, searchBranches } from "../src/branchDirectory.ts";

globalThis.window = { location: { origin: "https://command-center.test" } };

const ORDERS = "0b6d1f2e-3c4a-4b5d-8e6f-7a8b9c0d1e2f", BILLING = "9f8e7d6c-5b4a-4321-8fed-cba987654321";
const row = (uid, repository, branch) => ({ uid, code_repository_name: repository, repository_branch: branch, organization_environment_name: "Production" });

function host(answer) {
  const requests = [];
  const send = async request => {
    const url = new URL(request.url);
    requests.push({ path: url.pathname, query: Object.fromEntries(url.searchParams) });
    return answer(url);
  };
  return { send, requests };
}

test("branches are searched on the platform by name, in the API's Environment", async () => {
  const { send, requests } = host(() => Response.json({ count: 1, results: [row(ORDERS, "orders-service", "main")] }));
  const result = await searchBranches(send, " orders ", "env-1");
  assert.deepEqual(result, { status: "found", branches: [{ uid: ORDERS, repository: "orders-service", branch: "main", environment: "Production" }] });
  assert.equal(requests[0].path, "/api/v1/code-repository-branches/");
  assert.equal(requests[0].query.search, "orders");
  assert.equal(requests[0].query.organization_environment_uid, "env-1");
});

test("bound branches are named in one read; a list without pagination is read too", async () => {
  const { send, requests } = host(() => Response.json([row(BILLING, "billing", "main")]));
  const names = await describeBranches(send, [BILLING, ORDERS, BILLING]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].query.uid__in, [ORDERS, BILLING].sort().join(","));
  assert.equal(branchLabel(BILLING, names.get(BILLING)), "billing · main");
  assert.equal(branchLabel(ORDERS, names.get(ORDERS)), ORDERS);
  assert.equal((await describeBranches(send, [])).size, 0);
  assert.equal(requests.length, 1);
});

test("without a host, or when the host or platform refuses, branches stay known by their UID", async () => {
  assert.deepEqual(await searchBranches(null, "orders"), { status: "unavailable" });
  const refused = host(() => new Response(null, { status: 403 }));
  assert.deepEqual(await searchBranches(refused.send, "orders"), { status: "unavailable" });
  const notServed = { send: async () => { throw Object.assign(new Error("not allowed"), { code: "not_allowed" }); } };
  assert.equal((await describeBranches(notServed.send, [ORDERS])).size, 0);
  assert.equal(isBranchUid(` ${ORDERS} `), true);
  assert.equal(isBranchUid("orders-service"), false);
});
