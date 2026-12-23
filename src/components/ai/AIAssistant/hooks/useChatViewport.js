import isEqual from 'lodash/isEqual';
import { useEffect, useState } from 'react';

// `$tablet` in styles/_variables.scss
const MOBILE_MAX_WIDTH = 768;
// Phones have a short side of up to ~480 CSS px, tablets start at 600.
const PHONE_MAX_SHORT_SIDE = 500;

// `.ai-assistant-resizable` in styles/_chat-base.scss is pinned 18px / 20px from the right / bottom
// edge of the window; the gap keeps its top-left resize handle inside the window as well.
const RIGHT_OFFSET = 18;
const BOTTOM_OFFSET = 20;
const EDGE_GAP = 8;

/**
 * Whether the panel takes the whole screen instead of being a resizable window. The width alone
 * misses a phone held horizontally (844x390 is wider than `$tablet`), so the short side of the
 * *screen* is checked too. The screen and not the window: the on-screen keyboard shrinks the window,
 * and switching the layout while the user types would remount the input and drop its focus.
 */
export const isMobileViewport = () => {
  if (window.innerWidth < MOBILE_MAX_WIDTH) {
    return true;
  }

  const { width = 0, height = 0 } = window.screen || {};
  const shortSide = Math.min(width, height);

  return shortSide > 0 && shortSide < PHONE_MAX_SHORT_SIDE;
};

// Longer than the gap between `focusout` and the `click` of the same tap.
const FOCUS_OUT_DELAY = 100;
// Below this the panel cannot hold its header, the chips and the input at once: a horizontal phone
// with the keyboard open leaves about 110px.
const COMPACT_MAX_HEIGHT = 200;
// Below this not even the header (36px) fits above the input at its tallest (75px in the compact mode).
const INPUT_ONLY_MAX_HEIGHT = 112;

/**
 * The part of the window the user actually sees. On iOS (and in Chrome for Android) the on-screen
 * keyboard changes neither `innerHeight` nor the box of a `position: fixed` element: it shrinks the
 * visual viewport and slides it down the page, which took the panel's header off the screen.
 * A pinch zoom shrinks the visual viewport too, and there the panel must stay as it is.
 */
export const getVisibleArea = () => {
  const viewport = window.visualViewport;

  if (!viewport || Math.abs(viewport.scale - 1) > 0.01) {
    return { visibleTop: 0, visibleHeight: window.innerHeight };
  }

  return { visibleTop: Math.max(0, Math.round(viewport.offsetTop)), visibleHeight: Math.round(viewport.height) };
};

/** On a phone a focused text field means an open keyboard, see usePhonePanel. */
export const isTyping = () =>
  !!document.activeElement?.matches?.('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="file"])');

/**
 * Whether a focused field brings the on-screen keyboard up. A narrow window on a desktop gets the phone's
 * panel too, and a laptop with a touch screen is still worked with a mouse and a keyboard.
 */
export const hasTouchKeyboard = () => !!window.matchMedia?.('(pointer: coarse)').matches;

/** The width of the screen as it is held now: iOS reports `screen` unrotated. */
const getScreenWidth = () => {
  const { width = 0, height = 0 } = window.screen || {};
  return window.innerWidth > window.innerHeight ? Math.max(width, height) : Math.min(width, height);
};

/**
 * `maxWidth` / `maxHeight` — the largest window that still fits the browser window; the rest
 * describes the full-screen panel of a phone (`isMobile`).
 */
export const getChatViewport = () => {
  const isMobile = isMobileViewport();
  const viewport = {
    isMobile,
    maxWidth: Math.max(0, window.innerWidth - RIGHT_OFFSET - EDGE_GAP),
    maxHeight: Math.max(0, window.innerHeight - BOTTOM_OFFSET - EDGE_GAP)
  };

  if (!isMobile) {
    return viewport;
  }

  const screenWidth = getScreenWidth();

  // Only the keyboard makes the visible area differ from the window. Without it the panel is sized by the
  // stylesheet: a size kept here goes stale when iOS drops the event of a turn, and the panel stayed as
  // low as the horizontal screen on the vertical one.
  if (!isTyping()) {
    return { ...viewport, screenWidth, isCompact: false, isInputOnly: false };
  }

  const { visibleTop, visibleHeight } = getVisibleArea();

  return {
    ...viewport,
    visibleTop,
    visibleHeight,
    screenWidth,
    isCompact: visibleHeight < COMPACT_MAX_HEIGHT,
    isInputOnly: visibleHeight < INPUT_ONLY_MAX_HEIGHT
  };
};

const useChatViewport = () => {
  const [viewport, setViewport] = useState(getChatViewport);

  useEffect(() => {
    let focusOutTimer = null;
    // The visual viewport reports every scrolled pixel; only a real change may re-render the chat.
    const update = () => {
      // See handleFocusOut: whatever comes in the meantime must not move the panel either.
      if (focusOutTimer && !isTyping()) {
        return;
      }

      // Measured now and not in the updater: React may run that one after the focus has already left.
      const next = getChatViewport();
      setViewport(prev => (isEqual(prev, next) ? prev : next));
    };
    const { visualViewport } = window;
    // Not at once: pressing a button of the panel takes the focus from the field first, and a panel that
    // moves before the click lands makes iOS drop the click.
    const handleFocusOut = () => {
      clearTimeout(focusOutTimer);
      focusOutTimer = setTimeout(() => {
        focusOutTimer = null;
        update();
      }, FOCUS_OUT_DELAY);
    };

    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', handleFocusOut);
    visualViewport?.addEventListener('resize', update);
    visualViewport?.addEventListener('scroll', update);

    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', handleFocusOut);
      clearTimeout(focusOutTimer);
      visualViewport?.removeEventListener('resize', update);
      visualViewport?.removeEventListener('scroll', update);
    };
  }, []);

  return viewport;
};

export default useChatViewport;
