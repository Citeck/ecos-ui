import Records, { recordsQueryFetch } from '@citeck/records-core';
import { replaceAttributeValues } from '@citeck/records-core/utils/recordUtils';

import EsignApi from '@/api/esign';
import DialogManager, { CUSTOM_DIALOG_ID, INFO_DIALOG_ID } from '@/components/common/dialogs/Manager/DialogManager';
import { registerAllActions } from '@/components/core/Records/actions/actions';
import actionsRegistry from '@/components/core/Records/actions/actionsRegistry';
import { ActionTypes } from '@/components/core/Records/actions/constants';
import ActionsExecutor from '@/components/core/Records/actions/handler/ActionsExecutor';
import GroupEsignAction from '@/components/core/Records/actions/handler/executor/GroupEsignAction';
import { DetailActionResult } from '@/components/core/Records/actions/util/actionUtils';
import { ResultTypes } from '@/components/core/Records/actions/util/constants';
import enI18n from '@/i18n/en.json';
import ruI18n from '@/i18n/ru.json';
import createDevStubApi from '@/services/asyncCadesPlugin/devStub';
import ConfigService from '@/services/config/ConfigService';
import EsignService from '@/services/esign';

jest.mock('@citeck/records-core', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    getRecordToEdit: jest.fn(),
    query: jest.fn()
  },
  recordsQueryFetch: jest.fn()
}));

jest.mock('@citeck/records-core/utils/recordUtils', () => ({
  replaceAttributeValues: jest.fn(async value => value)
}));

jest.mock('@/services/esign', () => ({
  __esModule: true,
  default: {
    selectCertificate: jest.fn()
  }
}));

jest.mock('@/api/esign', () => ({
  __esModule: true,
  default: {
    cadespluginApi: null,
    getCadespluginApi: jest.fn(),
    getCertificates: jest.fn(),
    getDocumentData: jest.fn(),
    getSignedDocument: jest.fn(),
    verifySigned: jest.fn(),
    sendSignedDocument: jest.fn()
  }
}));

jest.mock('@/services/config/ConfigService', () => ({
  __esModule: true,
  default: {
    getValue: jest.fn()
  },
  ALFRESCO_ENABLED: 'app/alfresco$alfresco-enabled'
}));

jest.mock('@/helpers/util', () => {
  const actual = jest.requireActual('@/helpers/util');
  return {
    ...actual,
    t: (key, params) => {
      if (!params) {
        return key;
      }
      return Object.keys(params).reduce((acc, k) => acc.replace(`{{${k}}}`, String(params[k])), key);
    }
  };
});

jest.mock('@/components/common/dialogs/Manager/DialogManager', () => ({
  __esModule: true,
  CUSTOM_DIALOG_ID: 'ecos-custom-dialog',
  INFO_DIALOG_ID: 'ecos-info-dialog',
  default: {
    getDialogById: jest.fn(),
    showCustomDialog: jest.fn(),
    showInfoDialog: jest.fn(),
    confirmDialog: jest.fn()
  }
}));

const MOCK_CERT = {
  id: 'SERIAL-001',
  serialNumber: 'SERIAL-001',
  thumbprint: 'THUMB-001',
  subject: 'Ivanov Ivan',
  issuer: 'Test CA',
  validFrom: '2025-01-01T00:00:00.000Z',
  validTo: '2027-01-01T00:00:00.000Z',
  friendlySubjectInfo: [
    { code: 'CN', text: 'Ivanov Ivan' },
    { code: 'SN', text: 'Ivanov' },
    { code: 'G', text: 'Ivan' }
  ]
};

function makeRawPluginCert({ thumbprint, serialNumber, cn, from = '2025-01-01T00:00:00.000Z', to = '2027-01-01T00:00:00.000Z' }) {
  return {
    thumbprint,
    serialNumber,
    validPeriod: { from: new Date(from), to: new Date(to) },
    privateKey: { ProviderName: 'Crypto-Pro GOST' },
    friendlySubjectInfo: () => [{ code: 'CN', text: cn }],
    friendlyIssuerInfo: () => [{ code: 'CN', text: 'Test CA' }]
  };
}

function makeRecord(id, { disp, attrs = {} } = {}) {
  return {
    id,
    load: jest.fn(async att => {
      if (att === '.disp') {
        return disp || id;
      }
      if (Object.prototype.hasOwnProperty.call(attrs, att)) {
        const val = attrs[att];
        if (val instanceof Error) {
          throw val;
        }
        return val;
      }
      return null;
    }),
    update: jest.fn()
  };
}

function makeEditableRecord(id, saveImpl) {
  const attributes = {};
  return {
    id,
    attributes,
    att: jest.fn((key, value) => {
      attributes[key] = value;
    }),
    save: jest.fn(saveImpl || (async () => ({ id })))
  };
}

