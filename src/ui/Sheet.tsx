import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card } from './components';
import { space } from './theme';

/** A small window over the current screen. Mount it to open. */
export function Sheet({ title, children, onClose, closeTitle = 'Cancel' }: { title: string; children: ReactNode; onClose: () => void; closeTitle?: string }) {
  return (
    <Modal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
        <SafeAreaView style={styles.center} pointerEvents="box-none">
          <ScrollView style={styles.box} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <Card title={title}>
              {children}
              <Button title={closeTitle} variant="secondary" onPress={onClose} />
            </Card>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.5)' },
  center: { flex: 1, justifyContent: 'center', padding: space.md },
  box: { flexGrow: 0, width: '100%', maxWidth: 480, alignSelf: 'center' },
  content: { flexGrow: 0 },
});
