# MariaPoS Android app

Mobile version of the MariaPoS desktop app. Works offline. Covers the retail features of `maria-pos` branch
`main` and the restaurant features of branch `maria-restaurant`, which each shop turns on in Settings.

## Build an APK (Git Bash)

Needs about 6 GB of free memory: close Chrome and spare VS Code windows first.

```bash
npm install --ignore-scripts
npx expo prebuild --platform android --no-install
cd android
export JAVA_HOME='C:\Android\jdk21' ANDROID_HOME='C:\Android'
./gradlew.bat assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a
```

For old 32-bit phones, use `arm64-v8a,armeabi-v7a`.

The APK is written to `android/app/build/outputs/apk/release/`. It is signed with the debug key, so it is
for testing only. Create a release key before giving the app to shops, and never commit that key.

Expo Go cannot run this app, because it has no database encryption.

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
7. Cloud sync, SMS, barcode labels, waiter phones
8. Release

## Code

- `src/app` screens (Expo Router)
- `src/services` business rules, no UI
- `src/db` encrypted database and migrations. `001_base.ts` and `002_restaurant.ts` are the
  desktop schemas: do not edit them, add a migration.
- `src/ui` shared components and colors

All writes go through `Database.write()` or `Database.run()`. Inside `write()`, use only `tx`.
- `changeStock()` in `src/services/stock.ts` is the only place that changes stock

`react-native-reanimated`, `worklets` and `gesture-handler` are excluded from the native build in `package.json`:
the app does not use them, and compiling them fails on Windows because of its 260-character path limit.
