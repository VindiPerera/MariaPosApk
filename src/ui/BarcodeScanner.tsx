import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef } from 'react';
import { Linking, Modal, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, Card } from './components';
import { space } from './theme';

/** Full-screen scanner. Mount it to open; it reports the first barcode it sees. */
export function BarcodeScanner({ onScan, onClose }: { onScan: (barcode: string) => void; onClose: () => void }) {
  const [permission, request] = useCameraPermissions();
  const done = useRef(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void request();
  }, [permission, request]);

  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.page}>
        {permission?.granted ? (
          <CameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'itf14'] }}
            onBarcodeScanned={({ data }) => {
              if (done.current) return; // the camera reports the same code many times
              done.current = true;
              onScan(data.trim());
            }}
          />
        ) : (
          <View style={styles.message}>
            {permission && !permission.canAskAgain ? (
              <Card title="Camera is blocked">
                <Body>Allow the camera for MariaPoS in the phone settings to scan barcodes.</Body>
                <Button title="Open settings" onPress={() => void Linking.openSettings()} />
              </Card>
            ) : null}
          </View>
        )}
        <Button title="Close" variant="secondary" onPress={onClose} />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000000', padding: space.md, gap: space.md },
  camera: { flex: 1, borderRadius: 12, overflow: 'hidden' },
  message: { flex: 1, justifyContent: 'center' },
});
