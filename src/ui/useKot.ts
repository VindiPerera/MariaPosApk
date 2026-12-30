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
  const enabled = settings.restaurant_mode === '1' && settings.kot_enabled === '1';

  const send = async () => {
    const ticket = await useCart.getState().alone(async () => {
      const { lines: current, table } = useCart.getState();
      const sent = await sendKot(db, user, current, table);
      useCart.setState({ lines: sent.lines, orderNumber: sent.ticket.order_number });
      return sent.ticket;
    });
    // The ticket is saved by now, so a printer problem must not look like a failed order
    await printReceipt(kotHtml(ticket, settings), settings, { kitchen: true }).catch((e) => Alert.alert(
      'Ticket saved, but not printed', `${errorMessage(e)}\n\nYou can print it again under Kitchen tickets.`));
  };
  return { enabled, unsent: enabled && lines.some((l) => unsentQuantity(l) > 0), send };
}
