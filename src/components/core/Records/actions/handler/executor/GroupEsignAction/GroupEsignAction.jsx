import Records, { parseAttribute, recordsQueryFetch } from '@citeck/records-core';
import { replaceAttributeValues } from '@citeck/records-core/utils/recordUtils';
import get from 'lodash/get';
import isFunction from 'lodash/isFunction';
import isPlainObject from 'lodash/isPlainObject';

import { ResultTypes } from '../../../util/constants';
import ActionsExecutor from '../../ActionsExecutor';

import DialogManager, { CUSTOM_DIALOG_ID, INFO_DIALOG_ID } from '@/components/common/dialogs/Manager/DialogManager';
import EsignConverter from '@/dto/esign';
import { t } from '@/helpers/util';
import ConfigService, { ALFRESCO_ENABLED } from '@/services/config/ConfigService';

const ECOS_CONTENT_ENDPOINT = '/gateway/emodel/api/ecos/webapp/content';
const ALFRESCO_PREFIXES = ['alfresco/', 'workspace://'];
const UNSAFE_URL_CHARS_RE = /[\\\u0000-\u001f\u007f]/;
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const DATA_URL_BASE64_RE = /^data:[^;,]*;base64,([\s\S]+)$/i;
const KNOWN_URL_PATH_PREFIX_RE = /^\/(gateway|share|api|content)(?:\/|\?)/i;
const NON_BASE64_URL_CHAR_RE = /[^A-Za-z0-9+/=\s]/;
const BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64_UNPADDED_RE = /^[A-Za-z0-9+/]+$/;
const QUERY_UNSAFE_REF_RE = /[?&#\\\s\u0000-\u001f\u007f]/;
const DEFAULT_RECS_QUERY_PAGE_SIZE = 50;
const MAX_RECS_QUERY_PAGES = 50;

const CONTENT_TYPES = {
  SIMPLE: 'simple',
  RECS_QUERY: 'recs-query'
};

const OUTPUT_TYPES = {
  ESIGN_API: 'esign-api',
  MUTATION: 'mutation'
};

export const SIGN_MODES = {
  CRYPTO_PRO: 'CRYPTO_PRO',
  SIMPLE: 'SIMPLE'
};

const VALID_SIGN_MODES = new Set(Object.values(SIGN_MODES));
const VALID_CONTENT_FORMATS = new Set(['auto', 'base64', 'url']);

const RECS_QUERY_ATTS = {
  recordRef: 'recordRef?id',
  documentRef: 'documentRef?id',
  docs: 'docs[]?json',
  thumbprint: 'thumbprint?str',
  errorMessage: 'errorMessage?str',
  signMode: 'signMode?str',
  signType: 'signType?str'
};

const SIGNING_MANAGED_ATTRIBUTES = new Set([
  'signatures',
  'signatureBase64',
  'certOwner',
  'certSerial',
  'validFrom',
  'validTo',
  'signType',
  'signedAt'
]);

function getCanonicalAttributeName(key) {
  if (typeof key !== 'string') {
    return key;
  }

  const parsed = parseAttribute(key);
  return (parsed && parsed.name) || key;
}

export const Labels = {
  ACTION_NAME: 'record-action.group-esign.name',
  ERROR_INVALID_CONFIG: 'record-action.group-esign.error.invalid-config',
  ERROR_UNSUPPORTED_CONTENT_TYPE: 'record-action.group-esign.error.unsupported-content-type',
  ERROR_UNSUPPORTED_OUTPUT_TYPE: 'record-action.group-esign.error.unsupported-output-type',
  ERROR_UNSUPPORTED_SIGN_MODE: 'record-action.group-esign.error.unsupported-sign-mode',
  ERROR_SIMPLE_SIGN_UNSUPPORTED_OUTPUT: 'record-action.group-esign.error.simple-sign-unsupported-output',
  ERROR_MISSING_QUERY_SOURCE_ID: 'record-action.group-esign.error.missing-query-source-id',
  ERROR_THUMBPRINT_LOAD_FAILED: 'record-action.group-esign.error.thumbprint-load-failed',
  ERROR_NO_DOCS_TO_SIGN: 'record-action.group-esign.error.no-docs-to-sign',
  ERROR_INVALID_DOCS_TO_SIGN: 'record-action.group-esign.error.invalid-docs-to-sign',
  ERROR_INVALID_OUTPUT_REF: 'record-action.group-esign.error.invalid-output-ref',
  ERROR_QUERY_INCOMPLETE: 'record-action.group-esign.error.query-incomplete',
  ERROR_CERT_NOT_FOUND: 'record-action.group-esign.error.cert-not-found',
  ERROR_NO_CONTENT: 'record-action.group-esign.error.no-content',
  ERROR_AMBIGUOUS_CONTENT: 'record-action.group-esign.error.ambiguous-content',
  ERROR_UNSAFE_CONTENT_URL: 'record-action.group-esign.error.unsafe-content-url',
  ERROR_SIGN_FAILED: 'record-action.group-esign.error.sign-failed',
  ERROR_SIGN_PARTIALLY_CANCELLED: 'record-action.group-esign.error.sign-partially-cancelled',
  ERROR_SIGN_VERIFICATION_FAILED: 'record-action.group-esign.error.verification-failed',
  ERROR_UNKNOWN: 'record-action.group-esign.error.unknown'
};

function isAlfrescoRef(ref) {
  return typeof ref === 'string' && ALFRESCO_PREFIXES.some(prefix => ref.startsWith(prefix));
}

function extractRef(value) {
  if (!value) {
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const ref = extractRef(item);
      if (ref) {
        return ref;
      }
    }
    return null;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }

  if (typeof value === 'object') {
    return extractRef(value.id || value.recordRef || value.docRef || value.ref);
  }

  return null;
}

