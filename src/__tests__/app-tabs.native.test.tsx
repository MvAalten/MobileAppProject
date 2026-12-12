import { render } from '@testing-library/react-native';

import AppTabs from '@/components/app-tabs';
import { Tabs } from '@/constants/tabs';

// The real native tabs need native views. The mock records each Trigger's props and the
// text of its Label, so the test can compare them with Tabs.
const mockTriggers: { name: string; label: unknown }[] = [];
jest.mock('expo-router/native-tabs', () => {
  const Trigger = ({ name, children }: { name: string; children: unknown }) => {
    const kids = Array.isArray(children) ? children : [children];
    const label = kids.find((c: { type?: unknown }) => c?.type === Label) as
      | { props: { children: unknown } }
      | undefined;
    mockTriggers.push({ name, label: label?.props.children });
    return null;
  };
  const Label = () => null;
  const Icon = () => null;
  Trigger.Label = Label;
  Trigger.Icon = Icon;
  const NativeTabs = ({ children }: { children: unknown }) => children;
  NativeTabs.Trigger = Trigger;
  return { NativeTabs };
});

describe('native tabs', () => {
  beforeEach(() => {
    mockTriggers.length = 0;
  });

  it('registers one trigger per entry in Tabs with matching name and label', async () => {
    await render(<AppTabs />);
    expect(mockTriggers).toEqual(Tabs.map((t) => ({ name: t.name, label: t.label })));
  });
});
