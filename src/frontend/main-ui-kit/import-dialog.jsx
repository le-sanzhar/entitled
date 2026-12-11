// Import dialog for the global page: paste a CSV file, check it, then import it.
// Each kind of file replaces the current data of that kind. The server checks rights and every row.
import React, { useEffect, useState } from 'react';
import {
  Button, Inline, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  RadioGroup, SectionMessage, Stack, Text, TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const KINDS = [
  { name: 'kind', value: 'catalog', label: '1. Product catalog: what each product gives' },
  { name: 'kind', value: 'payments', label: '2. Payments: what customers paid for' },
  { name: 'kind', value: 'access', label: '3. Customers and access: what they actually have' },
];

const COUNT_LABEL = { products: 'products', payments: 'payments', customers: 'customers', accessRecords: 'access records' };
const countsText = (counts) => Object.entries(counts || {}).map(([k, v]) => `${v} ${COUNT_LABEL[k] || k}`).join(', ');

export function ImportDialog({ isOpen, onClose, onImported }) {
  const [kind, setKind] = useState('payments');
  const [text, setText] = useState('');
  const [help, setHelp] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);

  // The column help comes from the server, so it always matches the parser.
  useEffect(() => {
    if (!isOpen) return;
    invoke('getImportExample', { kind }).then((r) => setHelp(r.help));
  }, [isOpen, kind]);

  const changeKind = (value) => {
    setKind(value);
    setText('');
    setResult(null);
  };

  const useExample = async () => {
    setBusy('example');
    const r = await invoke('getImportExample', { kind });
    setText(r.text);
    setResult(null);
    setBusy(null);
  };

  const run = async (apply) => {
    setBusy(apply ? 'import' : 'check');
    const r = await invoke('importData', { kind, text, apply });
    setResult(r);
    setBusy(null);
    if (r.status === 'imported') onImported(`Imported ${countsText(r.counts)}. The engine ran on the new data.`);
  };

  const close = () => {
    if (busy) return;
    setResult(null);
    onClose();
  };

  const checked = result && (result.status === 'preview' || result.status === 'imported');

  return (
    <ModalTransition>
      {isOpen && (
        <Modal onClose={close} width="x-large">
          <ModalHeader>
            <ModalTitle>Import your data</ModalTitle>
          </ModalHeader>
          <ModalBody>
            <Stack space="space.200">
              <Text>
                Paste a CSV file, for example an export from your payment system or your product's admin panel.
                Each file replaces the current data of its kind. Import the catalog first if your products differ from the current ones.
              </Text>
              <RadioGroup name="kind" options={KINDS} value={kind} onChange={(e) => changeKind(e.target.value)} />
              {help && <Text>{help}</Text>}
              <TextArea
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setResult(null);
                }}
                isMonospaced
                minimumRows={8}
                maxHeight="320px"
                placeholder="Paste CSV here, with the column names in the first line"
              />
              {result?.status === 'invalid' && (
                <SectionMessage appearance="error" title="Fix these lines and check again">
                  <List type="unordered">
                    {result.errors.map((e) => <ListItem key={`${e.line}-${e.message}`}>Line {e.line}: {e.message}</ListItem>)}
                  </List>
                </SectionMessage>
              )}
              {(result?.status === 'refused' || result?.status === 'busy') && (
                <SectionMessage appearance="error"><Text>{result.message}</Text></SectionMessage>
              )}
              {checked && (
                <SectionMessage appearance="success" title={result.status === 'imported' ? 'Imported' : 'Ready to import'}>
                  <Text>{countsText(result.counts)}.</Text>
                </SectionMessage>
              )}
              {result?.warnings?.length > 0 && (
                <SectionMessage appearance="warning">
                  {result.warnings.map((w) => <Text key={w}>{w}</Text>)}
                </SectionMessage>
              )}
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Inline space="space.100">
              <Button appearance="subtle" onClick={useExample} isDisabled={Boolean(busy)}>Use example</Button>
              <Button appearance="subtle" onClick={close} isDisabled={Boolean(busy)}>Close</Button>
              <Button onClick={() => run(false)} isDisabled={Boolean(busy) || !text.trim()}>
                {busy === 'check' ? 'Checking...' : 'Check'}
              </Button>
              <Button appearance="primary" onClick={() => run(true)} isDisabled={Boolean(busy) || result?.status !== 'preview'}>
                {busy === 'import' ? 'Importing...' : 'Import'}
              </Button>
            </Inline>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}
