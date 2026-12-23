import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// Every platform modal (`EcosModal` → `ModalDraggable`, `ReduxModal` → reactstrap `Modal`) renders its
// dialog as `.modal-dialog` inside a full-screen `.modal` that also receives the clicks on the dimmed
// area around the dialog, inside a layer it appends to the body, and puts this class on the body.
export const MODAL_OPEN_CLASS = 'modal-open';
const MODAL_SELECTOR = '.modal';
const MODAL_DIALOG_SELECTOR = '.modal-dialog';

// The assistant's own layer (`$chat-z-index` in styles/_variables.scss).
export const CHAT_Z_INDEX = 100000;

// What a modal itself paints over the page: the full-screen `.modal` (the dimmed area around the
// dialog) and the reactstrap backdrop. A popup the modal portals to the body (a react-select menu, a
// toast) is not part of it, even where it is drawn over the assistant.
const MODAL_LAYER_SELECTOR = '.modal, .modal-backdrop';

const getModals = () => [...document.querySelectorAll(MODAL_SELECTOR)];
const countModals = () => getModals().length;

// Decided by the modals on the page, not by the class: `ModalDraggable` and reactstrap's `Modal` count
// their open instances separately, so closing one of a mixed pair takes the class off while the other
// is open, and a count thrown off (a constructor run twice under StrictMode) leaves it on with no
// modal at all. The class still matters as a signal: changing it wakes the observer below.
const isModalOpen = () => countModals() > 0;

/** The direct child of the body a node hangs from — the layer of a body-level portal. */
const getBodyLayer = node => {
  let current = node;

  while (current && current.parentElement && current.parentElement !== document.body) {
    current = current.parentElement;
  }

  return current && current.parentElement === document.body ? current : null;
};

const getZIndex = node => {
  const value = node ? parseInt(window.getComputedStyle(node).zIndex, 10) : NaN;
  return Number.isNaN(value) ? 0 : value;
};

/**
 * The highest layer among the open modals. A modal is stacked by its own z-index and by the layer
 * it was appended to the body in — `EcosModal` puts its `zIndex` there: 1050 by default, 9000 for
 * the form builder, and 100000 — the assistant's own value — for the tab settings (`EditTabForm`).
 */
export const getTopModalZIndex = () =>
  getModals().reduce((max, modal) => Math.max(max, getZIndex(modal), getZIndex(getBodyLayer(modal))), 0);

const isInside = (rect, x, y) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;

/**
 * COREDEV-847: "whichever window was used last is on top" between the assistant and page modals.
 *
 * The assistant window sits above the whole page, modals included (z-index 100000) — it has to stay
 * usable while a record form is open. But a modal opened while the assistant covers the screen was
 * hidden under it. So while a modal is open the two take turns:
 * - a modal that opens comes to the front, the assistant goes behind it (`isBehindModal`);
 * - pressing on the visible part of the assistant brings it back to the front, above every open
 *   modal (`frontZIndex` when a modal's own layer is as high as the assistant's);
 * - pressing the modal — its dialog, the dimmed area around it — gives the front back to the modal:
 *   that press is an interaction with the modal's layer. In full screen the dialog is hidden
 *   entirely and the dimmed strip over the header is all that is left of the modal, so a press there
 *   only brings the modal forward instead of closing it with whatever was typed into it;
 * - opening or expanding the assistant (toolbar button, the shortcut, the minimized bar), or adding
 *   context to it from the page, puts it in front.
 *
 * Behind a modal the assistant is under the modal's dimmed backdrop, so the press that brings it
 * forward lands on the modal's `.modal` element — which closes the modal on click and is focusable
 * (`tabIndex=-1`). The `pointerdown` is therefore cancelled, which suppresses the compatibility
 * `mousedown`/`mouseup` (focus does not move into the modal), the `click` of that same gesture is
 * swallowed (the modal compares a click with the last `mousedown` it saw, which may be stale), and
 * the focus is put into the assistant instead. That is also what keeps Escape with the window in
 * front: a modal that closes on Escape (`ReduxModal`; `EcosModal` does not) handles it on `keyup`
 * only while the focus is inside it, and the assistant ignores it while behind (`behindModalRef`,
 * read by `useWindowManagement`).
 *
 * @param {Object} params
 * @param {React.RefObject<HTMLElement>} params.chatRef - the assistant panel (`.ai-assistant-chat`)
 * @param {boolean} params.isOpen - whether the panel is open, minimized or not (the minimized bar is
 *   on screen too, and pressing it brings the assistant forward)
 * @param {boolean} params.isVisible - whether the panel is open and expanded
 * @param {boolean} [params.isFullScreen=false] - whether the panel fills the area under the header
 * @param {React.MutableRefObject<Function>} [params.focusInputRef] - focuses the input of the active
 *   tab; the first textarea of the panel when it is not given
 * @param {boolean} [params.enabled=true] - off where the window is not layered at all (mobile: the
 *   panel is rendered without the `.ai-assistant-resizable` wrapper the behind-modal class goes on,
 *   so it would stay in front while losing its Escape)
 * @param {React.MutableRefObject<boolean>} [params.behindModalRef] - kept equal to `isBehindModal`,
 *   for handlers created before this hook runs (the Escape handler of `useWindowManagement`)
 * @returns {{ isBehindModal: boolean, frontZIndex: number|undefined, bringToFront: Function }}
 */
