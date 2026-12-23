import { act, renderHook } from '@testing-library/react';

import useChatViewport, { getChatViewport, isMobileViewport } from '../hooks/useChatViewport';

describe('useChatViewport', () => {
  const original = {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    screen: Object.getOwnPropertyDescriptor(window, 'screen')
  };

  const setWindow = (width, height, screen = { width, height }) => {
    window.innerWidth = width;
    window.innerHeight = height;
    Object.defineProperty(window, 'screen', { configurable: true, value: screen });
  };

  afterEach(() => {
    window.innerWidth = original.innerWidth;
    window.innerHeight = original.innerHeight;

    if (original.screen) {
      Object.defineProperty(window, 'screen', original.screen);
    } else {
      delete window.screen;
    }
  });

  it.each([
    ['a phone held vertically', 390, 844, undefined, true],
    ['a phone held horizontally', 844, 390, undefined, true],
    ['a horizontal phone whose screen is reported unrotated (iOS)', 844, 390, { width: 390, height: 844 }, true],
    ['a narrow window on a desktop', 700, 900, { width: 1920, height: 1080 }, true],
    ['a low window on a desktop', 1366, 400, { width: 1366, height: 768 }, false],
    ['a tablet with the on-screen keyboard open', 1024, 380, { width: 1024, height: 768 }, false],
    ['a small tablet held horizontally', 960, 600, undefined, false],
    ['a desktop', 1920, 1080, undefined, false],
    ['a browser that does not report the screen size', 1366, 400, { width: 0, height: 0 }, false]
  ])('%s', (_, width, height, screen, expected) => {
    setWindow(width, height, screen);
    expect(isMobileViewport()).toBe(expected);
  });

  // 18px / 20px offsets of `.ai-assistant-resizable` plus an 8px gap at the opposite edges.
  it('reports the largest window that fits', () => {
    setWindow(1366, 600, { width: 1366, height: 768 });
    expect(getChatViewport()).toEqual({ isMobile: false, maxWidth: 1340, maxHeight: 572 });
  });

  it('follows the browser window and stops after unmount', () => {
    setWindow(1366, 768);
    const { result, unmount } = renderHook(() => useChatViewport());
    expect(result.current.maxHeight).toBe(740);

    act(() => {
      setWindow(1366, 600, { width: 1366, height: 768 });
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toEqual({ isMobile: false, maxWidth: 1340, maxHeight: 572 });

    const removed = jest.spyOn(window, 'removeEventListener');
    unmount();
    expect(removed).toHaveBeenCalledWith('resize', expect.any(Function));
    removed.mockRestore();
  });

  describe('the full-screen panel of a phone', () => {
    const setVisualViewport = value => Object.defineProperty(window, 'visualViewport', { configurable: true, value });

    beforeEach(() => {
      document.body.innerHTML = '<textarea></textarea>';
      document.querySelector('textarea').focus();
    });

    afterEach(() => {
      delete window.visualViewport;
      document.body.innerHTML = '';
    });

    // The height of the horizontal screen stayed on the vertical one: iOS had dropped the event of the turn.
    it('leaves the size to the stylesheet while nothing is being typed', () => {
      document.activeElement.blur();
      setWindow(440, 796, { width: 440, height: 956 });
      setVisualViewport({ scale: 1, offsetTop: 0, height: 78 });
      const viewport = getChatViewport();
      expect(viewport).toMatchObject({ isMobile: true, isCompact: false, isInputOnly: false });
      expect(viewport).not.toHaveProperty('visibleHeight');
      expect(viewport).not.toHaveProperty('visibleTop');
    });

    it('drops the measured size as soon as the field loses the focus, without a resize', () => {
      setWindow(440, 796, { width: 440, height: 956 });
      setVisualViewport(Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: 100 }));
      const { result } = renderHook(() => useChatViewport());
      expect(result.current).toMatchObject({ visibleHeight: 100, isInputOnly: true });
      jest.useFakeTimers();
      // The scroll and the loss of the focus reach React in one batch.
      act(() => {
        window.visualViewport.height = 101;
        window.visualViewport.dispatchEvent(new Event('resize'));
        window.visualViewport.height = 100;
        window.visualViewport.dispatchEvent(new Event('scroll'));
        document.activeElement.blur();
      });
      // The click of the same tap still has to land on a panel that has not moved.
      expect(result.current.visibleHeight).toBe(100);
      document.body.insertAdjacentHTML('beforeend', '<button></button>');
      act(() => {
        document.querySelector('button').focus();
        window.dispatchEvent(new Event('resize'));
      });
      expect(result.current.visibleHeight).toBe(100);
      act(() => jest.advanceTimersByTime(100));
      jest.useRealTimers();
      expect(result.current).not.toHaveProperty('visibleHeight');
      expect(result.current.isInputOnly).toBe(false);
      act(() => document.querySelector('textarea').focus());
      expect(result.current.visibleHeight).toBe(100);
    });

    it('fills the window when there is no visual viewport to follow', () => {
      setWindow(390, 844);
      expect(getChatViewport()).toMatchObject({ visibleTop: 0, visibleHeight: 844, isCompact: false });
    });

    // iOS leaves `innerHeight` alone and slides the visual viewport down the page.
    it('follows the area left by the on-screen keyboard', () => {
      setWindow(390, 844);
      setVisualViewport({ scale: 1, offsetTop: 290.4, height: 420.2 });
      expect(getChatViewport()).toMatchObject({ visibleTop: 290, visibleHeight: 420, isCompact: false });
    });

    it.each([
      [112, true, false],
      [111, true, true],
      [77, true, true]
    ])('drops what does not fit a horizontal phone with the keyboard open (%ipx)', (height, isCompact, isInputOnly) => {
      setWindow(874, 330, { width: 402, height: 874 });
      setVisualViewport({ scale: 1, offsetTop: 0, height });
      expect(getChatViewport()).toMatchObject({ isCompact, isInputOnly });
    });

    it('stays as it is under a pinch zoom', () => {
      setWindow(390, 844);
      setVisualViewport({ scale: 2, offsetTop: 200, height: 422 });
      expect(getChatViewport()).toMatchObject({ visibleTop: 0, visibleHeight: 844 });
    });

    it('takes the width of the screen as it is held, although iOS reports it unrotated', () => {
      setWindow(755, 330, { width: 402, height: 874 });
      expect(getChatViewport().screenWidth).toBe(874);
      setWindow(402, 700, { width: 402, height: 874 });
      expect(getChatViewport().screenWidth).toBe(402);
    });

    it('re-renders on the visual viewport only when something changed', () => {
      const viewport = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: 844 });
      setWindow(390, 844);
      setVisualViewport(viewport);
      const { result } = renderHook(() => useChatViewport());
      const first = result.current;

      act(() => viewport.dispatchEvent(new Event('scroll')));
      expect(result.current).toBe(first);

      act(() => {
        viewport.height = 420;
        viewport.dispatchEvent(new Event('resize'));
      });
      expect(result.current.visibleHeight).toBe(420);
    });
  });
});
