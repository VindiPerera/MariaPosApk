import { Image } from 'react-native';

export const Logo = () => (
  <Image
    source={require('../../assets/logo.png')}
    style={{ width: 220, height: 90, alignSelf: 'center' }}
    resizeMode="contain"
    accessibilityLabel="MariaPoS"
  />
);
