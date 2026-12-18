import { act, renderHook } from '@testing-library/react';

import useModalStacking, { CHAT_Z_INDEX, MODAL_OPEN_CLASS } from '../hooks/useModalStacking';

// The markup of a platform modal: `EcosModal` appends a container to the body holding the
// full-screen `.modal` (which takes the clicks on the dimmed area) with its `.modal-dialog`, and puts
// `modal-open` on the body.
const openModal = (zIndex = 1050) => {
  const container = document.createElement('div');
  container.className = 'ecos-modal-container';
  container.style.zIndex = String(zIndex);
  container.innerHTML = '<div class="modal show"><div class="modal-dialog"><input class="modal-input" /></div></div>';
  document.body.appendChild(container);
  document.body.classList.add(MODAL_OPEN_CLASS);
  return container;
};

const closeModal = container => {
  container.remove();
  if (!document.querySelector('.modal')) {
    document.body.classList.remove(MODAL_OPEN_CLASS);
  }
};

// MutationObserver callbacks run as microtasks.
const flushObserver = () => act(() => Promise.resolve());

const CHAT_RECT = { left: 700, right: 1180, top: 250, bottom: 930 };

const mountChat = () => {
  const chat = document.createElement('div');
  chat.className = 'ai-assistant-chat';
  chat.innerHTML = '<textarea class="ai-assistant-chat__input"></textarea>';
  chat.getBoundingClientRect = () => CHAT_RECT;
  // `AIAssistantContainer` portals the chat into its own layer appended to the body.
  const layer = document.createElement('div');
  layer.appendChild(chat);
  document.body.appendChild(layer);
  return { current: chat };
};

const press = (target, x, y, button = 0) => {
  const event = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: x, clientY: y, button });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};

// A pointer's click carries `detail` 1; a keyboard or scripted click carries 0.
const click = (target, detail = 1) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail });
  target.dispatchEvent(event);
  return event;
};

