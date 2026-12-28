import Records, { configure, getConfig, isConfigured } from '@citeck/records-core';

import EsignApi from '@/api/esign';
import DialogManager from '@/components/common/dialogs/Manager/DialogManager';
import { registerAllActions } from '@/components/core/Records/actions/actions';
import GroupEsignAction from '@/components/core/Records/actions/handler/executor/GroupEsignAction';
import { ResultTypes } from '@/components/core/Records/actions/util/constants';
import ConfigService from '@/services/config/ConfigService';
import EsignService from '@/services/esign';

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
    t: key => key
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

describe('GroupEsignAction real @citeck/records-core integration (R7 / R9)', () => {
  let prevAdapters = null;
  let mockHttp;

  beforeEach(() => {
    jest.clearAllMocks();
    prevAdapters = isConfigured() ? getConfig() : null;

    mockHttp = jest.fn();
    configure({
      http: mockHttp,
      i18n: { t: key => key },
      workspace: {
        getWorkspaceId: () => '',
        getEnabledWorkspaces: () => false
      }
    });

    ConfigService.getValue.mockResolvedValue(false);
    EsignApi.getCadespluginApi.mockResolvedValue({ mode: null });
    EsignApi.sendSignedDocument.mockResolvedValue({ success: true });

    DialogManager.getDialogById.mockReturnValue(null);
    DialogManager.showCustomDialog.mockImplementation(props => {
      if (props && props.onHide) {
        props.onHide();
      }
      return { updateProps: jest.fn(), hide: jest.fn(), setVisible: jest.fn() };
    });
  });

  afterEach(() => {
    if (prevAdapters) {
      configure(prevAdapters);
    }
  });

  it('R7: fails record without opening selectCertificate when real records-core gets HTTP 503 on thumbprintAtt', async () => {
    const mutateUrls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateUrls.push(url);
      }

      const attributes = opts && opts.body && opts.body.attributes;
      if (attributes && attributes.thumbprint === 'signCert?str') {
        return {
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: async () => ({ message: 'HTTP 503 Service Unavailable' })
        };
      }

      // .disp fallback lookup for summary label
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [{ id: 'emodel/doc@r7-503', attributes: { '.disp': 'Contract R7' } }]
        })
      };
    });

    const record = Records.get('emodel/doc@r7-503');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([record], {
      config: {
        contentToSign: { type: 'simple', thumbprintAtt: 'signCert' },
        signOutput: { type: 'mutation' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/doc@r7-503',
            disp: 'Contract R7',
            status: 'ERROR',
            message: 'HTTP 503 Service Unavailable'
          }
        ]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
    expect(mutateUrls).toHaveLength(0);
  });

  it('R7: fails record without opening selectCertificate when real records-core returns ERROR message on thumbprintAtt', async () => {
    mockHttp.mockImplementation(async (_url, opts) => {
      const attributes = opts && opts.body && opts.body.attributes;
      if (attributes && attributes.thumbprint === 'signCert?str') {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            records: [],
            messages: [{ level: 'ERROR', msg: 'Access denied to signCert' }]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [{ id: 'emodel/doc@r7-err', attributes: { '.disp': 'Contract Err' } }]
        })
      };
    });

    const record = Records.get('emodel/doc@r7-err');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([record], {
      config: {
        contentToSign: { type: 'simple', thumbprintAtt: 'signCert' }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/doc@r7-err',
            disp: 'Contract Err',
            status: 'ERROR',
            message: 'Access denied to signCert'
          }
        ]
      }
    });
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
  });

  it('R9: refuses mutation with zero mutate HTTP calls when real replaceAttributeValues resolves signOutput.recordRef to null', async () => {
    const mutateCalls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateCalls.push({ url, body: opts && opts.body });
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [
            {
              id: 'emodel/doc@r9-null',
              attributes: {
                '.disp': 'Doc R9',
                'target?id': null
              }
            }
          ]
        })
      };
    });

    EsignService.selectCertificate.mockResolvedValue({
      id: 'SER-1',
      serialNumber: 'SER-1',
      thumbprint: 'THUMB-1',
      subject: 'Ivanov',
      validFrom: '2025-01-01T00:00:00.000Z',
      validTo: '2027-01-01T00:00:00.000Z'
    });
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_R9');
    EsignApi.verifySigned.mockResolvedValue(true);

    const record = Records.get('emodel/doc@r9-null');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([record], {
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
            recordRef: 'emodel/doc@r9-null',
            disp: 'Doc R9',
            status: 'ERROR',
            message: 'record-action.group-esign.error.invalid-output-ref'
          }
        ]
      }
    });
    expect(mutateCalls).toHaveLength(0);
  });

  it('R9 (single execForRecord): aborts before certificate selection with zero mutations when RecordActionsApi.executeAction resolves signOutput.recordRef to null', async () => {
    registerAllActions();

    const mutateCalls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateCalls.push({ url, body: opts && opts.body });
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [
            {
              id: 'emodel/doc@r9-single-null',
              attributes: {
                '.disp': 'Doc Single Null',
                'target?id': null
              }
            }
          ]
        })
      };
    });

    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    const result = await api.executeAction({
      records: 'emodel/doc@r9-single-null',
      action: {
        type: 'group-esign',
        config: {
          signOutput: {
            type: 'mutation',
            recordRef: '${target?id}'
          }
        }
      }
    });

    expect(result).toBe(false);
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(EsignApi.sendSignedDocument).not.toHaveBeenCalled();
    expect(mutateCalls).toHaveLength(0);
    expect(DialogManager.showInfoDialog).toHaveBeenCalledWith({
      title: 'error',
      text: 'record-action.group-esign.error.invalid-output-ref'
    });
  });

  it('R9 (single execForRecord control): mutates record.id when signOutput.recordRef key is omitted', async () => {
    registerAllActions();

    const mutateCalls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateCalls.push({ url, body: opts && opts.body });
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            records: [{ id: 'emodel/doc@r9-single-self' }]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [
            {
              id: 'emodel/doc@r9-single-self',
              attributes: {
                '.disp': 'Doc Single Self'
              }
            }
          ]
        })
      };
    });

    EsignService.selectCertificate.mockResolvedValue({
      id: 'SER-1',
      serialNumber: 'SER-1',
      thumbprint: 'THUMB-1',
      subject: 'Ivanov',
      validFrom: '2025-01-01T00:00:00.000Z',
      validTo: '2027-01-01T00:00:00.000Z'
    });
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9D' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_R9_SELF');
    EsignApi.verifySigned.mockResolvedValue(true);

    const { RecordActionsApi } = await import('@/api/recordActions');
    const api = new RecordActionsApi();

    const result = await api.executeAction({
      records: 'emodel/doc@r9-single-self',
      action: {
        type: 'group-esign',
        config: {
          signOutput: {
            type: 'mutation',
            attributes: { status: 'signed' }
          }
        }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/doc@r9-single-self',
            disp: 'Doc Single Self',
            status: 'OK',
            message: ''
          }
        ]
      }
    });
    expect(EsignService.selectCertificate).toHaveBeenCalledTimes(1);
    expect(mutateCalls).toHaveLength(1);
    expect(mutateCalls[0].body.records[0].id).toBe('emodel/doc@r9-single-self');
    expect(mutateCalls[0].body.records[0].attributes).toEqual(
      expect.objectContaining({
        'status?str': 'signed',
        'signatureBase64?str': 'SIG_R9_SELF',
        'signatures?json': [{ docRef: 'emodel/doc@r9-single-self', signatureBase64: 'SIG_R9_SELF' }],
        'certOwner?str': 'Ivanov',
        'certSerial?str': 'SER-1'
      })
    );
  });

  it('executes simpleSign via real records-core query and mutation without touching CryptoPro modules or sending certificate attributes', async () => {
    const queryBodies = [];
    const mutateCalls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateCalls.push({ url, body: opts && opts.body });
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            records: [{ id: 'my-app/sign-complete@created-1' }]
          })
        };
      }

      const body = opts && opts.body;
      if (body && body.query && body.query.sourceId === 'my-app/sign-content') {
        queryBodies.push(body);
        const valueBySpec = {
          'recordRef?id': 'emodel/task@simple-1',
          'documentRef?id': null,
          'docs[]?json': [],
          'thumbprint?str': null,
          'errorMessage?str': null,
          'signMode?str': 'SIMPLE',
          'signType?str': null
        };
        const responseAttributes = {};
        Object.keys(body.attributes || {}).forEach(idx => {
          responseAttributes[idx] = valueBySpec[body.attributes[idx]];
        });
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            records: [
              {
                id: 'my-app/sign-content@1',
                attributes: responseAttributes
              }
            ],
            hasMore: false,
            totalCount: 1
          })
        };
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [
            {
              id: 'emodel/task@simple-1',
              attributes: {
                '.disp': 'Simple Task 1'
              }
            }
          ]
        })
      };
    });

    const batchContext = {
      cancelled: false,
      cancel() {
        this.cancelled = true;
      }
    };
    const record = Records.get('emodel/task@simple-1');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords(
      [record],
      {
        config: {
          contentToSign: { type: 'recs-query', sourceId: 'my-app/sign-content' },
          signOutput: {
            type: 'mutation',
            recordRef: 'my-app/sign-complete',
            attributes: {
              outcome_sign: true,
              'customComment?str': 'Approved via simple sign',
              certSerial: 'SPOOF-SERIAL',
              'certOwner?str': 'TEST_OWNER',
              '.att(n:"certOwner"){str}': 'SPOOF_DOT_ATT',
              'signatures[]?json': [{ value: 'TEST_SIG' }],
              'signatureBase64?str': 'SPOOF_SIG',
              'validFrom?str': '2020-01-01T00:00:00.000Z',
              'validTo?str': '2030-01-01T00:00:00.000Z',
              signType: 'SPOOF_PLAIN',
              'signType?str': 'OTHER',
              signedAt: '1999-01-01T00:00:00.000Z',
              'signedAt?str': 'OLD'
            }
          }
        }
      },
      { batchContext }
    );

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@simple-1',
            disp: 'Simple Task 1',
            status: 'OK',
            message: ''
          }
        ]
      }
    });
    expect(batchContext.esignModulesPromise).toBeUndefined();
    expect(EsignService.selectCertificate).not.toHaveBeenCalled();
    expect(EsignApi.getCadespluginApi).not.toHaveBeenCalled();
    expect(EsignApi.getSignedDocument).not.toHaveBeenCalled();
    expect(queryBodies).toHaveLength(1);
    expect(Object.values(queryBodies[0].attributes)).toEqual(expect.arrayContaining(['signMode?str', 'signType?str']));
    expect(mutateCalls).toHaveLength(1);
    expect(mutateCalls[0].body.records[0].id).toBe('my-app/sign-complete@');
    const sentAttrs = mutateCalls[0].body.records[0].attributes;
    expect(sentAttrs['recordRef?str']).toBe('emodel/task@simple-1');
    expect(sentAttrs['outcome_sign?bool']).toBe(true);
    expect(sentAttrs['customComment?str']).toBe('Approved via simple sign');
    expect(sentAttrs['signType?str']).toBe('SIMPLE');
    expect(sentAttrs['signedAt?str']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(sentAttrs['signedAt?str']).not.toBe('OLD');
    expect(sentAttrs['signedAt?str']).not.toBe('1999-01-01T00:00:00.000Z');
    const sentKeys = Object.keys(sentAttrs);
    expect(sentKeys.filter(key => key !== '_alias?str').sort()).toEqual([
      'customComment?str',
      'outcome_sign?bool',
      'recordRef?str',
      'signType?str',
      'signedAt?str'
    ]);
    ['signatures', 'signatureBase64', 'certOwner', 'certSerial', 'validFrom', 'validTo'].forEach(omitted => {
      expect(sentKeys.some(key => key === omitted || key.startsWith(`${omitted}?`) || key.startsWith(`${omitted}[]`))).toBe(false);
    });
  });

  it('preserves CryptoPro auto-populated recordRef for @-ending mutation target when extraAttributes only contains typed recordRef?str: null', async () => {
    const mutateCalls = [];
    mockHttp.mockImplementation(async (url, opts) => {
      if (url.includes('mutate')) {
        mutateCalls.push({ url, body: opts && opts.body });
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            records: [{ id: 'my-app/sign-complete@created-2' }]
          })
        };
      }

      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          records: [
            {
              id: 'emodel/task@r2-control',
              attributes: {
                '.disp': 'Crypto Control Task'
              }
            }
          ]
        })
      };
    });

    EsignService.selectCertificate.mockResolvedValue({
      id: 'SER-2',
      serialNumber: 'SER-2',
      thumbprint: 'THUMB-2',
      subject: 'Petrov',
      validFrom: '2025-01-01T00:00:00.000Z',
      validTo: '2027-01-01T00:00:00.000Z'
    });
    EsignApi.getDocumentData.mockResolvedValue({ records: [{ data: 'RE9DX1Iy' }] });
    EsignApi.getSignedDocument.mockResolvedValue('SIG_R2');
    EsignApi.verifySigned.mockResolvedValue(true);

    const record = Records.get('emodel/task@r2-control');
    const executor = new GroupEsignAction();
    const result = await executor.execForRecords([record], {
      config: {
        signOutput: {
          type: 'mutation',
          recordRef: 'my-app/sign-complete@',
          attributes: {
            'recordRef?str': null
          }
        }
      }
    });

    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          {
            recordRef: 'emodel/task@r2-control',
            disp: 'Crypto Control Task',
            status: 'OK',
            message: ''
          }
        ]
      }
    });
    expect(mutateCalls).toHaveLength(1);
    expect(mutateCalls[0].body.records[0].id).toBe('my-app/sign-complete@');
    expect(mutateCalls[0].body.records[0].attributes).toEqual(
      expect.objectContaining({
        'recordRef?str': 'emodel/task@r2-control',
        'signatureBase64?str': 'SIG_R2',
        'signatures?json': [{ docRef: 'emodel/task@r2-control', signatureBase64: 'SIG_R2' }],
        'certOwner?str': 'Petrov',
        'certSerial?str': 'SER-2'
      })
    );
  });
});
