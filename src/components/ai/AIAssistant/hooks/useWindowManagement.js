import { useState, useEffect, useCallback } from 'react';

import aiAssistantService from '../AIAssistantService';

/**
 * Hook for managing AI Assistant window state (open/minimized)
 * @param {Object} [options]
 * @param {React.MutableRefObject<boolean>} [options.behindModalRef] - true while a page modal is in
 *   front of the panel (`useModalStacking`); Escape then belongs to that modal, not to the panel
 * @returns {Object} Window management state and handlers
 */
const useWindowManagement = ({ behindModalRef } = {}) => {
  const [isOpen, setIsOpen] = useState(aiAssistantService.isOpen);
  const [isMinimized, setIsMinimized] = useState(aiAssistantService.isMinimized);

  // Sync state with service
  useEffect(() => {
    const handleStateChange = (newIsOpen, newIsMinimized) => {
      setIsOpen(newIsOpen);
      setIsMinimized(newIsMinimized);
    };

    aiAssistantService.addListener(handleStateChange);

    return () => {
      aiAssistantService.removeListener(handleStateChange);
    };
  }, []);

  // Handle Escape key to close
  useEffect(() => {
    const handleKeyDown = e => {
      // COREDEV-847: Escape closes only the window in front. Behind a modal the panel leaves the key
      // to it — the modal closes itself on `keyup` while the focus is inside it.
      if (e.key === 'Escape' && isOpen && !behindModalRef?.current) {
        handleClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleClose = useCallback(() => {
    aiAssistantService.closeChat();
  }, []);

  const handleMinimize = useCallback(() => {
    const newState = aiAssistantService.toggleMinimize();
    setIsMinimized(newState);
    return newState;
  }, []);

  const toggleChat = useCallback(() => {
    aiAssistantService.toggleChat();
  }, []);

  return {
    isOpen,
    isMinimized,
    // Whether the chat is actually on screen. Not the same thing as `isOpen`: `toggleChat`
    // minimizes an open panel instead of closing it, so the toolbar button, the `Alt+I` shortcut
    // and the header minimize button all leave `isOpen` true while nothing of the chat is visible.
    // Anything driven by the user "opening the panel" — the D-B-14 request restoration, which the
    // chat itself advertises as «закройте и снова откройте панель» — has to follow this one, or the
    // only control that triggers it is the `×` in the chat header.
    isVisible: isOpen && !isMinimized,
    handleClose,
    handleMinimize,
    toggleChat
  };
};

export default useWindowManagement;
