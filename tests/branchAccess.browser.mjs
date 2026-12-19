import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { assertCommandCenterPageLayout } from '@dev-mainsequence/command-center-sdk/layout/testing';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const probe = net.createServer();
await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const url = `http://127.0.0.1:${port}`;
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)), env: { PATH: process.env.PATH, HOME: process.env.HOME, METATABLES_API_TARGET: 'http://127.0.0.1:9' }, stdio: 'ignore',
});
// Branches are principals (MetaTables ADR 0029): the namespace's own application declares one,
// an owner granted another by hand, and the platform names the branches it lets the person see.
const ns = '0d4c1a7e-5b2f-4c33-8f0e-1a2b3c4d5e6f';
const environment = '4e5f6a7b-8c9d-4e0f-a1b2-c3d4e5f6a7b8';
const user = '889cb532-3d40-4261-9921-352336237069';
const orders = '0b6d1f2e-3c4a-4b5d-8e6f-7a8b9c0d1e2f';
const hidden = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
const billing = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const pasted = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const named = { [orders]: ['orders-service', 'main'], [billing]: ['billing', 'main'] };
const roleNames = ['metadata_viewer', 'data_viewer', 'data_writer', 'editor', 'owner'];
const namespaceActions = { 'namespaces.get': 0, 'namespaces.update': 3, 'tables.create': 3, 'namespaces.get_access': 3, 'namespaces.set_access': 4 };
const allowed = role => Object.keys(namespaceActions).filter(action => namespaceActions[action] <= roleNames.indexOf(role));
const roles = roleNames.map(role => ({ role, actions: allowed(role), principals: role === 'owner' ? ['user', 'team'] : ['user', 'workload', 'team', 'branch'],
  summary: `${role} summary.`, impact: `${role} impact.`, not_included: `${role} excludes something.` }));
const catalog = { metatables: { actions: [], roles: [] }, tables: { actions: [], roles },
  namespaces: { actions: Object.keys(namespaceActions).map(action => ({ action, level: 'read', covers: `covers ${action}` })), roles, inheritance: '' } };
const binding = (principal_kind, principal_uid, role, grant_source) => ({ uid: `n-${principal_uid}`, source: 'direct', grant_source, principal_kind, principal_uid, role,
  granted_by_user_uid: grant_source === 'declared' ? null : user, created_at: '2026-12-19T00:00:00Z', updated_at: '2026-12-19T00:00:00Z' });
