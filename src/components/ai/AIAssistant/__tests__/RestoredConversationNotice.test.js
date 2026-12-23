import { render, screen } from '@testing-library/react';
import React from 'react';

import RestoredConversationNotice from '../components/RestoredConversationNotice';
import { TAB_TYPES } from '../constants';

jest.mock('@/helpers/export/util', () => ({
  t: key => key
}));

// COREDEV-843: a conversation restored after a reload or a new login goes on remembering messages the
// list cannot show, so the chat says so instead of reading as a fresh start.
describe('RestoredConversationNotice', () => {
  const NOTICE = 'ai-assistant.chat.restored-conversation-notice';

  it('shows the notice in the universal chat continuing a restored conversation', () => {
    render(<RestoredConversationNotice activeTab={TAB_TYPES.UNIVERSAL} hasRestoredConversation />);

    expect(screen.getByText(NOTICE).getAttribute('role')).toBe('note');
  });

  it('shows nothing when the conversation was started on this page', () => {
    const { container } = render(<RestoredConversationNotice activeTab={TAB_TYPES.UNIVERSAL} hasRestoredConversation={false} />);

    expect(container.firstChild).toBeNull();
  });

  // The contextual tab keeps a conversation of its own, bound to the page; nothing of it is restored
  it('shows nothing on the contextual tab', () => {
    const { container } = render(<RestoredConversationNotice activeTab={TAB_TYPES.CONTEXTUAL} hasRestoredConversation />);

    expect(container.firstChild).toBeNull();
  });
});
