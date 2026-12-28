/**
 * @enum {String}
 */
export const ResultTypes = {
  LINK: 'link',
  RESULTS: 'results',
  MSG: 'msg',
  ERROR: 'error',
  INFO: 'info'
};

export function normalizeResultType(type) {
  if (typeof type !== 'string') {
    return type;
  }

  const normalized = type.trim().toLowerCase();

  if (normalized === 'message') {
    return ResultTypes.MSG;
  }

  return normalized;
}
