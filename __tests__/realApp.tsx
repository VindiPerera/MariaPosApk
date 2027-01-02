/* The real app, with every page and a real database. Only the phone's hardware is imitated. Import this before anything else. */
import { act, screen } from '@testing-library/react-native';
import { renderRouter } from 'expo-router/testing-library';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { StyleSheet } from 'react-native';

export const phone: { db: unknown } = { db: null };
jest.mock('@/db/open', () => ({ openDatabase: async () => phoneDb(), buildDatabase: jest.fn(), switchDatabase: jest.fn() }));
const phoneDb = () => phone.db;
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-print', () => ({ printAsync: jest.fn(async () => undefined), printToFileAsync: jest.fn(async () => ({ uri: 'file:///cache/x.pdf' })) }));
jest.mock('expo-sharing', () => ({ shareAsync: jest.fn(async () => undefined) }));
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-image-manipulator', () => ({}));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hide: jest.fn() }));
jest.mock('expo-file-system', () => {
  class Item { uri = 'file:///x'; exists = false; list() { return []; } delete() {} }
  return { File: Item, Directory: Item, Paths: { cache: {}, document: {} } };
});
jest.mock('../modules/printer', () => ({ Printer: { print: jest.fn(async () => undefined), getPairedDevices: jest.fn(async () => []) } }));
jest.mock('../modules/lan', () => ({ Lan: {
  startScale: jest.fn(async () => undefined), stopScale: jest.fn(async () => undefined), start: jest.fn(async () => undefined), stop: jest.fn(async () => undefined), respond: jest.fn(), getAddress: () => '192.168.1.5',
  addListener: () => ({ remove: () => undefined }), send: jest.fn(async () => { throw new Error('No Wi-Fi'); }),
} }));

const root = join(__dirname, '../src/app');
export const pageNames = (readdirSync(root, { recursive: true }) as string[])
  .map((name) => name.replace(/\\/g, '/')).filter((name) => name.endsWith('.tsx')).map((name) => name.replace(/\.tsx$/, '')).sort();
export const pages = () => Object.fromEntries(pageNames.map((name) => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const page = require(`../src/app/${name}`) as { default: React.ComponentType };
  return [name, name === '_layout' ? page : page.default];
}));

/** Starts the app. `renderRouter` stops the clock, which would also stop the app's loading. */
export async function startApp() {
  const start = renderRouter(pages());
  jest.useRealTimers();
  await start;
  await settle(200);
}
/** Lets loading finish. */
const wait = (ms: number) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
const blank = () => !screen.container.queryAll((node) => String(node.type) === 'Text').length;
/** Waits, and on a slow computer also until the router has left a page that is not allowed: the screen is blank until then. */
export async function settle(ms = 40) {
  await wait(ms);
  for (const end = Date.now() + 15000; blank() && Date.now() < end;) await wait(40);
}
export const path = () => (screen as unknown as { getPathname: () => string }).getPathname();

/** Error texts that a person would see now. */
export function errorsShown(): string[] {
  const texts = screen.container.queryAll((node) => String(node.type) === 'Text' && node.props.accessibilityLiveRegion === 'polite'
    && StyleSheet.flatten(node.props.style)?.color === '#d32f2f');
  return texts.map((node) => node.children.filter((c) => typeof c === 'string').join(''));
}
