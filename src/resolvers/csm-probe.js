// TEMPORARY (stage 2 spike): probes the Customer Service Management (CSM) REST API
// from Forge to find out whether we can read/write products, customers and
// entitlements on the dev site. Removed after the spike.
//
// Docs: https://developer.atlassian.com/cloud/customer-service-management/rest/v1/intro/
// From Forge the CSM API is called through requestJira() with paths that start
// with /jsm/csm/api/v1/...

import api, { route } from '@forge/api';

const DEMO_PRODUCT = 'Demo Premium Plan (spike)';
const DEMO_CUSTOMER = { displayName: 'Alex Demo (spike)', email: 'alex.demo@example.com' };

// Keep response bodies short so the panel stays readable.
const short = (text) => (text.length > 700 ? `${text.slice(0, 700)}…` : text);

// Calls one endpoint as the given identity and returns status + body text.
async function call(who, label, path, options = {}) {
  const client = who === 'app' ? api.asApp() : api.asUser();
  try {
    const res = await client.requestJira(path, {
      ...options,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { label, who, status: res.status, body: short(text), json };
  } catch (e) {
    return { label, who, status: 'ERROR', body: String(e && e.message ? e.message : e), json: null };
  }
}

// Picks the first id-looking field from a response object.
const pickId = (json) => json && (json.id || json.productId || json.customerId || json.accountId || (json.data && json.data.id));

// Runs the probe sequence for one identity (user or app).
async function probeAs(who, issueKey) {
  const steps = [];

  // 1. Who reported the issue (to see whether a Jira reporter maps to a CSM customer).
  const issue = await call(who, 'GET issue reporter', route`/rest/api/3/issue/${issueKey}?fields=reporter`);
  steps.push(issue);
  const reporterId = issue.json && issue.json.fields && issue.json.fields.reporter && issue.json.fields.reporter.accountId;

  // 2. List products.
  const products = await call(who, 'GET product list', route`/jsm/csm/api/v1/product`);
  steps.push(products);

  // 3. Find or create the demo product (no duplicates on repeated clicks).
  const list = (products.json && (products.json.values || products.json.results || products.json.data || products.json.products)) || [];
  let productId = (Array.isArray(list) ? list : []).filter((p) => p && p.name === DEMO_PRODUCT).map((p) => p.id)[0];
  if (!productId) {
    const created = await call(who, 'POST product', route`/jsm/csm/api/v1/product`, {
      method: 'POST',
      body: JSON.stringify({ name: DEMO_PRODUCT }),
    });
    steps.push(created);
    productId = pickId(created.json);
  }

  // 4. Create a fictional customer.
  const customer = await call(who, 'POST customer', route`/jsm/csm/api/v1/customer`, {
    method: 'POST',
    body: JSON.stringify(DEMO_CUSTOMER),
  });
  steps.push(customer);
  const customerId = pickId(customer.json);

  // 5. Give the customer an entitlement to the product, then read it back.
  if (customerId && productId) {
    steps.push(await call(who, 'POST customer entitlement', route`/jsm/csm/api/v1/customer/${customerId}/entitlement`, {
      method: 'POST',
      body: JSON.stringify({ productId }),
    }));
    steps.push(await call(who, 'GET customer entitlements', route`/jsm/csm/api/v1/customer/${customerId}/entitlement`));
  }

  // 6. Profile of the issue reporter (does a Jira reporter have a CSM profile?).
  if (reporterId) {
    steps.push(await call(who, 'GET reporter profile', route`/jsm/csm/api/v1/customer/profile/${reporterId}`));
  }

  return { steps, productId, customerId };
}

// Entry point used by the issue panel resolver.
export async function runCsmProbe(issueKey) {
  const asUser = await probeAs('user', issueKey);
  const denied = asUser.steps.some((s) => s.status === 401 || s.status === 403);
  const asApp = denied ? await probeAs('app', issueKey) : null;
  const strip = (r) => r && { ...r, steps: r.steps.map(({ json, ...rest }) => rest) };
  return { issueKey, asUser: strip(asUser), asApp: strip(asApp) };
}

// Deletes what the probe created (product delete also removes its entitlements).
export async function cleanupCsmProbe({ productId, customerId }) {
  const steps = [];
  if (productId) steps.push(await call('user', 'DELETE product', route`/jsm/csm/api/v1/product/${productId}`, { method: 'DELETE' }));
  if (customerId) steps.push(await call('user', 'DELETE customer account', route`/jsm/csm/api/v1/customer/account/${customerId}`, { method: 'DELETE' }));
  return steps.map(({ json, ...rest }) => rest);
}
