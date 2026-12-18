import { useLayoutEffect, useState } from 'react';

// `App.jsx` renders the application header as `<div id="alf-hd" className="app-header">` in both of
// its branches; a page rendered without a header (`isOnlyContent`) has no such element at all.
export const APP_HEADER_ID = 'alf-hd';

/**
 * Distance in px from the top of the viewport to the bottom edge of the application header —
 * where a full-screen assistant window has to begin so the header and its menus stay reachable.
 * The header is measured rather than assumed: its height depends on the theme and on the
 * notification bar rendered inside it, and it scrolls away with the page. 0 without a header.
 */
export const getAppHeaderOffset = () => {
  const header = document.getElementById(APP_HEADER_ID);

  if (!header) {
    return 0;
  }

  return Math.max(0, Math.round(header.getBoundingClientRect().bottom));
};

/**
 * Tracks `getAppHeaderOffset()` while `enabled`: on window resize and scroll, and on any change of
 * the header's own size (a notification bar appearing in it). Does nothing while disabled, so the
 * normal-size window pays nothing for it. Measured before paint, so the first full-screen frame does
 * not cover the header.
 */
const useAppHeaderOffset = enabled => {
  const [offset, setOffset] = useState(0);

  useLayoutEffect(() => {
    if (!enabled) {
      return undefined;
    }

    const update = () => setOffset(getAppHeaderOffset());
    update();

    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, { passive: true });

    const header = document.getElementById(APP_HEADER_ID);
    const observer = header && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(header);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [enabled]);

  return offset;
};

export default useAppHeaderOffset;
