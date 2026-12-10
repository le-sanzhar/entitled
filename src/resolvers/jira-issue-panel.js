import Resolver from '@forge/resolver';
import { runCsmProbe, cleanupCsmProbe } from './csm-probe';

const resolver = new Resolver();

resolver.define('getText', (req) => {
  console.log(req);
  return 'Hello, world!';
});

// TEMPORARY (stage 2 spike): CSM API probe for the current issue.
resolver.define('csmProbe', async (req) => {
  const issueKey = req.context.extension.issue.key;
  const result = await runCsmProbe(issueKey);
  console.log('csmProbe', JSON.stringify(result));
  return result;
});

// TEMPORARY (stage 2 spike): remove what the probe created.
resolver.define('csmCleanup', async (req) => {
  const result = await cleanupCsmProbe(req.payload || {});
  console.log('csmCleanup', JSON.stringify(result));
  return result;
});

export const handler = resolver.getDefinitions();
