import { describe, it, expect } from 'vitest';
import { adfText, pickCustomerEmail } from '../src/backend/customer-email';

const known = new Set(['alex.rivera@example.com', 'agent@example.com']);

describe('which customer a ticket is about', () => {
  it('prefers a known email in the ticket text over the reporter', () => {
    expect(pickCustomerEmail({ text: 'My account Alex.Rivera@example.com has no access', reporterEmail: 'agent@example.com', known }))
      .toEqual({ email: 'alex.rivera@example.com', source: 'ticket text' });
  });

  it('uses the reporter when the text has no known email', () => {
    expect(pickCustomerEmail({ text: 'cc: someone@else.org', reporterEmail: 'Agent@example.com', known }))
      .toEqual({ email: 'agent@example.com', source: 'ticket reporter' });
  });

  it('falls back to the first email in the text, then the reporter', () => {
    expect(pickCustomerEmail({ text: 'write to new.person@example.org or b@example.org', reporterEmail: 'x@example.org', known }))
      .toEqual({ email: 'new.person@example.org', source: 'ticket text' });
    expect(pickCustomerEmail({ text: 'no email here', reporterEmail: 'x@example.org', known }))
      .toEqual({ email: 'x@example.org', source: 'ticket reporter' });
  });

  it('returns nothing when there is no email at all', () => {
    expect(pickCustomerEmail({ text: 'hello', known })).toEqual({});
  });

  it('does not take trailing punctuation as part of the email', () => {
    expect(pickCustomerEmail({ text: 'Account: alex.rivera@example.com.', known }).email).toBe('alex.rivera@example.com');
  });
});

describe('Atlassian Document Format to text', () => {
  it('collects text from nested nodes', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }, { type: 'mention', attrs: {} }, { type: 'text', text: 'a@example.com' }] }] };
    expect(adfText(doc)).toMatch(/Hi\s+a@example\.com/);
  });

  it('ignores missing or odd input', () => {
    expect(adfText(undefined)).toBe('');
    expect(adfText('text')).toBe('');
  });
});
