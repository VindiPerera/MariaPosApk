import { formatMoney } from './money';
import type { SalaryItem } from './payroll';
import { escapeHtml as e } from './receipt';
import type { Settings } from './settings';

/** One A4 page for each person. */
export function payslipHtml(items: SalaryItem[], month: string, settings: Settings): string {
  const money = (value: number) => e(formatMoney(value, settings));
  const row = (label: string, value: number, style = '') => `<tr class="${style}"><td>${e(label)}</td><td class="n">${money(value)}</td></tr>`;
  const slip = (i: SalaryItem) => `<section><h1>${e(settings.bill_name)}</h1><p class="c">${e(settings.bill_address)}</p><h2>Payslip</h2><p class="c">Pay period: ${e(month)}</p>
<p><b>Employee name:</b> ${e(i.full_name)}</p><p><b>Employee code:</b> ${e(i.employee_code)}</p><p><b>Designation:</b> ${e(i.designation || '-')}</p>
<table><tr class="h"><th>Earnings</th><th class="n">Amount</th></tr>${row('Basic salary', i.basic_salary)}${row('Allowances', i.allowances)}${i.ot_pay ? row('Overtime pay', i.ot_pay) : ''}${
    row('Gross pay', i.basic_salary + i.allowances + i.ot_pay, 'b')}</table>
<table><tr class="h"><th>Deductions</th><th class="n">Amount</th></tr>${row('Leave and half days', i.attendance_deduction)}${
    row(`Other deduction${i.deduction_notes ? ` (${i.deduction_notes})` : ''}`, i.manual_deduction)}${row('Total deductions', i.attendance_deduction + i.manual_deduction, 'b')}</table>
${i.manual_override_amount === null ? '' : '<p>The net pay of this month was entered by hand.</p>'}
<table>${row('Net pay', i.net_pay, 'b net')}</table></section>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 18mm; } body { font: 13px sans-serif; color: #000; } section { page-break-after: always; } section:last-child { page-break-after: auto; }
h1 { font-size: 22px; } h1, h2, .c { text-align: center; margin: 4px 0; } h2 { font-size: 17px; margin-top: 14px; } p { margin: 5px 0; }
table { width: 100%; border-collapse: collapse; margin: 16px 0; } th, td { text-align: left; border: 1px solid #999; padding: 7px; width: 50%; } .n { text-align: right; }
.h th { background: #e6e6e6; } .b td { font-weight: bold; } .net td { font-size: 17px; background: #e3f3e3; }
</style></head><body>${items.map(slip).join('')}</body></html>`;
}
