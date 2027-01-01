import type { Database } from '@/db/database';
import { migrate } from '@/db/migrations';
import { addToCart, getPriceTiers, getSellable, getTotals, type CartLine } from '@/services/cart';
import {
  deleteCustomer, getCredit, getCustomer, getCustomerId, listCustomerBills, listCustomers, listDebtors, saveCustomer, takeCreditPayment,
} from '@/services/customers';
import { addPromoCode, deletePromoCode, findPromo, getPoints, listPromoCodes } from '@/services/loyalty';
import { defaultPermissions, type Actor } from '@/services/permissions';
import { listExpiring, getProduct, saveProduct, type ProductInput } from '@/services/products';
import { creditHtml, deliveryHtml } from '@/services/receipt';
import { getReturnable, returnItems, revertBill } from '@/services/returns';
import { checkout, getBill, type CheckoutInput } from '@/services/sales';
import { loadSettings, saveSettings, type Settings } from '@/services/settings';
import { getShiftSummary, startShift } from '@/services/shifts';
import {
  clearCheque, deleteSupplier, getDelivery, getStatement, getSupplier, listDeliveries, listPendingCheques, listProductSuppliers,
  listSuppliers, paySupplier, receiveStock, saveSupplier, setProductSuppliers, type ReceiveLine, type SupplierPayment,
} from '@/services/suppliers';
import { localNow } from '@/services/time';
import { setUpShop } from '@/services/users';
import { createTestDb, UNDO_008 } from './testDb';

const admin: Actor = { id: 1, username: 'owner', role: 'admin', permissions: defaultPermissions('admin') };
const nobody: Actor = {
  id: 1, username: 'x', role: 'cashier',
  permissions: Object.fromEntries(Object.keys(defaultPermissions('cashier')).map((k) => [k, false])) as Actor['permissions'],
};
let db: Database;
let settings: Settings;
beforeEach(async () => {
  db = await createTestDb();
  await setUpShop(db, { shopName: 'Shop', restaurant: false, currencySymbol: 'Rs.', currencyCode: 'LKR', username: 'owner', password: 'secret1' });
  settings = await loadSettings(db);
  await startShift(db, admin, 1000);
});

const product = (over: Partial<ProductInput> = {}) => saveProduct(db, admin, {
  name: 'Rice', barcode: '', category_id: null, tax_class_id: null, hsn_sac_code: '', price: 200, cost: 150,
  wholesale_price: 0, stock: 10, min_stock_level: 0, description: '', discount_type: 'none', discount_value: 0,
  is_unlimited: false, unit: null, expire_date: '', image_path: null, variants: null, ...over,
});
const add = async (id: number, quantity = 1, lines: CartLine[] = []) =>
  addToCart(lines, (await getSellable(db, id))!, quantity, await getPriceTiers(db, id));
const nimal = { name: 'Nimal', phone: '0771234567' };
const sell = (lines: CartLine[], over: Partial<CheckoutInput> = {}) => checkout(db, admin, settings, {
  lines, orderType: null, table: null, orderNumber: null, billDiscount: null, waiveCharge: false,
  customer: nimal, payment: { method: 'cash', received: 1e6 }, ...over,
});
const shiftNow = async () => getShiftSummary(db, (await db.get<{ id: number }>('SELECT id FROM shifts'))!.id);
const customerId = async () => (await getCustomerId(db, nimal.name, nimal.phone))!;
const pay = (over: Partial<SupplierPayment> = {}): SupplierPayment => ({ amount: 0, method: 'cash', chequeDate: '', notes: '', fromDrawer: false, ...over });
const line = (productId: number, over: Partial<ReceiveLine> = {}): ReceiveLine =>
  ({ productId, name: 'Rice', quantity: 10, unitCost: 160, unitPrice: 220, lot: '', expiry: '', ...over });
const today = localNow().slice(0, 10);
const receive = (supplierId: number, lines: ReceiveLine[], payment = pay(), over = {}) =>
  receiveStock(db, admin, { supplierId, lines, receivedOn: today, reference: 'INV-9', notes: '', payment, ...over });
const supplier = (name = 'Lanka Foods') => saveSupplier(db, admin, { name, contact_person: '', phone: '011', email: '', address: '', notes: '' });

