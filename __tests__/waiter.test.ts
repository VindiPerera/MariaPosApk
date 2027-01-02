import type { Database } from '@/db/database';
import type { CartLine } from '@/services/cart';
import { listKots, type KotTicket } from '@/services/kot';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { saveProduct } from '@/services/products';
import { saveSettings } from '@/services/settings';
import { startShift } from '@/services/shifts';
import { listTables, loadTableLines, saveTableOrder } from '@/services/tableOrders';
import { setUpShop } from '@/services/users';
import { createWaiterClient, loadWaiterLink, parseLink, saveWaiterLink, type WaiterClient } from '@/services/waiterClient';
import { createWaiterServer } from '@/services/waiterServer';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const link = parseLink('192.168.1.20', '123456');
let db: Database;
let tickets: KotTicket[];
let time: number;
let connect: (pin?: string, from?: string) => WaiterClient;
let table: { id: number; table_number: number };

const product = (name: string, over = {}) => saveProduct(db, admin, {
  name, barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150, wholesale_price: 0, stock: 5,
  min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '',
  image_path: null, variants: null, ...over,
});
const idOf = async (name: string) => String((await db.get<{ id: number }>('SELECT id FROM products WHERE name = ?', [name]))!.id);

beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: true, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  await saveSettings(db, admin, { table_management_enabled: '1', restaurant_table_count: '3', waiter_api_enabled: '1', waiter_api_pin: '123456' });
  await startShift(db, admin, 0);
  await product('Tea');
  await product('Fish', { unit: 'kg', price: 1000 });
  tickets = [];
  time = 0;
  table = (await listTables(db))[0];
  let queue: Promise<unknown> = Promise.resolve();
  const server = createWaiterServer(db, {
    changeTable: (_id, work) => { const job = queue.then(work); queue = job.catch(() => undefined); return job.then(() => undefined); },
    onOrder: (t) => { tickets.push(...t); },
  }, () => time);
  connect = (pin = '123456', from = 'a') => createWaiterClient(async (to, method, path, body) => {
    const answer = await server({ method, path, body, authorization: `Bearer ${to.pin}`, from });
    return { status: answer.status, body: JSON.stringify(answer.body) };
  }, { ...link, pin });
});

test('an order reaches the table and the kitchen, with prices from the main phone', async () => {
  const waiter = connect();
  const menu = await waiter.getMenu();
  expect(menu.items.map((i) => [i.name, i.price, i.unit, i.inStock])).toEqual([['Fish', 1000, 'kg', true], ['Tea', 200, '', true]]);
  await waiter.order(String(table.id), 'one', [{ productId: await idOf('Tea'), quantity: 2, note: 'no sugar' }, { productId: await idOf('Fish'), quantity: 0.5, note: '' }]);
  const seen = await waiter.getTable(String(table.id));
  expect(seen.items.map((i) => [i.name, i.quantity, i.subtotal])).toEqual([['Tea (Note: no sugar)', 2, 400], ['Fish', 0.5, 500]]);
  expect(tickets).toHaveLength(1);
  expect(tickets[0].table_number).toBe(table.table_number);
  expect((await waiter.getTables())[0]).toMatchObject({ status: 'occupied', activeItemCount: 2, activeTotal: 900 });
});

test('only the waiter\'s items go to the kitchen, not what the cashier is still typing', async () => {
  const waiter = connect();
  const tea = await idOf('Tea');
  await waiter.order(String(table.id), 'one', [{ productId: tea, quantity: 1, note: '' }]);
  const [first] = await loadTableLines(db, table.id);
  await saveTableOrder(db, admin, table.id, [{ ...first, quantity: 3 } as CartLine]); // 2 not sent yet
  await waiter.order(String(table.id), 'two', [{ productId: tea, quantity: 1, note: '' }]);
  expect(tickets[1].items.map((i) => i.quantity)).toEqual([1]);
  expect((await loadTableLines(db, table.id)).map((l) => [l.quantity, l.kot_sent_qty])).toEqual([[3, 1], [1, 1]]);
});

test('sending the same order again does not order twice, even at the same moment', async () => {
  const waiter = connect();
  const items = [{ productId: await idOf('Tea'), quantity: 1, note: '' }];
  const numbers = await Promise.all([waiter.order(String(table.id), 'same', items), waiter.order(String(table.id), 'same', items)]);
  numbers.push(await waiter.order(String(table.id), 'same', items));
  expect(new Set(numbers).size).toBe(1);
  expect(await listKots(db)).toHaveLength(1);
});

test('a refused order saves nothing and can be corrected', async () => {
  const waiter = connect();
  const tea = await idOf('Tea');
  const order = (quantity: number, id = 'x') => waiter.order(String(table.id), id, [{ productId: tea, quantity: 1, note: '' }, { productId: tea, quantity, note: '' }]);
  for (const bad of [5, 0, -1, 0.5, Number.NaN]) await expect(order(bad)).rejects.toThrow();
  await expect(waiter.order('999', 'x', [{ productId: tea, quantity: 1, note: '' }])).rejects.toThrow('no longer exists');
  await expect(waiter.order(String(table.id), 'x', [{ productId: '999', quantity: 1, note: '' }])).rejects.toThrow('no longer sold');
  expect(await loadTableLines(db, table.id)).toEqual([]);
  expect(tickets).toEqual([]);
  await order(4);
  expect(tickets).toHaveLength(1);
});

test('needs an open shift, the right PIN and the option turned on', async () => {
  await expect(connect('000000').getTables()).rejects.toThrow('Wrong PIN');
  for (let i = 0; i < 12; i += 1) await connect('000000').getTables().catch(() => undefined);
  await expect(connect().getTables()).rejects.toThrow('Too many');
  await connect('123456', 'b').getTables(); // another phone is not affected
  time = 61_000;
  await connect().getTables();
  await db.run("UPDATE shifts SET status = 'closed'");
  await expect(connect().order(String(table.id), 'x', [{ productId: '1', quantity: 1, note: '' }])).rejects.toThrow('No shift');
  await saveSettings(db, admin, { waiter_api_enabled: '0' });
  await expect(connect().getTables()).rejects.toThrow('turned off');
});

test('only addresses inside the shop are accepted, and the link is remembered', async () => {
  expect(parseLink(' http://10.0.0.5:9000/ ', '123456')).toEqual({ host: '10.0.0.5', port: 9000, pin: '123456' });
  for (const bad of ['', 'example.com', '8.8.8.8', '192.168.1.999', '172.32.0.1']) expect(() => parseLink(bad, '123456')).toThrow();
  await saveWaiterLink(db, link);
  expect(await loadWaiterLink(db)).toEqual(link);
  await saveWaiterLink(db, null);
  expect(await loadWaiterLink(db)).toBeNull();
});
