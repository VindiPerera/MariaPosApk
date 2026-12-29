import * as ImagePicker from 'expo-image-picker';
import { Image } from 'react-native';
import { imageUri, importImage } from '@/services/productImages';
import { Button, Card, Message, useAction } from './components';

/** Picks or takes a photo. The old file is only deleted by the caller, after the product is saved. */
export function ProductPhoto({ name, onChange }: { name: string | null; onChange: (name: string | null) => void }) {
  const { busy, error, run } = useAction();
  const uri = imageUri(name);

  const pick = (fromCamera: boolean) => run(async () => {
    if (fromCamera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
      throw new Error('Allow the camera for MariaPoS in the phone settings to take a photo.');
    }
    const result = fromCamera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: 'images' })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images' });
    if (result.canceled) return;
    const { uri: source, width, height } = result.assets[0];
    onChange(await importImage(source, width, height));
  });

  return (
    <Card title="Photo">
      {uri ? <Image source={{ uri }} style={{ width: 140, height: 140, borderRadius: 12, alignSelf: 'center' }} accessibilityLabel="Product photo" /> : null}
      <Message text={error} />
      <Button title="Take photo" variant="secondary" onPress={() => pick(true)} busy={busy} />
      <Button title="Choose from gallery" variant="secondary" onPress={() => pick(false)} disabled={busy} />
      {uri ? <Button title="Remove photo" variant="danger" onPress={() => onChange(null)} disabled={busy} /> : null}
    </Card>
  );
}