function getItemField(item, field) {
  if (!item || typeof item !== 'object') {
    return undefined;
  }

  if (item[field] !== undefined) {
    return item[field];
  }

  return get(item, `attributes.${field}`);
}

function stripDataUrlPrefix(value) {
  if (typeof value !== 'string') {
    return '';
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  const dataUrlMatch = trimmed.match(DATA_URL_BASE64_RE);
  return dataUrlMatch ? dataUrlMatch[1].trim() : trimmed;
}

function normalizeBase64String(value) {
  if (typeof value !== 'string') {
    return null;
  }

  const stripped = stripDataUrlPrefix(value);
  if (!stripped) {
    return null;
  }

  const compact = stripped.replace(/\s+/g, '');
  if (!compact) {
    return null;
  }

  if (compact.includes('=')) {
    if (compact.length % 4 !== 0 || !BASE64_PAYLOAD_RE.test(compact)) {
      return null;
    }
    return compact;
  }

  if (!BASE64_UNPADDED_RE.test(compact)) {
    return null;
  }

  const remainder = compact.length % 4;
  if (remainder === 1) {
    return null;
  }
  if (remainder === 2) {
    return `${compact}==`;
  }
  if (remainder === 3) {
    return `${compact}=`;
  }

  return compact;
}

function normalizeContentFormat(format) {
  if (typeof format !== 'string') {
    return '';
  }

  const normalized = format.trim().toLowerCase();
  return normalized === 'base64' || normalized === 'url' ? normalized : '';
}

function normalizeSameOriginUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || UNSAFE_URL_CHARS_RE.test(trimmed)) {
    throw new Error(t(Labels.ERROR_UNSAFE_CONTENT_URL));
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      throw new Error(t(Labels.ERROR_UNSAFE_CONTENT_URL));
    }
    return trimmed;
  }

  if (URL_SCHEME_RE.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(t(Labels.ERROR_UNSAFE_CONTENT_URL));
    }

    const currentOrigin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && currentOrigin && parsed.origin === currentOrigin) {
      return `${parsed.pathname}${parsed.search}`;
    }

    throw new Error(t(Labels.ERROR_UNSAFE_CONTENT_URL));
  }

  throw new Error(t(Labels.ERROR_UNSAFE_CONTENT_URL));
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;

  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }

  return window.btoa(binary);
}

function extractErrorMessage(error) {
  if (!error) {
    return t(Labels.ERROR_UNKNOWN);
  }

  if (typeof error === 'string') {
    return error;
  }

  if (error.messageDescription) {
    return String(error.messageDescription);
  }

  if (error.message) {
    return String(error.message);
  }

  if (error.messageTitle) {
    return String(error.messageTitle);
  }

  return t(Labels.ERROR_UNKNOWN);
}

function parseDocsList(rawDocs) {
  if (rawDocs === null || rawDocs === undefined) {
    return { status: 'empty', docs: [] };
  }

  if (!Array.isArray(rawDocs)) {
    return { status: 'invalid', docs: [] };
  }

  if (!rawDocs.length) {
    return { status: 'empty', docs: [] };
  }

  const docs = [];

  for (const item of rawDocs) {
    if (typeof item === 'string') {
      const docRef = item.trim();
      if (!docRef) {
        return { status: 'invalid', docs: [] };
      }
      docs.push({ docRef, contentAtt: '', format: 'auto' });
      continue;
    }

    if (isPlainObject(item)) {
      const candidateRef = [item.recordRef, item.docRef, item.id].find(value => typeof value === 'string' && value.trim());
      const docRef = candidateRef ? candidateRef.trim() : '';
      if (!docRef) {
        return { status: 'invalid', docs: [] };
      }

      if (item.contentAtt !== undefined && item.contentAtt !== null && typeof item.contentAtt !== 'string') {
        return { status: 'invalid', docs: [] };
      }
      const contentAtt = typeof item.contentAtt === 'string' ? item.contentAtt.trim() : '';

      const rawFormat =
        item.format === undefined || item.format === null || item.format === '' ? 'auto' : String(item.format).trim().toLowerCase();
      if (!VALID_CONTENT_FORMATS.has(rawFormat)) {
        return { status: 'invalid', docs: [] };
      }

      docs.push({ docRef, contentAtt, format: rawFormat });
      continue;
    }

    return { status: 'invalid', docs: [] };
  }

  return { status: 'ok', docs };
}

function formatUnsupportedSignMode(rawSignMode) {
  if (typeof rawSignMode === 'string') {
    return rawSignMode.trim();
  }

  if (Array.isArray(rawSignMode)) {
    return '[array]';
  }

  if (rawSignMode !== null && typeof rawSignMode === 'object') {
    return '[object]';
  }

  try {
    return String(rawSignMode);
  } catch {
    return typeof rawSignMode;
  }
}

function parseItemSignMode(rawSignMode) {
  if (rawSignMode === undefined || rawSignMode === null) {
    return { signMode: SIGN_MODES.CRYPTO_PRO };
  }

  if (typeof rawSignMode !== 'string') {
    return { error: t(Labels.ERROR_UNSUPPORTED_SIGN_MODE, { mode: formatUnsupportedSignMode(rawSignMode) }) };
  }

  const trimmed = rawSignMode.trim();
  if (!trimmed) {
    return { signMode: SIGN_MODES.CRYPTO_PRO };
  }

  if (!VALID_SIGN_MODES.has(trimmed)) {
    return { error: t(Labels.ERROR_UNSUPPORTED_SIGN_MODE, { mode: trimmed }) };
  }

  return { signMode: trimmed };
}

