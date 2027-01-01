import { writeFileSync } from 'node:fs';
import type { Database } from '@/db/database';
import { evaluate, pressKey } from '@/services/calculator';
import { addToCart, getPriceTiers, getSellable, listSellable, pricesLeft, type CartLine } from '@/services/cart';
import { addCustomItem, customProductId } from '@/services/customItems';
import { unsentQuantity } from '@/services/kot';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { getProduct, saveProduct, type ProductInput } from '@/services/products';
import { billHtml } from '@/services/receipt';
import { getReturnable, returnItems } from '@/services/returns';
import { addToBill, checkout, getBill, getOpenBill, type Payment } from '@/services/sales';
import { loadSettings, type Settings } from '@/services/settings';
import { closeShift, getShiftSummary, startShift } from '@/services/shifts';
import { setUpShop } from '@/services/users';
import { quantityForPrice, weightTiles } from '@/services/weights';
import { createTestDb } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Bakery', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
  await startShift(db, admin, 1000);
});
const input = (over: Partial<ProductInput> = {}): ProductInput => ({
  name: 'Bun', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150, wholesale_price: 0, stock: 10,
  min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0, is_unlimited: false, unit: null, expire_date: '',
  image_path: null, variants: null, ...over,
});
const add = async (lines: CartLine[], id: number, quantity = 1, options = {}) =>
  addToCart(lines, (await getSellable(db, id))!, quantity, await getPriceTiers(db, id), options);
const sell = (lines: CartLine[], payment: Payment = { method: 'card' }, name = '') => checkout(db, admin, settings, {
  lines, orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false, customer: { name, phone: '' }, payment,
});
const one = async (sql: string) => (await db.get<Record<string, unknown>>(sql))!;

test('calculator: order of work, percent, unfinished and bad sums', () => {
  expect(evaluate('120×3+50')).toBe(410);
  expect(evaluate('50+10×2−5÷2')).toBe(67.5);
  expect(evaluate('200×10%')).toBe(20);
  expect(evaluate('0.1+0.2')).toBe(0.3);
  expect(evaluate('−5+8')).toBe(3);
  for (const bad of ['5÷0', '5+', '', '1.2.3', '5x']) expect(evaluate(bad)).toBeNull();
  const type = (keys: string[]) => keys.reduce((s, k) => pressKey(s.display, k, s.fresh), { display: '0', fresh: true });
  expect(type(['1', '2', '00', '+', '×', '2', '='])).toEqual({ display: '2400', fresh: true });
  expect(type(['5', '=', '7']).display).toBe('7');
  expect(type(['0', '0', '.', '.', '5']).display).toBe('0.5');
  expect(type(['5', '+', '=']).display).toBe('5+');
});

test('weights and buying for an amount of money', () => {
  expect(weightTiles('KG')).toHaveLength(12);
  expect(weightTiles('KG')[8]).toEqual({ label: '1.25 KG', quantity: 1.25 });
  expect(weightTiles('g')[0]).toEqual({ label: '50 g', quantity: 50 });
  expect(weightTiles('L')[1]).toEqual({ label: '100 ml', quantity: 0.1 });
  expect([weightTiles('m'), weightTiles(null)]).toEqual([[], []]);
  expect(quantityForPrice(100, 1200)).toBe(0.083);
});

test('an amount from the calculator is sold without stock, kitchen ticket or a product in the lists', async () => {
  const product = await customProductId(db);
  expect(await customProductId(db)).toBe(product);
  let lines = addCustomItem([], product, '', 50);
  lines = addCustomItem(lines, product, '', 75.005);
  lines = addCustomItem(lines, product, 'item 1', 20);
  lines = addCustomItem(lines, product, 'Item 1', 50);
  expect(lines.map((l) => [l.product_name, l.quantity, l.unit_price])).toEqual([['Item 1', 2, 50], ['Item 2', 1, 75.01], ['item 1', 1, 20]]);
  expect(lines.every((l) => unsentQuantity(l) === 0)).toBe(true);
  expect(() => addCustomItem(lines, product, '', 0)).toThrow('above 0');
  const sale = await sell(lines);
  expect((await getBill(db, sale))!.total).toBe(195.01);
  expect(await one('SELECT COUNT(*) AS n FROM stock_history')).toEqual({ n: 0 });
  expect(await listSellable(db)).toEqual([]);
  const { lines: sold } = await getReturnable(db, sale);
  await returnItems(db, admin, sale, { quantities: { [sold[0].sale_item_id]: 1 }, method: 'cash', reason: 'Wrong' });
  expect(await one('SELECT total_refund_amount AS r FROM sales_returns')).toEqual({ r: 50 });
});

