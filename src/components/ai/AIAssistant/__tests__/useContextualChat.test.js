import { renderHook, act } from '@testing-library/react';

import useContextualChat from '../hooks/useContextualChat';

jest.mock('@/helpers/export/util', () => ({ t: key => key }));
jest.mock('../hooks/usePolling', () => jest.fn(() => ({ startPolling: jest.fn(), stopPolling: jest.fn(), activeRequestId: null })));
jest.mock('../AIAssistantService', () => ({ __esModule: true, default: {} }));
jest.mock('../EditorContextService', () => ({
  __esModule: true,
  default: { getContextData: jest.fn(() => ({})), getHandler: jest.fn() },
  CONTEXT_TYPES: {}
}));

describe('useContextualChat - refused request (COREDEV-554)', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
  afterEach(() => {
    delete global.fetch;
  });

  it.each([
    [409, { error: 'Предыдущий запрос ещё выполняется' }, 'Предыдущий запрос ещё выполняется'],
    [503, { error: 'Service Unavailable' }, 'ai-assistant.chat.service-unavailable']
  ])('explains a %i', async (status, body, text) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status, json: jest.fn().mockResolvedValue(body) });
    const { result } = renderHook(() => useContextualChat({}));
    act(() => result.current.setMessage('привет'));
    await act(async () => {
      await result.current.handleSubmit({ preventDefault: jest.fn() });
    });
    const last = result.current.messages[result.current.messages.length - 1];
    expect(last.isError).toBe(true);
    expect(last.text).toBe(text);
  });
});