function parseActionConfig(rawConfig) {
  const config = rawConfig || {};
  const signType = typeof config.signType === 'string' && config.signType.trim() ? config.signType.trim() : undefined;
  const noResultModal = Boolean(config.noResultModal);

  const rawContentToSign = config.contentToSign;
  if (rawContentToSign !== undefined && rawContentToSign !== null && !isPlainObject(rawContentToSign)) {
    return { error: t(Labels.ERROR_INVALID_CONFIG) };
  }

  const contentObj = rawContentToSign || {};
  const contentType =
    contentObj.type === undefined || contentObj.type === null || contentObj.type === ''
      ? CONTENT_TYPES.SIMPLE
      : String(contentObj.type).trim();

  let contentToSign;

  if (contentType === CONTENT_TYPES.SIMPLE) {
    const rawFormat =
      contentObj.format === undefined || contentObj.format === null || contentObj.format === ''
        ? 'auto'
        : String(contentObj.format).trim().toLowerCase();

    if (!VALID_CONTENT_FORMATS.has(rawFormat)) {
      return { error: t(Labels.ERROR_INVALID_CONFIG) };
    }

    contentToSign = {
      type: CONTENT_TYPES.SIMPLE,
      contentAtt: typeof contentObj.contentAtt === 'string' ? contentObj.contentAtt.trim() : '',
      format: rawFormat,
      thumbprintAtt: typeof contentObj.thumbprintAtt === 'string' ? contentObj.thumbprintAtt.trim() : ''
    };
  } else if (contentType === CONTENT_TYPES.RECS_QUERY) {
    const sourceId = typeof contentObj.sourceId === 'string' ? contentObj.sourceId.trim() : '';
    if (!sourceId) {
      return { error: t(Labels.ERROR_MISSING_QUERY_SOURCE_ID) };
    }

    if (contentObj.query !== undefined && contentObj.query !== null && !isPlainObject(contentObj.query)) {
      return { error: t(Labels.ERROR_INVALID_CONFIG) };
    }

    if (contentObj.page !== undefined && contentObj.page !== null && !isPlainObject(contentObj.page)) {
      return { error: t(Labels.ERROR_INVALID_CONFIG) };
    }

    const rawPageMaxItems = get(contentObj, 'page.maxItems');
    let pageMaxItems = null;
    if (rawPageMaxItems !== undefined && rawPageMaxItems !== null && rawPageMaxItems !== '') {
      const parsedMaxItems = Number(rawPageMaxItems);
      if (!Number.isFinite(parsedMaxItems) || parsedMaxItems < 1) {
        return { error: t(Labels.ERROR_INVALID_CONFIG) };
      }
      pageMaxItems = Math.floor(parsedMaxItems);
    }

    contentToSign = {
      type: CONTENT_TYPES.RECS_QUERY,
      sourceId,
      language: typeof contentObj.language === 'string' && contentObj.language.trim() ? contentObj.language.trim() : undefined,
      query: contentObj.query || {},
      pageMaxItems
    };
  } else {
    return { error: t(Labels.ERROR_UNSUPPORTED_CONTENT_TYPE, { type: contentType }) };
  }

  const rawSignOutput = config.signOutput;
  if (rawSignOutput !== undefined && rawSignOutput !== null && !isPlainObject(rawSignOutput)) {
    return { error: t(Labels.ERROR_INVALID_CONFIG) };
  }

  const outputObj = rawSignOutput || {};
  const outputType =
    outputObj.type === undefined || outputObj.type === null || outputObj.type === ''
      ? OUTPUT_TYPES.ESIGN_API
      : String(outputObj.type).trim();

  let signOutput;

  if (outputType === OUTPUT_TYPES.ESIGN_API) {
    if (outputObj.params !== undefined && outputObj.params !== null && !isPlainObject(outputObj.params)) {
      return { error: t(Labels.ERROR_INVALID_CONFIG) };
    }

    signOutput = {
      type: OUTPUT_TYPES.ESIGN_API,
      params: outputObj.params || {}
    };
  } else if (outputType === OUTPUT_TYPES.MUTATION) {
    if (outputObj.attributes !== undefined && outputObj.attributes !== null && !isPlainObject(outputObj.attributes)) {
      return { error: t(Labels.ERROR_INVALID_CONFIG) };
    }

    const hasExplicitRecordRef = Object.prototype.hasOwnProperty.call(outputObj, 'recordRef');
    if (hasExplicitRecordRef && (typeof outputObj.recordRef !== 'string' || !outputObj.recordRef.trim())) {
      return { error: t(Labels.ERROR_INVALID_OUTPUT_REF) };
    }

    signOutput = {
      type: OUTPUT_TYPES.MUTATION,
      recordRef: hasExplicitRecordRef ? outputObj.recordRef.trim() : '',
      attributes: outputObj.attributes || null
    };
  } else {
    return { error: t(Labels.ERROR_UNSUPPORTED_OUTPUT_TYPE, { type: outputType }) };
  }

  return {
    config: {
      signType,
      noResultModal,
      contentToSign,
      signOutput
    }
  };
}

function hideDialogById(dialogId) {
  const dialog = DialogManager.getDialogById(dialogId);
  if (!dialog) {
    return;
  }

  if (isFunction(dialog.hide)) {
    dialog.hide();
  } else if (isFunction(dialog.setVisible)) {
    dialog.setVisible(false);
  }
}

function hideOverlappingDialogs() {
  hideDialogById(CUSTOM_DIALOG_ID);
  hideDialogById(INFO_DIALOG_ID);
}

function getOrCreateBatchContext(context) {
  const existing = get(context, 'batchContext');
  if (existing && typeof existing === 'object') {
    if (typeof existing.cancelled !== 'boolean') {
      existing.cancelled = Boolean(existing.cancelled);
    }
    if (!isFunction(existing.cancel)) {
      existing.cancel = function cancel() {
        this.cancelled = true;
      };
    }
    return existing;
  }

  return {
    cancelled: false,
    cancel() {
      this.cancelled = true;
    }
  };
}

