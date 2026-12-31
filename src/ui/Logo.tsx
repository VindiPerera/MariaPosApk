import { Image, StyleSheet, View } from 'react-native';

export const Logo = () => (
  <Image
    source={require('../../assets/logo.png')}
    style={{ width: 220, height: 90, alignSelf: 'center' }}
    resizeMode="contain"
    accessibilityLabel="MariaPoS"
  />
);

/** The small logo in the top bar. It is on white because the bar has the shop's own color. */
export const HeaderLogo = ({ full }: { full?: boolean }) => (
  <View style={styles.badge}>
    <Image
      source={full ? require('../../assets/logo.png') : require('../../assets/logo-mark.png')}
      style={full ? styles.full : styles.mark}
      resizeMode="contain"
      accessibilityLabel="MariaPoS"
    />
  </View>
);

const styles = StyleSheet.create({
  badge: { backgroundColor: '#FFFFFF', borderRadius: 18, height: 36, minWidth: 36, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  full: { width: 70, height: 32, marginHorizontal: 10 },
  mark: { width: 34, height: 34 },
});
