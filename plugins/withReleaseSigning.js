const path = require('path');
const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Signs release builds with the shop app's own key, which is kept outside this repository.
 * Without the key file, builds still work but are signed with the debug key, for testing only.
 */
module.exports = (config, propertiesFile) =>
  withAppBuildGradle(config, (mod) => {
    let text = mod.modResults.contents;
    if (text.includes('withReleaseSigning')) return mod;
    const file = path.resolve(mod.modRequest.projectRoot, propertiesFile).replace(/\\/g, '/');
    const replace = (pattern, value) => {
      if (!pattern.test(text)) throw new Error(`withReleaseSigning: ${pattern} not found in app/build.gradle`);
      text = text.replace(pattern, value);
    };
    replace(/^android \{$/m, `def signingFile = new File("${file}") // withReleaseSigning
def signingInfo = new Properties()
if (signingFile.exists()) signingFile.withInputStream { signingInfo.load(it) }
else logger.warn("WARNING: no release key at $signingFile. This build is for testing only.")

android {`);
    replace(/^ {4}signingConfigs \{$/m, `    signingConfigs {
        if (signingFile.exists()) {
            release {
                storeFile new File(signingInfo.storeFile)
                storePassword signingInfo.storePassword
                keyAlias signingInfo.keyAlias
                keyPassword signingInfo.storePassword
            }
        }`);
    // The second "signingConfig signingConfigs.debug" belongs to the release build type
    replace(/(\n {8}release \{(?:(?!\n {8}\}).)*?)signingConfig signingConfigs\.debug/s,
      '$1signingConfig signingFile.exists() ? signingConfigs.release : signingConfigs.debug');
    mod.modResults.contents = text;
    return mod;
  });