export default class GroupEsignAction extends ActionsExecutor {
  static ACTION_ID = 'group-esign';

  async execForRecord(record, action, context) {
    if (!record) {
      return false;
    }

    return this.execForRecords([record], action, context);
  }

  async execForRecords(records, action = {}, context = {}) {
    const batchContext = getOrCreateBatchContext(context);
    if (batchContext.cancelled) {
      return false;
    }

    if (!Array.isArray(records) || !records.length) {
      return false;
    }

    const normalizedRecords = records.map(item => (typeof item === 'string' ? Records.get(item) : item)).filter(Boolean);
    if (!normalizedRecords.length) {
      return false;
    }

    const { config, error: configError } = parseActionConfig(get(action, 'config', {}));
    if (configError) {
      if (!batchContext.cancelled) {
        batchContext.cancel();
        hideDialogById(CUSTOM_DIALOG_ID);
        DialogManager.showInfoDialog({ title: 'error', text: configError });
      }
      return false;
    }

    const results = new Array(normalizedRecords.length);
    const succeeded = [];
    const committedRecords = [];
    let resolvedEntries = [];

    try {
      resolvedEntries = await this._resolveContentToSign(normalizedRecords, config.contentToSign, config.signOutput, results);
    } catch (error) {
      if (!batchContext.cancelled) {
        batchContext.cancel();
        hideDialogById(CUSTOM_DIALOG_ID);
        DialogManager.showInfoDialog({ title: 'error', text: extractErrorMessage(error) });
      }
      return false;
    }

    if (batchContext.cancelled) {
      return false;
    }

    if (!resolvedEntries.length) {
      if (config.noResultModal) {
        return false;
      }

      return {
        type: ResultTypes.RESULTS,
        data: {
          results: results.filter(Boolean)
        }
      };
    }

    const cryptoEntries = resolvedEntries.filter(entry => entry.signMode !== SIGN_MODES.SIMPLE);
    let EsignService = null;
    let EsignApi = null;
    let certCache = null;
    let selectedCertificate = null;

    if (cryptoEntries.length > 0) {
      // Lazy-load esign modules on demand so importing the actions registry does not eagerly
      // initialize cadesplugin_api.js on pages or tests that never trigger digital signing.
      if (!batchContext.esignModulesPromise) {
        batchContext.esignModulesPromise = Promise.all([import('@/services/esign'), import('@/api/esign')]);
      }

      try {
        [{ default: EsignService }, { default: EsignApi }] = await batchContext.esignModulesPromise;
      } catch (error) {
        if (!batchContext.cancelled) {
          batchContext.cancel();
          hideDialogById(CUSTOM_DIALOG_ID);
          DialogManager.showInfoDialog({ title: 'error', text: extractErrorMessage(error) });
        }
        return false;
      }

      if (batchContext.cancelled) {
        return false;
      }

      if (!(batchContext.certCache instanceof Map)) {
        batchContext.certCache = new Map();
      }
      certCache = batchContext.certCache;

      const needsManualCert = cryptoEntries.some(entry => !entry.thumbprint);

      if (needsManualCert) {
        if (!batchContext.certificatePromise) {
          hideOverlappingDialogs();
          try {
            batchContext.certificatePromise = Promise.resolve(EsignService.selectCertificate());
          } catch (error) {
            batchContext.certificatePromise = Promise.reject(error);
          }
        }

        try {
          selectedCertificate = await batchContext.certificatePromise;
        } catch (error) {
          if (!batchContext.cancelled) {
            batchContext.cancel();
            hideDialogById(CUSTOM_DIALOG_ID);
            DialogManager.showInfoDialog({ title: 'error', text: extractErrorMessage(error) });
          }
          return false;
        }

        if (!selectedCertificate || batchContext.cancelled) {
          batchContext.cancel();
          return false;
        }

        if (selectedCertificate.thumbprint && !certCache.has(selectedCertificate.thumbprint)) {
          certCache.set(selectedCertificate.thumbprint, Promise.resolve(selectedCertificate));
        }
      } else {
        if (!batchContext.cadespluginApiPromise) {
          try {
            batchContext.cadespluginApiPromise = Promise.resolve(EsignApi.getCadespluginApi());
          } catch (error) {
            batchContext.cadespluginApiPromise = Promise.reject(error);
          }
        }

        try {
          await batchContext.cadespluginApiPromise;
        } catch (error) {
          if (!batchContext.cancelled) {
            batchContext.cancel();
            hideDialogById(CUSTOM_DIALOG_ID);
            DialogManager.showInfoDialog({ title: 'error', text: extractErrorMessage(error) });
          }
          return false;
        }

        if (batchContext.cancelled) {
          return false;
        }
      }
    }

    const getAlfrescoEnabled = () => {
      if (!batchContext.alfrescoEnabledPromise) {
        batchContext.alfrescoEnabledPromise = Promise.resolve(ConfigService.getValue(ALFRESCO_ENABLED)).then(Boolean);
      }
      return batchContext.alfrescoEnabledPromise;
    };

    const processEntry = async entry => {
      const { index, record, docs, thumbprint, signMode, signType } = entry;
      const recordRef = record.id;
      let disp = recordRef;

      try {
        disp = await this._loadRecordDisp(record);
        if (batchContext.cancelled) {
          return;
        }

        if (signMode === SIGN_MODES.SIMPLE) {
          if (config.signOutput.type !== OUTPUT_TYPES.MUTATION) {
            throw new Error(t(Labels.ERROR_SIMPLE_SIGN_UNSUPPORTED_OUTPUT));
          }

          const submitted = await this._submitMutation({
            record,
            simpleSign: true,
            metadata: {
              signType: signType || config.signType || 'SIMPLE',
              signedAt: new Date().toISOString()
            },
            signOutput: config.signOutput,
            batchContext
          });
          if (!submitted) {
            return;
          }
        } else {
          const certificate = thumbprint
            ? await this._resolveCertificateByThumbprint(EsignApi, thumbprint, certCache)
            : selectedCertificate;
          if (batchContext.cancelled) {
            return;
          }

          const signedDocs = [];
          for (const doc of docs) {
            if (batchContext.cancelled) {
              return;
            }
            const base64 = await this._loadDocumentBase64(EsignApi, doc.docRef, doc.contentAtt, doc.format);
            if (batchContext.cancelled) {
              return;
            }
            const signatureBase64 = await EsignApi.getSignedDocument(certificate.thumbprint, base64);
            if (!signatureBase64) {
              throw new Error(t(Labels.ERROR_SIGN_FAILED));
            }
            if (batchContext.cancelled) {
              return;
            }

            const isVerified = await EsignApi.verifySigned(signatureBase64, base64);
            if (!isVerified) {
              throw new Error(t(Labels.ERROR_SIGN_VERIFICATION_FAILED));
            }
            if (batchContext.cancelled) {
              return;
            }

            signedDocs.push({
              docRef: doc.docRef,
              signatureBase64
            });
          }

          if (config.signOutput.type === OUTPUT_TYPES.MUTATION) {
            const devMode = get(EsignApi, 'cadespluginApi.mode', null);
            const metadata = EsignConverter.getCertificateMetadata(certificate, {
              signType: signType || config.signType,
              devMode
            });

            const submitted = await this._submitMutation({
              record,
              signedDocs,
              metadata,
              signOutput: config.signOutput,
              batchContext
            });
            if (!submitted) {
              return;
            }
          } else {
            const submitResult = await this._submitEsignApi({
              esignApi: EsignApi,
              signedDocs,
              signOutput: config.signOutput,
              getAlfrescoEnabled,
              batchContext
            });
            if (submitResult.status === 'cancelled') {
              return;
            }
            if (submitResult.status === 'partial') {
              committedRecords.push(record);
              results[index] = {
                recordRef,
                disp,
                status: 'ERROR',
                message: t(Labels.ERROR_SIGN_PARTIALLY_CANCELLED, {
                  signed: submitResult.submittedCount,
                  total: submitResult.totalCount
                })
              };
              return;
            }
          }
        }

        succeeded.push({ record, recordRef, disp });
        committedRecords.push(record);
        results[index] = {
          recordRef,
          disp,
          status: 'OK',
          message: ''
        };
      } catch (error) {
        results[index] = {
          recordRef,
          disp,
          status: 'ERROR',
          message: extractErrorMessage(error)
        };
      }
    };

    for (const entry of resolvedEntries) {
      if (batchContext.cancelled) {
        break;
      }
      await processEntry(entry);
    }

    committedRecords.forEach(record => {
      if (record && isFunction(record.update)) {
        record.update();
      }
    });

    if (batchContext.cancelled) {
      if (!committedRecords.length || config.noResultModal) {
        return false;
      }

      batchContext.preservePartialResults = true;
      return {
        type: ResultTypes.RESULTS,
        data: {
          results: results.filter(Boolean)
        }
      };
    }

    if (config.noResultModal) {
      return succeeded.length > 0;
    }

    if (committedRecords.length > 0) {
      batchContext.preservePartialResults = true;
    }

    return {
      type: ResultTypes.RESULTS,
      data: {
        results: results.filter(Boolean)
      }
    };
  }

