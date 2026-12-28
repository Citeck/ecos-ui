import {
  DEFAULT_ACTION_ERROR_KEY,
  extractHttpErrorMessage,
  extractMessageFromErrorPayload,
  getSafeErrorMessage,
  isErrorNotified,
  isSilentActionError,
  isTimeoutError,
  markErrorNotified,
  sanitizeUserErrorMessage
} from '../errorUtils';

describe('errorUtils', () => {
  describe('markErrorNotified / isErrorNotified', () => {
    it('marks Error objects non-enumerably and detects them', () => {
      const err = new Error('Boom');
      expect(isErrorNotified(err)).toBe(false);

      expect(markErrorNotified(err)).toBe(err);
      expect(isErrorNotified(err)).toBe(true);
      expect(Object.keys(err)).toEqual([]);
    });

    it('tracks frozen/non-extensible error objects via WeakSet', () => {
      const frozen = Object.freeze(new Error('Frozen error'));
      expect(isErrorNotified(frozen)).toBe(false);

      markErrorNotified(frozen);
      expect(isErrorNotified(frozen)).toBe(true);
    });

    it('returns false for primitives and nullish values', () => {
      expect(isErrorNotified(null)).toBe(false);
      expect(isErrorNotified(undefined)).toBe(false);
      expect(isErrorNotified(false)).toBe(false);
      expect(isErrorNotified('error')).toBe(false);
      expect(markErrorNotified(false)).toBe(false);
    });
  });

  describe('isSilentActionError', () => {
    it('identifies false and explicit silent/cancelled markers', () => {
      expect(isSilentActionError(false)).toBe(true);
      expect(isSilentActionError({ silent: true })).toBe(true);
      expect(isSilentActionError({ cancelled: true })).toBe(true);
      expect(isSilentActionError({ isCancelled: true })).toBe(true);
    });

    it('returns false for normal errors and undefined/null', () => {
      expect(isSilentActionError(new Error('Failed'))).toBe(false);
      expect(isSilentActionError(undefined)).toBe(false);
      expect(isSilentActionError(null)).toBe(false);
      expect(isSilentActionError('failed')).toBe(false);
    });
  });

  describe('isTimeoutError', () => {
    it.each([
      ['code 504', { code: 504 }],
      ['status 504', { status: 504 }],
      ['response.status 504', { response: { status: 504 } }],
      ['nested error.response.status 504', { error: { response: { status: 504 } } }],
      ['timeoutErrorMessage', { timeoutErrorMessage: 'Timed out' }],
      ['ETIMEDOUT code', { code: 'ETIMEDOUT' }],
      ['ECONNABORTED code', { code: 'ECONNABORTED' }],
      ['TIMEOUT code', { code: 'timeout' }],
      ['TimeoutError name', Object.assign(new Error('Timeout'), { name: 'TimeoutError' })],
      ['isTimeout flag', { isTimeout: true }]
    ])('returns true for confirmed timeout (%s)', (_label, input) => {
      expect(isTimeoutError(input)).toBe(true);
    });

    it.each([
      ['generic Error', new Error('Transformation failed')],
      ['generic error DTO', { error: 'Export failed' }],
      ['HTTP 500', { status: 500, code: 500 }],
      ['HTTP 502', { response: { status: 502 } }],
      ['null', null],
      ['string', 'timeout']
    ])('returns false for non-timeout error (%s)', (_label, input) => {
      expect(isTimeoutError(input)).toBe(false);
    });
  });

  describe('sanitizeUserErrorMessage', () => {
    it('preserves safe user-facing plain text including comparison symbols', () => {
      expect(sanitizeUserErrorMessage('Неподдерживаемый формат файла')).toBe('Неподдерживаемый формат файла');
      expect(sanitizeUserErrorMessage('  Value must be < 100 and > 0  ')).toBe('Value must be < 100 and > 0');
      expect(sanitizeUserErrorMessage('a < b')).toBe('a < b');
      expect(sanitizeUserErrorMessage('x <= 10')).toBe('x <= 10');
      expect(sanitizeUserErrorMessage('a > b')).toBe('a > b');
      expect(sanitizeUserErrorMessage('a<b and c>d')).toBe('a<b and c>d');
      expect(sanitizeUserErrorMessage('HTTP 503')).toBe('HTTP 503');
    });

    it.each([
      ['empty', '   '],
      ['doctype html', '<!DOCTYPE html><html><body>502 Bad Gateway</body></html>'],
      ['html tag', '<html><body><h1>Internal Server Error</h1></body></html>'],
      ['div fragment', '<div>Something went wrong</div>'],
      ['inline bold html fragment', '<b>Bad gateway</b>'],
      ['strong html fragment', '<strong>Service error</strong>'],
      ['self-closing tag', 'Error occurred <br/> please retry'],
      ['adjacent self-closing br tag', 'Error<br/>System unavailable'],
      ['adjacent self-closing br tag with space', 'Error<br />System unavailable'],
      ['adjacent self-closing hr tag', 'Error<hr/>System unavailable'],
      ['adjacent unclosed br tag', 'Error<br>System unavailable'],
      ['java stack trace', 'Error occurred\n\tat ru.citeck.ecos.Service.run(Service.java:42)'],
      ['js stack trace', 'Boom\n    at TransformAction.execForRecord (TransformAction.js:34:15)'],
      ['anonymous path stack frame', 'Error: bad input\n  at /app/index.js:12:34'],
      ['anonymous file url stack frame', 'Error: bad input\n  at file:///app/index.js:12:34'],
      ['caused by', 'Failed. Caused by: something internal'],
      ['base java.lang.Exception', 'java.lang.Exception: Cannot read /srv/doc'],
      ['base java.lang.Error', 'java.lang.Error: Out of memory'],
      ['base java.lang.Throwable', 'java.lang.Throwable: Internal failure'],
      ['java exception class', 'java.lang.IllegalStateException: unexpected state'],
      ['spring exception class', 'org.springframework.web.client.HttpServerErrorException: 500'],
      ['postgresql FQN exception', 'org.postgresql.util.PSQLException: ERROR: relation docs does not exist'],
      ['generic FQN exception', 'com.foo.BarException: invalid internal state'],
      ['generic FQN error', 'org.pkg.SomeError: unexpected failure'],
      ['NullPointerException', 'NullPointerException at handler'],
      ['JS TypeError prefix', "TypeError: Cannot read properties of undefined (reading 'id')"],
      ['Failed to fetch', 'Failed to fetch'],
      ['Firefox network error', 'NetworkError when attempting to fetch resource.'],
      ['Safari network error', 'Load failed'],
      ['serialized JSON object', '{"status":500,"error":"Internal Server Error"}'],
      ['embedded serialized JSON object', 'Conversion failed: {"path":"/srv/doc"}'],
      ['serialized JSON array', '["err1","err2"]'],
      ['embedded serialized JSON array', 'Conversion failed: ["/srv/doc","/srv/fail"]'],
      ['truncated JSON object', '{"detail":"truncated'],
      ['[object Object]', '[object Object]'],
      ['embedded [object Object]', 'Conversion failed: [object Object]'],
      ['embedded [object Response]', 'Conversion failed: [object Response]'],
      ['overly long dump', 'a'.repeat(1001)]
    ])('rejects unsafe message (%s)', (_label, input) => {
      expect(sanitizeUserErrorMessage(input)).toBe('');
    });
  });

  describe('extractMessageFromErrorPayload', () => {
    it('prioritizes ProblemDetail detail over message', () => {
      expect(
        extractMessageFromErrorPayload({
          title: 'Bad Request',
          status: 400,
          detail: 'Document format is not supported',
          message: 'Generic message'
        })
      ).toBe('Document format is not supported');
    });

    it('falls back to message when detail is absent or unsafe', () => {
      expect(extractMessageFromErrorPayload({ message: 'File is too large' })).toBe('File is too large');
      expect(
        extractMessageFromErrorPayload({
          detail: '<html><body>500</body></html>',
          message: 'Safe message'
        })
      ).toBe('Safe message');
    });

    it.each([
      ['inline HTML markup', '<b>Bad gateway</b>'],
      ['adjacent self-closing br tag', 'Error<br/>System unavailable'],
      ['embedded JSON object', 'Conversion failed: {"path":"/srv/doc"}'],
      ['embedded JSON array', 'Conversion failed: ["/srv/doc","/srv/fail"]'],
      ['embedded [object Object]', 'Conversion failed: [object Object]'],
      ['anonymous stack frame', 'Error: bad input\n  at /app/index.js:12:34'],
      ['base java.lang.Exception', 'java.lang.Exception: Cannot read /srv/doc'],
      ['FQN JVM exception', 'org.postgresql.util.PSQLException: ERROR: relation docs does not exist']
    ])('falls back to safe message when detail is unsafe (%s)', (_label, unsafeDetail) => {
      expect(
        extractMessageFromErrorPayload({
          detail: unsafeDetail,
          message: 'Safe fallback message'
        })
      ).toBe('Safe fallback message');

      expect(extractMessageFromErrorPayload({ detail: unsafeDetail })).toBe('');
    });

    it('resolves localized MLText detail using resolveText', () => {
      const resolveText = val => val.ru || val.en;
      expect(
        extractMessageFromErrorPayload(
          {
            detail: { ru: 'Ошибка преобразования', en: 'Transform error' }
          },
          { resolveText }
        )
      ).toBe('Ошибка преобразования');
    });

    it('does not leak generic HTTP error fields from default Spring error DTO', () => {
      expect(
        extractMessageFromErrorPayload({
          timestamp: '2026-01-01T00:00:00Z',
          status: 500,
          error: 'Internal Server Error',
          path: '/gateway/transformations/api/tfm/transform'
        })
      ).toBe('');
    });
  });

  describe('extractHttpErrorMessage', () => {
    it('extracts ProblemDetail detail from JSON response', async () => {
      const response = {
        ok: false,
        status: 400,
        headers: { get: () => 'application/problem+json; charset=utf-8' },
        text: () => Promise.resolve(JSON.stringify({ title: 'Bad Request', detail: 'Файл поврежден', message: 'Fallback' }))
      };

      await expect(extractHttpErrorMessage(response, { fallback: 'Fallback error' })).resolves.toBe('Файл поврежден');
    });

    it('rejects text/html responses even when body has text', async () => {
      const response = {
        ok: false,
        status: 502,
        headers: { get: () => 'text/html; charset=utf-8' },
        text: () => Promise.resolve('<html><body>502 Bad Gateway</body></html>')
      };

      await expect(extractHttpErrorMessage(response, { fallback: 'Fallback error' })).resolves.toBe('Fallback error');
    });

    it('handles plain text, empty body, malformed JSON, and read failure', async () => {
      const plainResp = {
        ok: false,
        status: 422,
        headers: { get: () => 'text/plain' },
        text: () => Promise.resolve('Unsupported target mime type')
      };
      await expect(extractHttpErrorMessage(plainResp, { fallback: 'Fallback' })).resolves.toBe('Unsupported target mime type');

      const emptyResp = { ok: false, status: 500, text: () => Promise.resolve('   ') };
      await expect(extractHttpErrorMessage(emptyResp, { fallback: 'Fallback' })).resolves.toBe('Fallback');

      const badJsonResp = {
        ok: false,
        status: 500,
        headers: { get: () => 'application/json' },
        text: () => Promise.resolve('{"detail": "broken')
      };
      await expect(extractHttpErrorMessage(badJsonResp, { fallback: 'Fallback' })).resolves.toBe('Fallback');

      const failingReadResp = { ok: false, status: 500, text: () => Promise.reject(new Error('stream closed')) };
      await expect(extractHttpErrorMessage(failingReadResp, { fallback: 'Fallback' })).resolves.toBe('Fallback');
    });
  });

  describe('getSafeErrorMessage', () => {
    it('returns fallback for native JS runtime errors and unsafe messages', () => {
      expect(getSafeErrorMessage(new TypeError("Cannot read properties of undefined (reading 'x')"), DEFAULT_ACTION_ERROR_KEY)).toBe(
        DEFAULT_ACTION_ERROR_KEY
      );
      expect(getSafeErrorMessage(new Error('<html>502</html>'), DEFAULT_ACTION_ERROR_KEY)).toBe(DEFAULT_ACTION_ERROR_KEY);
      expect(getSafeErrorMessage(null, DEFAULT_ACTION_ERROR_KEY)).toBe(DEFAULT_ACTION_ERROR_KEY);
      expect(getSafeErrorMessage(new Error('Clean user error'), DEFAULT_ACTION_ERROR_KEY)).toBe('Clean user error');
    });
  });
});
