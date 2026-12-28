export const DEFAULT_ACTION_ERROR_KEY = 'record-action.msg.error.text';

const ERROR_NOTIFIED_SYMBOL = Symbol.for('ecos.recordActions.errorNotified');
const notifiedErrors = new WeakSet();

const MAX_USER_ERROR_LENGTH = 1000;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const HTML_DOCTYPE_RE = /<!(?:doctype\b|--)/i;
const HTML_PAIRED_TAG_RE = /<([a-z][a-z0-9-]*)(?:\s+[^<>]*)?>[\s\S]*<\/\1\s*>/i;
const HTML_SELF_CLOSING_TAG_RE = /<[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/>/i;
const HTML_BREAK_TAG_RE = /<\s*\/?\s*(?:br|hr)\s*\/?>/i;
const HTML_KNOWN_TAG_RE =
  /(?:^|[^a-zA-Z0-9_])<\s*\/?\s*(?:html|head|body|title|meta|link|script|style|iframe|div|span|p|b|i|u|s|em|strong|small|code|a|img|svg|h[1-6]|pre|table|thead|tbody|tr|td|th|ul|ol|li|form|input|button|select|textarea|section|article|header|footer|main|nav|center|font|hr|br|blockquote)\b(?:\s+[^<>]*=[^<>]*|\s*)\/?>/i;
const OBJECT_TO_STRING_RE = /^\[object\s+[^\]]+\]$/i;
const EMBEDDED_OBJECT_TO_STRING_RE = /\[object\s+[A-Za-z][A-Za-z0-9_$-]*\]/;
const EMBEDDED_JSON_OBJECT_RE = /\{\s*"[^"\\]{1,100}"\s*:/;
const EMBEDDED_JSON_ARRAY_RE = /\[\s*"(?:[^"\\]|\\.)*"\s*(?:,|\])/;
const STACK_FRAME_LINE_RE = /^\s*at\s+(?:async\s+)?[\w.$<>:/\\-]+\s*\(/m;
const ANONYMOUS_STACK_FRAME_RE =
  /^\s*at\s+(?:async\s+)?(?:(?:file:\/\/\/|https?:\/\/|\/|[A-Za-z]:\\)[^\s)]*:\d+(?::\d+)?|[^\s()]+\.(?:js|jsx|ts|tsx|mjs|cjs|java|kt):\d+(?::\d+)?)/m;
const JAVA_STACK_FRAME_RE = /\bat\s+[\w.$]+\([^)]*:\d+\)/;
const CAUSED_BY_RE = /\bCaused by:\s/i;
const FQN_EXCEPTION_CLASS_RE = /\b(?:[a-z][a-z0-9_]*\.){2,}(?:[A-Z][A-Za-z0-9_$]*)?(?:Exception|Error|Throwable)\b/;
const JVM_EXCEPTION_NAME_RE =
  /\b(?:NullPointerException|IllegalArgumentException|IllegalStateException|RuntimeException|ClassCastException|IndexOutOfBoundsException|NoSuchElementException|HttpMessageNotReadableException|DataIntegrityViolationException|MethodArgumentNotValidException)\b/;
const JS_RUNTIME_ERROR_PREFIX_RE = /^(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError):\s*/;
const NETWORK_DIAGNOSTIC_RE =
  /^(?:failed to fetch|networkerror when attempting to fetch resource\.?|load failed|network request failed|the internet connection appears to be offline\.?|err_network|econnrefused|econnreset|enotfound)$/i;
const LOCALE_KEY_RE = /^[a-z]{2}(?:[_-][A-Za-z0-9]+)?$/;

const JS_RUNTIME_ERROR_NAMES = new Set(['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError']);
const TIMEOUT_ERROR_CODES = new Set(['ETIMEDOUT', 'ECONNABORTED', 'TIMEOUT']);