  async _loadRecordDisp(record) {
    const fallback = record && record.id ? record.id : '';
    if (!record || !isFunction(record.load)) {
      return fallback;
    }

    const loadedDisp = await record.load('.disp').catch(() => '');
    return loadedDisp ? String(loadedDisp) : fallback;
  }

  async _resolveContentToSign(normalizedRecords, contentToSign, signOutput, results) {
    if (contentToSign.type === CONTENT_TYPES.SIMPLE) {
      const resolvedEntries = [];
      const thumbprintAtt = contentToSign.thumbprintAtt;

      if (!thumbprintAtt) {
        normalizedRecords.forEach((record, index) => {
          resolvedEntries.push({
            index,
            record,
            docs: [{ docRef: record.id, contentAtt: contentToSign.contentAtt, format: contentToSign.format }],
            thumbprint: null,
            signMode: SIGN_MODES.CRYPTO_PRO,
            signType: null
          });
        });
        return resolvedEntries;
      }

      const normalizedThumbprintAtt = thumbprintAtt.includes('?') ? thumbprintAtt : `${thumbprintAtt}?str`;

      for (let index = 0; index < normalizedRecords.length; index += 1) {
        const record = normalizedRecords[index];
        try {
          // Use recordsQueryFetch directly instead of record.load() because records-core
          // Attribute.PersistedValue swallows transport/HTTP errors and resolves null.
          const response = await recordsQueryFetch({
            records: [record.id],
            attributes: { thumbprint: normalizedThumbprintAtt }
          });
          const recData = Array.isArray(get(response, 'records')) ? response.records[0] : null;
          if (!recData || typeof recData !== 'object') {
            throw new Error(t(Labels.ERROR_THUMBPRINT_LOAD_FAILED));
          }

          const rawThumbprint = getItemField(recData, 'thumbprint');
          const thumbprint = rawThumbprint != null && String(rawThumbprint).trim() ? String(rawThumbprint).trim() : null;
          resolvedEntries.push({
            index,
            record,
            docs: [{ docRef: record.id, contentAtt: contentToSign.contentAtt, format: contentToSign.format }],
            thumbprint,
            signMode: SIGN_MODES.CRYPTO_PRO,
            signType: null
          });
        } catch (error) {
          const disp = await this._loadRecordDisp(record);
          results[index] = {
            recordRef: record.id,
            disp,
            status: 'ERROR',
            message: extractErrorMessage(error)
          };
        }
      }

      return resolvedEntries;
    }

    return this._resolveRecsQuery(normalizedRecords, contentToSign, signOutput, results);
  }

