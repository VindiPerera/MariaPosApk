const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Uses a newer CMake than the Android default. Its Ninja can handle the paths longer than 260
 * characters that React Native libraries produce on Windows; the default one stops with an error.
 */
module.exports = (config, version) =>
  withAppBuildGradle(config, (mod) => {
    const anchor = /^android \{$/m;
    if (!anchor.test(mod.modResults.contents)) throw new Error('withCmakeVersion: no "android {" block in app/build.gradle');
    if (!mod.modResults.contents.includes('withCmakeVersion')) {
      mod.modResults.contents = mod.modResults.contents.replace(anchor,
        `android {\n    externalNativeBuild { cmake { version "${version}" } } // withCmakeVersion`);
    }
    return mod;
  });
