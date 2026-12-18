import { useState, useEffect, useCallback } from 'react';

const DEFAULT_WIDTH = 480;
const DEFAULT_HEIGHT = 680;
const STORAGE_KEY = 'aiAssistantChatSize';

// COREDEV-847: minimized, the window is a compact bar in the bottom-right corner — the title and the
// header buttons — instead of keeping the width the window was stretched to: a bar as wide as the
// screen covered the bottom of every page. A window narrower than the bar keeps its own width.
export const MINIMIZED_WIDTH = 320;
export const MINIMIZED_HEIGHT = 50;

/**
 * The size to give the ResizableBox. The stored `chatSize` is never changed by minimizing, so
 * expanding returns the window to exactly the size it had.
 */
export const getChatBoxSize = (chatSize, isMinimized) =>
  isMinimized ? { width: Math.min(chatSize.width, MINIMIZED_WIDTH), height: MINIMIZED_HEIGHT } : chatSize;

/**
 * Hook for managing chat window size with localStorage persistence
 * @param {Object} options - Configuration options
 * @param {number} options.defaultWidth - Default width (default: 350)
 * @param {number} options.defaultHeight - Default height (default: 500)
 * @param {string} options.storageKey - localStorage key (default: 'aiAssistantChatSize')
 * @returns {Object} { chatSize, handleResize, isMaximized, toggleMaximize }
 */
const useChatResize = (options = {}) => {
  const { defaultWidth = DEFAULT_WIDTH, defaultHeight = DEFAULT_HEIGHT, storageKey = STORAGE_KEY } = options;

  const [chatSize, setChatSize] = useState({
    width: defaultWidth,
    height: defaultHeight
  });

  // Load saved size from localStorage on mount
  useEffect(() => {
    const savedSize = localStorage.getItem(storageKey);
    if (savedSize) {
      try {
        const parsedSize = JSON.parse(savedSize);
        if (parsedSize.width && parsedSize.height) {
          setChatSize(parsedSize);
        }
      } catch (e) {
        console.error('Failed to parse saved chat size:', e);
      }
    }
  }, [storageKey]);

  // Handle resize event from ResizableBox
  const handleResize = useCallback(
    (event, { size }) => {
      const { width, height } = size;
      setChatSize({ width, height });
      localStorage.setItem(storageKey, JSON.stringify({ width, height }));
    },
    [storageKey]
  );

  // Full-screen mode (COREDEV-847). Kept apart from `chatSize` on purpose: maximizing never touches
  // the stored size, so restoring returns the window to exactly the size it had (its position is
  // fixed — the bottom-right corner — so there is nothing else to remember). Not persisted: a reload
  // opens the window at its normal size.
  const [isMaximized, setIsMaximized] = useState(false);

  const toggleMaximize = useCallback(() => {
    setIsMaximized(prev => !prev);
  }, []);

  return {
    chatSize,
    handleResize,
    isMaximized,
    toggleMaximize
  };
};

export default useChatResize;