const useModalStacking = ({ chatRef, isOpen, isVisible, isFullScreen = false, enabled = true, behindModalRef, focusInputRef }) => {
  const [modalOpen, setModalOpen] = useState(isModalOpen);
  const [topModalZIndex, setTopModalZIndex] = useState(getTopModalZIndex);
  const [chatInFront, setChatInFront] = useState(true);
  const chatInFrontRef = useRef(true);
  const swallowClickRef = useRef(false);

  const putChatInFront = useCallback(inFront => {
    chatInFrontRef.current = inFront;
    setChatInFront(inFront);
  }, []);

  const bringToFront = useCallback(() => putChatInFront(true), [putChatInFront]);

  // A modal that opens — the first one, one more on top of it, or one replacing another in the same
  // tick (a confirmation closing as the form it confirmed opens) — comes to the front.
  useEffect(() => {
    let knownModals = new Set(getModals());

    const sync = () => {
      const open = isModalOpen();
      const modals = getModals();

      if (modals.some(modal => !knownModals.has(modal))) {
        putChatInFront(false);
      } else if (!open) {
        putChatInFront(true);
      }

      knownModals = new Set(modals);
      setModalOpen(open);
      setTopModalZIndex(getTopModalZIndex());
    };

    // The body's own class and its direct children only: a modal opens by putting `modal-open` on the
    // body and appending its layer to it, and both happen once the `.modal` is rendered. Observing the
    // whole subtree would run this on every render of the application.
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true });
    sync();

    return () => observer.disconnect();
  }, [putChatInFront]);

  // Opening or expanding the assistant puts it in front of whatever is open.
  useEffect(() => {
    if (isVisible) {
      putChatInFront(true);
    }
  }, [isVisible, putChatInFront]);

  useEffect(() => {
    if (!enabled || !modalOpen || !isOpen) {
      return undefined;
    }

    // Cancelling the press and the click of the same gesture: the modal must not act on it.
    const consumeGesture = e => {
      e.preventDefault();
      swallowClickRef.current = true;
    };

    const focusInput = chat => {
      if (focusInputRef?.current) {
        focusInputRef.current();
      } else {
        chat.querySelector('textarea')?.focus({ preventScroll: true });
      }
    };

    const handlePointerDown = e => {
      const chat = chatRef.current;
      swallowClickRef.current = false;

      // Only the primary button: a context-menu press is not a choice of window.
      if (!chat || e.button !== 0 || !(e.target instanceof Element)) {
        return;
      }

      // Everything the assistant renders hangs from its own portal layer — the panel, and the
      // autocomplete list and the email form rendered next to it.
      const assistantLayer = getBodyLayer(chat) || chat;
      const onAssistant = assistantLayer.contains(e.target);
      const onModalLayer = !!e.target.closest(MODAL_LAYER_SELECTOR);
      const onDialog = !!e.target.closest(MODAL_DIALOG_SELECTOR);

      if (chatInFrontRef.current) {
        if (onAssistant || !onModalLayer) {
          return;
        }

        putChatInFront(false);

        if (isFullScreen && !onDialog) {
          consumeGesture(e);
          // The focus goes back to the modal, so the next Escape is its own.
          const modals = getModals();
          modals[modals.length - 1]?.focus({ preventScroll: true });
        }
        return;
      }

      // Behind the modal the assistant is under its dimmed layer: a press on the assistant lands on
      // that layer. A press on the dialog, or on a popup drawn above the layer, is not on the assistant
      // even inside its rectangle.
      if (onDialog || !onModalLayer || !isInside(chat.getBoundingClientRect(), e.clientX, e.clientY)) {
        return;
      }

      consumeGesture(e);
      putChatInFront(true);
      // Out of the modal first: the minimized bar has no input to take the focus, and a focus left
      // inside the modal would let Escape close it together with the assistant.
      if (document.activeElement instanceof HTMLElement && !chat.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      focusInput(chat);
    };

    // Only the pointer's own click (`detail` > 0): a keyboard or scripted click is never part of the
    // gesture, and must not be eaten by a flag a gesture without a click (released elsewhere,
    // cancelled) left raised.
    const handleClick = e => {
      if (swallowClickRef.current && e.detail > 0) {
        swallowClickRef.current = false;
        e.stopPropagation();
        e.preventDefault();
        // Some engines still move the focus to the pressed element; it has to stay in the assistant,
        // or the next Escape reaches the modal too.
        const chat = chatRef.current;
        if (chat && !chat.contains(document.activeElement)) {
          focusInput(chat);
        }
      }
    };

    // The click, if any, follows `pointerup` in the same task; after that the gesture is over.
    let releaseTimer = null;
    const endGesture = () => {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        swallowClickRef.current = false;
      }, 0);
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('click', handleClick, true);
    document.addEventListener('pointerup', endGesture, true);
    document.addEventListener('pointercancel', endGesture, true);

    return () => {
      clearTimeout(releaseTimer);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('click', handleClick, true);
      document.removeEventListener('pointerup', endGesture, true);
      document.removeEventListener('pointercancel', endGesture, true);
    };
  }, [enabled, modalOpen, isOpen, isFullScreen, chatRef, focusInputRef, putChatInFront]);

  const isBehindModal = enabled && modalOpen && !chatInFront;
  // In front of a modal whose layer is as high as the assistant's own, the assistant has to go one
  // above it — at an equal z-index the modal, appended to the body later, would still cover it.
  const frontZIndex = enabled && modalOpen && chatInFront && topModalZIndex >= CHAT_Z_INDEX ? topModalZIndex + 1 : undefined;

  useLayoutEffect(() => {
    if (behindModalRef) {
      behindModalRef.current = isBehindModal;
    }
  }, [behindModalRef, isBehindModal]);

  return { isBehindModal, frontZIndex, bringToFront };
};

export default useModalStacking;
