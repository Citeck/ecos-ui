import { useEffect, useLayoutEffect } from 'react';

import { hasTouchKeyboard, isTyping } from './useChatViewport';

// The on-screen keyboard takes at least this much; the browser's own bars that slide in and out less.
const KEYBOARD_MIN_HEIGHT = 120;

/** Put on <html>, see styles/_chat-base.scss. */
export const MOBILE_OPEN_CLASS = 'ai-assistant-mobile-open';

/**
 * The page behind the full-screen panel of a phone.
 *
 * iOS paints everything around the page — the keyboard's toolbar included — in the page's colour, and the
 * stylesheet picks that colour by the focus of a text field: the focus precedes the keyboard, while the
 * visual viewport reports it too late. So on a phone the focus has to mean an open keyboard: the chat does
 * not focus its input by itself there, and a keyboard closed with its own button takes the focus with it.
 *
 * @param {boolean} isActive - the panel covers the screen
 */
const usePhonePanel = isActive => {
  useLayoutEffect(() => {
    if (!isActive) {
      return undefined;
    }

    const { classList } = document.documentElement;
    const { scrollX, scrollY } = window;
    classList.add(MOBILE_OPEN_CLASS);

    return () => {
      classList.remove(MOBILE_OPEN_CLASS);
      // iOS scrolls the page under the panel to bring the focused input above the keyboard and leaves it
      // so: the application header ended up under the status bar.
      window.scrollTo(scrollX, scrollY);
    };
  }, [isActive]);

  useEffect(() => {
    const { visualViewport } = window;
    if (!isActive || !visualViewport || !hasTouchKeyboard()) {
      return undefined;
    }

    let { width, height: lowest } = visualViewport;
    // Not by comparing with `innerHeight`: iOS shrinks it as well a moment after the visual viewport, and
    // the open keyboard looked closed. The growth is counted from the lowest height, as the keyboard may
    // slide away in several steps. A new width is a turn of the phone, not a closed keyboard.
    const handleResize = () => {
      if (visualViewport.width !== width) {
        ({ width, height: lowest } = visualViewport);
        return;
      }

      lowest = Math.min(lowest, visualViewport.height);
      if (visualViewport.height - lowest < KEYBOARD_MIN_HEIGHT) {
        return;
      }

      lowest = visualViewport.height;
      if (isTyping()) {
        document.activeElement.blur();
      }
    };

    visualViewport.addEventListener('resize', handleResize);
    return () => visualViewport.removeEventListener('resize', handleResize);
  }, [isActive]);
};

export default usePhonePanel;