  async _resolveRecsQuery(normalizedRecords, contentToSign, signOutput, results) {
    const recordRefs = normalizedRecords.map(record => record.id);
    const pageSize = contentToSign.pageMaxItems || Math.max(recordRefs.length, DEFAULT_RECS_QUERY_PAGE_SIZE);
    const itemsByRef = new Map();

    let skipCount = 0;
    let reachedEnd = false;

    for (let pageIndex = 0; pageIndex < MAX_RECS_QUERY_PAGES; pageIndex += 1) {
      const request = {
        sourceId: contentToSign.sourceId,
        query: {
          ...contentToSign.query,
          recordRefs
        },
        page: { skipCount, maxItems: pageSize }
      };

      if (contentToSign.language) {
        request.language = contentToSign.language;
      }

      const response = await Records.query(request, RECS_QUERY_ATTS);
      const rawItems = Array.isArray(get(response, 'records')) ? response.records : [];
      const hasMore = get(response, 'hasMore');
      const rawTotalCount = get(response, 'totalCount');
      const totalCount = rawTotalCount !== null && rawTotalCount !== undefined && rawTotalCount !== '' ? Number(rawTotalCount) : NaN;
      const hasValidTotal = Number.isFinite(totalCount) && totalCount >= 0;

      if (!rawItems.length) {
        if (hasMore === true || (hasValidTotal && skipCount < totalCount)) {
          throw new Error(t(Labels.ERROR_QUERY_INCOMPLETE));
        }
        reachedEnd = true;
        break;
      }

      let addedCount = 0;
      rawItems.forEach(item => {
        if (!item || typeof item !== 'object') {
          return;
        }

        const matchedRef =
          extractRef(getItemField(item, 'recordRef')) || extractRef(getItemField(item, 'documentRef')) || extractRef(item.id);

        if (matchedRef && !itemsByRef.has(matchedRef)) {
          itemsByRef.set(matchedRef, item);
          addedCount += 1;
        }
      });

      skipCount += rawItems.length;

      if (hasMore === false) {
        reachedEnd = true;
        break;
      }

      if (hasValidTotal && skipCount >= totalCount) {
        reachedEnd = true;
        break;
      }

      if (hasMore === true) {
        if (addedCount === 0) {
          throw new Error(t(Labels.ERROR_QUERY_INCOMPLETE));
        }
        continue;
      }

      if (hasValidTotal && skipCount < totalCount) {
        if (addedCount === 0) {
          throw new Error(t(Labels.ERROR_QUERY_INCOMPLETE));
        }
        continue;
      }

      if (rawItems.length < pageSize) {
        reachedEnd = true;
        break;
      }

      if (addedCount === 0) {
        throw new Error(t(Labels.ERROR_QUERY_INCOMPLETE));
      }
    }

    if (!reachedEnd) {
      throw new Error(t(Labels.ERROR_QUERY_INCOMPLETE));
    }

    const resolvedEntries = [];

    for (let index = 0; index < normalizedRecords.length; index += 1) {
      const record = normalizedRecords[index];
      const item = itemsByRef.get(record.id);

      if (!item) {
        const disp = await this._loadRecordDisp(record);
        results[index] = {
          recordRef: record.id,
          disp,
          status: 'ERROR',
          message: t(Labels.ERROR_NO_DOCS_TO_SIGN)
        };
        continue;
      }

      const rawError = getItemField(item, 'errorMessage');
      const errorMessage = rawError != null ? String(rawError).trim() : '';

      if (errorMessage) {
        const disp = await this._loadRecordDisp(record);
        results[index] = {
          recordRef: record.id,
          disp,
          status: 'ERROR',
          message: errorMessage
        };
        continue;
      }

      const { signMode, error: signModeError } = parseItemSignMode(getItemField(item, 'signMode'));
      if (signModeError) {
        const disp = await this._loadRecordDisp(record);
        results[index] = {
          recordRef: record.id,
          disp,
          status: 'ERROR',
          message: signModeError
        };
        continue;
      }

      const rawSignType = getItemField(item, 'signType');
      const signType = typeof rawSignType === 'string' && rawSignType.trim() ? rawSignType.trim() : null;

      if (signMode === SIGN_MODES.SIMPLE) {
        if (signOutput.type !== OUTPUT_TYPES.MUTATION) {
          const disp = await this._loadRecordDisp(record);
          results[index] = {
            recordRef: record.id,
            disp,
            status: 'ERROR',
            message: t(Labels.ERROR_SIMPLE_SIGN_UNSUPPORTED_OUTPUT)
          };
          continue;
        }

        resolvedEntries.push({
          index,
          record,
          docs: [],
          thumbprint: null,
          signMode: SIGN_MODES.SIMPLE,
          signType
        });
        continue;
      }

      const parsedDocs = parseDocsList(getItemField(item, 'docs'));
      if (parsedDocs.status === 'invalid') {
        const disp = await this._loadRecordDisp(record);
        results[index] = {
          recordRef: record.id,
          disp,
          status: 'ERROR',
          message: t(Labels.ERROR_INVALID_DOCS_TO_SIGN)
        };
        continue;
      }

      if (parsedDocs.status === 'empty') {
        const disp = await this._loadRecordDisp(record);
        results[index] = {
          recordRef: record.id,
          disp,
          status: 'ERROR',
          message: t(Labels.ERROR_NO_DOCS_TO_SIGN)
        };
        continue;
      }

      const rawThumbprint = getItemField(item, 'thumbprint');
      const thumbprint = rawThumbprint != null && String(rawThumbprint).trim() ? String(rawThumbprint).trim() : null;

      resolvedEntries.push({
        index,
        record,
        docs: parsedDocs.docs,
        thumbprint,
        signMode: SIGN_MODES.CRYPTO_PRO,
        signType
      });
    }

    return resolvedEntries;
  }

