import React from 'react';

import { TAB_TYPES } from '@/components/ai/AIAssistant/constants';
import { t } from '@/helpers/export/util';

/**
 * Says that the chat continues a conversation restored after a reload or a new login (COREDEV-843).
 *
 * The message list is not restored with the conversation (D-B-14), while the assistant goes on
 * remembering it, so an empty chat would read as a fresh start. Rendered above the scrolling list,
 * not inside it: the list scrolls to its end on every new message — a restored confirmation card, a
 * long answer — and a notice at its top would be scrolled out of sight exactly when it matters. Kept
 * for as long as the conversation lasts, since answers to new questions may still lean on what the
 * list does not show; "clear context" ends it.
 *
 * Only the universal chat restores a conversation; the contextual tab has its own, page-bound one.
 * @param {Object} props
 * @param {string} props.activeTab - Currently active tab
 * @param {boolean} props.hasRestoredConversation - The universal chat continues a restored conversation
 */
const RestoredConversationNotice = ({ activeTab, hasRestoredConversation }) => {
  if (activeTab !== TAB_TYPES.UNIVERSAL || !hasRestoredConversation) {
    return null;
  }

  return (
    <div className="ai-assistant-chat__restored-notice" role="note">
      {t('ai-assistant.chat.restored-conversation-notice')}
    </div>
  );
};

export default RestoredConversationNotice;
