import fs from 'node:fs';
import path from 'node:path';

import { Tabs } from '@/constants/tabs';

const appDir = path.join(__dirname, '..', 'app');

describe('tabs', () => {
  it('lists Food, Gym, Running, Settings in order', () => {
    expect(Tabs.map((tab) => tab.label)).toEqual(['Food', 'Gym', 'Running', 'Settings']);
  });

  it('has unique names and hrefs', () => {
    expect(new Set(Tabs.map((t) => t.name)).size).toBe(Tabs.length);
    expect(new Set(Tabs.map((t) => t.href)).size).toBe(Tabs.length);
  });

  it('makes Gym the index route', () => {
    const gym = Tabs.find((t) => t.label === 'Gym');
    expect(gym).toMatchObject({ name: 'index', href: '/' });
  });

  it.each(Tabs.map((tab) => [tab.name, tab] as const))('tab "%s" has a route file', (name, tab) => {
    const files = fs.readdirSync(appDir);
    expect(files).toContain(`${name}.tsx`);
    expect(tab.href).toBe(name === 'index' ? '/' : `/${name}`);
  });

  it('has a route file for every tab and no extra screens', () => {
    const screens = fs
      .readdirSync(appDir)
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('_'))
      .map((f) => f.replace(/\.tsx?$/, ''))
      .sort();
    expect(screens).toEqual(Tabs.map((t) => t.name).sort());
  });

  it('has a bundled image (asset id) icon for every tab', () => {
    // Metro gives `require('x.png')` a number; jest-expo's asset transformer gives an object.
    for (const tab of Tabs) expect(['number', 'object']).toContain(typeof tab.icon);
    for (const tab of Tabs) expect(tab.icon).toBeTruthy();
  });
});
