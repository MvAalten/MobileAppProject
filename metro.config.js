// Metro config. Extends Expo's default config; the only change is in the release bundle:
// Terser drops console.log, console.info and console.debug calls (pure_funcs), so none of those reach
// a release build. console.warn and console.error are kept, so release failures stay visible.
// Dev bundles are not minified and keep the console (Metro, Expo Go and debugging need it).
// Jest does not read this file: it uses babel-preset-expo through jest-expo.
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

config.transformer = {
  ...config.transformer,
  minifierConfig: {
    ...config.transformer.minifierConfig,
    compress: {
      ...config.transformer.minifierConfig.compress,
      pure_funcs: ['console.log', 'console.info', 'console.debug'],
    },
  },
};

module.exports = config;
