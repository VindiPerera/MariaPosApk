import { StatusBar } from 'expo-status-bar';
import { Screen } from '@/ui/components';
import { RestoreForm } from '@/ui/RestoreForm';

export default function RestoreScreen() {
  return <Screen><StatusBar style="light" /><RestoreForm replaces={false} /></Screen>;
}
