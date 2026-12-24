import ecosFetch from '@/helpers/ecosFetch';
import { t } from '@/helpers/util';

import TransformAction from '../TransformAction';

jest.mock('@/helpers/ecosFetch');

describe('TransformAction', () => {
  const action = new TransformAction();
  const fallbackMessage = t('record-action.transform.error.failed');
  let clickedHrefs;
  let clickSpy;
  let consoleErrorSpy;

  beforeEach(() => {
    clickedHrefs = [];
    clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      clickedHrefs.push(this.getAttribute('href'));
    });
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    ecosFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ result: 'emodel/temp-file@transformed' })
    });
  });

  afterEach(() => {
    clickSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    jest.clearAllMocks();
  });

  it('the link to the transformed file asks for an attachment', async () => {
    const result = await action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} });

    expect(result).toEqual(false);
    expect(clickedHrefs).toEqual(['/gateway/emodel/api/ecos/webapp/content?ref=emodel/temp-file@transformed&download=true']);
  });

  it('nothing is clicked when the transformation result is returned to the caller', async () => {
    const result = await action.execForRecord({ id: 'emodel/some-type@rec' }, { config: { output: { type: 'content', config: {} } } });

    expect(result).toEqual({ result: 'emodel/temp-file@transformed' });
    expect(clickedHrefs).toEqual([]);
  });

  it('extracts Spring ProblemDetail detail field on HTTP error', async () => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      headers: { get: () => 'application/problem+json' },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            type: 'about:blank',
            title: 'Bad Request',
            status: 400,
            detail: 'Невозможно преобразовать документ в PDF'
          })
        )
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { id: 'tfm-pdf', config: {} })).rejects.toThrow(
      'Невозможно преобразовать документ в PDF'
    );
    expect(clickedHrefs).toEqual([]);
  });

  it('prioritizes ProblemDetail detail over message', async () => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 422,
      statusText: 'Unprocessable Entity',
      headers: { get: () => 'application/problem+json' },
      text: () =>
        Promise.resolve(
          JSON.stringify({
            detail: 'Specific localized detail',
            message: 'Generic message'
          })
        )
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow('Specific localized detail');
  });

  it('extracts JSON message when detail is absent', async () => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      headers: { get: () => 'application/json' },
      text: () => Promise.resolve(JSON.stringify({ message: 'LibreOffice service unavailable' }))
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow('LibreOffice service unavailable');
  });

  it('extracts localized MLText detail safely', async () => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: { get: () => 'application/json' },
      text: () => Promise.resolve(JSON.stringify({ detail: { en: 'Unsupported file format', ru: 'Неподдерживаемый формат файла' } }))
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow(
      /Unsupported file format|Неподдерживаемый формат файла/
    );
  });

  it('supports safe plain text error responses', async () => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 400,
      headers: { get: () => 'text/plain; charset=utf-8' },
      text: () => Promise.resolve('Input document is empty')
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow('Input document is empty');
  });

  it.each([
    [
      'HTML page with text/html header',
      {
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        headers: { get: () => 'text/html' },
        text: () => Promise.resolve('<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>')
      }
    ],
    [
      'HTML body without content-type',
      {
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: () => Promise.resolve('<html><body>Whitelabel Error Page</body></html>')
      }
    ],
    [
      'Java stack trace',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () =>
          Promise.resolve('java.lang.RuntimeException: boom\n\tat ru.citeck.ecos.transformations.Service.transform(Service.java:88)')
      }
    ],
    [
      'serialized JSON without detail/message',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'application/json' },
        text: () => Promise.resolve(JSON.stringify({ status: 500, error: 'Internal Server Error', path: '/api/tfm/transform' }))
      }
    ],
    [
      'malformed JSON body',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'application/json' },
        text: () => Promise.resolve('{"detail": "unterminated')
      }
    ],
    [
      'inline HTML fragment in plain text',
      {
        ok: false,
        status: 502,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('<b>Bad gateway</b>')
      }
    ],
    [
      'embedded serialized JSON in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Conversion failed: {"path":"/srv/doc"}')
      }
    ],
    [
      'anonymous stack frame in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Error: bad input\n  at /app/index.js:12:34')
      }
    ],
    [
      'FQN PostgreSQL exception in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('org.postgresql.util.PSQLException: ERROR: relation docs does not exist')
      }
    ],
    [
      'base java.lang.Exception in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('java.lang.Exception: Cannot read /srv/doc')
      }
    ],
    [
      'adjacent self-closing br tag in plain text',
      {
        ok: false,
        status: 503,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Error<br/>System unavailable')
      }
    ],
    [
      'embedded JSON array in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Conversion failed: ["/srv/doc","/srv/fail"]')
      }
    ],
    [
      'embedded [object Object] in plain text',
      {
        ok: false,
        status: 500,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Conversion failed: [object Object]')
      }
    ],
    [
      'empty response body',
      {
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: () => Promise.resolve('')
      }
    ]
  ])('falls back to localized message for unsafe/unusable response (%s)', async (_label, response) => {
    ecosFetch.mockResolvedValueOnce(response);

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow(fallbackMessage);
  });

  it.each([
    ['HTML fragment', '<b>Bad gateway</b>'],
    ['adjacent self-closing br tag', 'Error<br/>System unavailable'],
    ['embedded JSON object', 'Conversion failed: {"path":"/srv/doc"}'],
    ['embedded JSON array', 'Conversion failed: ["/srv/doc","/srv/fail"]'],
    ['embedded [object Object]', 'Conversion failed: [object Object]'],
    ['anonymous stack frame', 'Error: bad input\n  at /app/index.js:12:34'],
    ['base java.lang.Exception', 'java.lang.Exception: Cannot read /srv/doc'],
    ['FQN JVM exception', 'org.postgresql.util.PSQLException: ERROR: relation docs does not exist']
  ])('falls back from unsafe ProblemDetail detail (%s) to safe JSON message or localized fallback', async (_label, unsafeDetail) => {
    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      headers: { get: () => 'application/problem+json' },
      text: () => Promise.resolve(JSON.stringify({ detail: unsafeDetail, message: 'Safe user message' }))
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow('Safe user message');

    ecosFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      headers: { get: () => 'application/problem+json' },
      text: () => Promise.resolve(JSON.stringify({ detail: unsafeDetail }))
    });

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow(fallbackMessage);
  });

  it('normalizes network failures to a clean localized error message', async () => {
    ecosFetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(action.execForRecord({ id: 'emodel/some-type@rec' }, { config: {} })).rejects.toThrow(fallbackMessage);
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
