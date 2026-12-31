import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { act, fireEvent } from '@testing-library/react-native';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { useApp } from '@/stores/app';
import RootLayout from '../src/app/_layout';
import LicenseScreen from '../src/app/license';

jest.mock('@/db/open', () => ({ openDatabase: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@/ui/Background', () => ({ Background: () => null }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hide: jest.fn() }));

// Added by renderRouter, but missing from its types
const openPage = () => (screen as unknown as { getPathname: () => string }).getPathname();
const root = join(__dirname, '../src/app');
/** The real layout with every real page name, but empty pages. */
const pages = Object.fromEntries((readdirSync(root, { recursive: true }) as string[])
  .map((name) => name.replace(/\\/g, '/'))
  .filter((name) => name.endsWith('.tsx') && name !== '_layout.tsx')
  .map((name) => [name.replace(/\.tsx$/, ''), () => null]));
const user = (role: Actor['role']): Actor => ({ id: 1, username: 'x', role, permissions: defaultPermissions(role) });

const show = (over: { licensed?: boolean; needsSetup?: boolean; waiter?: boolean; user?: Actor | null }) => act(async () => useApp.setState({
  user: over.user ?? null, start: async () => undefined, reload: async () => undefined,
  phase: {
    status: 'ready', db: {}, settings: { bill_name: 'Shop', theme_accent: '#c62828', theme_background: '#f5f5f5' }, needsSetup: !!over.needsSetup,
    license: { valid: !!over.licensed }, waiter: over.waiter ? { host: '192.168.1.2', port: 1, pin: '1' } : null,
  } as never,
}));
const begin = async (state: Parameters<typeof show>[0]) => {
  await show(state);
  await renderRouter({ _layout: RootLayout, ...pages });
};

test.each([
  ['a new phone', {}, '/license'],
  ['a phone without a shop', { licensed: true, needsSetup: true }, '/setup'],
  ['a phone with a shop', { licensed: true }, '/login'],
  ['a waiter phone', { waiter: true }, '/waiter'],
  ['a signed-in cashier', { licensed: true, user: user('cashier') }, '/'],
])('%s opens on the right page', async (_name, state, path) => {
  await begin(state);
  expect(openPage()).toBe(path);
});

test('each step leads to the next page', async () => {
  await begin({});
  for (const [state, path] of [
    [{ licensed: true, needsSetup: true }, '/setup'], [{ licensed: true }, '/login'], [{ licensed: true, user: user('admin') }, '/'],
    [{ licensed: true }, '/login'], [{ licensed: true, user: user('cashier') }, '/'], [{}, '/license'], [{ waiter: true }, '/waiter'], [{}, '/license'],
  ] as const) {
    await show(state);
    expect(openPage()).toBe(path);
  }
});

test('the waiter page opens from the license page, and goes back to it', async () => {
  await begin({});
  await act(async () => router.push('/connect'));
  expect(openPage()).toBe('/connect');
  expect(router.canGoBack()).toBe(true);
  await act(async () => router.back());
  expect(openPage()).toBe('/license');
});

test('the top bar shows the page name, and its back button goes back', async () => {
  await begin({ licensed: true, user: user('cashier') });
  expect(screen.getByText('Shop')).toBeTruthy();
  expect(screen.queryByLabelText('Back')).toBeNull();
  await act(async () => router.push('/till'));
  expect(screen.getByText('Till')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Back'));
  expect(openPage()).toBe('/');
});

test('a page a cashier may not see does not open', async () => {
  await begin({ licensed: true, user: user('cashier') });
  await act(async () => router.push('/settings/backup'));
  expect(openPage()).toBe('/');
});

test('the waiter option is only shown to a restaurant', async () => {
  const open = async (state: Parameters<typeof show>[0]) => { await show(state); await renderRouter({ _layout: RootLayout, ...pages, license: LicenseScreen }); };
  await open({ needsSetup: true });
  expect(screen.queryByText('Use as a waiter phone')).toBeNull();
  await fireEvent.press(screen.getByText('Restaurant or café'));
  expect(screen.getByText('Use as a waiter phone')).toBeTruthy();
  await fireEvent.press(screen.getByText('Shop'));
  expect(screen.queryByText('Use as a waiter phone')).toBeNull();
});

test('a shop whose license ended is not asked again', async () => {
  await show({});
  await renderRouter({ _layout: RootLayout, ...pages, license: LicenseScreen });
  expect(screen.queryByText('Type of business')).toBeNull();
  expect(screen.queryByText('Use as a waiter phone')).toBeNull();
});
