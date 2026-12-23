import { act, renderHook } from '@testing-library/react';

import aiAssistantService from '../AIAssistantService';
import useWindowManagement from '../hooks/useWindowManagement';

jest.mock('../AIAssistantService', () => ({
  __esModule: true,
  default: {
    isOpen: false,
    isMinimized: false,
    listeners: [],
    addListener(listener) {
      this.listeners.push(listener);
    },
    removeListener(listener) {
      this.listeners = this.listeners.filter(item => item !== listener);
    },
    notify() {
      this.listeners.forEach(listener => listener(this.isOpen, this.isMinimized));
    },
    // The real `toggleChat`: an open panel is minimized, never closed
    toggleChat() {
      if (!this.isOpen) {
        this.isOpen = true;
        this.isMinimized = false;
      } else {
        this.isMinimized = !this.isMinimized;
      }
      this.notify();
    },
    closeChat() {
      this.isOpen = false;
      this.isMinimized = false;
      this.notify();
    },
    toggleMinimize() {
      this.isMinimized = !this.isMinimized;
      this.notify();
      return this.isMinimized;
    }
  }
}));

describe('useWindowManagement', () => {
  beforeEach(() => {
    aiAssistantService.isOpen = false;
    aiAssistantService.isMinimized = false;
    aiAssistantService.listeners = [];
  });

  it('follows the service state', () => {
    const { result } = renderHook(() => useWindowManagement());

    expect(result.current.isOpen).toBe(false);
    expect(result.current.isVisible).toBe(false);

    act(() => aiAssistantService.toggleChat());

    expect(result.current.isOpen).toBe(true);
    expect(result.current.isVisible).toBe(true);
  });

  // What the D-B-14 request restoration is keyed on. `isOpen` stays true through a minimize, so the
  // toolbar button and the `Alt+I` shortcut — which minimize rather than close — produced no
  // false→true transition at all, and the hint «закройте и снова откройте панель» was answered by
  // nothing but the `×` in the chat header.
  it('reports the minimized panel as not visible, and un-minimizing as visible again', () => {
    const { result } = renderHook(() => useWindowManagement());

    act(() => aiAssistantService.toggleChat());
    act(() => aiAssistantService.toggleChat());

    expect(result.current.isOpen).toBe(true);
    expect(result.current.isMinimized).toBe(true);
    expect(result.current.isVisible).toBe(false);

    act(() => aiAssistantService.toggleChat());

    expect(result.current.isVisible).toBe(true);
  });

  it('reports the panel minimized from its own button as not visible', () => {
    const { result } = renderHook(() => useWindowManagement());

    act(() => aiAssistantService.toggleChat());
    act(() => {
      result.current.handleMinimize();
    });

    expect(result.current.isVisible).toBe(false);

    act(() => {
      result.current.handleMinimize();
    });

    expect(result.current.isVisible).toBe(true);
  });

  it('reports a closed panel as not visible', () => {
    const { result } = renderHook(() => useWindowManagement());

    act(() => aiAssistantService.toggleChat());
    act(() => {
      result.current.handleClose();
    });

    expect(result.current.isOpen).toBe(false);
    expect(result.current.isVisible).toBe(false);
  });
});

// COREDEV-847: Escape closes only the window in front.
describe('useWindowManagement Escape', () => {
  beforeEach(() => {
    aiAssistantService.isOpen = true;
    aiAssistantService.isMinimized = false;
    aiAssistantService.listeners = [];
  });

  const pressEscape = () => act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));

  it('closes the open panel', () => {
    const { result } = renderHook(() => useWindowManagement());
    pressEscape();
    expect(result.current.isOpen).toBe(false);
  });

  it('closes the panel when no stacking ref is given or it is in front', () => {
    const behindModalRef = { current: false };
    const { result } = renderHook(() => useWindowManagement({ behindModalRef }));
    pressEscape();
    expect(result.current.isOpen).toBe(false);
  });

  it('leaves Escape to the page modal in front of the panel', () => {
    const behindModalRef = { current: true };
    const { result } = renderHook(() => useWindowManagement({ behindModalRef }));
    pressEscape();
    expect(result.current.isOpen).toBe(true);
  });

  it('reads the ref at the moment of the key press, not when the handler was created', () => {
    const behindModalRef = { current: true };
    const { result } = renderHook(() => useWindowManagement({ behindModalRef }));

    behindModalRef.current = false;
    pressEscape();

    expect(result.current.isOpen).toBe(false);
  });
});
