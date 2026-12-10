import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Text, Button, Stack, CodeBlock, Heading } from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [data, setData] = useState(null);
  // TEMPORARY (stage 2 spike): CSM API probe state.
  const [probe, setProbe] = useState(null);
  const [cleanup, setCleanup] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    invoke('getText', { example: 'my-invoke-variable' }).then(setData);
  }, []);

  const runProbe = async () => {
    setBusy(true);
    try {
      setProbe(await invoke('csmProbe'));
    } catch (e) {
      setProbe({ error: String(e) });
    }
    setBusy(false);
  };

  const runCleanup = async () => {
    const source = (probe && (probe.asApp || probe.asUser)) || {};
    setBusy(true);
    setCleanup(await invoke('csmCleanup', { productId: source.productId, customerId: source.customerId }));
    setBusy(false);
  };

  return (
    <Stack space="space.100">
      <Text>Hello world!</Text>
      <Text>{data ? data : 'Loading...'}</Text>
      <Heading as="h4">CSM API probe (temporary)</Heading>
      <Button onClick={runProbe} isDisabled={busy}>Run CSM probe</Button>
      {probe && <CodeBlock language="json" text={JSON.stringify(probe, null, 2)} />}
      {probe && <Button onClick={runCleanup} isDisabled={busy}>Clean up probe data</Button>}
      {cleanup && <CodeBlock language="json" text={JSON.stringify(cleanup, null, 2)} />}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