  async _resolveCertificateByThumbprint(esignApi, thumbprint, certCache) {
    if (!certCache.has(thumbprint)) {
      const lookupPromise = (async () => {
        const certs = await esignApi.getCertificates(thumbprint);
        const rawCert = Array.isArray(certs) ? certs.find(Boolean) : certs;
        if (!rawCert) {
          return null;
        }

        const modalCert = await EsignConverter.getCertificateForModal(rawCert);
        if (!modalCert || !Object.keys(modalCert).length) {
          return null;
        }

        if (!modalCert.thumbprint) {
          modalCert.thumbprint = thumbprint;
        }

        return modalCert;
      })().catch(() => null);

      certCache.set(thumbprint, lookupPromise);
    }

    const certificate = await certCache.get(thumbprint);
    if (!certificate) {
      throw new Error(t(Labels.ERROR_CERT_NOT_FOUND));
    }

    return certificate;
  }

  async _loadDocumentBase64(esignApi, docRef, contentAtt = '', contentFormat = '') {
    const normalizedContentAtt = typeof contentAtt === 'string' ? contentAtt.trim() : '';
    const hasExplicitContentAtt = Boolean(normalizedContentAtt && normalizedContentAtt !== '_content');

    // Alfresco acm/digestAndAttr ignores contentAtt and always returns the primary content stream.
    // For Alfresco refs with an explicit custom contentAtt, read that attribute directly.
    if (isAlfrescoRef(docRef) && hasExplicitContentAtt) {
      return this._loadDocumentBase64Fallback(docRef, normalizedContentAtt, contentFormat);
    }

    let documentResponse = null;

    try {
      documentResponse = hasExplicitContentAtt
        ? await esignApi.getDocumentData(docRef, normalizedContentAtt, false)
        : await esignApi.getDocumentData(docRef, normalizedContentAtt);
    } catch {
      documentResponse = null;
    }

    if (documentResponse) {
      if (!hasExplicitContentAtt) {
        const alfrescoBase64 = get(documentResponse, 'data.0.base64');
        if (typeof alfrescoBase64 === 'string' && alfrescoBase64.trim()) {
          return stripDataUrlPrefix(alfrescoBase64);
        }
      }

      const ediRecord = get(documentResponse, 'records[0]');
      const ediData = get(ediRecord, 'data') || get(ediRecord, 'attributes.data');
      if (typeof ediData === 'string' && ediData.trim()) {
        return stripDataUrlPrefix(ediData);
      }

      const ediSuccess = get(ediRecord, 'success', get(ediRecord, 'attributes.success'));
      const ediError = get(ediRecord, 'errorString') || get(ediRecord, 'attributes.errorString');
      if (ediSuccess === false && ediError) {
        throw new Error(String(ediError));
      }
    }

    return this._loadDocumentBase64Fallback(docRef, normalizedContentAtt, contentFormat);
  }

  async _loadDocumentBase64Fallback(docRef, contentAtt = '', contentFormat = '') {
    const targetAtt = contentAtt || '_content';
    const jsonAtt = targetAtt.includes('?') ? targetAtt : `${targetAtt}?json`;
    const docRecord = Records.get(docRef);
    const explicitFormat = normalizeContentFormat(contentFormat);

    let contentValue = await docRecord.load(jsonAtt, true).catch(() => null);
    if (!contentValue && jsonAtt !== targetAtt) {
      contentValue = await docRecord.load(targetAtt, true).catch(() => null);
    }

    const item = Array.isArray(contentValue) ? contentValue.find(Boolean) : contentValue;
    if (!item) {
      throw new Error(t(Labels.ERROR_NO_CONTENT));
    }

    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (!trimmed) {
        throw new Error(t(Labels.ERROR_NO_CONTENT));
      }

      if (explicitFormat === 'base64') {
        const normalized = normalizeBase64String(trimmed);
        if (!normalized) {
          throw new Error(t(Labels.ERROR_NO_CONTENT));
        }
        return normalized;
      }

      if (explicitFormat === 'url') {
        const safeUrl = normalizeSameOriginUrl(trimmed);
        return this._fetchSameOriginBase64(safeUrl);
      }

      if (DATA_URL_BASE64_RE.test(trimmed)) {
        const normalized = normalizeBase64String(trimmed);
        if (!normalized) {
          throw new Error(t(Labels.ERROR_NO_CONTENT));
        }
        return normalized;
      }

      if (trimmed.startsWith('//') || URL_SCHEME_RE.test(trimmed)) {
        const safeUrl = normalizeSameOriginUrl(trimmed);
        return this._fetchSameOriginBase64(safeUrl);
      }

      if (!trimmed.startsWith('/')) {
        const normalized = normalizeBase64String(trimmed);
        if (!normalized) {
          throw new Error(t(Labels.ERROR_NO_CONTENT));
        }
        return normalized;
      }

      if (KNOWN_URL_PATH_PREFIX_RE.test(trimmed) || NON_BASE64_URL_CHAR_RE.test(trimmed)) {
        const safeUrl = normalizeSameOriginUrl(trimmed);
        return this._fetchSameOriginBase64(safeUrl);
      }

      throw new Error(t(Labels.ERROR_AMBIGUOUS_CONTENT));
    }

