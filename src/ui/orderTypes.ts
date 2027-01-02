import type { OrderType } from '@/services/cart';

export const ORDER_TYPES: { value: OrderType; label: string }[] = [
  { value: 'dine_in', label: 'Dine in' }, { value: 'takeaway', label: 'Takeaway' }, { value: 'delivery', label: 'Delivery' }, { value: 'retail', label: 'Retail' },
];
