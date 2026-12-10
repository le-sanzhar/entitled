// Work out which customer a ticket is about. Pure functions; the resolver reads the ticket.

import { normEmail } from '../engine/reconcile';

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** Flatten Atlassian Document Format (ticket description) to plain text. */
export function adfText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { text?: string; content?: unknown[] };
  return [n.text ?? '', ...(n.content ?? []).map(adfText)].filter(Boolean).join(' ');
}

export interface CustomerEmail {
  email?: string;
  source?: 'ticket text' | 'ticket reporter';
}

/**
 * Order: an email in the ticket text that Entitled knows, then the reporter's email if known,
 * then the first email in the text, then the reporter's email.
 */
export function pickCustomerEmail(input: { text: string; reporterEmail?: string; known: Set<string> }): CustomerEmail {
  const inText = [...new Set((input.text.match(EMAIL_RE) ?? []).map(normEmail))];
  const reporter = input.reporterEmail ? normEmail(input.reporterEmail) : undefined;
  const knownInText = inText.find((e) => input.known.has(e));
  if (knownInText) return { email: knownInText, source: 'ticket text' };
  if (reporter && input.known.has(reporter)) return { email: reporter, source: 'ticket reporter' };
  if (inText[0]) return { email: inText[0], source: 'ticket text' };
  if (reporter) return { email: reporter, source: 'ticket reporter' };
  return {};
}
