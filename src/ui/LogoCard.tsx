import * as ImagePicker from 'expo-image-picker';
import { Image, StyleSheet } from 'react-native';
import { importLogo } from '@/services/productImages';
import { Body, Button, Card, Field, Message, useAction } from './components';
import { colors } from './theme';

interface Bound { value: string; onChangeText: (value: string) => void }

/** The logo at the top of the printed bill. */
export function LogoCard({ image, onChange, width, height }: { image: string; onChange: (image: string) => void; width: Bound; height: Bound }) {
  const { busy, error, run } = useAction();
  const choose = () => run(async () => {
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
    const asset = picked.canceled ? null : picked.assets[0];
    if (asset) onChange(await importLogo(asset.uri, asset.width, asset.height));
  });
  return (
    <Card title="Shop logo">
      {image ? <Image source={{ uri: image }} style={styles.logo} resizeMode="contain" accessibilityLabel="Your logo" /> : <Body>No logo yet. It is printed at the top of the bill.</Body>}
      <Button title={image ? 'Choose another picture' : 'Choose a picture'} variant="secondary" onPress={choose} busy={busy} />
      <Message text={error} />
      {image ? (
        <>
          <Field label="Logo width (mm)" required keyboardType="number-pad" {...width} />
          <Field label="Logo height (mm)" required keyboardType="number-pad" hint="The largest size. The shape of the logo stays the same." {...height} />
          <Body>Receipt printers have no colors: dark parts print black and light parts stay white. A dark logo on a white background looks best.</Body>
          <Button title="Remove logo" variant="danger" onPress={() => onChange('')} disabled={busy} />
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({ logo: { width: '100%', height: 120, backgroundColor: colors.surface } });
