// Issue panel: shows what the customer on this ticket paid for, should have and actually has,
// any mismatch the engine found, and a confirm-to-fix button.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield, User,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { FixDialog, MismatchCard, RECORDED_NOTE, ViewOnlyMessage, accessLabel, columnStyle, day, money, time } from './shared';

const Column = ({ title, children }) => (
  <Box xcss={columnStyle}>
    <Stack space="space.100">
      <Heading size="xsmall">{title}</Heading>
      {children}
    </Stack>
  </Box>
);

const App = () => {
  const [state, setState] = useState({ loading: true });
  const [editing, setEditing] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [notice, setNotice] = useState(null);
  const [fixing, setFixing] = useState(null);
  const [access, setAccess] = useState(null);

  const loadFromIssue = async () => {
    setState((s) => ({ ...s, loading: true }));
    const r = await invoke('getIssueCustomer');
    setState({ loading: false, ...r });
  };

  const lookup = async (email, source = 'entered by agent') => {
    setState((s) => ({ ...s, loading: true }));
    const view = await invoke('getCustomer', { email });
    setState({ loading: false, found: true, source, view });
    setEditing(false);
  };

  useEffect(() => {
    loadFromIssue();
    invoke('getAccess').then(setAccess).catch(() => setAccess({ canFix: false }));
  }, []);

  const refresh = () => (state.view ? lookup(state.view.email, state.source) : loadFromIssue());

  const onFixed = (r) => {
    setFixing(null);
    setNotice(r.status === 'already_resolved' ? 'Already fixed.'
      : r.entry.recordedOnly ? `Fix recorded: ${r.entry.actionLabel}. ${RECORDED_NOTE}`
      : `Done: ${r.entry.actionLabel}. ${r.entry.outcome}`
      + (r.entry.action.type === 'LINK_IDENTITY' ? ' Review the next step below.' : ''));
    refresh();
  };

  if (state.loading && !state.view) return <Spinner label="Checking access" />;

  const v = state.view;

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Text>
          Customer: {v ? v.email : 'not found'}{v && state.source ? ` (from ${state.source})` : ''}
        </Text>
        <Inline space="space.100">
          <Button appearance="subtle" onClick={() => setEditing(!editing)}>Change customer</Button>
          <Button appearance="subtle" onClick={refresh}>Refresh</Button>
        </Inline>
      </Inline>

      {editing && (
        <Inline space="space.100" alignBlock="center">
          <Textfield placeholder="customer@example.com" onChange={(e) => setEmailInput(e.target.value)} />
          <Button appearance="primary" onClick={() => lookup(emailInput)} isDisabled={!emailInput}>Look up</Button>
        </Inline>
      )}

      {notice && (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      )}

      {!v && (
        <SectionMessage appearance="information" title="No customer email on this ticket">
          <Text>Use "Change customer" to enter the customer's email. To try the app, open the Entitled page and load the demo data.</Text>
        </SectionMessage>
      )}

      {v && !v.known && (
        <SectionMessage appearance="information" title="No payments or account for this email">
          <Text>Entitled has no payments and no service account for {v.email}. Check the email, or load the demo data on the Entitled page.</Text>
        </SectionMessage>
      )}

      {v && v.known && (
        <>
          {v.mismatches.length > 0 && <ViewOnlyMessage access={access} />}
          {v.mismatches.length === 0 ? (
            <SectionMessage appearance="success" title="Access matches payments">
              <Text>Everything this customer paid for is granted, and nothing extra.</Text>
            </SectionMessage>
          ) : (
            <Stack space="space.150">
              <Heading size="small">
                {v.mismatches.length === 1 ? '1 problem found' : `${v.mismatches.length} problems found`}
              </Heading>
              {v.mismatches.map((m) => (
                <MismatchCard key={m.id} m={m} onOpen={setFixing} canFix={Boolean(access?.canFix)}
                  linkAccount={v.account && m.email !== v.email ? v.account : undefined} />
              ))}
            </Stack>
          )}

          <Inline space="space.150" shouldWrap>
            <Column title="Paid">
              {v.paid.length === 0 && <Text>No payments from this email.</Text>}
              {v.paid.map((p) => (
                <Stack key={p.id} space="space.050">
                  <Inline space="space.075" alignBlock="center">
                    <Text weight="bold">{p.productName}</Text>
                    {p.status === 'refunded' && <Lozenge appearance="removed">Refunded</Lozenge>}
                  </Inline>
                  <Text>
                    {money(p.amount, p.currency)} on {day(p.paidAt)}{p.periodEnd ? `, covers until ${day(p.periodEnd)}` : ''}
                  </Text>
                </Stack>
              ))}
            </Column>
            <Column title="Should have">
              {v.shouldHave.length === 0 && <Text>Nothing is currently paid for.</Text>}
              {v.shouldHave.map((e) => (
                <Text key={e.resource}>
                  {accessLabel(e.resource, e.tier)} {e.expiresAt ? `until ${day(e.expiresAt)}` : '(lifetime)'}
                </Text>
              ))}
            </Column>
            <Column title="Has access">
              {v.granted.length === 0 && <Text>{v.account ? 'No access granted.' : 'No account with this email.'}</Text>}
              {v.granted.map((g) => (
                <Text key={g.id}>
                  {accessLabel(g.resource, g.tier)} {g.expiresAt ? `until ${day(g.expiresAt)}` : '(no end date)'}
                </Text>
              ))}
            </Column>
          </Inline>

          {v.history.length > 0 && (
            <Stack space="space.100">
              <Heading size="xsmall">Recent actions</Heading>
              {v.history.map((h) => (
                <Inline key={h.id} space="space.100" alignBlock="center" shouldWrap>
                  <Text>{time(h.at)}</Text>
                  <User accountId={h.actorAccountId} />
                  <Text>{h.actionLabel}. {h.outcome}{h.recordedOnly ? ' Recorded in Entitled only, not verified yet.' : ''}</Text>
                </Inline>
              ))}
            </Stack>
          )}
        </>
      )}

      <FixDialog mismatch={fixing} onClose={() => setFixing(null)} onDone={onFixed} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
