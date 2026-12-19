import { fetchAiStatus } from '../aiRequestPolling';

jest.mock('@/helpers/export/util', () => ({ t: (key, params) => (params?.status ? `${key}:${params.status}` : key) }));

const answer = (status, body) => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status, json: jest.fn().mockResolvedValue(body) });
  return fetchAiStatus('/status');
};

describe('fetchAiStatus - failed status answers', () => {
  afterEach(() => {
    delete global.fetch;
  });

  it.each([400, 500, 502])("returns the backend's verdict of a %i as the end of the request", async status => {
    await expect(answer(status, { error: 'Модель не ответила вовремя', retryAfterSeconds: 5 })).resolves.toEqual({
      error: 'Модель не ответила вовремя',
      retryAfterSeconds: 5
    });
  });

  it('treats the bare phrase of a gateway as a transport failure, not as a verdict (COREDEV-554)', async () => {
    await expect(answer(503, { status: 503, error: 'Service Unavailable' })).rejects.toMatchObject({
      httpStatus: 503,
      message: 'ai-assistant.chat.http-error:503'
    });
  });

  it('reports a 404 as a lost request', async () => {
    await expect(answer(404, { error: 'Not Found' })).rejects.toMatchObject({ requestLost: true });
  });
});
