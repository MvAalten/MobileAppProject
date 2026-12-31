import {
  formatCountdown,
  REST_OVER_TEXT,
  REST_UI_DEFAULT_SECONDS,
  REST_UI_EXTEND_SECONDS,
  restView,
} from '@/workouts/rest-timer-view';
import { extendRest, skipRest, startRest } from '@/workouts/restTimer';

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

describe('formatCountdown', () => {
  it('formats whole seconds as mm:ss', () => {
    expect(formatCountdown(90)).toBe('01:30');
    expect(formatCountdown(59)).toBe('00:59');
    expect(formatCountdown(5)).toBe('00:05');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(600)).toBe('10:00');
    expect(formatCountdown(1800)).toBe('30:00');
  });

  it('refuses negative, fractional and non-number input', () => {
    expect(() => formatCountdown(-1)).toThrow(RangeError);
    expect(() => formatCountdown(1.5)).toThrow(RangeError);
    expect(() => formatCountdown(Number.NaN)).toThrow(RangeError);
  });
});

describe('restView', () => {
  it('uses the 90 second default', () => {
    expect(REST_UI_DEFAULT_SECONDS).toBe(90);
    expect(REST_UI_EXTEND_SECONDS).toBe(15);
  });

  it('is idle with no text when no rest was started', () => {
    expect(restView(null, T0)).toEqual({ phase: 'idle', text: '', canExtend: false });
  });

  it('shows the countdown while running, rounded up', () => {
    const state = startRest(T0, 90);
    expect(restView(state, T0)).toEqual({ phase: 'running', text: '01:30', canExtend: true });
    expect(restView(state, T0 + 1000).text).toBe('01:29');
    expect(restView(state, T0 + 89_999).text).toBe('00:01');
  });

  it('shows Rest over at the exact end and after', () => {
    const state = startRest(T0, 90);
    expect(restView(state, T0 + 90_000)).toEqual({
      phase: 'finished',
      text: REST_OVER_TEXT,
      canExtend: false,
    });
    expect(restView(state, T0 + 200_000).phase).toBe('finished');
  });

  it('shows Rest over at once after a skip, whatever the clock says', () => {
    const state = skipRest(startRest(T0, 90));
    expect(restView(state, T0)).toEqual({ phase: 'finished', text: REST_OVER_TEXT, canExtend: false });
  });

  it('shows the total after +15 s', () => {
    const extended = extendRest(startRest(T0, 90), REST_UI_EXTEND_SECONDS, T0);
    expect(restView(extended, T0).text).toBe('01:45');
  });

  it('does not allow +15 s when the total would pass 1800 seconds', () => {
    expect(restView(startRest(T0, 1785), T0).canExtend).toBe(true);
    expect(restView(startRest(T0, 1786), T0).canExtend).toBe(false);
  });
});
