export const ROLES = ['admin', 'manager', 'accountant', 'cashier', 'others'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Admin', manager: 'Manager', accountant: 'Accountant', cashier: 'Cashier', others: 'Others',
};

/** Same keys and wording as the desktop app. */
export const PERMISSION_LABELS = {
  can_apply_item_discount: 'Apply item-level discounts at checkout',
  can_apply_bill_discount: 'Apply bill-level (cart) discounts',
  can_edit_sale_price: 'Edit item prices at checkout',
  can_process_returns: 'Process product returns',
  can_access_credit: 'Access credit management',
  can_view_reports: 'View sales reports',
  can_manage_inventory: 'Manage inventory (add / edit / delete products)',
  can_manage_customers: 'Manage customers',
  can_manage_expenses: 'Manage expenses',
  can_manage_bank: 'Manage bank & cash accounts (passbook)',
  can_manage_users: 'Manage users',
} as const;

export type PermissionKey = keyof typeof PERMISSION_LABELS;
export type Permissions = Record<PermissionKey, boolean>;
export const PERMISSION_KEYS = Object.keys(PERMISSION_LABELS) as PermissionKey[];

const GRANTED: Record<Role, readonly PermissionKey[]> = {
  admin: PERMISSION_KEYS,
  manager: PERMISSION_KEYS.filter((k) => k !== 'can_manage_bank' && k !== 'can_manage_users'),
  accountant: ['can_access_credit', 'can_view_reports', 'can_manage_expenses', 'can_manage_bank'],
  cashier: ['can_process_returns', 'can_access_credit'],
  others: [],
};

export const defaultPermissions = (role: Role) =>
  Object.fromEntries(PERMISSION_KEYS.map((k) => [k, GRANTED[role].includes(k)])) as Permissions;

export interface Actor {
  id: number;
  username: string;
  role: Role;
  permissions: Permissions;
}

/** Admins can do everything, whatever is stored for them. */
export const can = (actor: Actor | null, key: PermissionKey) =>
  !!actor && (actor.role === 'admin' || actor.permissions[key]);
