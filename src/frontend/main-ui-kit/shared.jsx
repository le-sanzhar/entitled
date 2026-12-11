// Shared UI pieces for the issue panel and the global page (UI Kit only).
// Note: stateful components are never placed inside DynamicTable cells; the fix
// dialog lives once per page and table cells only hold plain buttons.
import React, { useState } from 'react';
import {
  Box, Button, Inline, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition,
  SectionMessage, Stack, Text, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

export const cardStyle = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.150',
});

export const columnStyle = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.150',
  flexGrow: 1,
  flexBasis: '0',
  minWidth: '200px',
});

export const statStyle = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.200',
  minWidth: '180px',
});

/** Money in minor units -> "$49.00". */
export function money(minor, currency = 'USD') {
  if (minor === undefined || minor === null) return '';
  const symbol = currency === 'USD' ? '$' : `${currency} `;
  return `${symbol}${(minor / 100).toFixed(2)}`;
}

export function sumMoney(byCurrency) {
  const entries = Object.entries(byCurrency || {});
  if (!entries.length) return '$0.00';
  return entries.map(([c, v]) => money(v, c)).join(' + ');
}

export const day = (iso) => (iso ? iso.slice(0, 10) : '');
export const time = (iso) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : '');

export function accessLabel(resource, tier) {
  const i = resource.indexOf(':');
  const name = i > 0 ? `${cap(resource.slice(0, i))}: ${resource.slice(i + 1).replace(/-/g, ' ')}` : cap(resource);
  return tier ? `${cap(tier)} ${name.toLowerCase()}` : name;
}

export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');

/** Shown after a fix on imported data: Entitled changed its own copy, not the customer's real system. */
export const RECORDED_NOTE = 'This changed Entitled\'s copy of the imported data only: make the same change in your own system. The next import of access data checks it.';

/** Plain-English names of mismatch reasons for support agents. */
export const REASON_LABEL = {
  NOT_GRANTED: 'Paid, no access',
  WRONG_TIER_LOWER: 'Wrong plan (lower)',
  WRONG_TIER_HIGHER: 'Wrong plan (higher)',
  SUBSCRIPTION_EXPIRED: 'Subscription ended',
  REFUNDED: 'Refunded, still has access',
  IDENTITY_MISMATCH: 'Paid from another email',
  ENROLLMENT_MISSING: 'Course not enrolled',
  EXPIRY_NOT_EXTENDED: 'Renewal not applied',
  NO_PAYMENT: 'Access without payment',
};

export function DirectionLozenge({ direction }) {
  return direction === 'under'
    ? <Lozenge appearance="removed" isBold>Paid, not received</Lozenge>
    : <Lozenge appearance="moved" isBold>Received, not paid</Lozenge>;
}

export function impactText(m) {
  if (m.monthlyRevenueAtRisk) return `${money(m.monthlyRevenueAtRisk, m.currency)} / month not collected`;
  if (m.oneTimeRevenueAtRisk) return `${money(m.oneTimeRevenueAtRisk, m.currency)} not collected`;
  if (m.paidAmountAffected) return `${money(m.paidAmountAffected, m.currency)} paid, not delivered`;
  return '';
}

export function evidenceText(m) {
  return [
    ...m.evidence.paymentIds.map((p) => `payment ${p}`),
    ...m.evidence.grantIds.map((g) => `access record ${g}`),
  ].join(', ') || 'no records';
}

/**
 * Stateless: a button that asks the page to open the fix dialog, or a "manual review" label.
 * For a payment from another email, `linkAccount` (the likely account) offers a confirmed link instead.
 * Without `canFix` the button is shown disabled; the server refuses the change anyway.
 */
export function fixControl(m, onOpen, spacing, linkAccount, canFix = true) {
  if (!canFix) {
    return m.action.autoFixable
      ? <Button spacing={spacing} isDisabled>{m.actionLabel}</Button>
      : <Lozenge appearance="inprogress">Needs manual review</Lozenge>;
  }
  if (m.reason === 'IDENTITY_MISMATCH' && linkAccount) {
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance="inprogress">Needs manual review</Lozenge>
        <Button appearance="default" spacing={spacing}
          onClick={() => onOpen({ ...m, link: linkAccount, actionLabel: `Link ${m.email} to ${linkAccount.email}` })}>
          Payment is from {linkAccount.email}
        </Button>
      </Inline>
    );
  }
  if (!m.action.autoFixable) return <Lozenge appearance="inprogress">Needs manual review</Lozenge>;
  return (
    <Button appearance={m.direction === 'under' ? 'primary' : 'warning'} spacing={spacing} onClick={() => onOpen(m)}>
      {m.actionLabel}
    </Button>
  );
}

/** Shown to people who can look but not change anything. */
export function ViewOnlyMessage({ access }) {
  if (!access || access.canFix) return null;
  return (
    <SectionMessage appearance="information" title="View only">
      <Text>Only Jira administrators can apply fixes. An administrator can let non-admin users apply fixes on the Entitled page.</Text>
    </SectionMessage>
  );
}

/** One confirm dialog per page. The backend re-checks and is idempotent. */
export function FixDialog({ mismatch, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = mismatch.link
        ? await invoke('linkIdentity', { mismatchId: mismatch.id, accountId: mismatch.link.id, confirmed: true })
        : await invoke('applyFix', { mismatchId: mismatch.id, confirmed: true });
      if (r.status === 'refused' || r.status === 'busy') {
        setError(r.message);
        setBusy(false);
        return;
      }
      setBusy(false);
      onDone(r);
    } catch (e) {
      setError('Could not apply the fix. Please try again.');
      setBusy(false);
    }
  };

  return (
    <ModalTransition>
      {mismatch && (
        <Modal onClose={() => !busy && onClose()}>
          <ModalHeader>
            <ModalTitle>Confirm: {mismatch.actionLabel}</ModalTitle>
          </ModalHeader>
          <ModalBody>
            <Stack space="space.150">
              <Text weight="bold">Customer: {mismatch.email}</Text>
              <Text>{mismatch.summary}</Text>
              <Text>Based on: {evidenceText(mismatch)}</Text>
              {mismatch.link && (
                <SectionMessage appearance="warning" title="Check the identity first">
                  <Text>
                    Confirm only if you verified that {mismatch.link.email} made this payment, for example from the receipt.
                    Payments from {mismatch.email} will then count for this account. Access is not changed yet: you confirm the grant next.
                  </Text>
                </SectionMessage>
              )}
              <Text>This change is saved in the activity log with your name.</Text>
              {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
            </Stack>
          </ModalBody>
          <ModalFooter>
            <Button appearance="subtle" onClick={onClose} isDisabled={busy}>Cancel</Button>
            <Button appearance="primary" onClick={confirm} isDisabled={busy}>
              {busy ? 'Applying...' : 'Confirm'}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}

export function MismatchCard({ m, onOpen, linkAccount, canFix = true }) {
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <DirectionLozenge direction={m.direction} />
          <Text weight="bold">{REASON_LABEL[m.reason] || m.reason}</Text>
        </Inline>
        <Text>{m.summary}</Text>
        {impactText(m) && <Text>Impact: {impactText(m)}</Text>}
        <Text>Compared: {evidenceText(m)}, catalog {m.evidence.skus.join(', ')}</Text>
        <Inline>{fixControl(m, onOpen, undefined, linkAccount, canFix)}</Inline>
      </Stack>
    </Box>
  );
}
