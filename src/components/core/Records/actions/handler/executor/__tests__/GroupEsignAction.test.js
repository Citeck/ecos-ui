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

jest.mock('@citeck/records-core', () => {
  const actual = jest.requireActual('@citeck/records-core');
  return {
    __esModule: true,
    default: {
      get: jest.fn(),
      getRecordToEdit: jest.fn(),
      query: jest.fn()
    },
    parseAttribute: actual.parseAttribute,
    recordsQueryFetch: jest.fn()
  };
});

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
        errorMessage: 'errorMessage?str',
        signMode: 'signMode?str',
        signType: 'signType?str'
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

  it('executes pure simple-sign batch via mutation without loading CryptoPro modules, initializing plugin, or prompting selectCertificate', async () => {
    const rec1 = makeRecord('emodel/task@s1', { disp: 'Simple Task 1' });
    const rec2 = makeRecord('emodel/task@s2', { disp: 'Simple Task 2' });
    const rec3 = makeRecord('emodel/task@s3', { disp: 'Simple Task 3' });

    const savedRecords = [];
    Records.getRecordToEdit.mockImplementation(ref => {
      const editable = makeEditableRecord(ref);
      savedRecords.push(editable);
      return editable;
    });

    Records.query.mockResolvedValue({
      records: [
        {
          recordRef: 'emodel/task@s1',
          signMode: 'SIMPLE',
          docs: []
        },
        {
          recordRef: 'emodel/task@s2',
          attributes: {
            signMode: '  SIMPLE  ',
            signType: '  SIMPLE_SMS  ',
            docs: null
          }
        },
        {
          recordRef: 'emodel/task@s3',
          signMode: 'SIMPLE'
        }
      ]
    });

    replaceAttributeValues.mockImplementation(async (template, record) => {
      if (template && template.outcome_sign !== undefined) {
        return {
          outcome_sign: true,
          note: `approved:${record.id}`,
          'customComment?str': `typed:${record.id}`,
          signatures: [{ docRef: 'spoof', signatureBase64: 'SPOOF' }],
          'signatures[]?json': [{ value: 'TYPED_SPOOF' }],
          signatureBase64: 'SPOOF_SIG',
          'signatureBase64?str': 'TYPED_SPOOF_SIG',
          certOwner: 'Spoofed Owner',
          'certOwner?str': 'TYPED_OWNER',
          certSerial: 'SPOOF-SERIAL',
          'certSerial?str': 'TYPED-SERIAL',
          validFrom: '2020-01-01T00:00:00.000Z',
          'validFrom?str': '2020-01-01T00:00:00.000Z',
          validTo: '2030-01-01T00:00:00.000Z',
          'validTo?str': '2030-01-01T00:00:00.000Z',
          signType: 'SPOOF_TYPE',
          'signType?str': 'OTHER',
          signedAt: '1999-01-01T00:00:00.000Z',
          'signedAt?str': 'OLD'
        };
      }
      return template;
    });

    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1, rec2, rec3],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: {
            type: 'mutation',
            recordRef: 'my-app/sign-complete',
            attributes: { outcome_sign: true, note: 'approved:${id}' }
          }
        }
      },
      { batchContext }
    );

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/task@s1', disp: 'Simple Task 1', status: 'OK', message: '' },
          { recordRef: 'emodel/task@s2', disp: 'Simple Task 2', status: 'OK', message: '' },
          { recordRef: 'emodel/task@s3', disp: 'Simple Task 3', status: 'OK', message: '' }
        ]
      }
    });

    // Zero CryptoPro module loads, plugin init, cert selection, or document signing calls
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(batchContext.certificatePromise).toBeUndefined();
    expect(batchContext.cadespluginApiPromise).toBeUndefined();
    expect(batchContext.cancelled).toBe(false);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(EsignApi.getDocumentData).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.verifySigned).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();

    expect(savedRecords).toHaveLength(3);
    expect(savedRecords.map(r => r.id)).toEqual(['my-app/sign-complete@', 'my-app/sign-complete@', 'my-app/sign-complete@']);

    const omittedKeys = ['signatures', 'signatureBase64', 'certOwner', 'certSerial', 'validFrom', 'validTo'];
    savedRecords.forEach((editable, idx) => {
      const expectedRef = `emodel/task@s${idx + 1}`;
      expect(editable.attributes.recordRef).toBe(expectedRef);
      expect(editable.attributes.outcome_sign).toBe(true);
      expect(editable.attributes.note).toBe(`approved:${expectedRef}`);
      expect(editable.attributes['customComment?str']).toBe(`typed:${expectedRef}`);
      expect(editable.attributes.signedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(editable.attributes.signedAt).not.toBe('1999-01-01T00:00:00.000Z');
      expect(Object.prototype.hasOwnProperty.call(editable.attributes, 'signType?str')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(editable.attributes, 'signedAt?str')).toBe(false);
      omittedKeys.forEach(key => {
        expect(Object.keys(editable.attributes).some(k => k === key || k.startsWith(`${key}?`) || k.startsWith(`${key}[]`))).toBe(false);
        expect(editable.att).not.toHaveBeenCalledWith(key, expect.anything());
      });
      expect(editable.save).toHaveBeenCalledTimes(1);
    });

    expect(savedRecords[0].attributes.signType).toBe('SIMPLE');
    expect(savedRecords[1].attributes.signType).toBe('SIMPLE_SMS');
    expect(savedRecords[2].attributes.signType).toBe('SIMPLE');

    expect(rec1.update).toHaveBeenCalledTimes(1);
    expect(rec2.update).toHaveBeenCalledTimes(1);
    expect(rec3.update).toHaveBeenCalledTimes(1);

    // Config-level signType fallback when item signType is omitted
    const rec4 = makeRecord('emodel/task@s4', { disp: 'Simple Task 4' });
    const editable4 = makeEditableRecord('emodel/task@s4');
    Records.getRecordToEdit.mockReturnValueOnce(editable4);
    Records.query.mockResolvedValueOnce({
      records: [{ recordRef: 'emodel/task@s4', signMode: 'SIMPLE' }]
    });
    replaceAttributeValues.mockImplementation(async value => value);

    const fallbackRes = await executor.execForRecords([rec4], {
      config: {
        signType: 'SIMPLE_CONFIG',
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'mutation' }
      }
    });

    expect(fallbackRes).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [{ recordRef: 'emodel/task@s4', disp: 'Simple Task 4', status: 'OK', message: '' }]
      }
    });
    expect(editable4.attributes.signType).toBe('SIMPLE_CONFIG');
    expect(editable4.attributes.recordRef).toBeUndefined();
  });

  it('executes mixed CryptoPro and simple-sign batch in original order with a single selectCertificate prompt', async () => {
    const rec1 = makeRecord('emodel/task@m1', { disp: 'Simple First' });
    const rec2 = makeRecord('emodel/task@m2', { disp: 'Crypto Second' });
    const rec3 = makeRecord('emodel/task@m3', { disp: 'Simple Third' });
    const rec4 = makeRecord('emodel/task@m4', { disp: 'Crypto Fourth' });

    const callOrder = [];
    const savedByRecordRef = {};
    Records.getRecordToEdit.mockImplementation(ref => {
      const editable = makeEditableRecord(ref, async () => {
        callOrder.push(editable.attributes.recordRef);
        savedByRecordRef[editable.attributes.recordRef] = editable;
        return { id: ref };
      });
      return editable;
    });

    Records.query.mockResolvedValue({
      records: [
        { recordRef: 'emodel/task@m1', signMode: 'SIMPLE' },
        { recordRef: 'emodel/task@m2', docs: ['emodel/file@2'], signType: 'QUALIFIED_ITEM' },
        { recordRef: 'emodel/task@m3', signMode: 'SIMPLE', signType: 'PEP' },
        { recordRef: 'emodel/task@m4', signMode: 'CRYPTO_PRO', docs: ['emodel/file@4'] }
      ]
    });

    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockImplementation(async docRef => ({ records: [{ data: `B64_${docRef}` }] }));
    EsignApi.getSignedDocument.mockImplementation(async (_thumb, b64) => `SIG(${b64})`);
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2, rec3, rec4], {
      config: {
        signType: 'ENHANCED',
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: {
          type: 'mutation',
          recordRef: 'my-app/sign-complete',
          attributes: { outcome_sign: true }
        }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/task@m1', disp: 'Simple First', status: 'OK', message: '' },
          { recordRef: 'emodel/task@m2', disp: 'Crypto Second', status: 'OK', message: '' },
          { recordRef: 'emodel/task@m3', disp: 'Simple Third', status: 'OK', message: '' },
          { recordRef: 'emodel/task@m4', disp: 'Crypto Fourth', status: 'OK', message: '' }
        ]
      }
    });
    expect(callOrder).toEqual(['emodel/task@m1', 'emodel/task@m2', 'emodel/task@m3', 'emodel/task@m4']);
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(EsignApi.getDocumentData).toHaveBeenCalledTimes(2);
    expect(EsignApi.getSignedDocument).toHaveBeenCalledTimes(2);
    expect(EsignApi.verifySigned).toHaveBeenCalledTimes(2);

    // Simple-sign items omit crypto fields
    expect(savedByRecordRef['emodel/task@m1'].attributes.signType).toBe('ENHANCED');
    expect(savedByRecordRef['emodel/task@m1'].attributes.signatures).toBeUndefined();
    expect(savedByRecordRef['emodel/task@m1'].attributes.certOwner).toBeUndefined();
    expect(savedByRecordRef['emodel/task@m3'].attributes.signType).toBe('PEP');
    expect(savedByRecordRef['emodel/task@m3'].attributes.signatureBase64).toBeUndefined();

    // Crypto items include signatures and cert metadata, honoring per-item signType -> config.signType
    expect(savedByRecordRef['emodel/task@m2'].attributes.signType).toBe('QUALIFIED_ITEM');
    expect(savedByRecordRef['emodel/task@m2'].attributes.signatureBase64).toBe('SIG(B64_emodel/file@2)');
    expect(savedByRecordRef['emodel/task@m2'].attributes.certOwner).toBe('Ivanov Ivan');
    expect(savedByRecordRef['emodel/task@m4'].attributes.signType).toBe('ENHANCED');
    expect(savedByRecordRef['emodel/task@m4'].attributes.signatureBase64).toBe('SIG(B64_emodel/file@4)');

    expect(rec1.update).toHaveBeenCalledTimes(1);
    expect(rec2.update).toHaveBeenCalledTimes(1);
    expect(rec3.update).toHaveBeenCalledTimes(1);
    expect(rec4.update).toHaveBeenCalledTimes(1);
  });

  it('skips selectCertificate and initializes getCadespluginApi when mixed batch CryptoPro entries all have explicit thumbprint', async () => {
    const rec1 = makeRecord('emodel/task@t1', { disp: 'Simple Item' });
    const rec2 = makeRecord('emodel/task@t2', { disp: 'Thumbprint Crypto Item' });

    const saved = [];
    Records.getRecordToEdit.mockImplementation(ref => {
      const editable = makeEditableRecord(ref);
      saved.push(editable);
      return editable;
    });

    Records.query.mockResolvedValue({
      records: [
        { recordRef: 'emodel/task@t1', signMode: 'SIMPLE' },
        { recordRef: 'emodel/task@t2', docs: ['emodel/file@t2'], thumbprint: 'THUMB-EXP' }
      ]
    });

    EsignApi.getCertificates.mockResolvedValue([
      makeRawPluginCert({ thumbprint: 'THUMB-EXP', serialNumber: 'SER-EXP', cn: 'Explicit Signer' })
    ]);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9DX1Qy' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_T2');
    EsignApi.verifySigned.mockResolvedValue(true);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/task@t1', disp: 'Simple Item', status: 'OK', message: '' },
          { recordRef: 'emodel/task@t2', disp: 'Thumbprint Crypto Item', status: 'OK', message: '' }
        ]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(2);
    expect(saved[0].attributes.recordRef).toBe('emodel/task@t1');
    expect(saved[0].attributes.signType).toBe('SIMPLE');
    expect(saved[0].attributes.certOwner).toBeUndefined();
    expect(saved[1].attributes.recordRef).toBe('emodel/task@t2');
    expect(saved[1].attributes.certOwner).toBe('Explicit Signer');
    expect(saved[1].attributes.signatureBase64).toBe('SIG_T2');
  });

  it('aborts mixed batch cleanly with zero mutations for both simple-sign and CryptoPro items on certificate cancel', async () => {
    const rec1 = makeRecord('emodel/task@c1', { disp: 'Simple First' });
    const rec2 = makeRecord('emodel/task@c2', { disp: 'Crypto Second' });
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };

    Records.query.mockResolvedValue({
      records: [
        { recordRef: 'emodel/task@c1', signMode: 'SIMPLE' },
        { recordRef: 'emodel/task@c2', docs: ['emodel/file@c2'] }
      ]
    });
    EsignService.selectCertificate.mockResolvedValue(null);

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1, rec2],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
        }
      },
      { batchContext }
    );

    expect(result).toBe(false);
    expect(batchContext.cancelled).toBe(true);
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
    expect(EsignApi.getDocumentData).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(rec1.update).not.toHaveBeenCalled();
    expect(rec2.update).not.toHaveBeenCalled();
  });

  it('rejects signMode=SIMPLE items with ERROR_SIMPLE_SIGN_UNSUPPORTED_OUTPUT when signOutput is esign-api', async () => {
    const rec1 = makeRecord('emodel/task@e1', { disp: 'Simple Unsupported' });
    const rec2 = makeRecord('emodel/task@e2', { disp: 'Crypto Supported' });

    // 1. Pure simple-sign batch with esign-api -> zero CryptoPro calls, batchContext not cancelled
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    Records.query.mockResolvedValueOnce({
      records: [{ recordRef: 'emodel/task@e1', signMode: 'SIMPLE' }]
    });

    const executor = new GroupEsignAction();
    const pureResult = await executor.execForRecords(
      [rec1],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: { type: 'esign-api' }
        }
      },
      { batchContext }
    );

    expect(pureResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@e1',
            disp: 'Simple Unsupported',
            status: 'ERROR',
            message: 'record-action.group-esign.error.simple-sign-unsupported-output'
          }
        ]
      }
    });
    expect(batchContext.cancelled).toBe(false);
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();

    // 2. Mixed batch with esign-api -> simple-sign fails per item, CryptoPro item still signed
    Records.query.mockResolvedValueOnce({
      records: [
        { recordRef: 'emodel/task@e1', signMode: 'SIMPLE' },
        { recordRef: 'emodel/task@e2', docs: ['emodel/file@e2'] }
      ]
    });
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9DX0Uy' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_E2');
    EsignApi.verifySigned.mockResolvedValue(true);

    const mixedResult = await executor.execForRecords([rec1, rec2], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'esign-api' }
      }
    });

    expect(mixedResult).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@e1',
            disp: 'Simple Unsupported',
            status: 'ERROR',
            message: 'record-action.group-esign.error.simple-sign-unsupported-output'
          },
          { recordRef: 'emodel/task@e2', disp: 'Crypto Supported', status: 'OK', message: '' }
        ]
      }
    });
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(1);
    expect(rec1.update).not.toHaveBeenCalled();
    expect(rec2.update).toHaveBeenCalledTimes(1);
  });

  it('fails signMode=SIMPLE item with recs-query errorMessage before simple-sign handling with zero mutations', async () => {
    const rec1 = makeRecord('emodel/task@err1', { disp: 'Blocked Simple Task' });
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };

    Records.query.mockResolvedValue({
      records: [
        {
          recordRef: 'emodel/task@err1',
          signMode: 'SIMPLE',
          errorMessage: 'Task already completed'
        }
      ]
    });

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [rec1],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
        }
      },
      { batchContext }
    );

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@err1',
            disp: 'Blocked Simple Task',
            status: 'ERROR',
            message: 'Task already completed'
          }
        ]
      }
    });
    expect(batchContext.cancelled).toBe(false);
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
  });

  it('preserves multi-chunk batchContext when chunk 1 is pure simple-sign and later chunks contain CryptoPro entries', async () => {
    const rec1 = makeRecord('emodel/task@ch1', { disp: 'Chunk 1 Simple' });
    const rec2 = makeRecord('emodel/task@ch2', { disp: 'Chunk 2 Crypto' });
    const rec3 = makeRecord('emodel/task@ch3', { disp: 'Chunk 3 Crypto' });

    Records.getRecordToEdit.mockImplementation(ref => makeEditableRecord(ref));
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_CH');
    EsignApi.verifySigned.mockResolvedValue(true);

    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    const action = {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
      }
    };

    const executor = new GroupEsignAction();

    // Chunk 1: pure simple-sign
    Records.query.mockResolvedValueOnce({
      records: [{ recordRef: 'emodel/task@ch1', signMode: 'SIMPLE' }]
    });
    const res1 = await executor.execForRecords([rec1], action, { batchContext });
    expect(res1.data.results[0].status).toBe('OK');
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(batchContext.certificatePromise).toBeUndefined();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();

    // Chunk 2: CryptoPro entry -> initializes esignModulesPromise and prompts selectCertificate once
    Records.query.mockResolvedValueOnce({
      records: [{ recordRef: 'emodel/task@ch2', docs: ['emodel/file@ch2'] }]
    });
    const res2 = await executor.execForRecords([rec2], action, { batchContext });
    expect(res2.data.results[0].status).toBe('OK');
    expect(batchContext.esignModulesPromise).toBeDefined();
    expect(batchContext.certificatePromise).toBeDefined();
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);

    // Chunk 3: CryptoPro entry -> reuses cached certificate without prompting again
    Records.query.mockResolvedValueOnce({
      records: [{ recordRef: 'emodel/task@ch3', docs: ['emodel/file@ch3'] }]
    });
    const res3 = await executor.execForRecords([rec3], action, { batchContext });
    expect(res3.data.results[0].status).toBe('OK');
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
  });

  it('defaults absent/empty recs-query signMode to CRYPTO_PRO and rejects unsupported signMode values per item', async () => {
    const recMissing = makeRecord('emodel/task@sm1', { disp: 'Missing Mode' });
    const recBlank = makeRecord('emodel/task@sm2', { disp: 'Blank Mode' });
    const recUnknown = makeRecord('emodel/task@sm3', { disp: 'Unknown Mode' });
    const recWrongCase = makeRecord('emodel/task@sm4', { disp: 'Wrong Case Mode' });
    const recNonString = makeRecord('emodel/task@sm5', { disp: 'Non-String Mode' });
    const recSimple = makeRecord('emodel/task@sm6', { disp: 'Simple Mode' });

    const executor = new GroupEsignAction();

    // 1. Batch with only unsupported signMode values -> fails per item without loading CryptoPro
    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    Records.query.mockResolvedValueOnce({
      records: [
        { recordRef: 'emodel/task@sm3', signMode: 'CLOUD_UNEP' },
        { recordRef: 'emodel/task@sm4', signMode: 'simple' },
        { recordRef: 'emodel/task@sm5', signMode: true }
      ]
    });

    const invalidOnlyRes = await executor.execForRecords(
      [recUnknown, recWrongCase, recNonString],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
        }
      },
      { batchContext }
    );

    expect(invalidOnlyRes).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@sm3',
            disp: 'Unknown Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          {
            recordRef: 'emodel/task@sm4',
            disp: 'Wrong Case Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          {
            recordRef: 'emodel/task@sm5',
            disp: 'Non-String Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          }
        ]
      }
    });
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(Records.getRecordToEdit).not.toHaveBeenCalled();

    // 2. Absent/null/blank signMode defaults to CRYPTO_PRO (requires docs); mixed batch still processes valid items in order
    const saved = [];
    Records.getRecordToEdit.mockImplementation(ref => {
      const editable = makeEditableRecord(ref);
      saved.push(editable);
      return editable;
    });
    Records.query.mockResolvedValueOnce({
      records: [
        { recordRef: 'emodel/task@sm1', docs: [] }, // omitted signMode -> CRYPTO_PRO -> ERROR_NO_DOCS_TO_SIGN
        { recordRef: 'emodel/task@sm2', signMode: '   ', docs: ['emodel/file@sm2'] }, // blank -> CRYPTO_PRO -> OK
        { recordRef: 'emodel/task@sm3', signMode: 'CLOUD_UNEP', docs: ['emodel/file@sm3'] }, // unsupported -> ERROR
        { recordRef: 'emodel/task@sm6', signMode: 'SIMPLE' } // SIMPLE -> OK
      ]
    });
    EsignService.selectCertificate.mockResolvedValue(MOCK_CERT);
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9DX1NNMg==' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_SM2');
    EsignApi.verifySigned.mockResolvedValue(true);

    const mixedRes = await executor.execForRecords([recMissing, recBlank, recUnknown, recSimple], {
      config: {
        contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
        signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
      }
    });

    expect(mixedRes).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@sm1',
            disp: 'Missing Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.no-docs-to-sign'
          },
          { recordRef: 'emodel/task@sm2', disp: 'Blank Mode', status: 'OK', message: '' },
          {
            recordRef: 'emodel/task@sm3',
            disp: 'Unknown Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          { recordRef: 'emodel/task@sm6', disp: 'Simple Mode', status: 'OK', message: '' }
        ]
      }
    });
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(2);
    expect(saved[0].attributes.recordRef).toBe('emodel/task@sm2');
    expect(saved[0].attributes.signatureBase64).toBe('SIG_SM2');
    expect(saved[1].attributes.recordRef).toBe('emodel/task@sm6');
    expect(saved[1].attributes.signType).toBe('SIMPLE');
    expect(saved[1].attributes.signatureBase64).toBeUndefined();
  });

  it('surfaces already-committed page/chunk results when mixed lazy signing cancels certificate selection on a later page or chunk', async () => {
    registerAllActions();

    const rec1 = makeRecord('emodel/task@lz1', { disp: 'Lazy Page 1 Simple' });
    const rec2 = makeRecord('emodel/task@lz2', { disp: 'Lazy Page 2 Crypto' });
    const resolveRec = r => {
      const id = typeof r === 'string' ? r : r && r.id;
      return id === 'emodel/task@lz1' ? rec1 : id === 'emodel/task@lz2' ? rec2 : makeRecord(id);
    };
    Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));

    const saved = [];
    Records.getRecordToEdit.mockImplementation(ref => {
      const ed = makeEditableRecord(ref);
      saved.push(ed);
      return ed;
    });
    EsignService.selectCertificate.mockResolvedValue(null);

    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const { default: actionsApi } = await import('@/components/core/Records/actions/recordActionsApi');
    const getActionsSpy = jest.spyOn(actionsApi, 'getActionsForRecords').mockResolvedValue({
      actions: [{ id: 'group-esign-lazy', type: 'group-esign', features: { execForRecords: true } }],
      records: [1, 1]
    });
    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    try {
      // 1. execForQuery (RecordsIterator): Page 1 SIMPLE commits, Page 2 CryptoPro cancels -> returns Page 1 RESULTS
      let iterPage = 0;
      Records.query.mockImplementation(async req => {
        if (req.sourceId === 'emodel/task') {
          iterPage += 1;
          if (iterPage === 1) {
            return { records: [{ id: 'emodel/task@lz1', _created: '2026-01-01T00:00:00Z' }], totalCount: 2 };
          }
          if (iterPage === 2) {
            return { records: [{ id: 'emodel/task@lz2', _created: '2026-01-02T00:00:00Z' }], totalCount: 2 };
          }
          return { records: [], totalCount: 2 };
        }
        const refs = (req && req.query && req.query.recordRefs) || [];
        if (refs.includes('emodel/task@lz1')) {
          return { records: [{ recordRef: 'emodel/task@lz1', signMode: 'SIMPLE' }] };
        }
        return { records: [{ recordRef: 'emodel/task@lz2', docs: ['emodel/file@lz2'] }] };
      });

      const queryPartialRes = await api.executeAction({
        records: { sourceId: 'emodel/task', language: 'predicate', query: { t: 'eq', att: 'status', val: 'signing' } },
        action: {
          id: 'group-esign-lazy',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(queryPartialRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@lz1', disp: 'Lazy Page 1 Simple', status: 'OK', message: '' }]
        }
      });
      expect(saved).toHaveLength(1);
      expect(saved[0].attributes.recordRef).toBe('emodel/task@lz1');
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(rec1.update).toHaveBeenCalled();
      expect(rec2.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(queryPartialRes, expect.any(Object));

      // 2. byBatch (execForRecordsBatchSize=1): Chunk 1 SIMPLE commits, Chunk 2 CryptoPro cancels -> returns Chunk 1 RESULTS
      jest.clearAllMocks();
      saved.length = 0;
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      Records.getRecordToEdit.mockImplementation(ref => {
        const ed = makeEditableRecord(ref);
        saved.push(ed);
        return ed;
      });
      EsignService.selectCertificate.mockResolvedValue(null);
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        if (refs.includes('emodel/task@lz1')) {
          return { records: [{ recordRef: 'emodel/task@lz1', signMode: 'SIMPLE' }] };
        }
        return { records: [{ recordRef: 'emodel/task@lz2', docs: ['emodel/file@lz2'] }] };
      });

      const batchPartialRes = await api.executeAction({
        records: ['emodel/task@lz1', 'emodel/task@lz2'],
        action: {
          id: 'group-esign-lazy',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(batchPartialRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@lz1', disp: 'Lazy Page 1 Simple', status: 'OK', message: '' }]
        }
      });
      expect(saved).toHaveLength(1);
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);

      // 3. Control: Chunk 1 has only pre-signing ERROR (zero committed mutations), Chunk 2 cancels -> returns false, no result modal
      jest.clearAllMocks();
      saved.length = 0;
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      EsignService.selectCertificate.mockResolvedValue(null);
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        if (refs.includes('emodel/task@lz1')) {
          return { records: [{ recordRef: 'emodel/task@lz1', errorMessage: 'Rejected before signing' }] };
        }
        return { records: [{ recordRef: 'emodel/task@lz2', docs: ['emodel/file@lz2'] }] };
      });

      const errorThenCancelRes = await api.executeAction({
        records: ['emodel/task@lz1', 'emodel/task@lz2'],
        action: {
          id: 'group-esign-lazy',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(errorThenCancelRes).toBe(false);
      expect(saved).toHaveLength(0);
      expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
      expect(showResultSpy).not.toHaveBeenCalled();
    } finally {
      showResultSpy.mockRestore();
      getActionsSpy.mockRestore();
    }
  });

  it('R4-02: handles non-primitive signMode objects (including toString:null and arrays) per item without aborting sibling SIMPLE entries', async () => {
    const recNullToString = makeRecord('emodel/task@obj1', { disp: 'Object Null ToString' });
    const recNullProto = makeRecord('emodel/task@obj2', { disp: 'Null Prototype Object' });
    const recArray = makeRecord('emodel/task@obj3', { disp: 'Array Mode' });
    const recValidSimple = makeRecord('emodel/task@obj4', { disp: 'Valid Simple Sibling' });

    const saved = [];
    Records.getRecordToEdit.mockImplementation(ref => {
      const editable = makeEditableRecord(ref);
      saved.push(editable);
      return editable;
    });

    Records.query.mockResolvedValueOnce({
      records: [
        { recordRef: 'emodel/task@obj1', signMode: { toString: null } },
        { recordRef: 'emodel/task@obj2', signMode: Object.create(null) },
        { recordRef: 'emodel/task@obj3', signMode: [{ toString: null }] },
        { recordRef: 'emodel/task@obj4', signMode: 'SIMPLE' }
      ]
    });

    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };

    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [recNullToString, recNullProto, recArray, recValidSimple],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
        }
      },
      { batchContext }
    );

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@obj1',
            disp: 'Object Null ToString',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          {
            recordRef: 'emodel/task@obj2',
            disp: 'Null Prototype Object',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          {
            recordRef: 'emodel/task@obj3',
            disp: 'Array Mode',
            status: 'ERROR',
            message: 'record-action.group-esign.error.unsupported-sign-mode'
          },
          {
            recordRef: 'emodel/task@obj4',
            disp: 'Valid Simple Sibling',
            status: 'OK',
            message: ''
          }
        ]
      }
    });
    expect(batchContext.cancelled).toBe(false);
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    expect(saved[0].attributes.recordRef).toBe('emodel/task@obj4');
    expect(saved[0].attributes.signType).toBe('SIMPLE');
    expect(recValidSimple.update).toHaveBeenCalledTimes(1);
    expect(infoDialogs).toHaveLength(0);
  });

  it('R4-01: preserves already-committed SIMPLE results during parallel byBatch cancellation across delayed showPreviewRecords and mid-chunk save, while preserving noResultModal', async () => {
    registerAllActions();

    const rec1 = makeRecord('emodel/task@p1', { disp: 'Parallel 1 Simple' });
    const rec2 = makeRecord('emodel/task@p2', { disp: 'Parallel 2 Simple' });
    const rec3 = makeRecord('emodel/task@p3', { disp: 'Parallel 3 Crypto/Simple' });
    const rec4 = makeRecord('emodel/task@p4', { disp: 'Parallel 4 Simple' });
    const rec5 = makeRecord('emodel/task@p5', { disp: 'Parallel 5 Crypto' });
    const byId = {
      'emodel/task@p1': rec1,
      'emodel/task@p2': rec2,
      'emodel/task@p3': rec3,
      'emodel/task@p4': rec4,
      'emodel/task@p5': rec5
    };
    const resolveRec = r => {
      const id = typeof r === 'string' ? r : r && r.id;
      return byId[id] || makeRecord(id);
    };
    Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));

    const previewHide = jest.fn();
    const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords');
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const { default: actionsApi } = await import('@/components/core/Records/actions/recordActionsApi');
    const getActionsSpy = jest.spyOn(actionsApi, 'getActionsForRecords');
    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    try {
      // 1. Parallel batchSize=1, parallel=2 on 3 records: worker 1 commits p1 and pauses on showPreviewRecords({forRecords}),
      //    worker 2 cancels cert on p3 -> p1 result is preserved & shown, p2 is never processed
      let releasePreview;
      const previewPaused = new Promise(resolve => {
        showPreviewSpy.mockImplementation(async (_recs, opts) => {
          if (opts && opts.forRecords) {
            resolve();
            await new Promise(r => {
              releasePreview = r;
            });
          }
          return { hide: previewHide };
        });
      });

      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-par', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1]
      });

      const saved1 = [];
      Records.getRecordToEdit.mockImplementation(ref => {
        const ed = makeEditableRecord(ref);
        saved1.push(ed);
        return ed;
      });
      EsignService.selectCertificate.mockImplementation(async () => {
        await previewPaused;
        setTimeout(() => releasePreview(), 0);
        return null;
      });
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@p3' ? { recordRef: ref, docs: ['emodel/file@p3'] } : { recordRef: ref, signMode: 'SIMPLE' }
          )
        };
      });

      const previewCancelRes = await api.executeAction({
        records: ['emodel/task@p1', 'emodel/task@p2', 'emodel/task@p3'],
        action: {
          id: 'group-esign-par',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(previewCancelRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@p1', disp: 'Parallel 1 Simple', status: 'OK', message: '' }]
        }
      });
      expect(saved1.map(ed => ed.attributes.recordRef)).toEqual(['emodel/task@p1']);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).not.toHaveBeenCalled();
      expect(rec3.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(previewCancelRes, expect.any(Object));

      // 2. Parallel batchSize=2, parallel=2 on 5 records: chunk 1 commits p1 and pauses during p2.save(),
      //    worker 2 cancels cert on p5 -> p1 and p2 are updated & returned in RESULTS, chunk 2 (p3/p4) never runs
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      showPreviewSpy.mockResolvedValue({ hide: previewHide });
      showResultSpy.mockResolvedValue(true);
      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-par', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1, 1, 1]
      });

      let releaseSecondSave;
      const secondSaveEntered = new Promise(resolve => {
        let saveCount = 0;
        Records.getRecordToEdit.mockImplementation(ref => {
          const ed = makeEditableRecord(ref, async () => {
            saveCount += 1;
            if (saveCount === 2) {
              resolve();
              await new Promise(r => {
                releaseSecondSave = r;
              });
            }
            return { id: ref };
          });
          return ed;
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await secondSaveEntered;
        setTimeout(() => releaseSecondSave(), 0);
        return null;
      });
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@p5' ? { recordRef: ref, docs: ['emodel/file@p5'] } : { recordRef: ref, signMode: 'SIMPLE' }
          )
        };
      });

      const midChunkCancelRes = await api.executeAction({
        records: ['emodel/task@p1', 'emodel/task@p2', 'emodel/task@p3', 'emodel/task@p4', 'emodel/task@p5'],
        action: {
          id: 'group-esign-par',
          type: 'group-esign',
          execForRecordsBatchSize: 2,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(midChunkCancelRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            { recordRef: 'emodel/task@p1', disp: 'Parallel 1 Simple', status: 'OK', message: '' },
            { recordRef: 'emodel/task@p2', disp: 'Parallel 2 Simple', status: 'OK', message: '' }
          ]
        }
      });
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).toHaveBeenCalledTimes(1);
      expect(rec3.update).not.toHaveBeenCalled();
      expect(rec4.update).not.toHaveBeenCalled();
      expect(rec5.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(midChunkCancelRes, expect.any(Object));

      // 3. Control with noResultModal=true: mid-chunk cancel refreshes committed records, stops further sends, returns false, skips showResult
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      showPreviewSpy.mockResolvedValue({ hide: previewHide });
      showResultSpy.mockResolvedValue(true);
      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-par', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1, 1, 1]
      });

      let releaseNoModalSave;
      const noModalSaveEntered = new Promise(resolve => {
        let saveCount = 0;
        Records.getRecordToEdit.mockImplementation(ref =>
          makeEditableRecord(ref, async () => {
            saveCount += 1;
            if (saveCount === 1) {
              resolve();
              await new Promise(r => {
                releaseNoModalSave = r;
              });
            }
            return { id: ref };
          })
        );
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await noModalSaveEntered;
        setTimeout(() => releaseNoModalSave(), 0);
        return null;
      });
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@p5' ? { recordRef: ref, docs: ['emodel/file@p5'] } : { recordRef: ref, signMode: 'SIMPLE' }
          )
        };
      });

      const noModalCancelRes = await api.executeAction({
        records: ['emodel/task@p1', 'emodel/task@p2', 'emodel/task@p3', 'emodel/task@p4', 'emodel/task@p5'],
        action: {
          id: 'group-esign-par',
          type: 'group-esign',
          execForRecordsBatchSize: 2,
          execForRecordsParallelBatchesCount: 2,
          config: {
            noResultModal: true,
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(noModalCancelRes).toBe(false);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).not.toHaveBeenCalled();
      expect(rec3.update).not.toHaveBeenCalled();
      expect(rec4.update).not.toHaveBeenCalled();
      expect(rec5.update).not.toHaveBeenCalled();
      expect(showResultSpy).not.toHaveBeenCalled();

      // 4. Parallel cancel while rec2 awaits .disp before getRecordToEdit/save -> only rec1 saved, updated, and returned
      jest.clearAllMocks();
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      showPreviewSpy.mockResolvedValue({ hide: previewHide });
      showResultSpy.mockResolvedValue(true);
      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-par', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1, 1, 1]
      });

      const savedDispBarrier = [];
      Records.getRecordToEdit.mockImplementation(ref => {
        const ed = makeEditableRecord(ref);
        savedDispBarrier.push(ed);
        return ed;
      });

      let releaseRec2Disp;
      const rec2DispEntered = new Promise(resolve => {
        rec2.load.mockImplementation(async att => {
          if (att === '.disp') {
            resolve();
            await new Promise(r => {
              releaseRec2Disp = r;
            });
            return 'Parallel 2 Simple';
          }
          return null;
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await rec2DispEntered;
        setTimeout(() => releaseRec2Disp(), 0);
        return null;
      });
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@p5' ? { recordRef: ref, docs: ['emodel/file@p5'] } : { recordRef: ref, signMode: 'SIMPLE' }
          )
        };
      });

      const dispCancelRes = await api.executeAction({
        records: ['emodel/task@p1', 'emodel/task@p2', 'emodel/task@p3', 'emodel/task@p4', 'emodel/task@p5'],
        action: {
          id: 'group-esign-par',
          type: 'group-esign',
          execForRecordsBatchSize: 2,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'mutation', recordRef: 'my-app/sign-complete' }
          }
        }
      });

      expect(dispCancelRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@p1', disp: 'Parallel 1 Simple', status: 'OK', message: '' }]
        }
      });
      expect(savedDispBarrier.map(ed => ed.attributes.recordRef)).toEqual(['emodel/task@p1']);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).not.toHaveBeenCalled();
      expect(rec3.update).not.toHaveBeenCalled();
      expect(rec4.update).not.toHaveBeenCalled();
      expect(rec5.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(dispCancelRes, expect.any(Object));

      // 5. Parallel cancel while rec2 awaits replaceAttributeValues before getRecordToEdit/save -> only rec1 saved, updated, and returned
      jest.clearAllMocks();
      rec2.load.mockImplementation(async att => (att === '.disp' ? 'Parallel 2 Simple' : null));
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      showPreviewSpy.mockResolvedValue({ hide: previewHide });
      showResultSpy.mockResolvedValue(true);
      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-par', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1, 1, 1]
      });

      const savedReplaceBarrier = [];
      Records.getRecordToEdit.mockImplementation(ref => {
        const ed = makeEditableRecord(ref);
        savedReplaceBarrier.push(ed);
        return ed;
      });

      let releaseRec2Replace;
      const rec2ReplaceEntered = new Promise(resolve => {
        replaceAttributeValues.mockImplementation(async (value, record) => {
          if (record && record.id === 'emodel/task@p2' && value && value.outcome_sign !== undefined) {
            resolve();
            await new Promise(r => {
              releaseRec2Replace = r;
            });
          }
          return value;
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await rec2ReplaceEntered;
        setTimeout(() => releaseRec2Replace(), 0);
        return null;
      });
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@p5' ? { recordRef: ref, docs: ['emodel/file@p5'] } : { recordRef: ref, signMode: 'SIMPLE' }
          )
        };
      });

      const replaceCancelRes = await api.executeAction({
        records: ['emodel/task@p1', 'emodel/task@p2', 'emodel/task@p3', 'emodel/task@p4', 'emodel/task@p5'],
        action: {
          id: 'group-esign-par',
          type: 'group-esign',
          execForRecordsBatchSize: 2,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: {
              type: 'mutation',
              recordRef: 'my-app/sign-complete',
              attributes: { outcome_sign: true }
            }
          }
        }
      });

      expect(replaceCancelRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@p1', disp: 'Parallel 1 Simple', status: 'OK', message: '' }]
        }
      });
      expect(savedReplaceBarrier.map(ed => ed.attributes.recordRef)).toEqual(['emodel/task@p1']);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(rec2.update).not.toHaveBeenCalled();
      expect(rec3.update).not.toHaveBeenCalled();
      expect(rec4.update).not.toHaveBeenCalled();
      expect(rec5.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(replaceCancelRes, expect.any(Object));
    } finally {
      replaceAttributeValues.mockImplementation(async value => value);
      showPreviewSpy.mockRestore();
      showResultSpy.mockRestore();
      getActionsSpy.mockRestore();
    }
  });

  it('R6-01: reports partial esign-api cancellation as ERROR with record.update without sending remaining docs, while preserving OK on last-doc cancel and noResultModal', async () => {
    registerAllActions();

    const rec1 = makeRecord('emodel/task@es1', { disp: 'Multi-Doc Thumbprint Task' });
    const recIdle = makeRecord('emodel/task@es-idle', { disp: 'Queued Next Chunk Task' });
    const rec2 = makeRecord('emodel/task@es2', { disp: 'Second Worker Manual Cert Task' });
    const byId = {
      'emodel/task@es1': rec1,
      'emodel/task@es-idle': recIdle,
      'emodel/task@es2': rec2
    };
    const resolveRec = r => {
      const id = typeof r === 'string' ? r : r && r.id;
      return byId[id] || makeRecord(id);
    };
    Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));

    const previewHide = jest.fn();
    const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const { default: actionsApi } = await import('@/components/core/Records/actions/recordActionsApi');
    const getActionsSpy = jest.spyOn(actionsApi, 'getActionsForRecords').mockResolvedValue({
      actions: [{ id: 'group-esign-r6', type: 'group-esign', features: { execForRecords: true } }],
      records: [1, 1, 1]
    });
    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    const setupRecsQueryAndCrypto = () => {
      Records.get.mockImplementation(refs => (Array.isArray(refs) ? refs.map(resolveRec) : resolveRec(refs)));
      showPreviewSpy.mockResolvedValue({ hide: previewHide });
      showResultSpy.mockResolvedValue(true);
      getActionsSpy.mockResolvedValue({
        actions: [{ id: 'group-esign-r6', type: 'group-esign', features: { execForRecords: true } }],
        records: [1, 1, 1]
      });
      EsignApi.getCertificates.mockResolvedValue([makeRawPluginCert({ thumbprint: 'THUMB-R6', serialNumber: 'SER-R6', cn: 'R6 Signer' })]);
      EsignApi.getDocumentData.mockImplementation(async docRef => ({ records: [{ data: `B64_${docRef}` }] }));
      EsignApi.getSignedDocument.mockImplementation(async (_thumb, b64) => `SIG(${b64})`);
      EsignApi.verifySigned.mockResolvedValue(true);
      Records.query.mockImplementation(async req => {
        const refs = (req && req.query && req.query.recordRefs) || [];
        return {
          records: refs.map(ref =>
            ref === 'emodel/task@es1'
              ? { recordRef: ref, docs: ['emodel/file@es1-a', 'emodel/file@es1-b'], thumbprint: 'THUMB-R6' }
              : { recordRef: ref, docs: [`emodel/file@${ref.split('@')[1]}`] }
          )
        };
      });
    };

    try {
      // 1. Cancel during 1st of 2 sendSignedDocument calls -> 2nd doc NOT sent, rec1 updated, ERROR_SIGN_PARTIALLY_CANCELLED returned & shown
      setupRecsQueryAndCrypto();
      let releaseFirstSend;
      const firstSendEntered = new Promise(resolve => {
        let sendCalls = 0;
        EsignApi.sendSignedDocument.mockImplementation(async () => {
          sendCalls += 1;
          if (sendCalls === 1) {
            resolve();
            await new Promise(r => {
              releaseFirstSend = r;
            });
          }
          return { success: true };
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await firstSendEntered;
        setTimeout(() => releaseFirstSend(), 0);
        return null;
      });

      const partialRes = await api.executeAction({
        records: ['emodel/task@es1', 'emodel/task@es-idle', 'emodel/task@es2'],
        action: {
          id: 'group-esign-r6',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'esign-api' }
          }
        }
      });

      expect(partialRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            {
              recordRef: 'emodel/task@es1',
              disp: 'Multi-Doc Thumbprint Task',
              status: 'ERROR',
              message: 'record-action.group-esign.error.sign-partially-cancelled'
            }
          ]
        }
      });
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(1);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(recIdle.update).not.toHaveBeenCalled();
      expect(rec2.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(partialRes, expect.any(Object));

      // 2. Control: cancel during 2nd (last) sendSignedDocument call -> both docs confirmed, rec1 updated, status OK
      jest.clearAllMocks();
      setupRecsQueryAndCrypto();
      let releaseSecondSend;
      const secondSendEntered = new Promise(resolve => {
        let sendCalls = 0;
        EsignApi.sendSignedDocument.mockImplementation(async () => {
          sendCalls += 1;
          if (sendCalls === 2) {
            resolve();
            await new Promise(r => {
              releaseSecondSend = r;
            });
          }
          return { success: true };
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await secondSendEntered;
        setTimeout(() => releaseSecondSend(), 0);
        return null;
      });

      const lastDocCancelRes = await api.executeAction({
        records: ['emodel/task@es1', 'emodel/task@es-idle', 'emodel/task@es2'],
        action: {
          id: 'group-esign-r6',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'esign-api' }
          }
        }
      });

      expect(lastDocCancelRes).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/task@es1', disp: 'Multi-Doc Thumbprint Task', status: 'OK', message: '' }]
        }
      });
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(2);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(recIdle.update).not.toHaveBeenCalled();
      expect(rec2.update).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(lastDocCancelRes, expect.any(Object));

      // 3. Control with noResultModal=true: cancel during 1st of 2 sendSignedDocument calls -> 2nd doc NOT sent, rec1 updated, returns false, skips showResult
      jest.clearAllMocks();
      setupRecsQueryAndCrypto();
      let releaseNoModalSend;
      const noModalSendEntered = new Promise(resolve => {
        let sendCalls = 0;
        EsignApi.sendSignedDocument.mockImplementation(async () => {
          sendCalls += 1;
          if (sendCalls === 1) {
            resolve();
            await new Promise(r => {
              releaseNoModalSend = r;
            });
          }
          return { success: true };
        });
      });

      EsignService.selectCertificate.mockImplementation(async () => {
        await noModalSendEntered;
        setTimeout(() => releaseNoModalSend(), 0);
        return null;
      });

      const noModalPartialRes = await api.executeAction({
        records: ['emodel/task@es1', 'emodel/task@es-idle', 'emodel/task@es2'],
        action: {
          id: 'group-esign-r6',
          type: 'group-esign',
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {
            noResultModal: true,
            contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
            signOutput: { type: 'esign-api' }
          }
        }
      });

      expect(noModalPartialRes).toBe(false);
      expect(EsignApi.sendSignedDocument).toHaveBeenCalledTimes(1);
      expect(rec1.update).toHaveBeenCalledTimes(1);
      expect(recIdle.update).not.toHaveBeenCalled();
      expect(rec2.update).not.toHaveBeenCalled();
      expect(showResultSpy).not.toHaveBeenCalled();
    } finally {
      showPreviewSpy.mockRestore();
      showResultSpy.mockRestore();
      getActionsSpy.mockRestore();
    }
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