describe('GroupEsignAction', () => {
  let infoDialogs;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    window.Citeck = { constants: { USERNAME: 'ivanov' } };
    EsignApi.cadespluginApi = null;
    EsignApi.getCadespluginApi.mockResolvedValue({ mode: null });
    EsignApi.getCertificates.mockResolvedValue([]);
    EsignApi.sendSignedDocument.mockResolvedValue({ success: true });
    ConfigService.getValue.mockResolvedValue(false);
    replaceAttributeValues.mockImplementation(async value => value);

    infoDialogs = [];

    DialogManager.getDialogById.mockReturnValue(null);
    DialogManager.showInfoDialog.mockImplementation(props => {
      const dialog = { props, hide: jest.fn(), setVisible: jest.fn() };
      infoDialogs.push(dialog);
      return dialog;
    });
    DialogManager.showCustomDialog.mockImplementation(props => {
      if (props && props.onHide) {
        props.onHide();
      }
      return { hide: jest.fn(), setVisible: jest.fn() };
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('registers group-esign in actionsRegistry and ActionTypes without isBatchExecutionHandledByExecutor or legacy group-sign-tasks', () => {
    registerAllActions();

    expect(GroupEsignAction.ACTION_ID).toBe('group-esign');
    expect(ActionTypes.GROUP_ESIGN).toBe('group-esign');
    expect(ActionTypes.GROUP_SIGN_TASKS).toBeUndefined();
    expect(actionsRegistry.getHandler('group-esign')).toBeInstanceOf(GroupEsignAction);
    expect(actionsRegistry.getHandler('group-sign-tasks')).toBeUndefined();
    expect(ActionsExecutor.prototype.isBatchExecutionHandledByExecutor).toBeUndefined();
    expect(GroupEsignAction.prototype.isBatchExecutionHandledByExecutor).toBeUndefined();
  });

  it('rejects invalid config before certificate selection, queries, or mutations and cancels batchContext', async () => {
    const rec = makeRecord('emodel/doc@1');
    const executor = new GroupEsignAction();
    const ctx1 = {
      batchContext: {
        cancelled: false,
        cancel() {
          this.cancelled = true;
        }
      }
    };

    expect(await executor.execForRecords([rec], { config: { contentToSign: { type: 'unknown-source' } } }, ctx1)).toBe(false);
    expect(ctx1.batchContext.cancelled).toBe(true);
    expect(await executor.execForRecords([rec], { config: { contentToSign: { type: 'recs-query' } } })).toBe(false);
    expect(await executor.execForRecords([rec], { config: { signOutput: { type: 'unknown-output' } } })).toBe(false);
    expect(await executor.execForRecords([rec], { config: { contentToSign: { type: 'simple', format: 'xml' } } })).toBe(false);

    expect(infoDialogs).toHaveLength(4);
    expect(infoDialogs[0].props.text).toBe('record-action.group-esign.error.unsupported-content-type');
    expect(infoDialogs[1].props.text).toBe('record-action.group-esign.error.missing-query-source-id');
    expect(infoDialogs[2].props.text).toBe('record-action.group-esign.error.unsupported-output-type');
    expect(infoDialogs[3].props.text).toBe('record-action.group-esign.error.invalid-config');
    expect(Records.query).not.toHaveBeenCalled();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
  });

  it('returns false immediately when batchContext is already cancelled', async () => {
    const rec = makeRecord('emodel/doc@1');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], { config: {} }, { batchContext: { cancelled: true, cancel: jest.fn() } });

    expect(result).toBe(false);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
  });

  it('signs selected records with default simple contentToSign and default esign-api signOutput, hiding CUSTOM and INFO dialogs before selectCertificate', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Contract 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Contract 2' });
    const previewHide = jest.fn();
    const infoHide = jest.fn();

    DialogManager.getDialogById.mockImplementation(id => {
      if (id === CUSTOM_DIALOG_ID) {
        return { hide: previewHide };
      }
      if (id === INFO_DIALOG_ID) {
        return { hide: infoHide };
      }
      return null;
    });
    EsignService.selectCertificate.mockImplementation(async () => {
      expect(previewHide).toHaveBeenCalledTimes(1);
      expect(infoHide).toHaveBeenCalledTimes(1);
      return MOCK_CERT;
    });
    EsignApi.getDocumentData.mockImplementation(async docRef => ({
      records: [{ data: `BASE64_${docRef}` }]
    }));
    EsignApi.getSignedDocument.mockImplementation(async (_thumb, base64) => `SIG(${base64})`);
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2], { config: {} });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Contract 1', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@2', disp: 'Contract 2', status: 'OK', message: '' }
        ]
      }
    });
    expect(previewHide).toHaveBeenCalledTimes(1);
    expect(infoHide).toHaveBeenCalledTimes(1);
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(EsignApi.getDocumentData).toHaveBeenCalledWith('emodel/doc@1', '');
    expect(EsignApi.getDocumentData).toHaveBeenCalledWith('emodel/doc@2', '');
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', 'BASE64_emodel/doc@1');
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', 'BASE64_emodel/doc@2');
    expect(EsignApi.sendSignedDocument).toHaveBeenNthCalledWith(
      1,
      {
        documentRef: 'emodel/doc@1',
        nodeRef: 'emodel/doc@1',
        sign: 'SIG(BASE64_emodel/doc@1)',
        signer: 'ivanov'
      },
      false,
      { throwOnError: true }
    );
    expect(EsignApi.sendSignedDocument).toHaveBeenNthCalledWith(
      2,
      {
        documentRef: 'emodel/doc@2',
        nodeRef: 'emodel/doc@2',
        sign: 'SIG(BASE64_emodel/doc@2)',
        signer: 'ivanov'
      },
      false,
      { throwOnError: true }
    );
    expect(rec1.update).toHaveBeenCalledTimes(1);
    expect(rec2.update).toHaveBeenCalledTimes(1);
  });

  it('aborts cleanly on certificate selection cancel, cancels batchContext, and performs zero signings or mutations', async () => {
    const rec = makeRecord('emodel/doc@1');
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    EsignService.selectCertificate.mockResolvedValue(null);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], { config: {} }, { batchContext });

    expect(result).toBe(false);
    expect(batchContext.cancelled).toBe(true);
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(EsignApi.getDocumentData).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
    expect(rec.update).not.toHaveBeenCalled();
  });

  it('handles simple contentToSign with explicit contentAtt on Alfresco refs bypassing acm/digestAndAttr', async () => {
    const alfrescoRef = 'alfresco/@workspace://SpacesStore/node-123';
    const rec = makeRecord(alfrescoRef, {
      disp: 'Alfresco Doc',
      attrs: { 'customFile?json': { base64: 'Q1VTVE9NX0NPTlRFTlQ=' } }
    });
    const editable = makeEditableRecord(alfrescoRef);

    Records.get.mockImplementation(ref => (ref === alfrescoRef ? rec : makeRecord(ref)));
    Records.getRecordToEdit.mockReturnValue(editable);
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getSignedDocument.mockResolvedValue('SIG_CUSTOM');
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], {
      config: {
        contentToSign: { type: 'simple', contentAtt: 'customFile' },
        signOutput: { type: 'mutation' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: alfrescoRef, disp: 'Alfresco Doc', status: 'OK', message: '' }]
      }
    });
    expect(EsignApi.getDocumentData).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', 'Q1VTVE9NX0NPTlRFTlQ=');
    expect(editable.attributes.signatureBase64).toBe('SIG_CUSTOM');
    expect(editable.attributes.signatures).toEqual([{ docRef: alfrescoRef, signatureBase64: 'SIG_CUSTOM' }]);
  });

  it('refuses ambiguous slash-prefixed bare strings in auto mode and honors explicit format base64/url and cross-origin rejection', async () => {
    const recAmbiguous = makeRecord('emodel/doc@amb', {
      disp: 'Ambiguous',
      attrs: { 'rawAtt?json': '/9j/4AAQ' }
    });
    const recBase64 = makeRecord('emodel/doc@b64', {
      disp: 'Explicit Base64',
      attrs: { 'rawAtt?json': '/9j/4AAQ' }
    });
    const recUrl = makeRecord('emodel/doc@url', {
      disp: 'Explicit URL',
      attrs: { 'rawAtt?json': '/custom-endpoint/file' }
    });
    const recUnsafe = makeRecord('emodel/doc@unsafe', {
      disp: 'Unsafe URL',
      attrs: { 'rawAtt?json': 'https://evil.example/payload.pdf' }
    });

    const recordMap = {
      'emodel/doc@amb': recAmbiguous,
      'emodel/doc@b64': recBase64,
      'emodel/doc@url': recUrl,
      'emodel/doc@unsafe': recUnsafe
    };
    Records.get.mockImplementation(ref => recordMap[ref] || makeRecord(ref));
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [] });
    EsignApi.getSignedDocument.mockImplementation(async (_thumb, base64) => `SIG(${base64})`);
    EsignApi.verifySigned.mockResolvedValue(true);
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => Uint8Array.from([65, 66, 67]).buffer
    });

    const executor = new GroupEsignAction();

    // Ambiguous + unsafe in auto mode
    const autoResult = await executor.execForRecords([recAmbiguous, recUnsafe], {
      config: { contentToSign: { type: 'simple', contentAtt: 'rawAtt', format: 'auto' } }
    });
    expect(autoResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/doc@amb',
            disp: 'Ambiguous',
            status: 'ERROR',
            message: 'record-action.group-esign.error.ambiguous-content'
          },
          {
            recordRef: 'emodel/doc@unsafe',
            disp: 'Unsafe URL',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsafe-content-url'
          }
        ]
      }
    });
    expect(global.fetch).not.toHaveBeenCalled();

    // Explicit base64 accepts /9j/4AAQ without fetch
    const b64Result = await executor.execForRecords([recBase64], {
      config: { contentToSign: { type: 'simple', contentAtt: 'rawAtt', format: 'base64' } }
    });
    expect(b64Result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@b64', disp: 'Explicit Base64', status: 'OK', message: '' }]
      }
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', '/9j/4AAQ');

    // Explicit url fetches same-origin endpoint
    const urlResult = await executor.execForRecords([recUrl], {
      config: { contentToSign: { type: 'simple', contentAtt: 'rawAtt', format: 'url' } }
    });
    expect(urlResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@url', disp: 'Explicit URL', status: 'OK', message: '' }]
      }
    });
    expect(global.fetch).toHaveBeenCalledWith('/custom-endpoint/file', {
      method: 'GET',
      credentials: 'include',
      mode: 'same-origin'
    });
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', window.btoa('ABC'));
  });

  it('uses simple thumbprintAtt via recordsQueryFetch without opening selectCertificate and caches resolved certificates', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });
    const editable1 = makeEditableRecord('emodel/doc@1');
    const editable2 = makeEditableRecord('emodel/doc@2');

    Records.getRecordToEdit.mockImplementation(ref => (ref === 'emodel/doc@1' ? editable1 : editable2));
    recordsQueryFetch.mockImplementation(async body => ({
      records: [{ id: body.records[0], attributes: { thumbprint: 'THUMB-AUTO' } }]
    }));
    EsignApi.getCertificates.mockResolvedValue([
      makeRawPluginCert({ thumbprint: 'THUMB-AUTO', serialNumber: 'SER-AUTO', cn: 'Auto Signer' })
    ]);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_AUTO');
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'simple', thumbprintAtt: 'signerThumbprint' },
        signOutput: { type: 'mutation' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@2', disp: 'Doc 2', status: 'OK', message: '' }
        ]
      }
    });
    expect(recordsQueryFetch).toHaveBeenNthCalledWith(1, {
      records: ['emodel/doc@1'],
      attributes: { thumbprint: 'signerThumbprint?str' }
    });
    expect(recordsQueryFetch).toHaveBeenNthCalledWith(2, {
      records: ['emodel/doc@2'],
      attributes: { thumbprint: 'signerThumbprint?str' }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).toHaveBeenCalledTimes(1);
    expect(EsignApi.getCertificates).toHaveBeenCalledTimes(1);
    expect(EsignApi.getCertificates).toHaveBeenCalledWith('THUMB-AUTO');
    expect(editable1.attributes.certOwner).toBe('Auto Signer');
    expect(editable1.attributes.certSerial).toBe('SER-AUTO');
    expect(editable2.attributes.certOwner).toBe('Auto Signer');
  });

  it('skips selectCertificate, does NOT cancel batchContext, and returns RESULTS (or false for noResultModal) when all records fail before signing', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    recordsQueryFetch.mockRejectedValueOnce(new Error('HTTP 503')).mockResolvedValueOnce({ records: [] });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1, rec2],
      { config: { contentToSign: { type: 'simple', thumbprintAtt: 'thumb' } } },
      { batchContext }
    );

    expect(batchContext.cancelled).toBe(false);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'ERROR', message: 'HTTP 503' },
          {
            recordRef: 'emodel/doc@2',
            disp: 'Doc 2',
            status: 'ERROR',
            message: 'record-action.group-esign.error.thumbprint-load-failed'
          }
        ]
      }
    });

    recordsQueryFetch.mockRejectedValueOnce(new Error('HTTP 503'));
    const silentResult = await executor.execForRecords(
      [rec1],
      { config: { noResultModal: true, contentToSign: { type: 'simple', thumbprintAtt: 'thumb' } } },
      { batchContext }
    );
    expect(silentResult).toBe(false);
    expect(batchContext.cancelled).toBe(false);
  });

  it('supports recs-query with 1-to-N docs, per-record thumbprints, mixed errors, and mutation output', async () => {
    const rec1 = makeRecord('emodel/task@1', { disp: 'Task 1' });
    const rec2 = makeRecord('emodel/task@2', { disp: 'Task 2' });
    const rec3 = makeRecord('emodel/task@3', { disp: 'Task 3' });
    const rec4 = makeRecord('emodel/task@4', { disp: 'Task 4' });

    const editables = {};
    Records.getRecordToEdit.mockImplementation(ref => {
      const ed = makeEditableRecord(ref);
      editables[ref] = editables[ref] || [];
      editables[ref].push(ed);
      return ed;
    });

    Records.query.mockResolvedValue({
      records: [
        {
          recordRef: 'emodel/task@1',
          docs: ['emodel/file@1a', { recordRef: 'emodel/file@1b', contentAtt: 'pdfAtt', format: 'base64' }],
          thumbprint: 'THUMB-A'
        },
        {
          documentRef: 'emodel/task@2',
          docs: [{ docRef: 'emodel/file@2a' }],
          thumbprint: 'THUMB-MISSING'
        },
        {
          id: 'emodel/task@3',
          docs: ['emodel/file@3a'],
          errorMessage: 'Document already signed'
        }
        // emodel/task@4 intentionally omitted from response -> no-docs-to-sign
      ]
    });

    EsignApi.getCertificates.mockImplementation(async thumb => {
      if (thumb === 'THUMB-A') {
        return [makeRawPluginCert({ thumbprint: 'THUMB-A', serialNumber: 'SER-A', cn: 'Signer A' })];
      }
      throw new Error('Not found');
    });

    EsignApi.getDocumentData.mockImplementation(async (docRef, contentAtt) => ({
      records: [{ data: `B64_${docRef}_${contentAtt}` }]
    }));
    EsignApi.getSignedDocument.mockImplementation(async (thumb, base64) => `SIG(${thumb}:${base64})`);
    EsignApi.verifySigned.mockResolvedValue(true);

    replaceAttributeValues.mockImplementation(async (template, record) => {
      if (template.outcome_sign !== undefined) {
        return { outcome_sign: true, note: `signed:${record.id}`, certOwner: 'SPOOFED', signatureBase64: 'SPOOFED' };
      }
      return template;
    });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2, rec3, rec4], {
      config: {
        signType: 'QUALIFIED',
        contentToSign: {
          type: 'recs-query',
          sourceId: 'my-app/sign-content',
          language: 'custom',
          query: { mode: 'strict', recordRefs: ['ignored-spoof'] }
        },
        signOutput: {
          type: 'mutation',
          recordRef: 'my-app/sign-and-complete',
          attributes: { outcome_sign: true, note: 'signed:${id}' }
        }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/task@1', disp: 'Task 1', status: 'OK', message: '' },
          { recordRef: 'emodel/task@2', disp: 'Task 2', status: 'ERROR', message: 'record-action.group-esign.error.cert-not-found' },
          { recordRef: 'emodel/task@3', disp: 'Task 3', status: 'ERROR', message: 'Document already signed' },
          { recordRef: 'emodel/task@4', disp: 'Task 4', status: 'ERROR', message: 'record-action.group-esign.error.no-docs-to-sign' }
        ]
      }
    });
    expect(Records.query).toHaveBeenCalledTimes(1);
    expect(Records.query).toHaveBeenCalledWith(
      {
        sourceId: 'my-app/sign-content',
        language: 'custom',
        query: {
          mode: 'strict',
          recordRefs: ['emodel/task@1', 'emodel/task@2', 'emodel/task@3', 'emodel/task@4']
        },
        page: { skipCount: 0, maxItems: 50 }
      },
      {
        recordRef: 'recordRef?id',
        documentRef: 'documentRef?id',
        docs: 'docs[]?json',
        thumbprint: 'thumbprint?str',
        errorMessage: 'errorMessage?str'
      }
    );

    // All valid entries had explicit thumbprint -> no modal, getCadespluginApi called
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).toHaveBeenCalledTimes(1);

    // 1-to-N mutation for rec1
    expect(editables['my-app/sign-and-complete@']).toHaveLength(1);
    const savedAttrs = editables['my-app/sign-and-complete@'][0].attributes;
    expect(savedAttrs.recordRef).toBe('emodel/task@1');
    expect(savedAttrs.outcome_sign).toBe(true);
    expect(savedAttrs.note).toBe('signed:emodel/task@1');
    expect(savedAttrs.signatures).toEqual([
      { docRef: 'emodel/file@1a', signatureBase64: 'SIG(THUMB-A:B64_emodel/file@1a_)' },
      { docRef: 'emodel/file@1b', signatureBase64: 'SIG(THUMB-A:B64_emodel/file@1b_pdfAtt)' }
    ]);
    // Must omit signatureBase64 when signatures.length > 1 (even if extraAttributes tried to set it)
    expect(savedAttrs.signatureBase64).toBeUndefined();
    // Metadata overwrites extraAttributes
    expect(savedAttrs.certOwner).toBe('Signer A');
    expect(savedAttrs.certSerial).toBe('SER-A');
    expect(savedAttrs.signType).toBe('QUALIFIED');
    expect(savedAttrs.signedAt).toBeTruthy();
  });

  it('handles mixed recs-query batch where some records have thumbprint and others need manual selectCertificate', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });

    Records.query.mockResolvedValue({
      records: [
        { recordRef: 'emodel/doc@1', docs: ['emodel/doc@1'], thumbprint: 'THUMB-EXPLICIT' },
        { recordRef: 'emodel/doc@2', docs: ['emodel/doc@2'] }
      ]
    });

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getCertificates.mockResolvedValue([
      makeRawPluginCert({ thumbprint: 'THUMB-EXPLICIT', serialNumber: 'SER-EXP', cn: 'Explicit Signer' })
    ]);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockImplementation(async thumb => `SIG_${thumb}`);
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@2', disp: 'Doc 2', status: 'OK', message: '' }
        ]
      }
    });
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(EsignApi.getSignedDocument).toHaveBeenNthCalledWith(1, 'THUMB-EXPLICIT', 'RE9D');
    expect(EsignApi.getSignedDocument).toHaveBeenNthCalledWith(2, 'THUMB-001', 'RE9D');
  });

  it('skips selectCertificate without cancelling batchContext when all recs-query records are rejected or have empty docs', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };

    Records.query.mockResolvedValue({
      records: [
        { recordRef: 'emodel/doc@1', docs: [], errorMessage: 'No active signing step' },
        { recordRef: 'emodel/doc@2', docs: [] }
      ]
    });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1, rec2],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' }
        }
      },
      { batchContext }
    );

    expect(batchContext.cancelled).toBe(false);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'ERROR', message: 'No active signing step' },
          { recordRef: 'emodel/doc@2', disp: 'Doc 2', status: 'ERROR', message: 'record-action.group-esign.error.no-docs-to-sign' }
        ]
      }
    });
  });

  it('shows error dialog, cancels batchContext, and returns false with zero signing calls when recs-query or getCadespluginApi fails', async () => {
    const rec1 = makeRecord('emodel/doc@1');
    const ctx1 = {
      batchContext: {
        cancelled: false,
        cancel() {
          this.cancelled = true;
        }
      }
    };
    Records.query.mockRejectedValue(new Error('HTTP 502 Bad Gateway'));

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' }
        }
      },
      ctx1
    );

    expect(result).toBe(false);
    expect(ctx1.batchContext.cancelled).toBe(true);
    expect(infoDialogs).toHaveLength(1);
    expect(infoDialogs[0].props).toEqual({ title: 'error', text: 'HTTP 502 Bad Gateway' });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();

    // getCadespluginApi error also cancels batchContext
    infoDialogs = [];
    const ctx2 = {
      batchContext: {
        cancelled: false,
        cancel() {
          this.cancelled = true;
        }
      }
    };
    recordsQueryFetch.mockResolvedValueOnce({
      records: [{ id: 'emodel/doc@1', attributes: { thumbprint: 'THUMB-1' } }]
    });
    EsignApi.getCadespluginApi.mockRejectedValueOnce(new Error('Plugin unavailable'));

    const apiErrRes = await executor.execForRecords(
      [rec1],
      {
        config: {
          contentToSign: { type: 'simple', thumbprintAtt: 'thumb' }
        }
      },
      ctx2
    );

    expect(apiErrRes).toBe(false);
    expect(ctx2.batchContext.cancelled).toBe(true);
    expect(infoDialogs[0].props).toEqual({ title: 'error', text: 'Plugin unavailable' });
  });

  it('does not call sendSignedDocument for any doc when signing fails on the second doc of a 1-to-N record', async () => {
    const rec = makeRecord('emodel/bundle@1', { disp: 'Bundle 1' });

    Records.query.mockResolvedValue({
      records: [{ recordRef: 'emodel/bundle@1', docs: ['emodel/doc@1', 'emodel/doc@2'] }]
    });
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockImplementation(async docRef => ({ records: [{ data: `DATA_${docRef}` }] }));
    EsignApi.getSignedDocument.mockResolvedValueOnce('SIG_1').mockRejectedValueOnce(new Error('Token PIN cancelled'));
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/bundle-docs' },
        signOutput: { type: 'esign-api', params: { isApprovementSignature: true } }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/bundle@1', disp: 'Bundle 1', status: 'ERROR', message: 'Token PIN cancelled' }]
      }
    });
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
  });

  it('marks record failed when esign-api sendSignedDocument returns success=false or throws', async () => {
    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('alfresco/@workspace://SpacesStore/2', { disp: 'Doc 2' });
    const rec3 = makeRecord('emodel/doc@3', { disp: 'Doc 3' });

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_OK');
    EsignApi.verifySigned.mockResolvedValue(true);
    EsignApi.sendSignedDocument
      .mockResolvedValueOnce({ success: false, errorString: 'Signature rejected by server' })
      .mockRejectedValueOnce(new Error('HTTP 500'))
      .mockResolvedValueOnce({ success: true });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2, rec3], {
      config: { signOutput: { type: 'esign-api', params: { isApprovementSignature: true } } }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'ERROR', message: 'Signature rejected by server' },
          { recordRef: 'alfresco/@workspace://SpacesStore/2', disp: 'Doc 2', status: 'ERROR', message: 'HTTP 500' },
          { recordRef: 'emodel/doc@3', disp: 'Doc 3', status: 'OK', message: '' }
        ]
      }
    });
    expect(EsignApi.sendSignedDocument).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ documentRef: 'emodel/doc@1', isApprovementSignature: true }),
      false,
      { throwOnError: true }
    );
    expect(EsignApi.sendSignedDocument).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ documentRef: 'alfresco/@workspace://SpacesStore/2', isApprovementSignature: true }),
      true,
      { throwOnError: true }
    );
  });

  it('supports mutation signOutput with default record.id, explicit recordRef override, and 1-to-1 signatureBase64', async () => {
    const rec = makeRecord('emodel/doc@10', { disp: 'Doc 10' });
    const editableSelf = makeEditableRecord('emodel/doc@10');
    const editableCustom = makeEditableRecord('my-app/custom-endpoint@');

    Records.getRecordToEdit.mockImplementation(ref => (ref === 'emodel/doc@10' ? editableSelf : editableCustom));
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_10');
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();

    // Default recordRef -> mutates record.id
    expect(await executor.execForRecords([rec], { config: { signOutput: { type: 'mutation' } } })).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@10', disp: 'Doc 10', status: 'OK', message: '' }]
      }
    });
    expect(editableSelf.attributes.signatureBase64).toBe('SIG_10');
    expect(editableSelf.attributes.signatures).toEqual([{ docRef: 'emodel/doc@10', signatureBase64: 'SIG_10' }]);
    expect(editableSelf.attributes.recordRef).toBeUndefined();

    // Explicit sourceId without @ with custom recordRef in attributes preserves override
    expect(
      await executor.execForRecords([rec], {
        config: {
          signOutput: {
            type: 'mutation',
            recordRef: 'my-app/custom-endpoint',
            attributes: { recordRef: 'emodel/override@99' }
          }
        }
      })
    ).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@10', disp: 'Doc 10', status: 'OK', message: '' }]
      }
    });
    expect(editableCustom.attributes.recordRef).toBe('emodel/override@99');
    expect(editableCustom.attributes.signatureBase64).toBe('SIG_10');
  });

  it('signs records strictly sequentially and returns boolean when noResultModal=true', async () => {
    const rec1 = makeRecord('emodel/doc@1');
    const rec2 = makeRecord('emodel/doc@2');
    const rec3 = makeRecord('emodel/doc@3');

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });

    let activeCount = 0;
    let maxActive = 0;
    EsignApi.getSignedDocument.mockImplementation(async () => {
      activeCount += 1;
      maxActive = Math.max(maxActive, activeCount);
      await new Promise(resolve => setTimeout(resolve, 10));
      activeCount -= 1;
      return 'SIG_SEQ';
    });
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2, rec3], {
      config: { noResultModal: true }
    });

    expect(result).toBe(true);
    expect(maxActive).toBe(1);
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', 'RE9D');
    expect(EsignApi.verifySigned).toHaveBeenCalledWith('SIG_SEQ', 'RE9D');
  });

  it('works end-to-end with esign-dev-mode stub producing marked stub signature and STUB signType', async () => {
    const devStubApi = createDevStubApi({ mode: 'stub' });
    const [stubCert] = await devStubApi.getValidCertificates();

    EsignApi.cadespluginApi = devStubApi;
    EsignApi.getCadespluginApi.mockResolvedValue(devStubApi);
    EsignApi.getCertificates.mockImplementation(thumb => devStubApi.getCert(thumb).then(c => [c]));
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'U1RVQl9ET0M=' }] });
    EsignApi.getSignedDocument.mockImplementation((thumb, b64) => devStubApi.signBase64(thumb, b64));
    EsignApi.verifySigned.mockImplementation((sig, b64) => devStubApi.verifyBase64(sig, b64));

    const rec = makeRecord('emodel/doc@stub', {
      disp: 'Stub Doc'
    });
    recordsQueryFetch.mockResolvedValue({
      records: [{ id: 'emodel/doc@stub', attributes: { thumbprint: stubCert.thumbprint } }]
    });
    const editable = makeEditableRecord('emodel/doc@stub');
    Records.getRecordToEdit.mockReturnValue(editable);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], {
      config: {
        contentToSign: { type: 'simple', thumbprintAtt: 'certThumb' },
        signOutput: { type: 'mutation' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@stub', disp: 'Stub Doc', status: 'OK', message: '' }]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(editable.attributes.signType).toBe('STUB');
    expect(editable.attributes.certSerial).toBe('DEV-0001');
    const decodedSignature = decodeURIComponent(escape(window.atob(editable.attributes.signatureBase64)));
    expect(decodedSignature).toContain('ECOS-DEV-SIGNATURE');
    expect(decodedSignature).toContain(stubCert.thumbprint);
  });

  it('integrates with RecordActionsApi.executeAction for execForQueryConfig.execAsForRecords across pages with equal _created, clean cancel, and HTTP 503 error', async () => {
    registerAllActions();

    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });
    const rec3 = makeRecord('emodel/doc@3', { disp: 'Doc 3' });
    const resolveRec = r => {
      const id = typeof r === 'string' ? r : r && r.id;
      const map = { 'emodel/doc@1': rec1, 'emodel/doc@2': rec2, 'emodel/doc@3': rec3 };
      return map[id] || makeRecord(id);
    };
    Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));

    const predicateQuery = {
      sourceId: 'emodel/doc',
      language: 'predicate',
      query: { t: 'and', val: [{ t: 'eq', att: 'status', val: 'signing' }] }
    };

    const action = {
      id: 'group-esign-query',
      type: 'group-esign',
      execForRecordsBatchSize: 2,
      execForQueryConfig: { execAsForRecords: true },
      config: {}
    };

    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    try {
      // 1. Page 1 HTTP 503 -> hides start infoDialog, shows error, no selectCertificate, returns false
      Records.query.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));
      const failedResult = await api.executeAction({
        records: predicateQuery,
        action: { ...action, config: { ...action.config } }
      });

      expect(failedResult).toBe(false);
      expect(EsignService.selectCertificate).not.toHaveBeenCalled();
      expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
      expect(infoDialogs[0].hide).toHaveBeenCalledTimes(1);
      expect(infoDialogs.some(d => d.props.title === 'error' && d.props.text === 'HTTP 503 Service Unavailable')).toBe(true);
      expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
      expect(showResultSpy).not.toHaveBeenCalled();

      // 2. Certificate cancel on page 1 -> stops iterator (page 2 never queried), returns false, zero mutations, no success/DetailActionResult
      jest.clearAllMocks();
      infoDialogs = [];
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      EsignService.selectCertificate.mockResolvedValue(null);
      Records.query.mockResolvedValueOnce({
        records: [
          { id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' },
          { id: 'emodel/doc@2', _created: '2026-01-01T00:00:00Z' }
        ],
        totalCount: 3
      });

      const cancelResult = await api.executeAction({
        records: predicateQuery,
        action: { ...action, config: { ...action.config } }
      });

      expect(cancelResult).toBe(false);
      expect(Records.query).toHaveBeenCalledTimes(1);
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
      expect(rec1.update).not.toHaveBeenCalled();
      expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
      expect(showResultSpy).not.toHaveBeenCalled();

      // 3. Full success across 2 pages with equal _created -> selectCertificate invoked ONCE, single aggregated DetailActionResult.showResult
      jest.clearAllMocks();
      infoDialogs = [];
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
      EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
      EsignApi.getSignedDocument.mockResolvedValue('SIG_Q');
      EsignApi.verifySigned.mockResolvedValue(true);
      EsignApi.sendSignedDocument.mockResolvedValue({ success: true });
      Records.query
        .mockResolvedValueOnce({
          records: [
            { id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' },
            { id: 'emodel/doc@2', _created: '2026-01-01T00:00:00Z' }
          ],
          totalCount: 3
        })
        .mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@3', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 3
        });

      const okResult = await api.executeAction({
        records: predicateQuery,
        action: { ...action, config: { ...action.config } }
      });

      expect(okResult).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' },
            { recordRef: 'emodel/doc@2', disp: 'Doc 2', status: 'OK', message: '' },
            { recordRef: 'emodel/doc@3', disp: 'Doc 3', status: 'OK', message: '' }
          ]
        }
      });
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(3);
      expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(okResult, expect.any(Object));
    } finally {
      showResultSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    }
  });

  it('delegates execForRecord and shares a single selectCertificate across sequential and parallel byBatch execForRecords calls', async () => {
    registerAllActions();

    const rec1 = makeRecord('emodel/doc@1', { disp: 'Doc 1' });
    const rec2 = makeRecord('emodel/doc@2', { disp: 'Doc 2' });
    const rec3 = makeRecord('emodel/doc@3', { disp: 'Doc 3' });
    const resolveRec = r => {
      const id = typeof r === 'string' ? r : r && r.id;
      const map = { 'emodel/doc@1': rec1, 'emodel/doc@2': rec2, 'emodel/doc@3': rec3 };
      return map[id] || makeRecord(id);
    };
    Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'data:application/pdf;base64,RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_SINGLE');
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    expect(await executor.execForRecord(rec1, { config: {} })).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' }]
      }
    });
    expect(EsignApi.getSignedDocument).toHaveBeenCalledWith('THUMB-001', 'RE9D');

    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const { default: actionsApi } = await import('@/components/core/Records/actions/recordActionsApi');
    const getActionsSpy = jest.spyOn(actionsApi, 'getActionsForRecords').mockResolvedValue({
      actions: [
        {
          id: 'group-esign-act',
          type: 'group-esign',
          features: { execForRecords: true }
        }
      ],
      records: [1, 1, 1]
    });

    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    try {
      // 1. Sequential byBatch (batchSize=1) -> 1 selectCertificate, aggregated results
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
      EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
      EsignApi.getSignedDocument.mockResolvedValue('SIG_BATCH');
      EsignApi.verifySigned.mockResolvedValue(true);
      EsignApi.sendSignedDocument.mockResolvedValue({ success: true });

      const seqRes = await api.executeAction({
        records: ['emodel/doc@1', 'emodel/doc@2'],
        action: {
          id: 'group-esign-act',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          config: {}
        }
      });

      expect(seqRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            { recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' },
            { recordRef: 'emodel/doc@2', disp: 'Doc 2', status: 'OK', message: '' }
          ]
        }
      });
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(2);
      expect(showResultSpy).toHaveBeenCalledTimes(1);

      // 2. Parallel byBatch (batchSize=1, parallelBatchesCount=2) -> synchronous certificatePromise calls selectCertificate ONCE
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      let resolveCertPicker;
      EsignService.selectCertificate.mockImplementation(
        () =>
          new Promise(resolve => {
            resolveCertPicker = resolve;
          })
      );
      EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
      EsignApi.getSignedDocument.mockResolvedValue('SIG_PAR');
      EsignApi.verifySigned.mockResolvedValue(true);
      EsignApi.sendSignedDocument.mockResolvedValue({ success: true });

      const parPromise = api.executeAction({
        records: ['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3'],
        action: {
          id: 'group-esign-act',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {}
        }
      });

      await new Promise(resolve => setTimeout(resolve, 20));
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      resolveCertPicker(MOCK_CERT);

      const parRes = await parPromise;
      expect(parRes.type).toBe(ResultTypes.RESULTS);
      expect(parRes.data.results).toHaveLength(3);
      expect(parRes.data.results.map(r => r.recordRef).sort()).toEqual(['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3']);
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(3);
      expect(showResultSpy).toHaveBeenCalledTimes(1);

      // 3. Parallel byBatch cancel -> returns false, zero signings, zero _updateRecords, zero showResult
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      EsignService.selectCertificate.mockImplementation(
        () =>
          new Promise(resolve => {
            setTimeout(() => resolve(null), 10);
          })
      );

      const parCancelRes = await api.executeAction({
        records: ['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3'],
        action: {
          id: 'group-esign-act',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {}
        }
      });

      expect(parCancelRes).toBe(false);
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
      expect(rec1.update).not.toHaveBeenCalled();
      expect(rec2.update).not.toHaveBeenCalled();
      expect(rec3.update).not.toHaveBeenCalled();
      expect(showResultSpy).not.toHaveBeenCalled();
    } finally {
      showResultSpy.mockRestore();
      getActionsSpy.mockRestore();
    }
  });

  it('marks record failed when Alfresco esign-api returns data=false', async () => {
    const rec = makeRecord('workspace://SpacesStore/doc-1', { disp: 'Alf Doc' });
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ data: [{ base64: 'QUxGX0RBVEE=' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_ALF');
    EsignApi.verifySigned.mockResolvedValue(true);
    EsignApi.sendSignedDocument.mockResolvedValue({ data: false });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec], { config: {} });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'workspace://SpacesStore/doc-1',
            disp: 'Alf Doc',
            status: 'ERROR',
            message: 'record-action.group-esign.error.sign-failed'
          }
        ]
      }
    });
    expect(EsignApi.sendSignedDocument).toHaveBeenCalledWith(expect.any(Object), true, { throwOnError: true });
  });

  it('R8: rejects entire record when recs-query docs contains an invalid entry for both mutation and esign-api outputs', async () => {
    const rec = makeRecord('emodel/bundle@bad', { disp: 'Broken Bundle' });
    Records.query.mockResolvedValue({
      records: [
        {
          recordRef: 'emodel/bundle@bad',
          docs: ['emodel/file@1', { contentAtt: 'pdf' }]
        }
      ]
    });

    const executor = new GroupEsignAction();

    // 1. signOutput: mutation
    const mutResult = await executor.execForRecords([rec], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
      }
    });

    expect(mutResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/bundle@bad',
            disp: 'Broken Bundle',
            status: 'ERROR',
            message: 'record-action.group-esign.error.invalid-docs-to-sign'
          }
        ]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();

    // 2. signOutput: esign-api
    const esignApiResult = await executor.execForRecords([rec], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'esign-api' }
      }
    });

    expect(esignApiResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/bundle@bad',
            disp: 'Broken Bundle',
            status: 'ERROR',
            message: 'record-action.group-esign.error.invalid-docs-to-sign'
          }
        ]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
  });

  it('R9: fails record without calling Records.getRecordToEdit or save when signOutput.recordRef resolves to null or empty', async () => {
    const recNull = makeRecord('emodel/doc@null-ref', { disp: 'Null Target' });
    const recEmpty = makeRecord('emodel/doc@empty-ref', { disp: 'Empty Target' });

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_OK');
    EsignApi.verifySigned.mockResolvedValue(true);

    replaceAttributeValues.mockImplementation(async (template, record) => {
      if (template && template.recordRef === '${target?id}') {
        return { recordRef: record.id === 'emodel/doc@null-ref' ? null : '   ' };
      }
      return template;
    });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([recNull, recEmpty], {
      config: {
        signOutput: {
          type: 'mutation',
          recordRef: '${target?id}'
        }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/doc@null-ref',
            disp: 'Null Target',
            status: 'ERROR',
            message: 'record-action.group-esign.error.invalid-output-ref'
          },
          {
            recordRef: 'emodel/doc@empty-ref',
            disp: 'Empty Target',
            status: 'ERROR',
            message: 'record-action.group-esign.error.invalid-output-ref'
          }
        ]
      }
    });
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
  });

  it('R10: paginates recs-query across short intermediate pages when hasMore is true and aborts on stalled/incomplete pagination', async () => {
    const rec1 = makeRecord('emodel/doc@p1', { disp: 'Page Doc 1' });
    const rec2 = makeRecord('emodel/doc@p2', { disp: 'Page Doc 2' });

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockImplementation(async docRef => ({ records: [{ data: `B64_${docRef}` }] }));
    EsignApi.getSignedDocument.mockResolvedValue('SIG_PAGED');
    EsignApi.verifySigned.mockResolvedValue(true);
    EsignApi.sendSignedDocument.mockResolvedValue({ success: true });

    // Page 1 returns 1 item (< maxItems 50) with hasMore: true; Page 2 returns 2nd item with hasMore: false
    Records.query
      .mockResolvedValueOnce({
        records: [{ recordRef: 'emodel/doc@p1', docs: ['emodel/doc@p1'] }],
        hasMore: true
      })
      .mockResolvedValueOnce({
        records: [{ recordRef: 'emodel/doc@p2', docs: ['emodel/doc@p2'] }],
        hasMore: false
      });

    const executor = new GroupEsignAction();
    const okResult = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/capped-source' }
      }
    });

    expect(okResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@p1', disp: 'Page Doc 1', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@p2', disp: 'Page Doc 2', status: 'OK', message: '' }
        ]
      }
    });
    expect(Records.query).toHaveBeenCalledTimes(2);
    expect(Records.query).toHaveBeenNthCalledWith(1, expect.objectContaining({ page: { skipCount: 0, maxItems: 50 } }), expect.any(Object));
    expect(Records.query).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: { skipCount: 1, maxItems: 50 } }), expect.any(Object));
    expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(2);

    // Stalled pagination: hasMore: true with repeated page -> abort before selectCertificate, cancel batchContext, show error dialog, return false
    jest.clearAllMocks();
    infoDialogs = [];
    const stalledCtx = {
      batchContext: {
        cancelled: false,
        cancel() {
          this.cancelled = true;
        }
      }
    };
    Records.query
      .mockResolvedValueOnce({
        records: [{ recordRef: 'emodel/doc@p1', docs: ['emodel/doc@p1'] }],
        hasMore: true
      })
      .mockResolvedValueOnce({
        records: [{ recordRef: 'emodel/doc@p1', docs: ['emodel/doc@p1'] }],
        hasMore: true
      });

    const stalledResult = await executor.execForRecords(
      [rec1, rec2],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/capped-source' }
        }
      },
      stalledCtx
    );

    expect(stalledResult).toBe(false);
    expect(stalledCtx.batchContext.cancelled).toBe(true);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
    expect(infoDialogs).toHaveLength(1);
    expect(infoDialogs[0].props).toEqual({
      title: 'error',
      text: 'record-action.group-esign.error.query-incomplete'
    });

    // Exhausted page limit (50 distinct pages with hasMore: true) -> abort before selectCertificate
    jest.clearAllMocks();
    infoDialogs = [];
    let pageCounter = 0;
    Records.query.mockImplementation(async () => {
      pageCounter += 1;
      return {
        records: [{ recordRef: `emodel/other@${pageCounter}`, docs: [`emodel/other@${pageCounter}`] }],
        hasMore: true
      };
    });

    const limitResult = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/endless-source', page: { maxItems: 1 } }
      }
    });

    expect(limitResult).toBe(false);
    expect(pageCounter).toBe(50);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(infoDialogs[0].props).toEqual({
      title: 'error',
      text: 'record-action.group-esign.error.query-incomplete'
    });
  });

  it('keeps symmetric group-esign i18n keys in ru.json and en.json with zero progress/summary/legacy keys', () => {
    const ruKeys = Object.keys(ruI18n)
      .filter(key => key.startsWith('record-action.group-esign.'))
      .sort();
    const enKeys = Object.keys(enI18n)
      .filter(key => key.startsWith('record-action.group-esign.'))
      .sort();

    expect(ruKeys.length).toBeGreaterThan(0);
    expect(ruKeys).toEqual(enKeys);
    expect(ruKeys.filter(key => key.includes('.progress.') || key.includes('.summary.'))).toEqual([]);

    expect(Object.keys(ruI18n).filter(key => key.startsWith('record-action.group-sign-tasks.'))).toEqual([]);
    expect(Object.keys(enI18n).filter(key => key.startsWith('record-action.group-sign-tasks.'))).toEqual([]);
  });
});