function isObjectLike(value) {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

export function markErrorNotified(error) {
  if (isObjectLike(error)) {
    notifiedErrors.add(error);
    try {
      if (Object.isExtensible(error)) {
        Object.defineProperty(error, ERROR_NOTIFIED_SYMBOL, {
          value: true,
          enumerable: false,
          configurable: true,
          writable: true
        });
      }
    } catch (_) {
      // Frozen / non-extensible error objects are still tracked in WeakSet.
    }
  }

  return error;
}

export function isErrorNotified(error) {
  if (!isObjectLike(error)) {
    return false;
  }

  return notifiedErrors.has(error) || Boolean(error[ERROR_NOTIFIED_SYMBOL]);
}

export function isSilentActionError(error) {
  if (error === false) {
    return true;
  }

  if (!error || typeof error !== 'object') {
    return false;
  }

  return error.silent === true || error.cancelled === true || error.isCancelled === true;
}

export function isTimeoutError(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }

  if (error.isTimeout === true || Boolean(error.timeoutErrorMessage)) {
    return true;
  }

  if (
    error.code === 504 ||
    error.status === 504 ||
    (error.response && error.response.status === 504) ||
    (error.error &&
      typeof error.error === 'object' &&
      (error.error.code === 504 || error.error.status === 504 || (error.error.response && error.error.response.status === 504)))
  ) {
    return true;
  }

  if (typeof error.code === 'string' && TIMEOUT_ERROR_CODES.has(error.code.trim().toUpperCase())) {
    return true;
  }

  if (typeof error.name === 'string' && error.name === 'TimeoutError') {
    return true;
  }

  return false;
}

function isSerializedJsonLike(text) {
  if (EMBEDDED_JSON_OBJECT_RE.test(text) || EMBEDDED_JSON_ARRAY_RE.test(text)) {
    return true;
  }

  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        return true;
      }
    } catch (_) {
      if (text.startsWith('{') && text.includes('":')) {
        return true;
      }
    }
  }

  if (text.startsWith('{') && text.includes('":')) {
    return true;
  }

  return false;
}

function hasHtmlMarkup(text) {
  return (
    HTML_DOCTYPE_RE.test(text) ||
    HTML_PAIRED_TAG_RE.test(text) ||
    HTML_SELF_CLOSING_TAG_RE.test(text) ||
    HTML_BREAK_TAG_RE.test(text) ||
    HTML_KNOWN_TAG_RE.test(text)
  );
}

export function sanitizeUserErrorMessage(message) {
  if (typeof message !== 'string') {
    return '';
  }

  const cleaned = message.replace(CONTROL_CHARS_RE, '').trim();

  if (!cleaned || cleaned.length > MAX_USER_ERROR_LENGTH) {
    return '';
  }

  if (hasHtmlMarkup(cleaned)) {
    return '';
  }

  if (OBJECT_TO_STRING_RE.test(cleaned) || EMBEDDED_OBJECT_TO_STRING_RE.test(cleaned)) {
    return '';
  }

  if (isSerializedJsonLike(cleaned)) {
    return '';
  }

  if (
    STACK_FRAME_LINE_RE.test(cleaned) ||
    ANONYMOUS_STACK_FRAME_RE.test(cleaned) ||
    JAVA_STACK_FRAME_RE.test(cleaned) ||
    CAUSED_BY_RE.test(cleaned) ||
    FQN_EXCEPTION_CLASS_RE.test(cleaned) ||
    JVM_EXCEPTION_NAME_RE.test(cleaned) ||
    JS_RUNTIME_ERROR_PREFIX_RE.test(cleaned) ||
    NETWORK_DIAGNOSTIC_RE.test(cleaned)
  ) {
    return '';
  }

  return cleaned;
}

function isLocalizedTextMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const keys = Object.keys(value);
  if (!keys.length) {
    return false;
  }

  let hasNonEmptyString = false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!LOCALE_KEY_RE.test(key)) {
      return false;
    }
    const item = value[key];
    if (item != null && typeof item !== 'string') {
      return false;
    }
    if (typeof item === 'string' && item.trim()) {
      hasNonEmptyString = true;
    }
  }

  return hasNonEmptyString;
}

function extractFieldText(value, resolveText, depth = 0) {
  if (depth > 4 || value == null) {
    return '';
  }

  if (typeof value === 'string') {
    return sanitizeUserErrorMessage(value);
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const msg = extractMessageFromErrorPayload(value[i], { resolveText }, depth + 1);
      if (msg) {
        return msg;
      }
    }
    return '';
  }

  if (typeof value === 'object') {
    const nested = extractMessageFromErrorPayload(value, { resolveText }, depth + 1);
    if (nested) {
      return nested;
    }

    if (isLocalizedTextMap(value)) {
      if (typeof resolveText === 'function') {
        const resolved = resolveText(value);
        const safeResolved = sanitizeUserErrorMessage(resolved);
        if (safeResolved) {
          return safeResolved;
        }
      }

      const fallbackVal = value.en || value.ru || Object.values(value).find(v => typeof v === 'string' && v.trim());
      return sanitizeUserErrorMessage(fallbackVal);
    }
  }

  return '';
}