test('2nd price: the cashier chooses, and the stock and cost of that price are used', async () => {
  const id = await saveProduct(db, admin, input({ stock: 5, second: { price: 250, cost: 180, stock: 0, add: 3 } }));
  expect(await one('SELECT stock_quantity AS n FROM products')).toEqual({ n: 8 });
  expect(await getProduct(db, id)).toMatchObject({ price: 200, second: { price: 250, cost: 180, stock: 3 } });
  let lines = await add([], id, 2, { price: 250 });
  lines = await add(lines, id, 1, { price: 200 });
  expect(lines.map((l) => [l.quantity, l.unit_price])).toEqual([[2, 250], [1, 200]]);
  expect(pricesLeft(lines, id, await getPriceTiers(db, id))).toEqual([{ price: 200, quantity: 4 }, { price: 250, quantity: 1 }]);
  lines = await add(lines, id, 1, { like: lines[0] });
  await expect(add(lines, id, 1, { like: lines[0] })).rejects.toThrow('Only 0 more');
  await sell(lines);
  expect(await db.all('SELECT unit_price AS p, unit_cost AS c, quantity AS q FROM sale_items ORDER BY id')).toEqual([{ p: 250, c: 180, q: 3 }, { p: 200, c: 150, q: 1 }]);
  expect(await getProduct(db, id)).toMatchObject({ stock: 4, second: null });
});

test('2nd price: edit, add stock, turn off; the main price does not change it', async () => {
  const id = await saveProduct(db, admin, input({ stock: 5 }));
  const second = (over = {}) => ({ price: 250, cost: 180, stock: 0, add: 0, ...over });
  await expect(saveProduct(db, admin, input({ second: second() }), id)).rejects.toThrow('2nd quantity');
  await expect(saveProduct(db, admin, input({ second: second({ price: 200, add: 1 }) }), id)).rejects.toThrow('different');
  await expect(saveProduct(db, admin, input({ unit: 'KG', second: second({ add: 1 }) }), id)).rejects.toThrow('by the item');
  await saveProduct(db, admin, input({ second: second({ add: 4 }) }), id);
  expect(await one('SELECT quantity_change AS q, change_type AS t FROM stock_history')).toEqual({ q: 4, t: 'manual_addition' });
  await saveProduct(db, admin, input({ price: 210, second: second({ price: 260 }) }), id);
  expect(await getPriceTiers(db, id)).toEqual([{ quantity: 5, price: 210 }, { quantity: 4, price: 260 }]);
  await saveProduct(db, admin, input({ price: 210, second: null }), id);
  expect((await getPriceTiers(db, id)).map((t) => t.price)).toEqual([210, 210]);
  expect(await one('SELECT stock_quantity AS n FROM products')).toEqual({ n: 9 });
});

test('a weighed product with old prices can still be saved, and letters are allowed in a barcode', async () => {
  const id = await saveProduct(db, admin, input({ unit: 'KG', barcode: 'NB17' }));
  await db.run("UPDATE stock_batches SET unit_price = 190");
  const saved = (await getProduct(db, id))!;
  expect(saved.second).toBeUndefined();
  await saveProduct(db, admin, saved, id);
  await expect(saveProduct(db, admin, input({ name: 'B', barcode: 'NB 17' }))).rejects.toThrow('barcode');
});

