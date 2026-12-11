// Who may do what in Entitled. Pure rules; the resolver finds out whether the
// current user is a Jira administrator, and the service applies these rules.

export interface Role {
  /** Jira global "Administer Jira" permission. */
  isAdmin: boolean;
}

export interface Actor extends Role {
  accountId: string;
}

export interface AccessSettings {
  /** When true, anyone who can open Entitled may apply fixes, not only Jira administrators. */
  agentsCanFix: boolean;
}

export const DEFAULT_SETTINGS: AccessSettings = { agentsCanFix: false };

export type Action = 'view' | 'fix' | 'manageData' | 'settings';

export function can(action: Action, role: Role, settings: AccessSettings): boolean {
  switch (action) {
    case 'view':
      return true;
    case 'fix':
      return role.isAdmin || settings.agentsCanFix;
    case 'manageData':
    case 'settings':
      return role.isAdmin;
  }
}

/** Plain-English reason shown when an action is refused. */
export function denial(action: Action): string {
  switch (action) {
    case 'fix':
      return 'Only Jira administrators can apply fixes. An administrator can let non-admin users apply fixes on the Entitled page.';
    case 'manageData':
      return 'Only Jira administrators can load or reset data.';
    case 'settings':
      return 'Only Jira administrators can change Entitled settings.';
    default:
      return 'You do not have access to this.';
  }
}
