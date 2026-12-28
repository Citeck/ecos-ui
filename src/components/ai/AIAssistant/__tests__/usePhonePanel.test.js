import { act, renderHook } from '@testing-library/react';

import usePhonePanel, { MOBILE_OPEN_CLASS } from '../hooks/usePhonePanel';

describe('usePhonePanel', () => {
  const isMarked = () => document.documentElement.classList.contains(MOBILE_OPEN_CLASS);
  const render = (isActive = true) => renderHook(({ active }) => usePhonePanel(active), { initialProps: { active: isActive } });
  const resize = (width, height) =>
    act(() => {
      Object.assign(window.visualViewport, { width, height });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
  const originalMatchMedia = window.matchMedia;
  const setPointer = pointer => {
    window.matchMedia = query => ({ matches: query === `(pointer: ${pointer})` });
  };
  const originalInnerHeight = window.innerHeight;
  let field;

  beforeEach(() => {
    window.scrollTo = jest.fn();
    setPointer('coarse');
    window.visualViewport = Object.assign(new EventTarget(), { width: 402, height: 714 });
    document.body.innerHTML = '<textarea></textarea><button></button>';
    field = document.querySelector('textarea');
    field.focus();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    delete window.visualViewport;
    window.innerHeight = originalInnerHeight;
  });

  it('marks the page only while the panel covers the screen', () => {
    const { rerender, unmount } = render(false);
    expect(isMarked()).toBe(false);
    rerender({ active: true });
    expect(isMarked()).toBe(true);
    rerender({ active: false });
    expect(isMarked()).toBe(false);
    rerender({ active: true });
    unmount();
    expect(isMarked()).toBe(false);
  });

  it('puts the page back where it was before the panel covered it', () => {
    window.scrollY = 12;
    const { rerender } = render();
    window.scrollY = 40;
    window.scrollTo.mockClear();
    rerender({ active: false });
    expect(window.scrollTo).toHaveBeenCalledWith(0, 12);
    window.scrollY = 0;
  });

  it('takes the focus from the field when the keyboard is closed', () => {
    render();
    resize(402, 384);
    expect(document.activeElement).toBe(field);
    resize(402, 714);
    expect(document.activeElement).toBe(document.body);
  });

  it('takes the focus when the keyboard slides away in small steps', () => {
    render();
    resize(402, 384);
    [450, 520].forEach(height => resize(402, height));
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves the focus in a low desktop window that is made higher', () => {
    setPointer('fine');
    render();
    resize(402, 384);
    resize(402, 714);
    expect(document.activeElement).toBe(field);
  });

  it.each(['checkbox', 'radio'])('does not take the focus from a %s', type => {
    render();
    resize(402, 384);
    document.body.insertAdjacentHTML('beforeend', `<input type="${type}" />`);
    const input = document.querySelector('input');
    input.focus();
    resize(402, 714);
    expect(document.activeElement).toBe(input);
  });

  // The sequence recorded on iOS 27: the window follows the visual viewport with the keyboard still open.
  it('does not take the shrunk window for a closed keyboard', () => {
    render();
    resize(402, 384);
    window.innerHeight = 384;
    act(() => window.dispatchEvent(new Event('resize')));
    resize(402, 384);
    expect(document.activeElement).toBe(field);
  });

  it('keeps the focus when the phone is turned or the browser bars slide away', () => {
    render();
    resize(874, 110);
    resize(402, 384);
    expect(document.activeElement).toBe(field);
    resize(402, 450);
    expect(document.activeElement).toBe(field);
  });

  it('does not touch the focus of anything but a text field', () => {
    render();
    resize(402, 384);
    const button = document.querySelector('button');
    button.focus();
    resize(402, 714);
    expect(document.activeElement).toBe(button);
  });

  it('does nothing when the panel does not cover the screen, or without a visual viewport', () => {
    render(false);
    resize(402, 384);
    resize(402, 714);
    expect(document.activeElement).toBe(field);
    delete window.visualViewport;
    expect(() => render()).not.toThrow();
  });
});