test('customers are saved, found, edited and only deleted without bills', async () => {
  const blank = { email: '', address: '', notes: '' };
  const id = await saveCustomer(db, admin, { ...nimal, ...blank, email: 'n@x.lk' });
  await expect(saveCustomer(db, admin, { ...nimal, ...blank })).rejects.toThrow('already exists');
  await expect(saveCustomer(db, admin, { name: ' ', phone: '', ...blank })).rejects.toThrow('name');
  await expect(saveCustomer(db, nobody, { name: 'A', phone: '', ...blank })).rejects.toThrow('not allowed');
  const rice = await product();
  await sell(await add(rice, 2));
  expect(await getCustomer(db, id)).toMatchObject({ bills: 1, spent: 400, owed: 0 });
  // A new name keeps the old bills
  await saveCustomer(db, admin, { name: 'Nimal Perera', phone: '077', ...blank }, id);
  expect(await listCustomers(db, 'perera')).toMatchObject([{ id, bills: 1, spent: 400 }]);
  expect(await listCustomerBills(db, id)).toHaveLength(1);
  await expect(deleteCustomer(db, admin, id)).rejects.toThrow('has bills');
  const other = await saveCustomer(db, admin, { name: 'New', phone: '', ...blank });
  await deleteCustomer(db, admin, other);
  expect(await listCustomers(db, '')).toHaveLength(1);
});

test('a credit payment pays the oldest bill first and counts in the shift', async () => {
  const rice = await product();
  await sell(await add(rice, 1), { payment: { method: 'credit' } });
  const second = await sell(await add(rice, 2), { payment: { method: 'credit' } });
  const id = await customerId();
  expect(await listDebtors(db)).toMatchObject([{ id, bills: 2, owed: 600 }]);
  await takeCreditPayment(db, admin, id, { amount: 250, method: 'cash', notes: '' });
  const credit = await getCredit(db, id);
  expect(credit.owed).toBe(350);
  expect(credit.bills).toMatchObject([{ sale_id: second, paid_amount: 50, remaining: 350 }]);
  expect(credit.payments.map((p) => p.amount)).toEqual([50, 200]);
  expect(await db.all('SELECT status FROM credit_bills ORDER BY id')).toEqual([{ status: 'paid' }, { status: 'partial' }]);
  expect(await shiftNow()).toMatchObject({ cash: 250, credit: 600, expected_cash: 1250 });
  await expect(takeCreditPayment(db, admin, id, { amount: 350.01, method: 'cash', notes: '' })).rejects.toThrow('more than what is owed');
  await expect(takeCreditPayment(db, admin, id, { amount: 0, method: 'cash', notes: '' })).rejects.toThrow('greater than 0');
  await expect(takeCreditPayment(db, nobody, id, { amount: 1, method: 'cash', notes: '' })).rejects.toThrow('not allowed');
  expect(creditHtml((await getCustomer(db, id))!, credit, settings)).toContain('CREDIT STATEMENT');
  await takeCreditPayment(db, admin, id, { amount: 350, method: 'card', notes: '', billId: credit.bills[0].id });
  expect(await listDebtors(db)).toEqual([]);
});

test('points are earned, used and taken back', async () => {
  const rice = await product();
  await sell(await add(rice, 2)); // 400 points
  const id = await customerId();
  expect(await getPoints(db, id)).toBe(400);
  await sell(await add(rice, 1), { payment: { method: 'credit' } });
  expect(await getPoints(db, id)).toBe(400);
  await expect(sell(await add(rice, 1), { points: 500 })).rejects.toThrow('only 400');
  await expect(sell(await add(rice, 1), { points: 100, customer: { name: '', phone: '' } })).rejects.toThrow('customer');
  const saleId = await sell(await add(rice, 2), { points: 300 }); // 3 off: pays 397
  expect(await getBill(db, saleId)).toMatchObject({ total: 397, discount: 3 });
  expect(await getPoints(db, id)).toBe(497);
  const { lines } = await getReturnable(db, saleId);
  const revertable = await sell(await add(rice, 1), { points: 100 }); // 1 off: 397 + 199
  expect(await getPoints(db, id)).toBe(596);
  await revertBill(db, admin, revertable, 'cash', 'Mistake');
  expect(await getPoints(db, id)).toBe(497);
  await returnItems(db, admin, saleId, { quantities: { [lines[0].sale_item_id]: 2 }, method: 'cash', reason: 'Broken' });
  expect(await getPoints(db, id)).toBe(100); // the 300 used stay used
  await saveSettings(db, admin, { loyalty_enabled: '0' });
  settings = await loadSettings(db);
  await sell(await add(rice, 1));
  expect(await getPoints(db, id)).toBe(100);
  await expect(sell(await add(rice, 1), { points: 10 })).rejects.toThrow('turned off');
  await expect(saveSettings(db, admin, { loyalty_redeem_rate: '0' })).rejects.toThrow('must be');
});

test('points cannot be worth more than the bill', async () => {
  const cheap = await product({ name: 'Sweet', price: 2, cost: 1 });
  const rice = await product();
  await sell(await add(rice, 5));
  await expect(sell(await add(cheap, 1), { points: 300 })).rejects.toThrow('Use fewer');
  const saleId = await sell(await add(cheap, 1), { points: 200 });
  expect(await getBill(db, saleId)).toMatchObject({ total: 0 });
  await revertBill(db, admin, saleId, 'cash', 'Mistake');
  expect(await getPoints(db, await customerId())).toBe(1000);
});

