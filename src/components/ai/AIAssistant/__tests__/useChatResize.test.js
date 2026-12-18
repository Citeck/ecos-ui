import { act, renderHook } from '@testing-library/react';

import useChatResize, { MINIMIZED_HEIGHT, MINIMIZED_WIDTH, getChatBoxSize } from '../hooks/useChatResize';

const STORAGE_KEY = 'aiAssistantChatSize';

describe('useChatResize', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts at the default size, not maximized', () => {
    const { result } = renderHook(() => useChatResize());

    expect(result.current.chatSize).toEqual({ width: 480, height: 680 });
    expect(result.current.isMaximized).toBe(false);
  });

  it('restores the size saved in localStorage', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ width: 600, height: 500 }));
    const { result } = renderHook(() => useChatResize());

    expect(result.current.chatSize).toEqual({ width: 600, height: 500 });
  });

  it('saves a resize to localStorage', () => {
    const { result } = renderHook(() => useChatResize());

    act(() => result.current.handleResize(null, { size: { width: 520, height: 610 } }));

    expect(result.current.chatSize).toEqual({ width: 520, height: 610 });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ width: 520, height: 610 });
  });

  // COREDEV-847: restoring from full screen must return the window to the size it had.
  it('toggles full screen without touching the stored size', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ width: 600, height: 500 }));
    const { result } = renderHook(() => useChatResize());

    act(() => result.current.toggleMaximize());
    expect(result.current.isMaximized).toBe(true);
    expect(result.current.chatSize).toEqual({ width: 600, height: 500 });

    act(() => result.current.toggleMaximize());
    expect(result.current.isMaximized).toBe(false);
    expect(result.current.chatSize).toEqual({ width: 600, height: 500 });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ width: 600, height: 500 });
  });

  it('does not persist full screen across mounts', () => {
    const first = renderHook(() => useChatResize());
    act(() => first.result.current.toggleMaximize());
    first.unmount();

    const { result } = renderHook(() => useChatResize());
    expect(result.current.isMaximized).toBe(false);
  });
});

// COREDEV-847: the minimized bar is compact, whatever width the window was stretched to.
describe('getChatBoxSize', () => {
  it('is the stored size while expanded', () => {
    const chatSize = { width: 1106, height: 828 };
    expect(getChatBoxSize(chatSize, false)).toBe(chatSize);
  });

  it('is a compact bar while minimized, however wide the window was stretched', () => {
    expect(getChatBoxSize({ width: 1106, height: 828 }, true)).toEqual({ width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT });
  });

  it('keeps the width of a window that is already narrower than the bar', () => {
    expect(getChatBoxSize({ width: 300, height: 400 }, true)).toEqual({ width: 300, height: MINIMIZED_HEIGHT });
  });
});