test('more products on a saved bill: same number, new stock only, right totals, shift and bank', async () => {
  const id = await saveProduct(db, admin, input());
  const saleId = await sell(await add([], id), { method: 'cash', received: 500 });
  const before = (await getBill(db, saleId))!;
  expect(await getOpenBill(db, admin, saleId)).toMatchObject({ total: 200, items: [{ quantity: 1 }] });
  const more = async (payment: Payment, quantity = 2) => addToBill(db, admin, settings, { saleId, lines: await add([], id, quantity), payment });
  await expect(more({ method: 'credit' })).rejects.toThrow('credit');
  await expect(more({ method: 'cash', received: 399 })).rejects.toThrow('less');
  await expect(more({ method: 'card' }, 99)).rejects.toThrow('stock');
  await more({ method: 'cash', received: 1000 });
  expect(await one('SELECT total_amount AS t, payment_received AS r, balance AS b, payment_method AS m FROM sales')).toEqual({ t: 600, r: 1500, b: -900, m: 'cash' });
  await more({ method: 'card' }, 1);
  const after = (await getBill(db, saleId))!;
  expect(after).toMatchObject({ invoice_number: before.invoice_number, total: 800, payment_method: 'split_payment', paid: 1700, balance: 900 });
  expect(after.items.map((i) => i.quantity)).toEqual([1, 2, 1]);
  expect(await one('SELECT stock_quantity AS n FROM products')).toEqual({ n: 6 });
  expect(await getShiftSummary(db, 1)).toMatchObject({ bills: 1, sales: 800, cash: 600, card: 200, expected_cash: 1600 });
  await more({ method: 'cheque', number: '11', bank: 'BOC', date: '2027-01-02' }, 1);
  await expect(more({ method: 'cheque', number: '12', bank: 'BOC', date: '2027-01-02' }, 1)).rejects.toThrow('already has a cheque');
});

test('a bill that is returned, on credit or from a closed shift stays as it is', async () => {
  const id = await saveProduct(db, admin, input());
  const credit = await sell(await add([], id), { method: 'credit' }, 'Nimal');
  await expect(getOpenBill(db, admin, credit)).rejects.toThrow('credit bill');
  const returned = await sell(await add([], id));
  await returnItems(db, admin, returned, { quantities: { [(await getReturnable(db, returned)).lines[0].sale_item_id]: 1 }, method: 'cash', reason: 'x' });
  await expect(getOpenBill(db, admin, returned)).rejects.toThrow('return');
  const old = await sell(await add([], id));
  await closeShift(db, admin, 800, '');
  await startShift(db, admin, 0);
  await expect(addToBill(db, admin, settings, { saleId: old, lines: await add([], id), payment: { method: 'card' } })).rejects.toThrow('open shift');
});

test('the Negombo bill: numbered items on two lines, discounts apart, one-line names', async () => {
  const bun = await saveProduct(db, admin, input({ name: 'Special Fruit And Nut Celebration Cake With Extra Icing', price: 1000, discount_type: 'fixed', discount_value: 100 }));
  const flour = await saveProduct(db, admin, input({ name: 'Flour', unit: 'KG', price: 300 }));
  const saleId = await checkout(db, admin, settings, {
    lines: await add(await add([], bun, 2), flour, 0.5), orderType: null, table: null, orderNumber: null, billDiscount: { type: 'flat', value: 50 },
    waiveCharge: false, customer: { name: '', phone: '' }, payment: { method: 'cash', received: 2000 },
  });
  const text = (html: string) => html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  const bill = (await getBill(db, saleId))!;
  const wide = text(billHtml(bill, settings));
  for (const part of ['1. Special Fruit And Nut Celebration Cake With -|', '|1,000.00|2|200.00|Rs. 1,800.00|', '|2. Flour|300.00|0.5KG|0.00|Rs. 150.00|',
    'Total D/Price:|Rs. 200.00', 'Subtotal:|Rs. 1,950.00', '|Discount:|Rs. 50.00', 'TOTAL:|Rs. 1,900.00', 'Total Balance:|Rs. 100.00']) expect(wide).toContain(part);
  expect(wide).not.toContain('Powered By');
  if (process.env.BILL_OUT) {
    writeFileSync(`${process.env.BILL_OUT}/bill80.html`, billHtml(bill, settings));
    writeFileSync(`${process.env.BILL_OUT}/bill58.html`, billHtml(bill, { ...settings, bill_width: '32' }, { copy: true }));
  }
  const narrow = text(billHtml(bill, { ...settings, bill_width: '32' }, { copy: true }));
  expect(narrow).toContain('(D/Pric: 200.00)');
  expect(narrow).toContain('NOT FOR OFFICIAL USE');
});
