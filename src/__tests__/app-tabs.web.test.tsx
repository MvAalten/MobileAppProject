import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import AppTabs, { CustomTabList, TabButton } from '@/components/app-tabs.web';
import { Tabs } from '@/constants/tabs';

// The real expo-router/ui needs a router and navigation state, so it is replaced by
// pass-through components. TabTrigger records its props so the test can check what AppTabs
// registers; with `asChild` it renders its child (the TabButton).
const mockTriggers: Record<string, unknown>[] = [];
jest.mock('expo-router/ui', () => ({
  Tabs: ({ children }: { children: unknown }) => children,
  TabList: ({ children }: { children: unknown }) => children,
  TabSlot: () => null,
  TabTrigger: jest.fn(({ children, ...props }: Record<string, unknown>) => {
    mockTriggers.push(props);
    return children;
  }),
}));

beforeEach(() => {
  mockTriggers.length = 0;
});

describe('web tab bar', () => {
  it('AppTabs renders a tablist with four tabs registered from Tabs', async () => {
    await render(<AppTabs />);
    // A plain View is not "accessible" to RNTL role queries, so check the rendered tree.
    expect(JSON.stringify(screen.toJSON())).toContain('"role":"tablist"');
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    for (const tab of Tabs) expect(screen.getByRole('tab', { name: tab.label })).toBeOnTheScreen();
    expect(mockTriggers.map(({ name, href }) => ({ name, href }))).toEqual(
      Tabs.map(({ name, href }) => ({ name, href }))
    );
  });

  it('CustomTabList is the tablist root', async () => {
    await render(
      <CustomTabList>
        <Text>x</Text>
      </CustomTabList>
    );
    expect(screen.toJSON()).toMatchObject({ type: 'View', props: { role: 'tablist' } });
  });

  it('marks only the focused tab as selected', async () => {
    await render(
      <CustomTabList>
        {Tabs.map((tab) => (
          <TabButton key={tab.name} icon={tab.icon} isFocused={tab.name === 'running'}>
            {tab.label}
          </TabButton>
        ))}
      </CustomTabList>
    );
    const selected = screen.getAllByRole('tab', { selected: true });
    expect(selected).toHaveLength(1);
    expect(selected[0]).toHaveAccessibleName('Running');
  });

  it('TabButton forwards presses', async () => {
    const onPress = jest.fn();
    await render(
      <TabButton icon={Tabs[0].icon} isFocused={false} onPress={onPress}>
        <Text>Label</Text>
      </TabButton>
    );
    await fireEvent.press(screen.getByRole('tab'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('tab', { selected: false })).toBeOnTheScreen();
  });
});
