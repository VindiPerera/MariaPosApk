import { PARTIAL_NOTE } from '@/services/salesLimit';
import { useUser } from '@/stores/app';
import { Message } from './components';

/** On every page that leaves bills out because of the user's sales limit. */
export function LimitNotice() {
  return useUser().salesLimit ? <Message kind="info" text={PARTIAL_NOTE} /> : null;
}
