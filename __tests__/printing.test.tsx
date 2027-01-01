import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Print from 'expo-print';
import { Alert, PermissionsAndroid, Platform } from 'react-native';
import type { Database } from '@/db/database';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { opensDrawer, printerFor } from '@/services/printing';
import type { Bill } from '@/services/sales';
import { loadSettings, type Settings } from '@/services/settings';
import { setUpShop } from '@/services/users';
import { useApp } from '@/stores/app';
import { finishSale, printReceipt } from '@/ui/print';
import { ReceiptPrinting } from '@/ui/ReceiptPrinting';
import { Printer } from '../modules/printer';
import { createTestDb } from './testDb';

jest.mock('@/db/open', () => ({ openDatabase: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-print', () => ({ printAsync: jest.fn(async () => undefined), printToFileAsync: jest.fn(async () => ({ uri: 'file:///cache/a%20b.pdf' })) }));
jest.mock('expo-sharing', () => ({}));
jest.mock('expo-file-system', () => ({ File: class { exists = false; }, Paths: {} }));
jest.mock('../modules/printer', () => ({ Printer: {
  print: jest.fn(async () => undefined),
  getPairedDevices: jest.fn(async () => [{ name: 'Headset', address: 'AA:00:00:00:00:01', isPrinter: false }, { name: 'Printer001-5FBB', address: 'AA:00:00:00:00:02', isPrinter: true }]),
} }));

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const send = Printer!.print as jest.Mock;
let db: Database;
let settings: Settings;
beforeEach(async () => {
  jest.clearAllMocks();
  send.mockImplementation(async () => undefined);
  Object.defineProperty(Platform, 'Version', { get: () => 34, configurable: true });
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
});
const bill = (payment_method: Bill['payment_method']) => ({
  invoice_number: 'A1', date: '', cashier: '', extras: [], items: [], taxes: [], charges: [], subtotal: 1, discount: 0, total: 1, paid: 1, balance: 0, payment_method,
}) as unknown as Bill;

test('kitchen tickets use their own printer only when it is set up', () => {
  const both = { ...settings, printer_address: 'bill', kitchen_printer_address: 'kitchen', kot_enabled: '1', kot_print_separately: '1' };
  expect(printerFor(both, true)).toBe('kitchen');
  expect(printerFor(both)).toBe('bill');
  expect(printerFor({ ...both, kot_print_separately: '0' }, true)).toBe('bill');
  expect(printerFor({ ...both, kitchen_printer_address: '' }, true)).toBe('bill');
});

test('goes to Bluetooth with the right paper, or to the print window without a printer', async () => {
  await printReceipt('x', settings);
  expect(Print.printAsync).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  await printReceipt('x', { ...settings, printer_address: 'P', bill_width: '32' });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ address: 'P', pdf: '/cache/a b.pdf', dots: 384, cut: true, drawer: false }));
  await printReceipt('x', { ...settings, printer_address: 'P' });
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ dots: 576 }));
  expect(Print.printAsync).toHaveBeenCalledTimes(1);
});

test('closing the print window is not an error, and a failed job does not block the next', async () => {
  (Print.printAsync as jest.Mock).mockRejectedValueOnce(new Error('Printing did not complete'));
  await printReceipt('x', settings);
  send.mockRejectedValueOnce(new Error('Cannot connect'));
  const withPrinter = { ...settings, printer_address: 'P' };
  await expect(printReceipt('x', withPrinter)).rejects.toThrow('Cannot connect');
  await printReceipt('x', withPrinter);
  expect(send).toHaveBeenCalledTimes(2);
});

test('after a sale: prints when wanted, opens the drawer only for cash, and never fails the sale', async () => {
  const on = { ...settings, printer_address: 'P', print_after_sale: '1', printer_drawer: '1' };
  await finishSale(bill('cash'), on);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ pdf: '/cache/a b.pdf', drawer: true }));
  await finishSale(bill('card'), on);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ drawer: false }));
  await finishSale(bill('cash'), { ...on, print_after_sale: '0' });
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ pdf: '', drawer: true }));
  send.mockClear();
  await finishSale(bill('card'), { ...on, print_after_sale: '0' });
  expect(send).not.toHaveBeenCalled();
  expect(opensDrawer(bill('cash'), { ...on, printer_address: '' })).toBe(false);
  send.mockRejectedValueOnce(new Error('Cannot connect'));
  await finishSale(bill('cash'), on);
  expect(Alert.alert).toHaveBeenCalledWith(expect.stringContaining('The sale is saved'), 'Cannot connect');
});

test('without permission the reason is shown', async () => {
  (PermissionsAndroid.request as jest.Mock).mockResolvedValue('denied');
  await expect(printReceipt('x', { ...settings, printer_address: 'P' })).rejects.toThrow('Nearby devices');
});

test('the printer is chosen, tested and removed on the settings page', async () => {
  const reload = async () => useApp.setState({ phase: { status: 'ready', db, settings: await loadSettings(db), license: {}, needsSetup: false, waiter: null } as never });
  await act(async () => { useApp.setState({ user: admin, reload }); await reload(); });
  await render(<ReceiptPrinting />);
  await fireEvent.press(screen.getByText('Bluetooth printer'));
  await waitFor(() => screen.getByText('Printer001-5FBB'));
  await fireEvent.press(screen.getByText('Printer001-5FBB'));
  await waitFor(() => screen.getByText('Remove Bluetooth printer'));
  expect(await loadSettings(db)).toMatchObject({ printer_address: 'AA:00:00:00:00:02', printer_name: 'Printer001-5FBB' });
  await fireEvent.press(screen.getByText('58 mm'));
  await waitFor(async () => expect((await loadSettings(db)).bill_width).toBe('32'));
  await fireEvent.press(screen.getByText('Send test print'));
  await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ address: 'AA:00:00:00:00:02', dots: 384 })));
  await fireEvent.press(screen.getByText('Remove Bluetooth printer'));
  await waitFor(() => screen.getByText('Not chosen'));
});
