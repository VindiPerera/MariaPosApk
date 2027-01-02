import { useCallback } from 'react';
import { listCategories } from '@/services/categories';
import { KOT_SECTIONS, readSections, splitsTickets } from '@/services/kot';
import { useReady } from '@/stores/app';
import { Body, Button, Card, Choice, Field, Message, Screen, Toggle } from '@/ui/components';
import { useLoad } from '@/ui/useLoad';
import { useSettingsForm } from '@/ui/useSettingsForm';

const CHARGES = [
  { key: 'service', title: 'Service charge (dine in)' },
  { key: 'delivery', title: 'Delivery charge' },
  { key: 'takeaway', title: 'Takeaway charge' },
] as const;
const CHARGE_KEYS = CHARGES.flatMap(({ key }) => [
  `${key}_charge_enabled`, `${key}_charge_type`, `${key}_charge_value`,
] as const);
const KEYS = [
  'restaurant_mode', 'table_management_enabled', 'restaurant_table_count', 'kot_enabled', 'kot_print_separately', 'kot_category_sections',
  ...CHARGE_KEYS,
] as const;

export default function RestaurantSettings() {
  const { values, set, bind, save, busy, error } = useSettingsForm(KEYS);
  const { db } = useReady();
  const { data: categories } = useLoad(useCallback(() => listCategories(db), [db]));
  const sections = readSections(values.kot_category_sections);
  const toggle = (key: (typeof KEYS)[number]) => ({
    value: values[key] === '1', onChange: (on: boolean) => set(key, on ? '1' : '0'),
  });
  const kot = values.kot_enabled !== '1' ? 'none' : values.kot_print_separately === '1' ? 'separate' : 'same';

  return (
    <Screen>
      <Card>
        <Toggle label="Restaurant features" {...toggle('restaurant_mode')} />
        <Body>Turn this off for a normal shop. Turn it on for tables, kitchen tickets, dine in, takeaway, delivery and wastage.</Body>
      </Card>
      {values.restaurant_mode === '1' ? (
        <>
          <Card title="Tables">
            <Toggle label="Table service" {...toggle('table_management_enabled')} />
            {values.table_management_enabled === '1' ? (
              <Field
                label="Number of tables" required keyboardType="number-pad" maxLength={3}
                hint="A table with an open order is never removed" {...bind('restaurant_table_count')}
              />
            ) : null}
          </Card>
          <Card title="Kitchen tickets (KOT)">
            <Choice
              label="Printing" value={kot}
              options={[
                { value: 'none', label: 'No KOT' },
                { value: 'same', label: 'Bill printer' },
                { value: 'separate', label: 'Kitchen printer' },
              ]}
              onChange={(value) => {
                set('kot_enabled', value === 'none' ? '0' : '1');
                set('kot_print_separately', value === 'separate' ? '1' : '0');
              }}
            />
          </Card>
          {kot !== 'none' && categories?.length ? (
            <Card title="Separate tickets">
              <Body>
                {splitsTickets(sections) ? 'Buns, Beverages and Kitchen each get their own ticket, with the same order number.' : 'Everything is on one ticket. Give a category to Buns or Beverages to get separate ones.'}
                {kot === 'separate' ? ' Choose their printers in Settings, Receipt printing.' : ''}
              </Body>
              {categories.map((c) => (
                <Choice
                  key={c.id} label={c.name} value={sections[c.id] ?? 'KITCHEN'} options={KOT_SECTIONS}
                  onChange={(section) => set('kot_category_sections', JSON.stringify(Object.fromEntries(
                    categories.map((x) => [x.id, x.id === c.id ? section : sections[x.id] ?? 'KITCHEN']))))}
                />
              ))}
            </Card>
          ) : null}
          {CHARGES.map(({ key, title }) => (
            <Card key={key}>
              <Toggle label={title} {...toggle(`${key}_charge_enabled`)} />
              {values[`${key}_charge_enabled`] === '1' ? (
                <>
                  <Choice
                    label="Type" value={values[`${key}_charge_type`]}
                    options={[{ value: 'pct', label: 'Percent (%)' }, { value: 'flat', label: 'Fixed amount' }]}
                    onChange={(value) => set(`${key}_charge_type`, value)}
                  />
                  <Field label="Amount" required keyboardType="decimal-pad" {...bind(`${key}_charge_value`)} />
                </>
              ) : null}
            </Card>
          ))}
        </>
      ) : null}
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}