export function extractMessageFromErrorPayload(payload, { resolveText } = {}, depth = 0) {
  if (depth > 4 || payload == null) {
    return '';
  }

  if (typeof payload === 'string') {
    return sanitizeUserErrorMessage(payload);
  }

  if (Array.isArray(payload)) {
    for (let i = 0; i < payload.length; i++) {
      const msg = extractMessageFromErrorPayload(payload[i], { resolveText }, depth + 1);
      if (msg) {
        return msg;
      }
    }
    return '';
  }

  if (typeof payload !== 'object') {
    return '';
  }

  // Prioritize Spring ProblemDetail `detail`, then standard `message` / `msg`
  const directCandidates = [payload.detail, payload.message, payload.msg];
  for (let i = 0; i < directCandidates.length; i++) {
    const candidate = extractFieldText(directCandidates[i], resolveText, depth + 1);
    if (candidate) {
      return candidate;
    }
  }

  if (payload.error && typeof payload.error === 'object') {
    const nestedError = extractMessageFromErrorPayload(payload.error, { resolveText }, depth + 1);
    if (nestedError) {
      return nestedError;
    }
  }

  if (Array.isArray(payload.messages)) {
    const fromMessages = extractMessageFromErrorPayload(payload.messages, { resolveText }, depth + 1);
    if (fromMessages) {
      return fromMessages;
    }
  }

  if (payload.data && typeof payload.data === 'object') {
    const fromData = extractMessageFromErrorPayload(payload.data, { resolveText }, depth + 1);
    if (fromData) {
      return fromData;
    }
  }

  return '';
}

function getHeader(response, name) {
  if (!response || !response.headers) {
    return '';
  }

  if (typeof response.headers.get === 'function') {
    return response.headers.get(name) || '';
  }

  const lower = name.toLowerCase();
  const keys = Object.keys(response.headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) {
      const value = response.headers[keys[i]];
      return typeof value === 'string' ? value : '';
    }
  }

  return '';
}

export async function extractHttpErrorMessage(response, { fallback = '', resolveText } = {}) {
  if (!response) {
    return fallback;
  }

  const contentType = getHeader(response, 'content-type').toLowerCase();
  const isHtmlContentType = contentType.includes('text/html') || contentType.includes('application/xhtml+xml');

  if (isHtmlContentType) {
    return fallback;
  }

  let rawText = '';
  try {
    if (typeof response.text === 'function') {
      rawText = await response.text();
    } else if (typeof response.json === 'function') {
      const parsed = await response.json();
      const extracted = extractMessageFromErrorPayload(parsed, { resolveText });
      return extracted || fallback;
    }
  } catch (_) {
    return fallback;
  }

  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (!trimmed) {
    return fallback;
  }

  const looksLikeJson = contentType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  if (looksLikeJson) {
    try {
      const parsed = JSON.parse(trimmed);
      const extracted = extractMessageFromErrorPayload(parsed, { resolveText });
      return extracted || fallback;
    } catch (_) {
      return fallback;
    }
  }

  return sanitizeUserErrorMessage(trimmed) || fallback;
}

export function getSafeErrorMessage(error, fallback = '', { resolveText } = {}) {
  if (error == null || typeof error === 'boolean') {
    return fallback;
  }

  if (typeof error === 'string') {
    return sanitizeUserErrorMessage(error) || fallback;
  }

  if (typeof error !== 'object') {
    return fallback;
  }

  if (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof SyntaxError ||
    error instanceof RangeError ||
    error instanceof URIError ||
    error instanceof EvalError ||
    (typeof error.name === 'string' && JS_RUNTIME_ERROR_NAMES.has(error.name))
  ) {
    return fallback;
  }

  const extracted = extractMessageFromErrorPayload(error, { resolveText });
  if (extracted) {
    return extracted;
  }

  if (error.response && typeof error.response === 'object' && error.response.data) {
    const fromResponseData = extractMessageFromErrorPayload(error.response.data, { resolveText });
    if (fromResponseData) {
      return fromResponseData;
    }
  }

  return fallback;
}
