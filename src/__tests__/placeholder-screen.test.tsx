import { render, screen } from '@testing-library/react-native';

import { PlaceholderScreen } from '@/components/placeholder-screen';

describe('PlaceholderScreen', () => {
  it('renders the title and description', async () => {
    await render(<PlaceholderScreen title="Gym" description="Coming in phase 2." />);
    expect(screen.getByText('Gym')).toBeOnTheScreen();
    expect(screen.getByText('Coming in phase 2.')).toBeOnTheScreen();
  });
});
