// Global page: every mismatch across all customers, totals, demo controls and the activity log.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Toggle, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  DirectionLozenge, FixDialog, REASON_LABEL, RECORDED_NOTE, ViewOnlyMessage, cardStyle, fixControl, impactText, statStyle, sumMoney, time,
} from './shared';
import { ImportDialog } from './import-dialog';

const Stat = ({ label, value, hint }) => (
  <Box xcss={statStyle}>
    <Stack space="space.050">
      <Text>{label}</Text>
      <Heading size="large">{value}</Heading>
      {hint && <Text>{hint}</Text>}
    </Stack>
  </Box>
);

const head = {
  cells: [
    { key: 'customer', content: 'Customer', isSortable: true },
    { key: 'type', content: 'Type', isSortable: true },
    { key: 'problem', content: 'Problem' },
    { key: 'impact', content: 'Impact' },
    { key: 'action', content: 'Fix' },
  ],
};

// Table cells hold only stateless content (see shared.jsx).
// A payment from another email can be linked here when exactly one account matches the payer's name.
function rowsFor(list, onOpen, canFix) {
  return list.map((m) => ({
    key: m.id,
    cells: [
      { key: m.email, content: <Text weight="bold">{m.email}</Text> },
      { key: `${m.direction}-${m.reason}`, content: <Stack space="space.050"><DirectionLozenge direction={m.direction} /><Text>{REASON_LABEL[m.reason] || m.reason}</Text></Stack> },
      { key: 'problem', content: <Text>{m.summary}</Text> },
      { key: 'impact', content: <Text>{impactText(m)}</Text> },
      { key: 'action', content: fixControl(m, onOpen, 'compact', m.candidates?.length === 1 ? m.candidates[0] : undefined, canFix) },
    ],
  }));
}

