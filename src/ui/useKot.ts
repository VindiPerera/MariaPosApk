import { Alert } from 'react-native';
import { sendKot, unsentQuantity } from '@/services/kot';
import { kotHtml } from '@/services/receipt';
import { errorMessage, useReady, useUser } from '@/stores/app';
import { useCart } from '@/stores/cart';
import { printReceipt } from './print';

/** Sends the new items of the current order to the kitchen. */
export function useKot() {
  const { db, settings } = useReady();
  const user = useUser();
  const lines = useCart((s) => s.lines);
  const orderType = useCart((s) => s.orderType);
  const enabled = settings.restaurant_mode === '1' && settings.kot_enabled === '1' && orderType !== 'retail';

  const send = async () => {
    const tickets = await useCart.getState().alone(async () => {
      const { lines: current, table, orderType: type } = useCart.getState();
      const sent = await sendKot(db, user, current, table, { orderType: type });
      useCart.setState({ lines: sent.lines, orderNumber: sent.tickets[0].order_number });
      return sent.tickets;
    });
    // The tickets are saved by now, so a printer problem must not look like a failed order
    const problems = new Set<string>();
    for (const ticket of tickets) {
      await printReceipt(kotHtml(ticket, settings), settings, { kitchen: ticket.section || true }).catch((e) => problems.add(errorMessage(e)));
    }
    if (problems.size) Alert.alert('Ticket saved, but not printed', `${[...problems].join('\n')}\n\nYou can print it again under Kitchen tickets.`);
  };
  return { enabled, unsent: enabled && lines.some((l) => unsentQuantity(l) > 0), send };
}
