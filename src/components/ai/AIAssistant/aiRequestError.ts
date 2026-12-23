import { t } from '@/helpers/export/util';

/**
 * A refusal of an AI request, carrying the reason the server actually gave.
 *
 * D-G-400-SILENT (regr-20260816-r1, G15): the field services threw
 * `new Error('Request failed: ' + status)` and never looked at the body, so the backend's request
 * validator (`ChatRequestValidator`) could refuse a request with a fully localized explanation —
 * «Текст для редактирования слишком большой (262144 символов, максимум 100000). Разделите его на
 * части…» — and the user would see the AI panel simply disappear. The only trace was
 * `Request failed: 400` in the console: the status code, not the reason.
 *
 * `userMessage` is set only when the body actually names a reason. Its absence is meaningful: the
 * caller falls back to the generic notification, which is the right answer for a refusal that
 * explains nothing (a gateway page, an empty 500).
 */
// `error` of a refusal rendered by a gateway or by the framework is the standard phrase of its status,
// not a reason: in English whatever the language of the interface, and it repeats the code.
const HTTP_REASON_PHRASES = new Set([
  'bad request',
  'unauthorized',
  'forbidden',
  'not found',
  'method not allowed',
  'request timeout',
  'conflict',
  'payload too large',
  'unsupported media type',
  'unprocessable entity',
  'too many requests',
  'internal server error',
  'bad gateway',
  'service unavailable',
  'gateway timeout'
]);

const UNAVAILABLE_STATUSES = [502, 503, 504];

/** Whether the text is a bare HTTP reason phrase («Service Unavailable») rather than an explanation. */
export const isHttpReasonPhrase = (text: unknown): boolean =>
  typeof text === 'string' && HTTP_REASON_PHRASES.has(text.trim().toLowerCase());

export interface AIRequestError extends Error {
  status?: number;
  userMessage?: string;
}

const readReason = async (response: Response): Promise<string | undefined> => {
  try {
    // Not `response.text()` — a refusal body is JSON, and its `error` field is the localized
    // sentence. `message` is accepted as well: Spring's own error shape uses it, and a refusal
    // rendered by the framework rather than by the validator is still worth showing.
    const body = await response.json?.();
    // The `message` beside a bare phrase is the framework's own: worth showing for a refused request
    // (4xx), while for a failure (5xx) it is the text of an exception.
    const reason = isHttpReasonPhrase(body?.error)
      ? response.status < 500 && !isHttpReasonPhrase(body?.message)
        ? body?.message
        : undefined
      : (body?.error ?? body?.message);
    return typeof reason === 'string' && reason.trim() ? reason.trim() : undefined;
  } catch (error) {
    // No body, or not JSON. Nothing to show — and nothing worth reporting either: the status code
    // travels on the error below regardless.
    return undefined;
  }
};

/**
 * Builds the error to throw for a non-ok response, reading the server's reason out of the body.
 * The message stays technical (`Request failed: 400`) — it is what goes to the console; the
 * user-facing half is `userMessage`.
 */
export const buildRequestError = async (response: Response): Promise<AIRequestError> => {
  const userMessage = await readReason(response);
  const error = new Error(`Request failed: ${response.status}`) as AIRequestError;
  error.status = response.status;
  if (userMessage) {
    error.userMessage = userMessage;
  }
  return error;
};

/**
 * What the chat says about a failed send: the server's own reason when it gave one, otherwise a
 * translated sentence naming what is known. A transport failure has no status and gets `fallback` —
 * the browser's exception text («Failed to fetch») is of no use to a reader.
 */
export const describeRequestError = (error: AIRequestError | undefined, fallback: string): string => {
  if (error?.userMessage) {
    return error.userMessage;
  }
  if (!error?.status) {
    return fallback;
  }
  return UNAVAILABLE_STATUSES.includes(error.status)
    ? t('ai-assistant.chat.service-unavailable')
    : t('ai-assistant.chat.http-error', { status: error.status });
};

/** Whether sending the same thing again may help: the network or the service failed, nobody refused. */
export const isRetryableRequestError = (error: AIRequestError | undefined): boolean => !error?.status || error.status >= 500;
