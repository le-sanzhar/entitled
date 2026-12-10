// TEMPORARY (stage 2 spike): Rovo action handler.
// Proves that the Rovo agent can call our code and see the Jira issue context.
// Docs: https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/

export async function getAccessStatus(payload) {
  // Rovo passes the extracted inputs plus a context object (issue key when opened from an issue).
  console.log('getAccessStatus payload', JSON.stringify(payload));
  const issueKey = (payload && payload.context && payload.context.jira && payload.context.jira.issueKey) || payload.issueKey || 'unknown';
  return {
    source: 'Entitled reconciliation engine (spike stub)',
    issueKey,
    paid: 'Premium plan, paid 2026-12-01 (demo)',
    shouldHave: 'Premium course access',
    granted: 'nothing',
    mismatch: 'under-entitlement: paid but access not granted',
    recommendedAction: 'Grant Premium access after a human confirms in the Entitled panel',
  };
}