test('promo codes follow their dates and limit, and join the other discounts', async () => {
  const rice = await product();
  const promo = { code: ' new10 ', discount_type: 'pct' as const, discount_value: 10, usage_limit: 1, valid_from: '', valid_to: '' };
  await addPromoCode(db, admin, promo);
  await expect(addPromoCode(db, admin, promo)).rejects.toThrow('already exists');
  await expect(addPromoCode(db, nobody, { ...promo, code: 'X' })).rejects.toThrow('admin');
  await expect(addPromoCode(db, admin, { ...promo, code: 'X', valid_from: '2026-02-31' })).rejects.toThrow('YYYY-MM-DD');
  await addPromoCode(db, admin, { ...promo, code: 'OLD', valid_to: '2020-01-01' });
  await addPromoCode(db, admin, { ...promo, code: 'LATER', valid_from: '2999-01-01' });
  for (const code of ['OLD', 'LATER', 'NONE']) await expect(findPromo(db, code)).rejects.toThrow('promo code');
  const saleId = await sell(await add(rice, 2), { promoCode: 'New10', billDiscount: { type: 'flat', value: 50 } });
  expect(await getBill(db, saleId)).toMatchObject({ total: 310, discount: 90 });
  await expect(sell(await add(rice, 1), { promoCode: 'NEW10' })).rejects.toThrow('used up');
  const [{ id }] = (await listPromoCodes(db)).filter((p) => p.code === 'NEW10');
  await deletePromoCode(db, admin, id);
  await addPromoCode(db, admin, { ...promo, discount_type: 'flat', discount_value: 1000 });
  expect(getTotals(await add(rice, 1), settings, null, null, { promo: await findPromo(db, 'NEW10'), points: 5 }))
    .toMatchObject({ promo: 200, points: 0, total: 0 });
});

test('a delivery adds stock with its own cost, price, lot and expiry, and the rest is owed', async () => {
  const rice = await product();
  const tea = await product({ name: 'Tea', price: 50, cost: 30, stock: 0 });
  const id = await supplier();
  const batch = await receive(id, [line(rice, { lot: 'L1', expiry: today }), line(tea, { name: 'Tea', quantity: 3, unitCost: 33.33, unitPrice: 50 })], pay({ amount: 1000, fromDrawer: true }));
  const { delivery, lines } = await getDelivery(db, batch);
  expect(delivery).toMatchObject({ supplier: 'Lanka Foods', items: 2, total: 1699.99, paid: 1000, owed: 699.99, reference_number: 'INV-9' });
  expect(delivery.grn_number).toMatch(/^GRN-\w+-000001$/);
  expect(lines[0]).toMatchObject({ product_name: 'Rice', quantity: 10, lot: 'L1', expiry: today, total_cost: 1600 });
  expect(deliveryHtml(delivery, lines, settings)).toContain('GOODS RECEIVED NOTE');
  expect(await db.get('SELECT SUM(amount_paid) AS n FROM stock_receipts')).toEqual({ n: 1000 });
  expect(await getProduct(db, rice)).toMatchObject({ stock: 20, cost: 160, price: 220 });
  expect(await db.all('SELECT quantity_remaining AS n, unit_cost, unit_price FROM stock_batches WHERE product_id = ? ORDER BY id', [rice]))
    .toEqual([{ n: 10, unit_cost: 150, unit_price: 200 }, { n: 10, unit_cost: 160, unit_price: 220 }]);
  expect(await listExpiring(db)).toMatchObject([{ lot_number: 'L1', quantity: 10 }]);
  expect(await shiftNow()).toMatchObject({ cash_out: 1000, expected_cash: 0 });
  expect(await listProductSuppliers(db, rice)).toMatchObject([{ id, is_primary: 1 }]);
  // Saving the product without a new price or cost must not change what each delivery cost
  await saveProduct(db, admin, { ...(await getProduct(db, rice))!, name: 'Red rice' }, rice);
  expect(await db.get('SELECT COUNT(DISTINCT unit_cost) AS n FROM stock_batches WHERE product_id = ?', [rice])).toEqual({ n: 2 });
  await saveProduct(db, admin, { ...(await getProduct(db, rice))!, price: 250 }, rice);
  expect(await db.get('SELECT MIN(unit_price) AS low, COUNT(DISTINCT unit_cost) AS n FROM stock_batches WHERE product_id = ?', [rice])).toEqual({ low: 200, n: 2 });
  // The 10 that still have the old price are now the 2nd price. Turning that off gives all stock the new price
  await saveProduct(db, admin, { ...(await getProduct(db, rice))!, second: null }, rice);
  expect(await db.get('SELECT MIN(unit_price) AS low FROM stock_batches WHERE product_id = ?', [rice])).toEqual({ low: 250 });
});