const App = () => {
  const [data, setData] = useState(null);
  const [audit, setAudit] = useState([]);
  const [busy, setBusy] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState(null);
  const [fixing, setFixing] = useState(null);
  const [access, setAccess] = useState(null);
  const [importOpen, setImportOpen] = useState(false);

  const refresh = async (label = 'run') => {
    setBusy(label);
    const [overview, log, rights] = await Promise.all([invoke('getOverview'), invoke('getAudit'), invoke('getAccess')]);
    setData(overview);
    setAudit(log);
    setAccess(rights);
    setBusy(null);
  };

  const success = (text) => setNotice({ appearance: 'success', text });
  const failure = (text) => setNotice({ appearance: 'error', text });

  const toggleAgents = async () => {
    setBusy('settings');
    const r = await invoke('saveSettings', { agentsCanFix: !access.settings.agentsCanFix });
    if (r.status === 'saved') {
      setAccess({ ...access, settings: r.settings, canFix: access.isAdmin || r.settings.agentsCanFix });
      success(r.settings.agentsCanFix ? 'Support agents can now apply fixes.' : 'Only Jira administrators can apply fixes now.');
    } else {
      failure(r.message);
    }
    setBusy(null);
  };

  useEffect(() => {
    refresh('load');
  }, []);

  const loadDemo = async () => {
    setBusy('demo');
    const overview = await invoke('loadDemo');
    if (overview.refused) {
      failure(overview.refused);
      setBusy(null);
      return;
    }
    const log = await invoke('getAudit');
    setData(overview);
    setAudit(log);
    success('Demo data loaded: fictional payments, a product catalog and a demo course platform. The engine ran on it.');
    setBusy(null);
  };

  const resetDemo = async () => {
    setConfirmReset(false);
    setBusy('reset');
    const overview = await invoke('resetDemo');
    if (overview.refused) {
      failure(overview.refused);
      setBusy(null);
      return;
    }
    setData(overview);
    setAudit([]);
    success('All data removed.');
    setBusy(null);
  };

  const onFixed = (r) => {
    setFixing(null);
    if (r.status === 'already_resolved') success('Already fixed.');
    else if (r.entry.recordedOnly) success(`Fix recorded: ${r.entry.actionLabel} for ${r.entry.email}. ${RECORDED_NOTE}`);
    else success(`Done: ${r.entry.actionLabel} for ${r.entry.email}. ${r.entry.outcome}`);
    refresh();
  };

  if (!data) return <Spinner label="Loading" />;

  const { result, counts, meta } = data;
  const under = result.mismatches.filter((m) => m.direction === 'under');
  const over = result.mismatches.filter((m) => m.direction === 'over');
  const empty = counts.payments === 0 && counts.accounts === 0;
  const canFix = Boolean(access?.canFix);
  const canManage = Boolean(access?.canManageData);

  return (
    <Stack space="space.300">
      <Text>Checks what customers paid for against the access they actually have, and helps you fix the difference.</Text>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button appearance="primary" onClick={() => refresh('run')} isDisabled={Boolean(busy)}>
          {busy === 'run' ? 'Checking…' : 'Run full check'}
        </Button>
        {canManage && <Button onClick={loadDemo} isDisabled={Boolean(busy)}>{busy === 'demo' ? 'Loading…' : 'Load demo data'}</Button>}
        {canManage && <Button onClick={() => setImportOpen(true)} isDisabled={Boolean(busy)}>Import data</Button>}
        {canManage && <Button appearance="subtle" onClick={() => setConfirmReset(true)} isDisabled={Boolean(busy) || empty}>Clear data</Button>}
        {meta.lastRunAt && <Text>Last check: {time(meta.lastRunAt)}</Text>}
        {meta.demoLoadedAt && <Lozenge appearance="new">Demo data</Lozenge>}
        {meta.importedAt && <Lozenge appearance="success">Imported data</Lozenge>}
      </Inline>

      {access?.isAdmin && (
        <Inline space="space.100" alignBlock="center">
          <Toggle id="agents-can-fix" isChecked={access.settings.agentsCanFix} onChange={toggleAgents} isDisabled={Boolean(busy)} />
          <Text>Let non-admin users apply fixes (by default only Jira administrators can)</Text>
        </Inline>
      )}

      {notice && <SectionMessage appearance={notice.appearance}><Text>{notice.text}</Text></SectionMessage>}

      {!empty && <ViewOnlyMessage access={access} />}

      {empty ? (
        <SectionMessage appearance="information" title="No data yet">
          <Text>
            {canManage
              ? 'Click "Load demo data" to fill in fictional payments, a product catalog and a demo course platform, or "Import data" to paste your own CSV files. Entitled then runs its check and shows every mismatch it finds.'
              : 'Ask a Jira administrator to open this page and load the demo data.'}
          </Text>
        </SectionMessage>
      ) : (
        <>
          <Inline space="space.200" shouldWrap>
            <Stat label="Paid, not received" value={String(under.length)} hint="Customers at risk of churn" />
            <Stat label="Received, not paid" value={String(over.length)} hint="Access to review or bill" />
            <Stat label="Revenue not collected" value={`${sumMoney(result.totals.monthlyRevenueAtRisk)} / mo`} hint={`plus ${sumMoney(result.totals.oneTimeRevenueAtRisk)} one-time`} />
            <Stat label="Checked" value={`${counts.accounts} customers`} hint={`${counts.payments} payments · ${counts.grants} access records`} />
          </Inline>

          <Tabs id="entitled-tabs">
            <TabList>
              <Tab>All ({result.mismatches.length})</Tab>
              <Tab>Paid, not received ({under.length})</Tab>
              <Tab>Received, not paid ({over.length})</Tab>
              <Tab>Activity log ({audit.length})</Tab>
            </TabList>
            <TabPanel>
              <DynamicTable head={head} rows={rowsFor(result.mismatches, setFixing, canFix)} rowsPerPage={20} emptyView="No mismatches. Paid and granted access match." />
            </TabPanel>
            <TabPanel>
              <DynamicTable head={head} rows={rowsFor(under, setFixing, canFix)} rowsPerPage={20} emptyView="Nobody is missing access they paid for." />
            </TabPanel>
            <TabPanel>
              <DynamicTable head={head} rows={rowsFor(over, setFixing, canFix)} rowsPerPage={20} emptyView="Nobody has access they do not pay for." />
            </TabPanel>
            <TabPanel>
              <Stack space="space.100">
                {audit.length === 0 && <Text>No fixes yet. Every fix is recorded here: who, when, what and why.</Text>}
                {audit.map((e) => (
                  <Box key={e.id} xcss={cardStyle}>
                    <Stack space="space.050">
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Text weight="bold">{e.actionLabel}</Text>
                        <Text>for {e.email}</Text>
                        {e.recordedOnly && <Lozenge appearance="inprogress">Recorded, not verified</Lozenge>}
                      </Inline>
                      <Inline space="space.100" alignBlock="center" shouldWrap>
                        <Text>{time(e.at)} by</Text>
                        <User accountId={e.actorAccountId} />
                      </Inline>
                      <Text>Reason: {REASON_LABEL[e.reason]}. Based on: {[...e.evidence.paymentIds, ...e.evidence.grantIds].join(', ')}. Result: {e.outcome}</Text>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            </TabPanel>
          </Tabs>
        </>
      )}

      <FixDialog mismatch={fixing} onClose={() => setFixing(null)} onDone={onFixed} />

      <ImportDialog
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(text) => {
          success(text);
          refresh();
        }}
      />

      <ModalTransition>
        {confirmReset && (
          <Modal onClose={() => setConfirmReset(false)}>
            <ModalHeader><ModalTitle appearance="warning">Clear all data?</ModalTitle></ModalHeader>
            <ModalBody><Text>This removes all payments, the catalog, customers, access records and the activity log from Entitled. Settings stay.</Text></ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirmReset(false)}>Cancel</Button>
              <Button appearance="danger" onClick={resetDemo}>Clear data</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