let browser;
try {
  for (let attempt = 0; ; attempt++) {
    try { if ((await fetch(url)).ok) break; } catch {}
    assert(attempt < 100, 'Vite did not start');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  browser = await chromium.launch({ headless: true });
  for (const width of [375, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: width === 375 ? 812 : 800 }, hasTouch: width === 375, isMobile: width === 375 });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [], changes = [], platform = [];
    let refuse = null, branchesServed = true;
    page.on('pageerror', error => errors.push(error.message));
    let bindings = [binding('user', user, 'owner', 'explicit'), binding('branch', orders, 'editor', 'declared'), binding('branch', hidden, 'data_viewer', 'explicit')];
    const me = () => ({ role: 'owner', allowed_actions: allowed('owner'), revision: 'ns-1',
      sources: [{ grant_uid: `n-${user}`, source: 'direct', principal_kind: 'user', principal_uid: user, role: 'owner', grant_source: 'explicit' }] });
    const document = () => ({ kind: 'namespace', uid: ns, revision: 'ns-1', can_manage: true, inherited: [], bindings, me: me(), created_by_workload_uid: null,
      candidate_users: [{ uid: user, name: 'Alice', email: 'alice@example.test', identity_type: 'person' }], candidate_teams: [] });
    await page.route('**/api/**', async route => {
      const request = route.request(), address = new URL(request.url()), path = address.pathname;
      let result, status = 200;
      if (path.endsWith('/runtime-context/')) result = { is_admin: false, user_uid: user, local_mode: true, local_mode_available: true,
        hosted_environment: { uid: environment, status: 'verified', name: 'Production', is_production: true, required_repository_branch: null },
        data_source: { uid: ns, display_name: 'Local', class_type: 'sqlite', status: 'AVAILABLE', storage_access_mode: 'read_write' }, data_source_error: null,
        bootstrap: { active: true }, dialect: 'sqlite', paramstyle: 'named', default_schema: 'public' };
      else if (path === '/api/access/roles/') result = catalog;
      else if (path.endsWith(`/namespaces/${ns}/access/me/`)) result = me();
      else if (path.endsWith(`/namespaces/${ns}/access/changes/`)) {
        const body = request.postDataJSON();
        changes.push(body);
        if (refuse) { status = 403; result = { detail: refuse }; }
        else {
          for (const revoked of body.revoke) bindings = bindings.filter(item => item.principal_uid !== revoked.principal_uid);
          for (const granted of body.grant) bindings = [...bindings.filter(item => item.principal_uid !== granted.principal_uid),
            binding(granted.principal_kind, granted.principal_uid, granted.role, 'explicit')];
          result = document();
        }
      } else if (path.endsWith(`/namespaces/${ns}/access/`)) result = document();
      else if (path.endsWith(`/namespaces/${ns}/access-map/`)) result = { namespace: { uid: ns, name: 'orders' }, viewer: { user_uid: user, team_uids: [] },
        table_count: 0, tables_truncated: false, tables: [], principals: [{ kind: 'user', uid: user, name: 'Alice', identity_type: 'person' }],
        grants: bindings.map(item => ({ uid: item.uid, target_kind: 'namespace', target_uid: ns, principal_kind: item.principal_kind, principal_uid: item.principal_uid, role: item.role })),
        memberships: [], unreadable_team_uids: [], relationships: [] };
      else if (path.endsWith(`/namespaces/${ns}/`)) result = { uid: ns, name: 'orders', description: '', created_at: '2026-12-19T00:00:00Z', relational_table_count: 0, time_index_table_count: 0 };
      else result = { count: 0, results: [] };
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(result) });
    });
    // The platform's branch list, read as the signed-in person through the dev server's platform proxy.
    await page.route('**/__mainsequence__/**', async route => {
      const address = new URL(route.request().url());
      platform.push({ path: address.pathname, query: Object.fromEntries(address.searchParams) });
      if (!branchesServed) return route.fulfill({ status: 403, contentType: 'application/json', body: '{"detail":"Not allowed."}' });
      const search = address.searchParams.get('search'), uids = address.searchParams.get('uid__in')?.split(',') ?? [];
      const rows = Object.entries(named).filter(([uid, [repository, branch]]) => search ? `${repository} ${branch}`.includes(search) : uids.includes(uid))
        .map(([uid, [repository, branch]]) => ({ uid, code_repository_name: repository, repository_branch: branch, organization_environment_name: 'Production' }));
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ count: rows.length, next: null, previous: null, results: rows }) });
    });
    const pick = async (picker, option) => {
      await page.locator(`button[aria-label="${picker}"]`).click();
      await page.getByRole('listbox', { name: picker }).getByRole('option', { name: option }).click();
    };
    const dialog = page.getByRole('dialog');
    const row = text => page.locator('[data-cc-data-table-row]').filter({ hasText: text });

    // Branch bindings are named by repository and git branch, with how each was given.
    await page.goto(`${url}/namespaces/${ns}?tab=permissions`);
    await page.getByRole('heading', { name: 'Who has access', exact: true }).waitFor();
    await row('orders-service · main').getByText('Declared by its application', { exact: true }).waitFor();
    await row('orders-service · main').getByText("Removing it lasts only until the application's next migration that still declares it.", { exact: true }).waitFor();
    await row(hidden).getByText('Branch, by its UID', { exact: true }).waitFor();
    await row(hidden).getByText('Granted', { exact: true }).waitFor();
    assert.deepEqual(platform[0], { path: '/__mainsequence__/api/v1/code-repository-branches/', query: { uid__in: [orders, hidden].sort().join(','), limit: '2' } });
    await page.getByText("People get a role themselves or through a Team. An application's Jobs, API and Agents get theirs through their branch.", { exact: false }).first().waitFor();
    await assertCommandCenterPageLayout(page, { rootSelector: '[data-security-access]', viewports: [{ width, height: width === 375 ? 812 : 800, pointer: width === 375 ? 'coarse' : 'fine' }] });

    // A branch found by its repository name is granted a role; owner is not offered to a branch.
    await page.getByLabel('Find a branch', { exact: true }).fill('billing');
    await page.getByRole('form', { name: 'Branch search' }).getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByText('1 found. Choose one under Branch.', { exact: true }).waitFor();
    assert.equal(platform.at(-1).query.organization_environment_uid, environment);
    await pick('Branch to grant', /^billing · main/);
    await page.locator('button[aria-label="Role to grant the branch"]').click();
    const roleOptions = page.getByRole('listbox', { name: 'Role to grant the branch' }).getByRole('option');
    await roleOptions.first().waitFor();
    assert.equal(await roleOptions.count(), 4);
    assert.equal(await page.getByRole('listbox', { name: 'Role to grant the branch' }).getByRole('option', { name: /^Owner/ }).count(), 0);
    await page.getByRole('listbox', { name: 'Role to grant the branch' }).getByRole('option', { name: /^Data viewer/ }).click();
    await page.getByRole('button', { name: 'Review grant', exact: true }).nth(1).click();
    await dialog.getByText('Every Job, API and Agent deployed from branch billing · main gets this role. data_viewer summary.', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Grant role' }).click();
    await page.getByText('The branch billing · main now holds Data viewer.', { exact: true }).waitFor();
    assert.deepEqual(changes.at(-1), { revision: 'ns-1', grant: [{ principal_kind: 'branch', principal_uid: billing, role: 'data_viewer' }], revoke: [] });
    await row('billing · main').getByText('Granted', { exact: true }).waitFor();

    // A pasted branch UID is granted as given, and the API's refusal is shown as it says it.
    await page.getByLabel('Find a branch', { exact: true }).fill(pasted.toUpperCase());
    await page.getByRole('form', { name: 'Branch search' }).getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByText('Chosen by its UID. Its name is not available here.', { exact: true }).waitFor();
    await pick('Role to grant the branch', /^Editor/);
    refuse = 'You can grant only roles whose actions you hold.';
    await page.getByRole('button', { name: 'Review grant', exact: true }).nth(1).click();
    await dialog.getByRole('button', { name: 'Grant role' }).click();
    await dialog.getByText('You can grant only roles whose actions you hold.', { exact: true }).waitFor();
    assert.deepEqual(changes.at(-1).grant, [{ principal_kind: 'branch', principal_uid: pasted, role: 'editor' }]);
    refuse = null;
    await dialog.getByRole('button', { name: 'Grant role' }).click();
    await page.getByText(`The branch ${pasted} now holds Editor.`, { exact: true }).waitFor();

    // Revoking a declared branch binding says the application's next migration restores it.
    await row('orders-service · main').getByRole('button', { name: 'Revoke', exact: true }).click();
    await dialog.getByText("Every Job, API and Agent deployed from branch orders-service · main loses the Editor role on this namespace. Removing it lasts only until the application's next migration that still declares it.", { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Revoke role' }).click();
    await page.getByText('The branch orders-service · main no longer holds Editor here.', { exact: true }).waitFor();
    assert.deepEqual(changes.at(-1), { revision: 'ns-1', grant: [], revoke: [{ principal_kind: 'branch', principal_uid: orders }] });

    // Where the platform does not name branches here, search says to paste the UID.
    branchesServed = false;
    await page.getByLabel('Find a branch', { exact: true }).fill('orders');
    await page.getByRole('form', { name: 'Branch search' }).getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByText('Branch names cannot be read here. Paste the branch UID instead.', { exact: true }).waitFor();
    branchesServed = true;

    // The access map draws branch grants in their own column, named like the panel names them.
    await page.goto(`${url}/namespaces/${ns}?tab=access-map`);
    await page.locator('.mt-anode[data-kind="branch"]').filter({ hasText: 'billing · main' }).waitFor();
    await page.locator('.mt-anode[data-kind="branch"]').filter({ hasText: pasted }).waitFor();
    await page.locator('.mt-amap__lanes').getByText('Branches').waitFor();
    await page.locator('.mt-anode[data-kind="branch"]').filter({ hasText: 'billing · main' }).click();
    await page.getByText('Data viewer on namespace orders, for every Job, API and Agent deployed from it', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Branch access browser checks passed: branch names and sources, declared notes, grants by name and by UID, API refusals, revokes, unavailable names, access map; 375/1280.');
} finally {
  await browser?.close();
  vite.kill();
}
