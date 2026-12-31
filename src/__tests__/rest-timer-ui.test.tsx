import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';

import { RestTimer } from '@/components/rest-timer';
import { vibration } from '@/platform';
import { useRestTimer } from '@/hooks/use-rest-timer';

// The device vibration is replaced by a mock: the test checks how often it is requested.
jest.mock('@/platform', () => ({
  vibration: { support: 'available', vibrate: jest.fn(() => Promise.resolve()) },
}));

const mockVibrate = vibration.vibrate as jest.Mock;

let clockMs = Date.UTC(2026, 0, 1, 12, 0, 0);
const now = () => clockMs;

/** Moves the injected clock and the display tick together, like real time. */
async function advance(ms: number) {
  await act(async () => {
    clockMs += ms;
    jest.advanceTimersByTime(ms);
  });
}

function text() {
  return screen.getByTestId('rest-timer-text').props.children;
}

beforeEach(() => {
  jest.useFakeTimers();
  clockMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  mockVibrate.mockClear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('RestTimer screen part', () => {
  it('shows nothing before the first set', async () => {
    await render(<RestTimer startSignal={0} now={now} />);
    expect(screen.queryByTestId('rest-timer-text')).toBeNull();
  });

  it('starts a 90 second countdown when startSignal changes, and counts down each second', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    expect(text()).toBe('01:30');
    await advance(1000);
    expect(text()).toBe('01:29');
    await advance(59_000);
    expect(text()).toBe('00:30');
  });

  it('+15 s adds 15 seconds to the countdown', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    await advance(10_000);
    expect(text()).toBe('01:20');
    await fireEvent.press(screen.getByText('+15 s'));
    expect(text()).toBe('01:35');
  });

  it('skip ends the rest at once: Rest over, no vibration', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    await fireEvent.press(screen.getByText('Skip'));
    expect(text()).toBe('Rest over');
    expect(screen.queryByText('Skip')).toBeNull();
    await advance(120_000);
    expect(mockVibrate).not.toHaveBeenCalled();
  });

  it('vibrates once when the rest runs out, and not again on later ticks', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    await advance(89_000);
    expect(mockVibrate).not.toHaveBeenCalled();
    await advance(1000);
    expect(text()).toBe('Rest over');
    expect(mockVibrate).toHaveBeenCalledTimes(1);
    await advance(5000);
    await advance(5000);
    expect(mockVibrate).toHaveBeenCalledTimes(1);
  });

  it('a new rest vibrates again when it runs out', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    await advance(90_000);
    await rerender(<RestTimer startSignal={2} now={now} />);
    await advance(90_000);
    expect(mockVibrate).toHaveBeenCalledTimes(2);
  });

  it('does not show +15 s once the rest is finished', async () => {
    const { rerender } = await render(<RestTimer startSignal={0} now={now} />);
    await rerender(<RestTimer startSignal={1} now={now} />);
    await advance(90_000);
    expect(screen.queryByText('+15 s')).toBeNull();
  });
});

describe('useRestTimer', () => {
  it('is idle until start, and skip before start changes nothing', async () => {
    const { result } = await renderHook(() => useRestTimer({ now }));
    expect(result.current.view.phase).toBe('idle');
    await act(async () => result.current.skip());
    expect(result.current.view.phase).toBe('idle');
  });

  it('calls onFinished once, and not when skipped', async () => {
    const onFinished = jest.fn();
    const { result } = await renderHook(() => useRestTimer({ now, onFinished }));
    await act(async () => result.current.start(10));
    await advance(10_000);
    await advance(1000);
    expect(onFinished).toHaveBeenCalledTimes(1);

    await act(async () => result.current.start(10));
    await act(async () => result.current.skip());
    await advance(20_000);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('extend does nothing on an idle or finished timer', async () => {
    const { result } = await renderHook(() => useRestTimer({ now }));
    await act(async () => result.current.extend());
    expect(result.current.view.phase).toBe('idle');
    await act(async () => result.current.start(5));
    await advance(5000);
    await act(async () => result.current.extend());
    expect(result.current.view.phase).toBe('finished');
  });

  it('stops the display tick on unmount', async () => {
    const setSpy = jest.spyOn(globalThis, 'setInterval');
    const clearSpy = jest.spyOn(globalThis, 'clearInterval');
    const { result, unmount } = await renderHook(() => useRestTimer({ now }));
    await act(async () => result.current.start(90));
    expect(setSpy).toHaveBeenCalled();
    const id = setSpy.mock.results[setSpy.mock.results.length - 1].value;
    expect(clearSpy).not.toHaveBeenCalledWith(id);
    await unmount();
    expect(clearSpy).toHaveBeenCalledWith(id);
    setSpy.mockRestore();
    clearSpy.mockRestore();
  });
});
