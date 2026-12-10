import { describe, it, expect } from 'vitest';
import { can, denial } from '../src/backend/access';

const admin = { isAdmin: true };
const agent = { isAdmin: false };

describe('who can do what', () => {
  it('everyone who can open the app can view', () => {
    expect(can('view', agent, { agentsCanFix: false })).toBe(true);
  });

  it('only admins apply fixes by default', () => {
    expect(can('fix', admin, { agentsCanFix: false })).toBe(true);
    expect(can('fix', agent, { agentsCanFix: false })).toBe(false);
  });

  it('admins can let support agents apply fixes', () => {
    expect(can('fix', agent, { agentsCanFix: true })).toBe(true);
  });

  it('only admins manage data and settings, whatever the settings say', () => {
    for (const action of ['manageData', 'settings'] as const) {
      expect(can(action, admin, { agentsCanFix: true })).toBe(true);
      expect(can(action, agent, { agentsCanFix: true })).toBe(false);
    }
  });

  it('explains a refusal in plain words', () => {
    expect(denial('fix')).toMatch(/administrator/i);
    expect(denial('manageData')).toMatch(/administrator/i);
  });
});