describe('useModalStacking', () => {
  let chatRef;

  beforeEach(() => {
    chatRef = mountChat();
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
  });

  const render = (props = {}) =>
    renderHook(p => useModalStacking({ chatRef, isOpen: true, isVisible: true, ...p }), { initialProps: props });

  it('keeps the assistant in front while no modal is open', () => {
    const { result } = render();
    expect(result.current.isBehindModal).toBe(false);
  });

  it('sends the assistant behind a modal that opens', async () => {
    const { result } = render();

    openModal();
    await flushObserver();

    expect(result.current.isBehindModal).toBe(true);
  });

  it('brings the assistant back to the front when the last modal closes', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();

    closeModal(modal);
    await flushObserver();

    expect(result.current.isBehindModal).toBe(false);
  });

  it('brings the assistant forward on a press over it, without letting the modal see the press', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    const modalInput = modal.querySelector('.modal-input');
    modalInput.focus();

    // Behind the modal the press lands on the dimmed `.modal`, not on the assistant.
    const event = press(modal.querySelector('.modal'), 900, 600);

    expect(result.current.isBehindModal).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(chatRef.current.querySelector('textarea'));
  });

  it('leaves a press outside the assistant to the modal', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();

    const event = press(modal.querySelector('.modal'), 100, 100);

    expect(result.current.isBehindModal).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves a press on the dialog to the modal even where the dialog overlaps the assistant', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();

    const event = press(modal.querySelector('.modal-dialog'), 900, 600);

    expect(result.current.isBehindModal).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('sends the assistant behind again on a press on the dialog', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    press(modal.querySelector('.modal'), 900, 600);

    const event = press(modal.querySelector('.modal-dialog'), 100, 100);

    expect(result.current.isBehindModal).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('stays in front on a press inside itself', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    press(modal.querySelector('.modal'), 900, 600);

    const event = press(chatRef.current.querySelector('textarea'), 900, 600);

    expect(result.current.isBehindModal).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  it('puts a modal opened on top of another in front of the assistant', async () => {
    const { result } = render();
    const first = openModal();
    await flushObserver();
    press(first.querySelector('.modal'), 900, 600);
    expect(result.current.isBehindModal).toBe(false);

    openModal();
    await flushObserver();

    expect(result.current.isBehindModal).toBe(true);
  });

  it('puts the assistant in front when it is opened or expanded over a modal', async () => {
    const { result, rerender } = render({ isVisible: true });
    openModal();
    await flushObserver();
    expect(result.current.isBehindModal).toBe(true);

    rerender({ isVisible: false });
    rerender({ isVisible: true });

    expect(result.current.isBehindModal).toBe(false);
  });

  it('brings the minimized bar forward too (open but not expanded)', async () => {
    const { result } = render({ isVisible: false });
    const modal = openModal();
    await flushObserver();

    press(modal.querySelector('.modal'), 900, 600);

    expect(result.current.isBehindModal).toBe(false);
  });

  it('ignores presses while the assistant is closed', async () => {
    const { result } = render({ isOpen: false, isVisible: false });
    const modal = openModal();
    await flushObserver();

    const event = press(modal.querySelector('.modal'), 900, 600);

    expect(event.defaultPrevented).toBe(false);
    expect(result.current.isBehindModal).toBe(true);
  });

  it('is never behind and takes no presses when disabled (mobile)', async () => {
    const { result } = render({ enabled: false });
    const modal = openModal();
    await flushObserver();

    const event = press(modal.querySelector('.modal'), 900, 600);

    expect(result.current.isBehindModal).toBe(false);
    expect(event.defaultPrevented).toBe(false);
  });

  // Codex review: after a press on the dimmed area the focus is in the modal, which closes on the
  // Escape `keyup` — the assistant must not close on the `keydown` of the same press.
  it('gives the front back to the modal on a press on its dimmed area outside the assistant', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    press(modal.querySelector('.modal'), 900, 600);
    expect(result.current.isBehindModal).toBe(false);

    press(modal.querySelector('.modal'), 100, 100);

    expect(result.current.isBehindModal).toBe(true);
  });

  it('treats a press on what the assistant renders next to its panel as a press on the assistant', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    press(modal.querySelector('.modal'), 900, 600);
    const autocomplete = document.createElement('div');
    chatRef.current.parentElement.appendChild(autocomplete);

    press(autocomplete, 10, 10);

    expect(result.current.isBehindModal).toBe(false);
  });

  it('swallows the click of the gesture that brought the assistant forward, and only that one', async () => {
    render();
    const modal = openModal();
    await flushObserver();
    const backdrop = modal.querySelector('.modal');
    const onModalClick = jest.fn();
    backdrop.addEventListener('click', onModalClick);

    press(backdrop, 900, 600);
    const raisingClick = click(backdrop);
    expect(raisingClick.defaultPrevented).toBe(true);
    expect(onModalClick).not.toHaveBeenCalled();

    press(modal.querySelector('.modal-dialog'), 100, 100);
    click(modal.querySelector('.modal-dialog'));
    expect(onModalClick).toHaveBeenCalledTimes(1);
  });

  it('goes above a modal whose layer is as high as its own', async () => {
    const { result } = render();
    const modal = openModal(CHAT_Z_INDEX);
    await flushObserver();
    expect(result.current.frontZIndex).toBeUndefined();

    press(modal.querySelector('.modal'), 900, 600);

    expect(result.current.frontZIndex).toBe(CHAT_Z_INDEX + 1);
  });

  it('keeps its own layer in front of an ordinary modal', async () => {
    const { result } = render();
    const modal = openModal(1050);
    await flushObserver();

    press(modal.querySelector('.modal'), 900, 600);

    expect(result.current.isBehindModal).toBe(false);
    expect(result.current.frontZIndex).toBeUndefined();
  });

  it('comes back to the front when the last modal is gone though `modal-open` stayed on the body', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();

    modal.remove();
    await flushObserver();

    expect(document.body.classList.contains(MODAL_OPEN_CLASS)).toBe(true);
    expect(result.current.isBehindModal).toBe(false);
  });

  it('does not eat a later keyboard click after a raising gesture that produced no click', async () => {
    render();
    const modal = openModal();
    await flushObserver();
    const backdrop = modal.querySelector('.modal');
    press(backdrop, 900, 600);

    const keyboardClick = click(backdrop, 0);

    expect(keyboardClick.defaultPrevented).toBe(false);
  });

  it('forgets the raising gesture once the pointer is released', async () => {
    jest.useFakeTimers();
    try {
      render();
      const modal = openModal();
      await flushObserver();
      const backdrop = modal.querySelector('.modal');
      press(backdrop, 900, 600);

      act(() => {
        document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
        jest.runAllTimers();
      });

      expect(click(backdrop).defaultPrevented).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the focus in the assistant if the press moved it into the modal anyway', async () => {
    render();
    const modal = openModal();
    await flushObserver();
    const backdrop = modal.querySelector('.modal');
    backdrop.tabIndex = -1;
    press(backdrop, 900, 600);

    backdrop.focus();
    click(backdrop);

    expect(document.activeElement).toBe(chatRef.current.querySelector('textarea'));
  });

  it('still sees a modal that is open after the body lost `modal-open` (mixed modal kinds)', async () => {
    const { result } = render();
    openModal();
    await flushObserver();

    document.body.classList.remove(MODAL_OPEN_CLASS);
    await flushObserver();

    expect(result.current.isBehindModal).toBe(true);
  });

  // Review: a react-select menu the modal portals to the body (z-index 10000) is drawn above the
  // assistant behind the modal; choosing an option there must not raise the assistant over it.
  it('leaves a press on a popup of the modal drawn over the assistant to that popup', async () => {
    const { result } = render();
    openModal();
    await flushObserver();
    const menu = document.createElement('div');
    menu.className = 'select__menu-portal';
    document.body.appendChild(menu);

    const event = press(menu, 900, 600);

    expect(result.current.isBehindModal).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps its place on a press outside both the modal and itself (a toast)', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();
    press(modal.querySelector('.modal'), 900, 600);
    const toast = document.createElement('div');
    document.body.appendChild(toast);

    press(toast, 10, 10);

    expect(result.current.isBehindModal).toBe(false);
  });

  it('takes no press but the primary button', async () => {
    const { result } = render();
    const modal = openModal();
    await flushObserver();

    const event = press(modal.querySelector('.modal'), 900, 600, 2);

    expect(result.current.isBehindModal).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('focuses the input of the active tab when one is given', async () => {
    const focusInputRef = { current: jest.fn() };
    render({ focusInputRef });
    const modal = openModal();
    await flushObserver();

    press(modal.querySelector('.modal'), 900, 600);

    expect(focusInputRef.current).toHaveBeenCalledTimes(1);
  });

  // Review: a confirmation closing as the form it confirmed opens leaves the number of modals the same.
  it('goes behind a modal that replaces another one at once', async () => {
    const { result } = render();
    const first = openModal();
    await flushObserver();
    press(first.querySelector('.modal'), 900, 600);
    expect(result.current.isBehindModal).toBe(false);

    first.remove();
    openModal();
    await flushObserver();

    expect(result.current.isBehindModal).toBe(true);
  });

  it('comes to the front on request (context added from the page)', async () => {
    const { result } = render();
    openModal();
    await flushObserver();

    act(() => result.current.bringToFront());

    expect(result.current.isBehindModal).toBe(false);
  });

  describe('in full screen', () => {
    it('brings the modal forward on a press on its dimmed strip, without letting it close', async () => {
      const { result } = render({ isFullScreen: true });
      const modal = openModal();
      await flushObserver();
      const backdrop = modal.querySelector('.modal');
      press(backdrop, 900, 600);
      expect(result.current.isBehindModal).toBe(false);
      const onModalClick = jest.fn();
      backdrop.addEventListener('click', onModalClick);

      const event = press(backdrop, 600, 20);
      click(backdrop);

      expect(result.current.isBehindModal).toBe(true);
      expect(event.defaultPrevented).toBe(true);
      expect(onModalClick).not.toHaveBeenCalled();
    });

    it('still lets the dimmed area close the modal when the assistant is not full screen', async () => {
      const { result } = render({ isFullScreen: false });
      const modal = openModal();
      await flushObserver();
      press(modal.querySelector('.modal'), 900, 600);

      const event = press(modal.querySelector('.modal'), 600, 20);

      expect(result.current.isBehindModal).toBe(true);
      expect(event.defaultPrevented).toBe(false);
    });
  });

  it('keeps the given ref equal to isBehindModal', async () => {
    const behindModalRef = { current: false };
    render({ behindModalRef });

    const modal = openModal();
    await flushObserver();
    expect(behindModalRef.current).toBe(true);

    press(modal.querySelector('.modal'), 900, 600);
    expect(behindModalRef.current).toBe(false);
  });
});
