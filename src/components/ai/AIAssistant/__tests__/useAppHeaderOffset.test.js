import { act, renderHook } from '@testing-library/react';

import useAppHeaderOffset, { APP_HEADER_ID, getAppHeaderOffset } from '../hooks/useAppHeaderOffset';

const mountHeader = bottom => {
  const header = document.createElement('div');
  header.id = APP_HEADER_ID;
  header.getBoundingClientRect = jest.fn(() => ({ bottom }));
  document.body.appendChild(header);
  return header;
};

describe('getAppHeaderOffset', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is 0 on a page rendered without the application header', () => {
    expect(getAppHeaderOffset()).toBe(0);
  });

  it('is the rounded bottom edge of the header', () => {
    mountHeader(52.4);
    expect(getAppHeaderOffset()).toBe(52);
  });

  it('is never negative once the header has scrolled out of view', () => {
    mountHeader(-30);
    expect(getAppHeaderOffset()).toBe(0);
  });
});

describe('useAppHeaderOffset', () => {
  let observers;

  beforeEach(() => {
    observers = [];
    global.ResizeObserver = jest.fn(callback => {
      const observer = { callback, observe: jest.fn(), disconnect: jest.fn() };
      observers.push(observer);
      return observer;
    });
  });

  afterEach(() => {
    delete global.ResizeObserver;
    document.body.innerHTML = '';
  });

  it('measures nothing and subscribes to nothing while disabled', () => {
    const header = mountHeader(52);
    const addListener = jest.spyOn(window, 'addEventListener');

    const { result } = renderHook(() => useAppHeaderOffset(false));

    expect(result.current).toBe(0);
    expect(header.getBoundingClientRect).not.toHaveBeenCalled();
    expect(addListener.mock.calls.map(([type]) => type)).not.toContain('resize');
    expect(global.ResizeObserver).not.toHaveBeenCalled();
    addListener.mockRestore();
  });

  it('measures the header as soon as it is enabled', () => {
    mountHeader(52);
    const { result, rerender } = renderHook(({ enabled }) => useAppHeaderOffset(enabled), { initialProps: { enabled: false } });

    rerender({ enabled: true });

    expect(result.current).toBe(52);
  });

  it('follows the header on window resize, scroll and a change of its own size', () => {
    const header = mountHeader(52);
    const { result } = renderHook(() => useAppHeaderOffset(true));
    expect(observers[0].observe).toHaveBeenCalledWith(header);

    header.getBoundingClientRect.mockReturnValue({ bottom: 90 });
    act(() => window.dispatchEvent(new Event('resize')));
    expect(result.current).toBe(90);

    header.getBoundingClientRect.mockReturnValue({ bottom: 20 });
    act(() => window.dispatchEvent(new Event('scroll')));
    expect(result.current).toBe(20);

    header.getBoundingClientRect.mockReturnValue({ bottom: 76 });
    act(() => observers[0].callback());
    expect(result.current).toBe(76);
  });

  it('unsubscribes when disabled again', () => {
    const header = mountHeader(52);
    const { result, rerender } = renderHook(({ enabled }) => useAppHeaderOffset(enabled), { initialProps: { enabled: true } });

    rerender({ enabled: false });
    expect(observers[0].disconnect).toHaveBeenCalled();

    header.getBoundingClientRect.mockReturnValue({ bottom: 90 });
    act(() => window.dispatchEvent(new Event('resize')));
    expect(result.current).toBe(52);
  });

  it('works where ResizeObserver is unavailable', () => {
    delete global.ResizeObserver;
    mountHeader(52);

    const { result } = renderHook(() => useAppHeaderOffset(true));

    expect(result.current).toBe(52);
  });
});