test('a delivery that fails changes nothing', async () => {
  const rice = await product();
  const id = await supplier();
  const bad = async (l: ReceiveLine[], message: string, payment = pay(), over = {}) =>
    expect(receive(id, l, payment, over)).rejects.toThrow(message);
  await bad([], 'Add at least');
  await bad([line(rice, { quantity: 0 })], 'quantity');
  await bad([line(rice, { unitCost: 0 })], 'cost');
  await bad([line(rice, { unitPrice: 0 })], 'selling price');
  await bad([line(rice, { quantity: 1.5 })], 'whole numbers');
  await bad([line(rice, { expiry: '2026-13-01' })], 'expiry');
  await bad([line(rice)], 'more than the total', pay({ amount: 1600.01 }));
  await bad([line(rice)], 'cheque date', pay({ amount: 5, method: 'cheque' }));
  await bad([line(rice)], 'future', pay(), { receivedOn: '2999-01-01' });
  await bad([line(rice)], 'not that much cash', pay({ amount: 1600, fromDrawer: true }));
  await bad([line(rice), line(999)], 'no longer exists');
  await expect(receiveStock(db, nobody, { supplierId: id, lines: [line(rice)], receivedOn: today, reference: '', notes: '', payment: pay() })).rejects.toThrow('permission');
  expect(await getProduct(db, rice)).toMatchObject({ stock: 10, cost: 150 });
  expect(await db.get('SELECT COUNT(*) AS n FROM stock_receipts')).toEqual({ n: 0 });
  expect(await db.get("SELECT COUNT(*) AS n FROM app_settings WHERE key = 'next_grn_number'")).toEqual({ n: 0 });
});

test('supplier payments, cheques and the statement agree with what is owed', async () => {
  const rice = await product();
  const id = await supplier();
  await receive(id, [line(rice)], pay(), { receivedOn: '2026-01-05' });
  await receive(id, [line(rice, { quantity: 5 })], pay({ amount: 300, method: 'cheque', chequeDate: '2027-01-10' }));
  expect((await getSupplier(db, id))!.owed).toBe(2100);
  await expect(deleteSupplier(db, admin, id)).rejects.toThrow('still owe');
  await paySupplier(db, admin, id, pay({ amount: 1700 }));
  expect((await db.all('SELECT remaining_amount AS n, status FROM supplier_credit_bills ORDER BY id'))).toEqual([{ n: 0, status: 'paid' }, { n: 400, status: 'partial' }]);
  await expect(paySupplier(db, admin, id, pay({ amount: 401 }))).rejects.toThrow('more than what is owed');
  const statement = await getStatement(db, id);
  expect(statement[0].balance).toBe(400);
  expect(statement[statement.length - 1]).toMatchObject({ day: '2026-01-05', kind: 'delivery', balance: 1600 });
  const [cheque] = await listPendingCheques(db, id);
  expect(cheque).toMatchObject({ amount: 300, cheque_passing_date: '2027-01-10' });
  await clearCheque(db, admin, cheque.id);
  expect(await listPendingCheques(db, id)).toEqual([]);
  expect((await shiftNow()).expected_cash).toBe(1000); // not paid from the drawer
  expect(await listDeliveries(db, 'inv-9')).toMatchObject([{ owed: 400, paid: 400 }, { owed: 0 }]);
  await paySupplier(db, admin, id, pay({ amount: 400 }));
  await deleteSupplier(db, admin, id);
  expect(await listSuppliers(db)).toEqual([]);
});

test('the first supplier of a product is the main one', async () => {
  const rice = await product();
  const [a, b] = [await supplier('A'), await supplier('B')];
  await expect(supplier('a')).rejects.toThrow('already exists');
  await setProductSuppliers(db, admin, rice, [a, b]);
  await setProductSuppliers(db, admin, rice, [b, a]);
  expect(await listProductSuppliers(db, rice)).toEqual([{ id: b, name: 'B', is_primary: 1 }, { id: a, name: 'A', is_primary: 0 }]);
  await setProductSuppliers(db, admin, rice, []);
  expect(await listProductSuppliers(db, rice)).toEqual([]);
});

test('an update keeps the customers of a phone that has version 3', async () => {
  await db.run("INSERT INTO customers (name, phone) VALUES ('Kamal', '1')");
  await db.write((tx) => tx.exec(`ALTER TABLE customers DROP COLUMN email; ALTER TABLE customers DROP COLUMN address;
    ALTER TABLE customers DROP COLUMN notes; DROP TABLE cloud_sales; ALTER TABLE sale_items DROP COLUMN is_parcel; ${UNDO_008} PRAGMA user_version = 3;`));
  await migrate(db);
  expect(await listCustomers(db, 'kamal')).toMatchObject([{ email: '', notes: '' }]);
});