    if (typeof item === 'object') {
      if (typeof item.base64 === 'string' && item.base64.trim()) {
        const normalized = normalizeBase64String(item.base64);
        if (!normalized) {
          throw new Error(t(Labels.ERROR_NO_CONTENT));
        }
        return normalized;
      }

      if (typeof item.data === 'string' && item.data.trim()) {
        const normalized = normalizeBase64String(item.data);
        if (!normalized) {
          throw new Error(t(Labels.ERROR_NO_CONTENT));
        }
        return normalized;
      }

      const rawUrl = item.url || get(item, 'data.url');
      if (rawUrl) {
        const safeUrl = normalizeSameOriginUrl(rawUrl);
        return this._fetchSameOriginBase64(safeUrl);
      }

      const entityRef = get(item, 'data.entityRef') || item.entityRef;
      if (typeof entityRef === 'string' && entityRef.trim()) {
        const trimmedRef = entityRef.trim();
        const refParam = QUERY_UNSAFE_REF_RE.test(trimmedRef) ? encodeURIComponent(trimmedRef) : trimmedRef;
        return this._fetchSameOriginBase64(`${ECOS_CONTENT_ENDPOINT}?ref=${refParam}`);
      }
    }

    throw new Error(t(Labels.ERROR_NO_CONTENT));
  }

  async _fetchSameOriginBase64(safeUrl) {
    const response = await fetch(safeUrl, {
      method: 'GET',
      credentials: 'include',
      mode: 'same-origin'
    });

    if (!response || !response.ok) {
      throw new Error(t(Labels.ERROR_NO_CONTENT));
    }

    const buffer = await response.arrayBuffer();
    if (!buffer || buffer.byteLength === 0) {
      throw new Error(t(Labels.ERROR_NO_CONTENT));
    }

    return arrayBufferToBase64(buffer);
  }

  async _submitEsignApi({ esignApi, signedDocs, signOutput, getAlfrescoEnabled, batchContext = null }) {
    const user = get(window, 'Citeck.constants.USERNAME', '');
    const extraParams = isPlainObject(signOutput.params) ? signOutput.params : {};
    let submittedCount = 0;

    for (const { docRef, signatureBase64 } of signedDocs) {
      if (batchContext && batchContext.cancelled) {
        return {
          status: submittedCount > 0 ? 'partial' : 'cancelled',
          submittedCount,
          totalCount: signedDocs.length
        };
      }

      const hasAlfresco = isAlfrescoRef(docRef) ? true : await getAlfrescoEnabled();
      if (batchContext && batchContext.cancelled) {
        return {
          status: submittedCount > 0 ? 'partial' : 'cancelled',
          submittedCount,
          totalCount: signedDocs.length
        };
      }

      const queryParams = EsignConverter.getSignQueryParams({
        ...extraParams,
        document: docRef,
        signedMessage: signatureBase64,
        user
      });

      const signResponse = await esignApi.sendSignedDocument(queryParams, hasAlfresco, { throwOnError: true });

      const hasFailedAlfrescoData =
        hasAlfresco && signResponse && Object.prototype.hasOwnProperty.call(signResponse, 'data') && !signResponse.data;
      const isFailure = !signResponse || signResponse.success === false || hasFailedAlfrescoData || (!hasAlfresco && !signResponse.success);

      if (isFailure) {
        const errorMessage =
          get(signResponse, 'errorString') || get(signResponse, 'error') || get(signResponse, 'message') || t(Labels.ERROR_SIGN_FAILED);
        throw new Error(String(errorMessage));
      }

      submittedCount += 1;
    }

    return {
      status: 'ok',
      submittedCount,
      totalCount: signedDocs.length
    };
  }

  async _submitMutation({ record, signedDocs = [], metadata, signOutput, simpleSign = false, batchContext = null }) {
    const rawExtraAttributes = isPlainObject(signOutput.attributes) ? await replaceAttributeValues(signOutput.attributes, record) : {};
    if (batchContext && batchContext.cancelled) {
      return false;
    }

    const extraAttributes = isPlainObject(rawExtraAttributes) ? rawExtraAttributes : {};

    const attributes = {};
    Object.keys(extraAttributes).forEach(key => {
      if (!SIGNING_MANAGED_ATTRIBUTES.has(getCanonicalAttributeName(key))) {
        attributes[key] = extraAttributes[key];
      }
    });

    if (simpleSign) {
      attributes.signType = metadata.signType;
      attributes.signedAt = metadata.signedAt;
    } else {
      attributes.signatures = signedDocs;
      if (signedDocs.length === 1) {
        attributes.signatureBase64 = signedDocs[0].signatureBase64;
      }
      attributes.certOwner = metadata.certOwner;
      attributes.certSerial = metadata.certSerial;
      attributes.validFrom = metadata.validFrom;
      attributes.validTo = metadata.validTo;
      attributes.signType = metadata.signType;
      attributes.signedAt = metadata.signedAt;
    }

    let targetRef = record.id;

    if (signOutput.recordRef) {
      const replaced = await replaceAttributeValues({ recordRef: signOutput.recordRef }, record);
      if (batchContext && batchContext.cancelled) {
        return false;
      }

      const resolvedRef = isPlainObject(replaced) ? replaced.recordRef : null;
      if (typeof resolvedRef !== 'string' || !resolvedRef.trim()) {
        throw new Error(t(Labels.ERROR_INVALID_OUTPUT_REF));
      }

      targetRef = resolvedRef.trim();
      if (!targetRef.includes('@')) {
        targetRef = `${targetRef}@`;
      }
      if (targetRef.endsWith('@') && !Object.prototype.hasOwnProperty.call(extraAttributes, 'recordRef')) {
        attributes.recordRef = record.id;
      }
    }

    if (batchContext && batchContext.cancelled) {
      return false;
    }

    const targetRecord = Records.getRecordToEdit(targetRef);
    Object.keys(attributes).forEach(key => {
      targetRecord.att(key, attributes[key]);
    });

    await targetRecord.save();
    return true;
  }

  getDefaultActionModel() {
    return {
      name: Labels.ACTION_NAME,
      icon: 'icon-check'
    };
  }
}
