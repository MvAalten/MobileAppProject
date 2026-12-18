/**
 * The app's bottom tabs, in display order. Shared by the native tab bar (app-tabs.tsx)
 * and the web tab bar (app-tabs.web.tsx).
 *
 * `name` is the route file in src/app/. Gym is the `index` route, so the app opens on it
 * (the lifting part is the MVP; a start-screen setting comes later).
 * Icons are bundled PNGs (sources in assets/images/tabIcons/src), so nothing loads from the network.
 */
export type AppTab = {
  name: 'food' | 'index' | 'running' | 'settings';
  href: '/food' | '/' | '/running' | '/settings';
  label: string;
  /** A bundled image: `require('...png')`. */
  icon: number;
};

export const Tabs: readonly AppTab[] = [
  {
    name: 'food',
    href: '/food',
    label: 'Food',
    icon: require('@/assets/images/tabIcons/food.png'),
  },
  {
    name: 'index',
    href: '/',
    label: 'Gym',
    icon: require('@/assets/images/tabIcons/gym.png'),
  },
  {
    name: 'running',
    href: '/running',
    label: 'Running',
    icon: require('@/assets/images/tabIcons/running.png'),
  },
  {
    name: 'settings',
    href: '/settings',
    label: 'Settings',
    icon: require('@/assets/images/tabIcons/settings.png'),
  },
];
