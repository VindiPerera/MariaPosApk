# MariaPoS Android app

Mobile version of the MariaPoS desktop app. Works offline. Covers the retail features of `maria-pos` branch
`main` and the restaurant features of branch `maria-restaurant`, which each shop turns on in Settings.

Branch `negombo` also has the billing of the desktop's `negombo` branch: its bill layout, weight tiles and buying by price, the
calculator that adds amounts to the bill, a 2nd price per product, and adding products to a saved bill. And its
Table Bill and Counter Bill (on the customer's bill but not in the saved sale; the Sales report and the shift show them on a
line of their own), the limit on which bills a user can see (`src/services/salesLimit.ts`; lists and reports then say that bills
are left out), the second admin `admin2` (`addAdmin2` in `src/services/users.ts`), deleting a user after moving their records,
the Store (`src/services/store.ts`) and payroll with attendance from Excel or CSV and payslips (`src/services/payroll.ts`).
Store and payroll stay on the phone, they are not synced.
Also Rs. 20 for each item packed to take home (`PARCEL_FEE`), the category FAVOURITE first in billing, the manufactured date on
barcode labels, an SMS after a credit payment, and a weighing scale on the Wi-Fi (`src/stores/scale.ts` and `modules/lan`).
And bills on hold (`src/services/heldOrders.ts`), retail bills in a restaurant, wholesale prices everywhere, another service or
delivery charge for one bill, products that never go to the kitchen, separate kitchen tickets and printers for buns, beverages
and kitchen (`KOT_SECTIONS` in `src/services/kot.ts`), receiving into the Store or the shop, and Excel and picture export.
SMS can go through the shop's own SMSLenz account with its own texts, and is sent again later when it fails
(`src/services/sms.ts`, `smsMessages.ts`). The key is typed in Settings; never put it in the code.
Waiters can also use the browser of any phone on the shop's Wi-Fi: the waiter server sends the page in `src/services/waiterPage.ts`.

## Release a version (Git Bash)

Needs about 6 GB of free memory: close Chrome and spare VS Code windows first, and keep the PC from sleeping.

1. Raise `version` and `versionCode` in `app.json`. Phones refuse an update without a higher `versionCode`.
2. Run the checks below.
3. `npm install --ignore-scripts`, then `bash scripts/release.sh`

The script builds for 64-bit and old 32-bit phones, checks the signature and writes `dist/MariaPos-<version>.apk`.

### Signing key

The key is in `../MariaPos-signing`, outside this repository. Keep a copy of that folder in two safe places. Without
it, installed apps can never be updated. A build without the key is signed with the debug key and is for testing only.

A phone with a test APK (debug key) refuses the release APK: uninstall the test app first, which deletes its data.

To try the app in Expo Go, run `npm run go`. There the test data is not encrypted, and Bluetooth printing, waiter phones and backups do not work.

## Checks

```bash
npm test
npm run typecheck
npm run lint
```

## Phases

1. Foundation: database, license, users, settings (done)
2. Inventory, variants, stock adjustments, wastage, CSV import (done)
3. Billing, dine in / takeaway / delivery, tables, kitchen tickets (KOT), charges, receipts (done; not yet tried on a phone or printer)
4. Shifts, till, sales and KOT history, returns, full bill revert (done; not yet tried on a phone)
5. Customers, credit payments, suppliers, stock receiving (GRN), supplier payments, loyalty points, promo codes (done; not yet tried on a phone)
6. Expenses (also repeating), bank and cash, cheques, 10 reports with print/PDF/CSV (done; not yet tried on a phone)
7. Cloud sync, SMS, barcode labels, waiter phones (done; not yet tried on phones, a printer or the live cloud)
8. Release: own signing key, release script, error page (done; must be tried on a phone before shops get it)
9. Backup and restore with a password (done; not yet tried on a phone)

## Code

- `src/app` screens (Expo Router)
- `src/services` business rules, no UI
- `src/db` encrypted database and migrations. `001_base.ts` and `002_restaurant.ts` are the
  desktop schemas: do not edit them, add a migration.
- `src/ui` shared components and colors

All writes go through `Database.write()` or `Database.run()`. Inside `write()`, use only `tx`.
- `changeStock()` in `src/services/stock.ts` is the only place that changes stock on this phone;
  `applyRemoteStock()` does it for changes from other devices
- `src/services/sync` talks to the cloud panel's `/api/sync` and `/api/*/changes`. Stock travels as changes, never as a
  total. A request must always have the `stock_history` key, or the panel overwrites its stock.
- `src/services/backup.ts` writes one SQLCipher file with the shop's password. A restore builds a new database file and
  then only changes which file is used (`src/db/open.ts`). The phone keeps its own license and gets a new bill prefix,
  because the cloud tells sales apart by bill number.
- `modules/printer` prints on Bluetooth receipt printers (ESC/POS). The page is made as a PDF and sent as a picture, so
  every language prints. Use `printReceipt()` for narrow paper and `printHtml()` for A4 and labels.
- `modules/lan` is our own native code: a small HTTP server and client for waiters' phones on the shop's Wi-Fi.
  `waiterServer.ts` answers the same addresses as the desktop's `local_server.py`.
- Anything that changes the open order goes through the queue in `src/stores/cart.ts`, so a cashier and a waiter
  never overwrite each other

`react-native-reanimated`, `worklets` and `gesture-handler` are excluded from the native build in `package.json`:
the app does not use them, and compiling them fails on Windows because of its 260-character path limit.
