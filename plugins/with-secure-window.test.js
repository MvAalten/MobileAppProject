/**
 * Tests for plugins/with-secure-window.js, run with the built-in runner:
 *   node --test plugins/with-secure-window.test.js      (or: make test-release-manifest)
 * No network, no `expo prebuild`. Jest ignores this file (see "jest" in package.json).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { addSecureFlag, MARKER } = require('./with-secure-window.js');

const KOTLIN_MAIN_ACTIVITY = `package com.mvaalten.healthapp

import android.os.Bundle
import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "main"

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}
`;

const JAVA_MAIN_ACTIVITY = `package com.mvaalten.healthapp;

import com.facebook.react.ReactActivity;

public class MainActivity extends ReactActivity {
  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(null);
  }
}
`;

describe('addSecureFlag (Kotlin)', () => {
  const out = addSecureFlag(KOTLIN_MAIN_ACTIVITY, 'kt');

  test('puts FLAG_SECURE first in onCreate, before super.onCreate', () => {
    const flag = out.indexOf('FLAG_SECURE');
    const open = out.indexOf('fun onCreate(');
    const superCall = out.indexOf('super.onCreate(null)');
    assert.ok(open !== -1 && flag > open, 'flag is inside onCreate');
    assert.ok(flag < superCall, 'flag comes before super.onCreate');
  });

  test('uses the window flag constant, not a numeric value', () => {
    assert.match(out, /window\.addFlags\(android\.view\.WindowManager\.LayoutParams\.FLAG_SECURE\)/);
  });

  test('leaves the rest of the file unchanged', () => {
    const removed = out.replace(/\n {4}window\.addFlags[^\n]*/, '');
    assert.equal(removed, KOTLIN_MAIN_ACTIVITY);
  });

  test('is idempotent', () => {
    assert.equal(addSecureFlag(out, 'kt'), out);
  });

  test('records which line the plugin wrote', () => {
    assert.ok(out.includes(MARKER));
  });
});

describe('addSecureFlag (Java)', () => {
  const out = addSecureFlag(JAVA_MAIN_ACTIVITY, 'java');

  test('calls getWindow().addFlags before super.onCreate', () => {
    const flag = out.indexOf('getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)');
    assert.ok(flag !== -1, 'flag written');
    assert.ok(flag < out.indexOf('super.onCreate(null)'), 'flag comes first');
  });

  test('is idempotent', () => {
    assert.equal(addSecureFlag(out, 'java'), out);
  });
});

describe('addSecureFlag failures', () => {
  test('throws when MainActivity has no onCreate', () => {
    const noCreate = KOTLIN_MAIN_ACTIVITY.replace('onCreate', 'onStart');
    assert.throws(() => addSecureFlag(noCreate, 'kt'), /no onCreate/);
  });

  test('throws for an unknown language instead of guessing', () => {
    assert.throws(() => addSecureFlag(KOTLIN_MAIN_ACTIVITY, 'swift'), /unsupported MainActivity language/);
  });
});

describe('app.json', () => {
  test('registers this plugin', () => {
    const appJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8'));
    const names = appJson.expo.plugins.map((p) => (Array.isArray(p) ? p[0] : p));
    assert.ok(names.includes('./plugins/with-secure-window.js'));
  });
});
