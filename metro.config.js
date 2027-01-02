// Metro config. Extends Expo's default config; the only change is in the release bundle:
// Terser drops console.* calls (drop_console), so no console.log reaches a release build.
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
      drop_console: true,
    },
  },
};

module.exports = config;
