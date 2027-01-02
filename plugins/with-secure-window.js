/**
 * Expo config plugin: the app window carries FLAG_SECURE on Android.
 *
 * FLAG_SECURE makes Android show a blank preview in the recents (app switcher) and blocks
 * screenshots and screen recording of the window. Nothing in the app config can set it, so
 * this plugin adds one line to MainActivity.onCreate during `npx expo prebuild`:
 *
 *   window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
 *
 * The line goes first in onCreate, before super.onCreate, so the window is secure from its
 * first frame. Kotlin (the Expo template) and Java are both handled.
 *
 * It applies to every Android build (debug too): a screenshot of a debug build taken with
 * adb or the emulator's screenshot button is blank as well.
 *
 * Android only: iOS has no equivalent flag. No dependency is added.
 * Idempotent: a MainActivity that already has FLAG_SECURE is left untouched.
 *
 * Plain CommonJS so app.json can load it without a TypeScript loader.
 */
const { withMainActivity } = require('expo/config-plugins');

const PLUGIN_NAME = 'with-secure-window';

/** Text that tags the line this plugin added. The idempotency check looks for FLAG_SECURE itself. */
const MARKER = `added by plugins/${PLUGIN_NAME}.js`;

/** The statement to insert, per language. The first line of onCreate's body. */
const STATEMENT = {
  kt: `window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE) // ${MARKER}`,
  java: `getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE); // ${MARKER}`,
};

/** The opening line of onCreate, per language. The statement goes right after it. */
const ON_CREATE_OPEN = {
  kt: /\bfun\s+onCreate\s*\([^)]*\)\s*(?::\s*[\w?]+\s*)?\{/,
  java: /\bvoid\s+onCreate\s*\([^)]*\)\s*\{/,
};

/**
 * Return `source` (the text of MainActivity) with FLAG_SECURE set first in onCreate.
 * Pure: the same input gives the same output. Throws if the file has no onCreate to edit,
 * rather than guessing where to put the flag.
 */
function addSecureFlag(source, language) {
  if (!STATEMENT[language]) {
    throw new Error(`[${PLUGIN_NAME}] unsupported MainActivity language "${language}".`);
  }
  if (source.includes('FLAG_SECURE')) return source;

  const match = ON_CREATE_OPEN[language].exec(source);
  if (!match) {
    throw new Error(
      `[${PLUGIN_NAME}] MainActivity has no onCreate to add FLAG_SECURE to. ` +
        'Add the flag by hand in a config plugin that matches this template, ' +
        'instead of editing android/ by hand.'
    );
  }
  const insertAt = match.index + match[0].length;
  return `${source.slice(0, insertAt)}\n    ${STATEMENT[language]}${source.slice(insertAt)}`;
}

function withSecureWindow(config) {
  return withMainActivity(config, (cfg) => {
    const { language, contents } = cfg.modResults;
    cfg.modResults.contents = addSecureFlag(contents, language);
    return cfg;
  });
}

module.exports = withSecureWindow;
module.exports.PLUGIN_NAME = PLUGIN_NAME;
module.exports.MARKER = MARKER;
module.exports.addSecureFlag = addSecureFlag;
