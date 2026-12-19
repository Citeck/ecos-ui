import { buildRequestError, describeRequestError, isHttpReasonPhrase, isRetryableRequestError } from '../aiRequestError';

jest.mock('@/helpers/export/util', () => ({
  t: (key: string, params?: { status?: number }) => (params?.status ? `${key}:${params.status}` : key)
}));

const refusal = (status: number, body?: unknown) =>
  ({ status, json: body === undefined ? () => Promise.reject(new Error('no body')) : () => Promise.resolve(body) }) as unknown as Response;

describe('aiRequestError', () => {
  it('keeps the reason the backend gave', async () => {
    const error = await buildRequestError(refusal(409, { error: 'Предыдущий запрос ещё выполняется' }));
    expect(error.userMessage).toBe('Предыдущий запрос ещё выполняется');
    expect(describeRequestError(error, 'fallback')).toBe('Предыдущий запрос ещё выполняется');
    expect(isRetryableRequestError(error)).toBe(false);
  });

  it('does not take a bare HTTP phrase for a reason (COREDEV-554)', async () => {
    const error = await buildRequestError(refusal(503, { status: 503, error: 'Service Unavailable', path: '/x' }));
    expect(error.userMessage).toBeUndefined();
    expect(describeRequestError(error, 'fallback')).toBe('ai-assistant.chat.service-unavailable');
    expect(isRetryableRequestError(error)).toBe(true);
  });

  it('reads `message` beside the phrase for a refusal, never for a failure', async () => {
    const refused = await buildRequestError(refusal(400, { error: 'Bad Request', message: 'Текст слишком большой' }));
    const failed = await buildRequestError(
      refusal(500, { error: 'Internal Server Error', message: 'java.util.concurrent.TimeoutException' })
    );
    expect(refused.userMessage).toBe('Текст слишком большой');
    expect(failed.userMessage).toBeUndefined();
    expect(describeRequestError(failed, 'fallback')).toBe('ai-assistant.chat.http-error:500');
  });

  it('names the status of a refusal without a body', async () => {
    const error = await buildRequestError(refusal(403));
    expect(describeRequestError(error, 'fallback')).toBe('ai-assistant.chat.http-error:403');
    expect(isRetryableRequestError(error)).toBe(false);
  });

  it('keeps the advice of the caller for a transport failure', () => {
    const error = new Error('Failed to fetch');
    expect(describeRequestError(error, 'fallback')).toBe('fallback');
    expect(isRetryableRequestError(error)).toBe(true);
  });

  it('recognises the phrase whatever its case, and nothing longer', () => {
    expect(isHttpReasonPhrase(' SERVICE UNAVAILABLE ')).toBe(true);
    expect(isHttpReasonPhrase('Service Unavailable: the model is loading')).toBe(false);
    expect(isHttpReasonPhrase(undefined)).toBe(false);
  });
});
