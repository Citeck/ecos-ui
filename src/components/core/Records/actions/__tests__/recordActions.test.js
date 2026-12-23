/**
 * @jest-environment jsdom
 */
import Records, { configure } from '@citeck/records-core';
import { getConfig } from '@citeck/records-core/config';
import isBoolean from 'lodash/isBoolean';

import TestActionExecutor, { TEST_ACTION_CONFIG } from '../__mocks__/TestActionExecutor.mock';
import { ActionResultFormation, ActionResultTypes } from '../__mocks__/recordActions.mock';
import { ACTION_DTO_BY_ID, ACTIONS_BY_RECORD, ACTIONS_BY_TYPE, RECORD_TYPE, RECORDS } from '../__mocks__/recordActionsApi';
import actionsRegistry from '../actionsRegistry';
import ActionsExecutor from '../handler/ActionsExecutor';
import recordActions, { DEFAULT_MODEL as GLOBAL_DEFAULT_MODEL } from '../recordActions';
import actionsApi from '../recordActionsApi';
import { DetailActionResult, prepareResult } from '../util/actionUtils';
import { ResultTypes } from '../util/constants';

import DialogManager from '@/components/common/dialogs/Manager';
import * as util from '@/helpers/util';

jest.mock('../recordActionsApi');

actionsRegistry.register(new TestActionExecutor());

describe('RecordActions service', () => {
  const mockGetModule = jest.spyOn(util, 'getModule');

  afterEach(() => {
    mockGetModule.mockReset();
  });

  it('Method _fillDataByMap', () => {
    const action = {
      config: {},
      confirm: {
        attributesMapping: {
          'body.comment': 'comment'
        }
      }
    };

    recordActions.constructor._fillDataByMap({
      action,
      data: { comment: 'test' },
      targetPath: 'config.',
      sourcePath: 'confirm.'
    });

    expect(action.config.body).toEqual({ comment: 'test' });
  });

  describe('Method _preProcessAction', () => {
    let action;

    beforeEach(() => {
      action = {
        config: {
          A: 'A'
        },
        preActionModule: 'module.js',
        features: {
          execForQuery: false,
          execForRecord: false,
          execForRecords: false
        }
      };
    });

    it('execForRecord was preprocessed & config merged', async () => {
      action.features.execForRecord = true;
      mockGetModule.mockImplementation(() =>
        Promise.resolve({
          execForRecord: () => ({ config: { B: 'B' } })
        })
      );
      const response = await recordActions.constructor._preProcessAction({ action }, 'execForRecord');
      expect(action.config).toEqual({ A: 'A' });
      expect(response.config).toEqual({ A: 'A', B: 'B' });
      expect(response.configMerged).toBeTruthy();
      expect(response.preProcessed).toBeTruthy();
    });

    it('execForRecord was preprocessed', async () => {
      action.features.execForRecord = true;
      mockGetModule.mockImplementation(() =>
        Promise.resolve({
          execForRecord: () => {}
        })
      );
      const response = await recordActions.constructor._preProcessAction({ action }, 'execForRecord');
      expect(action.config).toEqual({ A: 'A' });
      expect(response.config).toBeUndefined();
      expect(response.configMerged).toBeFalsy();
      expect(response.preProcessed).toBeTruthy();
    });

    it("execForRecord doesn't exist", async () => {
      action.features.execForRecord = true;
      mockGetModule.mockImplementation(() => Promise.resolve());
      const response = await recordActions.constructor._preProcessAction({ action }, 'execForRecord');
      expect(action.config).toEqual({ A: 'A' });
      expect(response.configMerged).toBeFalsy();
      expect(response.preProcessed).toBeFalsy();
    });
  });

  test('Service test', async () => {
    let mergeModel = (first, second) => {
      let res = Object.assign({}, first);
      for (let key in second) {
        if (second[key]) {
          res[key] = second[key];
        }
      }
      return res;
    };

    const getExpectedActionsByRecord = recordId => {
      return ACTIONS_BY_TYPE[RECORD_TYPE[recordId]].filter(a => ACTIONS_BY_RECORD[recordId].indexOf(a) >= 0);
    };

    const compareActions = (expected, actual, context = {}, msg) => {
      let mask = 1;
      expected = expected
        .map(a => ACTION_DTO_BY_ID[a])
        .map(a => {
          let modelFromHandler = actionsRegistry.getHandler(a.type).getDefaultActionModel();
          return mergeModel(mergeModel(GLOBAL_DEFAULT_MODEL, modelFromHandler), a);
        })
        .map(a => {
          let currMask = mask;
          mask = mask << 1;
          let pluralName = a.pluralName || a.name;
          return {
            ...a,
            pluralName,
            __act_ctx__: {
              context: context || {},
              recordMask: currMask
            },
            features: {
              execForRecord: true,
              execForRecords: true,
              execForQuery: true,
              ...(a.features || {})
            }
          };
        })
        .filter(a => a.features.execForRecord !== false);

      expect(actual.length).toEqual(expected.length);
      expect(actual).toEqual(expected);
    };

    for (let recordId of RECORDS) {
      let context = null;
      let expected = getExpectedActionsByRecord(recordId);
      let actions = await recordActions.getActionsForRecord(recordId, null, context);

      compareActions(expected, actions, context, recordId + ' ' + JSON.stringify(expected));

      context = { aa: 'bb' };
      actions = await recordActions.getActionsForRecord(recordId, null, context);
      expected = getExpectedActionsByRecord(recordId);

      compareActions(expected, actions, context, recordId + ' ' + JSON.stringify(expected));

      expected = ACTIONS_BY_RECORD[recordId];
      actions = await recordActions.getActionsForRecord(recordId, expected, context);

      compareActions(expected, actions, context, recordId + ' ' + JSON.stringify(expected));
    }
  });

  it.each([
    ['execForRecords', ['test']],
    ['execForQuery', {}]
  ])('%s passes the journal ID to the confirmation form', async (method, target) => {
    const journalId = 'test-journal';
    const action = { ...TEST_ACTION_CONFIG, confirm: { formRef: 'confirm-form' } };
    const confirmSpy = jest.spyOn(recordActions.constructor, '_confirmExecAction').mockImplementation((data, callback) => callback(false));

    try {
      await recordActions[method](target, action, { journalId });

      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({ formId: 'confirm-form', options: expect.objectContaining({ journalId }) }),
        expect.any(Function)
      );
    } finally {
      confirmSpy.mockRestore();
    }
  });

  describe('Display Info Result Action', () => {
    let showCustomDialogSpy;
    let winOpenSpy;
    let detailActionPreviewSpy;
    let detailActionResultSpy;
    let getActionAllowedInfoForRecordsSpy;

    beforeEach(() => {
      winOpenSpy = jest.spyOn(window, 'open').mockImplementation(() => true);
      showCustomDialogSpy = jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(p1 => p1.onHide());
      getActionAllowedInfoForRecordsSpy = jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      detailActionResultSpy = jest.spyOn(DetailActionResult, 'showResult');
      detailActionPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords');
    });

    afterEach(() => {
      delete TEST_ACTION_CONFIG.callback;
      jest.resetAllMocks();
    });

    describe(`Result for execForRecord`, () => {
      for (let key in ActionResultTypes) {
        beforeEach(() => {
          TEST_ACTION_CONFIG.callback = () => ActionResultTypes[key];
        });

        it(key, async () => {
          const result = await recordActions.execForRecord('test', TEST_ACTION_CONFIG);
          expect(detailActionResultSpy).toHaveBeenCalledTimes(isBoolean(result) ? 0 : 1);
        });
      }
    });

    describe(`Result for execForRecords`, () => {
      for (let key in ActionResultTypes) {
        beforeEach(() => {
          TEST_ACTION_CONFIG.callback = () => ActionResultTypes[key];
        });

        it(key, async () => {
          const result = await recordActions.execForRecords(['test'], TEST_ACTION_CONFIG);
          expect(detailActionPreviewSpy).toHaveBeenCalledTimes(1);
          expect(detailActionResultSpy).toHaveBeenCalledTimes(isBoolean(result) ? 0 : 1);
        });
      }
    });

    describe(`Result for execForQuery`, () => {
      for (const key in ActionResultTypes) {
        beforeEach(() => {
          TEST_ACTION_CONFIG.callback = () => ActionResultTypes[key];
        });

        it(key, async () => {
          const result = await recordActions.execForQuery({ query: '', attributes: {}, isSingle: false }, TEST_ACTION_CONFIG);
          expect(detailActionResultSpy).toHaveBeenCalledTimes(isBoolean(result) ? 0 : 1);
        });
      }
    });

    describe(`Result for configurable execForQuery`, () => {
      it('execForQueryConfig.execAsForRecords - False', async () => {
        const result = await recordActions.execForQuery({}, { ...TEST_ACTION_CONFIG, execForQueryConfig: { execAsForRecords: false } });
        const execForQueryAsForRecordsSpy = jest.spyOn(recordActions, 'execForQueryAsForRecords');

        expect(execForQueryAsForRecordsSpy).not.toHaveBeenCalled();
        expect(result).toEqual(false);
      });

      it('execForQueryConfig.execAsForRecords - bad query language', async () => {
        const result = await recordActions.execForQuery(
          { query: { language: 'bad-predicate' } },
          { ...TEST_ACTION_CONFIG, execForQueryConfig: { execAsForRecords: true } }
        );
        const execForQueryAsForRecordsSpy = jest.spyOn(recordActions, 'execForQueryAsForRecords');

        expect(execForQueryAsForRecordsSpy).toHaveBeenCalled();
        expect(result).toEqual(false);
      });
    });

    describe('Formation Result', () => {
      for (let key in ActionResultFormation) {
        it(key, () => {
          expect(prepareResult(ActionResultFormation[key].input)).toEqual(ActionResultFormation[key].output);
        });
      }
    });
  });
});

// The portal action completes before the main instance syncs its changes back.
// Reopening the same action must fetch the values that arrived after completion.
describe('confirmation form after an asynchronous record update', () => {
  let originalConfig;
  let serverObservers;

  beforeEach(() => {
    originalConfig = getConfig();
    serverObservers = ['emodel/person@observer-before-sync'];
    configure({
      ...originalConfig,
      http: async (_url, options) => {
        const body = options.body;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            records: body.records.map(id => ({
              id,
              attributes: Object.fromEntries(body.attributes.map(att => [att, [...serverObservers]]))
            }))
          })
        };
      }
    });
  });

  afterEach(() => configure(originalConfig));

  it('prefills the current observers when the action is reopened without a page reload', async () => {
    const action = {
      confirm: {
        formRef: 'uiserv/form@ept-issue-change-observers-form',
        formAttributes: {
          observers: '${observers[]?id}',
          nested: { observers: '${observers[]?id}' }
        }
      }
    };
    const params = { actionRecord: 'emodel/ept-issue@confirmation-after-portal-sync' };
    const first = await recordActions.constructor._getConfirmData(action, params);
    expect(first.formData.observers).toEqual(['emodel/person@observer-before-sync']);

    // Only the remote state changes; this page's record instance remains cached.
    serverObservers = ['emodel/person@observer-after-sync'];
    const reopened = await recordActions.constructor._getConfirmData(action, params);
    expect(reopened.formData).toEqual({
      observers: serverObservers,
      nested: { observers: serverObservers }
    });
    serverObservers = [];
    const cleared = await recordActions.constructor._getConfirmData(action, params);
    expect(cleared.formData).toEqual({ observers: [], nested: { observers: [] } });
    expect(action.confirm.formAttributes.observers).toBe('${observers[]?id}');
  });
});

describe('RecordActions execAsForRecords features, batchContext, cancellation, and RESULTS aggregation', () => {
  class RecordsOnlyExecutor extends ActionsExecutor {
    static ACTION_ID = 'records-only-test-executor';

    constructor(handlerImpl = async () => true, defaultModel = {}) {
      super();
      this._handlerImpl = handlerImpl;
      this._defaultModel = defaultModel;
    }

    async execForRecords(records, action, context) {
      return this._handlerImpl(records, action, context);
    }

    getDefaultActionModel() {
      return this._defaultModel;
    }
  }

  class DefaultExecAsForRecordsExecutor extends RecordsOnlyExecutor {
    static ACTION_ID = 'default-exec-as-for-records-executor';

    constructor() {
      super(async () => true, {
        execForQueryConfig: { execAsForRecords: true }
      });
    }
  }

  let currentHandlerImpl;

  beforeAll(() => {
    actionsRegistry.register(
      new RecordsOnlyExecutor((records, action, context) => (currentHandlerImpl ? currentHandlerImpl(records, action, context) : true))
    );
    actionsRegistry.register(new DefaultExecAsForRecordsExecutor());
  });

  beforeEach(() => {
    currentHandlerImpl = null;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('allows features.execForQuery when execForQueryConfig.execAsForRecords is true in action or defaultModel without console.error, and respects explicit false', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const origGetActions = actionsApi.getActionsForRecords;

    actionsApi.getActionsForRecords = jest.fn().mockResolvedValue({
      actions: [
        {
          id: 'act-from-action',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForQueryConfig: { execAsForRecords: true },
          features: { execForQuery: true, execForRecords: true }
        },
        {
          id: 'act-from-default-model',
          type: DefaultExecAsForRecordsExecutor.ACTION_ID,
          features: { execForQuery: true, execForRecords: true }
        },
        {
          id: 'act-explicitly-disabled',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForQueryConfig: { execAsForRecords: true },
          features: { execForQuery: false, execForRecords: true }
        }
      ],
      records: [7]
    });

    try {
      const res = await recordActions.getActionsForRecords(
        ['emodel/doc@1'],
        ['act-from-action', 'act-from-default-model', 'act-explicitly-disabled']
      );

      expect(consoleErrorSpy).not.toHaveBeenCalled();
      expect(res.forQuery.actions.map(a => a.id)).toEqual(['act-from-action', 'act-from-default-model']);
      expect(res.forRecords.actions.map(a => a.id)).toEqual(['act-from-action', 'act-from-default-model', 'act-explicitly-disabled']);
    } finally {
      actionsApi.getActionsForRecords = origGetActions;
    }
  });

  it('execForQueryAsForRecords places _created ascending first without mutating input query.sortBy and aggregates ResultTypes.RESULTS across pages without info(success)', async () => {
    const infoDialogs = [];
    jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
      const dialog = { props, hide: jest.fn(), setVisible: jest.fn() };
      infoDialogs.push(dialog);
      return dialog;
    });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: jest.fn() });
    jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
    jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

    const receivedQueries = [];
    jest.spyOn(Records, 'query').mockImplementation(async q => {
      receivedQueries.push(JSON.parse(JSON.stringify(q)));
      if (receivedQueries.length === 1) {
        return {
          records: [
            { id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' },
            { id: 'emodel/doc@2', _created: '2026-01-01T00:00:00Z' }
          ],
          totalCount: 3
        };
      }
      return {
        records: [{ id: 'emodel/doc@3', _created: '2026-01-02T00:00:00Z' }],
        totalCount: 3
      };
    });

    const seenBatchContexts = [];
    currentHandlerImpl = async (records, _action, context) => {
      seenBatchContexts.push(context.batchContext);
      return {
        type: ResultTypes.RESULTS,
        data: {
          results: records.map(r => ({
            recordRef: r.id,
            disp: r.id,
            status: 'OK',
            message: ''
          }))
        }
      };
    };

    const inputSortBy = [
      { attribute: 'cm:name', ascending: false },
      { attribute: '_created', ascending: false }
    ];
    const inputQuery = {
      sourceId: 'emodel/doc',
      language: 'predicate',
      sortBy: inputSortBy,
      query: { t: 'eq', att: 'status', val: 'draft' }
    };

    const result = await recordActions.execForQuery(inputQuery, {
      id: 'query-agg-act',
      type: RecordsOnlyExecutor.ACTION_ID,
      execForRecordsBatchSize: 2,
      execForQueryConfig: { execAsForRecords: true },
      config: {}
    });

    // Input query.sortBy was NOT mutated
    expect(inputSortBy).toEqual([
      { attribute: 'cm:name', ascending: false },
      { attribute: '_created', ascending: false }
    ]);

    // _created ascending:true is FIRST, duplicate _created removed
    expect(receivedQueries[0].sortBy).toEqual([
      { attribute: '_created', ascending: true },
      { attribute: 'cm:name', ascending: false }
    ]);

    // Page 2 excludes previously seen records by local IDs (not full recordRefs)
    expect(receivedQueries[1].query).toEqual({
      t: 'and',
      val: [
        { t: 'eq', att: 'status', val: 'draft' },
        { att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' },
        { t: 'not', val: { t: 'in', att: 'id', val: ['1', '2'] } }
      ]
    });

    // Same batchContext shared across pages
    expect(seenBatchContexts).toHaveLength(2);
    expect(seenBatchContexts[0]).toBe(seenBatchContexts[1]);

    // Start infoDialog hidden before first execForRecords, and no info('success') shown
    expect(infoDialogs[0].hide).toHaveBeenCalledTimes(1);
    expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);

    // Aggregated RESULTS returned and shown once via DetailActionResult.showResult
    expect(result).toEqual({
      type: ResultTypes.RESULTS,
      data: {
        results: [
          { recordRef: 'emodel/doc@1', disp: 'emodel/doc@1', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@2', disp: 'emodel/doc@2', status: 'OK', message: '' },
          { recordRef: 'emodel/doc@3', disp: 'emodel/doc@3', status: 'OK', message: '' }
        ]
      }
    });
    expect(showResultSpy).toHaveBeenCalledTimes(1);
    expect(showResultSpy).toHaveBeenCalledWith(result, expect.any(Object));
  });

  it('execForQueryAsForRecords stops iterator immediately on batchContext.cancel without fetching next page, updating records, or showing success', async () => {
    const infoDialogs = [];
    jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
      const dialog = { props, hide: jest.fn(), setVisible: jest.fn() };
      infoDialogs.push(dialog);
      return dialog;
    });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: jest.fn() });
    const setStatusSpy = jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
    const updateRecordsSpy = jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

    const querySpy = jest.spyOn(Records, 'query').mockResolvedValue({
      records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
      totalCount: 5
    });

    currentHandlerImpl = async (_records, _action, context) => {
      context.batchContext.cancel();
      return false;
    };

    const result = await recordActions.execForQuery(
      {
        sourceId: 'emodel/doc',
        language: 'predicate',
        query: {}
      },
      {
        id: 'query-cancel-act',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        execForQueryConfig: { execAsForRecords: true },
        config: {}
      }
    );

    expect(result).toBe(false);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(updateRecordsSpy).not.toHaveBeenCalled();
    expect(showPreviewSpy).not.toHaveBeenCalled();
    expect(setStatusSpy).not.toHaveBeenCalled();
    expect(showResultSpy).not.toHaveBeenCalled();
    expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
  });

  it('execForQueryAsForRecords shows error dialog on page failure without success and handles noResultModal / legacy actions', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const infoDialogs = [];
    jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
      const dialog = { props, hide: jest.fn(), setVisible: jest.fn() };
      infoDialogs.push(dialog);
      return dialog;
    });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

    // 1. Page error -> hides infoDialog, shows error, no success, returns false
    const querySpy = jest.spyOn(Records, 'query').mockRejectedValueOnce(new Error('HTTP 503'));
    const errRes = await recordActions.execForQuery(
      { sourceId: 'emodel/doc', language: 'predicate', query: {} },
      {
        id: 'query-err-act',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        execForQueryConfig: { execAsForRecords: true },
        config: {}
      }
    );
    expect(errRes).toBe(false);
    expect(infoDialogs[0].hide).toHaveBeenCalledTimes(1);
    expect(infoDialogs.some(d => d.props.title === 'error' && d.props.text === 'HTTP 503')).toBe(true);
    expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
    expect(showResultSpy).not.toHaveBeenCalled();

    // 2. noResultModal: true -> returns boolean without info('success') or showResult
    infoDialogs.length = 0;
    querySpy.mockResolvedValueOnce({ records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }], totalCount: 1 });
    currentHandlerImpl = async () => true;

    const silentRes = await recordActions.execForQuery(
      { sourceId: 'emodel/doc', language: 'predicate', query: {} },
      {
        id: 'query-silent-act',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 2,
        execForQueryConfig: { execAsForRecords: true },
        config: { noResultModal: true }
      }
    );
    expect(silentRes).toBe(true);
    expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);
    expect(showResultSpy).not.toHaveBeenCalled();

    // 3. Legacy action returning true without noResultModal or RESULTS -> preserves info('success') and returns true
    infoDialogs.length = 0;
    querySpy.mockResolvedValueOnce({ records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }], totalCount: 1 });
    currentHandlerImpl = async () => true;

    const legacyRes = await recordActions.execForQuery(
      { sourceId: 'emodel/doc', language: 'predicate', query: {} },
      {
        id: 'query-legacy-act',
        name: 'Legacy',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 2,
        execForQueryConfig: { execAsForRecords: true },
        config: {}
      }
    );
    expect(legacyRes).toBe(true);
    expect(infoDialogs.some(d => d.props.title === 'success')).toBe(true);
    consoleErrorSpy.mockRestore();
  });

  it('execForRecords byBatch breaks cleanly on batchContext.cancel without corrupting actResult or calling _updateRecords, and preserves boolean returns', async () => {
    const previewHide = jest.fn();
    const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
    const setStatusSpy = jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const updateRecordsSpy = jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
    jest
      .spyOn(recordActions, '_getActionAllowedInfoForRecords')
      .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));

    // 1. Cancel on chunk 1 -> chunk 2 never runs, returns false, hides popupExecution, skips _updateRecords & showResult
    const calls = [];
    currentHandlerImpl = async (records, _action, context) => {
      calls.push({ ids: records.map(r => r.id), batchContext: context.batchContext });
      context.batchContext.cancel();
      return false;
    };

    const cancelRes = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
      id: 'batch-cancel-act',
      type: RecordsOnlyExecutor.ACTION_ID,
      execForRecordsBatchSize: 1,
      config: {}
    });

    expect(cancelRes).toBe(false);
    expect(calls).toHaveLength(1);
    expect(showPreviewSpy).toHaveBeenCalledTimes(1); // Only initial preview before chunks
    expect(setStatusSpy).not.toHaveBeenCalled();
    expect(showResultSpy).not.toHaveBeenCalled();
    expect(previewHide).toHaveBeenCalledTimes(1);
    expect(updateRecordsSpy).not.toHaveBeenCalled();

    // 2. Boolean return in byBatch (e.g. noResultModal: true) -> keeps boolean, does NOT turn into { data: { results: [] } }
    showPreviewSpy.mockClear();
    showResultSpy.mockClear();
    previewHide.mockClear();
    updateRecordsSpy.mockClear();

    const batchContexts = [];
    currentHandlerImpl = async (records, _action, context) => {
      batchContexts.push(context.batchContext);
      return records[0].id === 'emodel/doc@2';
    };

    const boolRes = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
      id: 'batch-bool-act',
      type: RecordsOnlyExecutor.ACTION_ID,
      execForRecordsBatchSize: 1,
      config: { noResultModal: true }
    });

    expect(boolRes).toBe(true);
    expect(batchContexts).toHaveLength(2);
    expect(batchContexts[0]).toBe(batchContexts[1]);
    expect(showPreviewSpy).toHaveBeenCalledTimes(1); // Only initial preview
    expect(showResultSpy).not.toHaveBeenCalled();
    expect(previewHide).toHaveBeenCalledTimes(1);
    expect(updateRecordsSpy).toHaveBeenCalledTimes(1);
  });

  it('execForRecords byBatch returns false, hides popupExecution, and skips _updateRecords/showResult/timeoutDialog when a subsequent chunk cancels batchContext after chunk 1 wrote RESULTS', async () => {
    const previewHide = jest.fn();
    const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
    const setStatusSpy = jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
    const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
    const updateRecordsSpy = jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
    const timeoutDialogSpy = jest.spyOn(recordActions.constructor, '_showTimeoutMessageDialog').mockImplementation(() => {});
    const checkConfirmSpy = jest.spyOn(recordActions.constructor, '_checkConfirmAction');
    jest
      .spyOn(recordActions, '_getActionAllowedInfoForRecords')
      .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));

    // 1. Chunk 1 returns RESULTS (with 504 timeout code) without cancelling; chunk 2 cancels batchContext
    let chunkIndex = 0;
    currentHandlerImpl = async (records, _action, context) => {
      chunkIndex += 1;
      if (chunkIndex === 1) {
        return {
          type: ResultTypes.RESULTS,
          code: 504,
          data: {
            results: records.map(r => ({
              recordRef: r.id,
              disp: r.id,
              status: 'ERROR',
              message: 'Rejected before signing'
            }))
          }
        };
      }

      context.batchContext.cancel();
      return false;
    };

    const res = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3'], {
      id: 'batch-cancel-chunk2-act',
      type: RecordsOnlyExecutor.ACTION_ID,
      execForRecordsBatchSize: 1,
      config: {}
    });

    expect(res).toBe(false);
    expect(chunkIndex).toBe(2);
    expect(previewHide).toHaveBeenCalledTimes(1);
    expect(updateRecordsSpy).not.toHaveBeenCalled();
    expect(showResultSpy).not.toHaveBeenCalled();
    expect(timeoutDialogSpy).not.toHaveBeenCalled();

    // 2. Pre-cancelled batchContext returns false immediately before _checkConfirmAction / showPreviewRecords
    showPreviewSpy.mockClear();
    setStatusSpy.mockClear();
    showResultSpy.mockClear();
    previewHide.mockClear();
    updateRecordsSpy.mockClear();
    checkConfirmSpy.mockClear();

    const preCancelled = {
      cancelled: true,
      cancel() {
        this.cancelled = true;
      }
    };
    const preCancelHandler = jest.fn();
    currentHandlerImpl = preCancelHandler;

    const preCancelRes = await recordActions.execForRecords(
      ['emodel/doc@1'],
      {
        id: 'batch-precancelled-act',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        config: {}
      },
      { batchContext: preCancelled }
    );

    expect(preCancelRes).toBe(false);
    expect(checkConfirmSpy).not.toHaveBeenCalled();
    expect(showPreviewSpy).not.toHaveBeenCalled();
    expect(preCancelHandler).not.toHaveBeenCalled();
    expect(updateRecordsSpy).not.toHaveBeenCalled();
    expect(showResultSpy).not.toHaveBeenCalled();

    // 3. Parallel workers: worker 2 cancels batchContext while worker 1 awaits showPreviewRecords -> worker 1 skips setStatus
    showPreviewSpy.mockReset();
    setStatusSpy.mockClear();
    showResultSpy.mockClear();
    previewHide.mockClear();
    updateRecordsSpy.mockClear();

    let releaseChunkPreview;
    const chunkPreviewEntered = new Promise(resolve => {
      showPreviewSpy.mockImplementation(async (_recs, opts) => {
        if (opts && opts.forRecords) {
          resolve();
          await new Promise(r => {
            releaseChunkPreview = r;
          });
        }
        return { hide: previewHide };
      });
    });

    currentHandlerImpl = async (records, _action, context) => {
      if (records[0].id === 'emodel/doc@1') {
        return {
          type: ResultTypes.RESULTS,
          data: {
            results: [{ recordRef: 'emodel/doc@1', disp: 'emodel/doc@1', status: 'OK', message: '' }]
          }
        };
      }

      if (records[0].id === 'emodel/doc@3') {
        await chunkPreviewEntered;
        context.batchContext.cancel();
        releaseChunkPreview();
        return false;
      }

      return false;
    };

    const parallelRes = await recordActions.execForRecords(
      ['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3'],
      {
        id: 'batch-parallel-cancel-act',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        execForRecordsParallelBatchesCount: 2,
        config: {}
      },
      { fromFeature: 'execForQuery' }
    );

    expect(parallelRes).toBe(false);
    expect(setStatusSpy).not.toHaveBeenCalled();
    expect(updateRecordsSpy).not.toHaveBeenCalled();
    expect(showResultSpy).not.toHaveBeenCalled();
  });

  describe('ActionResultMessage (type: "MESSAGE" / ResultTypes.MSG) end-to-end handling', () => {
    let showCustomDialogSpy;
    let showInfoDialogSpy;
    let showResultSpy;
    let showPreviewSpy;
    let setStatusSpy;
    let updateRecordsSpy;
    let allowedInfoSpy;

    beforeEach(() => {
      DetailActionResult.options = undefined;
      showCustomDialogSpy = jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(props => {
        props.onHide && props.onHide();
        return { hide: jest.fn() };
      });
      showInfoDialogSpy = jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
        props,
        hide: jest.fn(),
        setVisible: jest.fn()
      }));
      showResultSpy = jest.spyOn(DetailActionResult, 'showResult');
      showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: jest.fn() });
      setStatusSpy = jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
      updateRecordsSpy = jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      allowedInfoSpy = jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
    });

    afterEach(() => {
      delete TEST_ACTION_CONFIG.callback;
      DetailActionResult.options = undefined;
      jest.restoreAllMocks();
    });

    it('execForRecord displays ActionResultMessage in DetailActionResult / DialogManager.showCustomDialog', async () => {
      TEST_ACTION_CONFIG.callback = () => ({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });

      const result = await recordActions.execForRecord('emodel/doc@1', { ...TEST_ACTION_CONFIG, name: 'Test action' });

      expect(result).toEqual({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      const dialogConfig = showCustomDialogSpy.mock.calls[0][0];
      expect(dialogConfig.body.props.type).toBe(ResultTypes.MSG);
      expect(dialogConfig.body.props.data).toEqual({ message: 'Line 1\nLine 2' });
    });

    it('execForRecords (single call) displays ActionResultMessage without clobbering data.message', async () => {
      TEST_ACTION_CONFIG.callback = () => ({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });

      const result = await recordActions.execForRecords(['emodel/doc@1'], { ...TEST_ACTION_CONFIG, id: 'msg-single', name: 'Test action' });

      expect(result).toEqual({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      const dialogConfig = showCustomDialogSpy.mock.calls[0][0];
      expect(dialogConfig.body.props.type).toBe(ResultTypes.MSG);
      expect(dialogConfig.body.props.data).toEqual({ message: 'Line 1\nLine 2' });
    });

    it('execForRecords (byBatch) preserves ResultTypes.MSG without clobbering data into results[] and joins multi-batch messages with newline', async () => {
      currentHandlerImpl = async records => ({
        type: 'MESSAGE',
        data: { message: `Processed ${records.map(r => r.id).join(',')}` }
      });

      const result = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
        id: 'msg-by-batch',
        name: 'Batch msg action',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        config: {}
      });

      expect(result).toEqual({
        type: ResultTypes.MSG,
        data: { message: 'Processed emodel/doc@1\nProcessed emodel/doc@2' }
      });
      // Initial preview before chunks only; must not run per-chunk RESULTS preview/setStatus
      expect(showPreviewSpy).toHaveBeenCalledTimes(1);
      expect(setStatusSpy).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      const dialogConfig = showCustomDialogSpy.mock.calls[0][0];
      expect(dialogConfig.body.props.type).toBe(ResultTypes.MSG);
      expect(dialogConfig.body.props.data).toEqual({ message: 'Processed emodel/doc@1\nProcessed emodel/doc@2' });
    });

    it('execForRecords with preProcessedRecords preserves both skipped rows and ResultTypes.MSG message', async () => {
      jest.spyOn(recordActions.constructor, '_preProcessAction').mockResolvedValueOnce({
        preProcessed: true,
        configMerged: false,
        hasError: false,
        results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'SKIPPED', message: 'Skipped' }],
        preProcessedRecords: ['emodel/doc@1']
      });
      TEST_ACTION_CONFIG.callback = () => ({ type: ResultTypes.MSG, data: { message: 'Batch message' } });

      const result = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
        ...TEST_ACTION_CONFIG,
        id: 'msg-preprocess',
        name: 'Preprocess msg action'
      });

      expect(result).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'SKIPPED', message: 'Skipped' }],
          message: 'Batch message'
        }
      });
      expect(showResultSpy).toHaveBeenCalledWith(result, expect.any(Object));
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      const dialogBody = showCustomDialogSpy.mock.calls[0][0].body;
      expect(dialogBody.props.type).toBe(ResultTypes.RESULTS);
      expect(dialogBody.props.data.message).toBe('Batch message');
      expect(dialogBody.props.data.results).toEqual([expect.objectContaining({ nodeRef: 'emodel/doc@1', message: 'Skipped' })]);
    });

    it.each([
      ['MSG then SKIPPED', true],
      ['SKIPPED then MSG', false]
    ])(
      'execForRecords (byBatch) mixed MSG + preActionModule full-chunk skip (%s) preserves both rows and message',
      async (_label, msgFirst) => {
        const preProcessSpy = jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async ({ records }) => {
          const recId = records[0].id;
          const isSkippedChunk = msgFirst ? recId === 'emodel/doc@2' : recId === 'emodel/doc@1';

          if (isSkippedChunk) {
            return {
              preProcessed: true,
              configMerged: false,
              hasError: false,
              results: [{ recordRef: recId, disp: recId, status: 'SKIPPED', message: 'Skipped by preAction' }],
              preProcessedRecords: [recId]
            };
          }

          return { preProcessed: false, configMerged: false, hasError: false };
        });

        currentHandlerImpl = async () => ({
          type: 'MESSAGE',
          data: { message: 'Visible' }
        });

        const expectedSkippedId = msgFirst ? 'emodel/doc@2' : 'emodel/doc@1';
        const result = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
          id: `msg-batch-skip-${msgFirst}`,
          name: 'Mixed batch skip action',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          config: {}
        });

        expect(preProcessSpy).toHaveBeenCalledTimes(2);
        expect(result).toEqual({
          type: ResultTypes.RESULTS,
          data: {
            results: [{ recordRef: expectedSkippedId, disp: expectedSkippedId, status: 'SKIPPED', message: 'Skipped by preAction' }],
            message: 'Visible'
          }
        });
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(result, expect.any(Object));
        expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.RESULTS);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.message).toBe('Visible');
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.results).toEqual([
          expect.objectContaining({ nodeRef: expectedSkippedId, message: 'Skipped by preAction' })
        ]);
      }
    );

    it.each([
      ['MSG then ERROR', true],
      ['ERROR then MSG', false]
    ])('execForRecords (byBatch) mixed MSG + error (%s) preserves both ERROR row and message', async (_label, msgFirst) => {
      jest.spyOn(Records.get('emodel/doc@1'), 'load').mockResolvedValue('Doc 1');
      jest.spyOn(Records.get('emodel/doc@2'), 'load').mockResolvedValue('Doc 2');

      currentHandlerImpl = async records => {
        const isErrorChunk = msgFirst ? records[0].id === 'emodel/doc@2' : records[0].id === 'emodel/doc@1';

        if (isErrorChunk) {
          return { error: 'Chunk failure' };
        }

        return { type: 'MESSAGE', data: { message: 'Visible' } };
      };

      const expectedErrorId = msgFirst ? 'emodel/doc@2' : 'emodel/doc@1';
      const result = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
        id: `msg-batch-err-${msgFirst}`,
        name: 'Mixed batch error action',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        config: {}
      });

      expect(result).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ nodeRef: expectedErrorId, status: 'ERROR', message: 'Chunk failure' }],
          message: 'Visible'
        }
      });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.RESULTS);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.message).toBe('Visible');
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.results).toEqual([
        expect.objectContaining({ nodeRef: expectedErrorId, message: 'Chunk failure' })
      ]);
    });

    it.each([
      ['plain MSG then status MSG', true, 'Plain note\nOK: Exported'],
      ['status MSG then plain MSG', false, 'OK: Exported\nPlain note']
    ])(
      'execForRecords (byBatch) mixed MSG without status + MSG with status (%s) preserves both text and status',
      async (_label, plainFirst, expectedMessage) => {
        currentHandlerImpl = async records => {
          const isPlainChunk = plainFirst ? records[0].id === 'emodel/doc@1' : records[0].id === 'emodel/doc@2';

          if (isPlainChunk) {
            return { type: 'MESSAGE', data: { message: 'Plain note' } };
          }

          return { type: ResultTypes.MSG, data: { status: 'OK', message: 'Exported' } };
        };

        const result = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
          id: `msg-batch-status-${plainFirst}`,
          name: 'Mixed msg status action',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          config: {}
        });

        expect(result).toEqual({
          type: ResultTypes.MSG,
          data: { message: expectedMessage }
        });
        expect(result.data.status).toBeUndefined();
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.MSG);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.data).toEqual({ message: expectedMessage });
      }
    );

    it('execForRecords (byBatch) preserves partial preActionModule results from every chunk alongside MSG', async () => {
      jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async ({ records }) => {
        const firstId = records[0].id;
        return {
          preProcessed: true,
          configMerged: false,
          hasError: false,
          results: [{ recordRef: firstId, disp: firstId, status: 'SKIPPED', message: `Skipped ${firstId}` }],
          preProcessedRecords: [firstId]
        };
      });

      let chunkCall = 0;
      currentHandlerImpl = async () => {
        chunkCall += 1;
        return { type: 'MESSAGE', data: { message: `M${chunkCall}` } };
      };

      const result = await recordActions.execForRecords(['x@1', 'x@2', 'x@3', 'x@4'], {
        id: 'msg-by-batch-partial-pre',
        name: 'Partial preAction batch action',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 2,
        config: {}
      });

      expect(result).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            { recordRef: 'x@1', disp: 'x@1', status: 'SKIPPED', message: 'Skipped x@1' },
            { recordRef: 'x@3', disp: 'x@3', status: 'SKIPPED', message: 'Skipped x@3' }
          ],
          message: 'M1\nM2'
        }
      });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showResultSpy).toHaveBeenCalledWith(result, expect.any(Object));
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      const dialogBody = showCustomDialogSpy.mock.calls[0][0].body;
      expect(dialogBody.props.type).toBe(ResultTypes.RESULTS);
      expect(dialogBody.props.data.message).toBe('M1\nM2');
      expect(dialogBody.props.data.results).toEqual([
        expect.objectContaining({ nodeRef: 'x@1', message: 'Skipped x@1' }),
        expect.objectContaining({ nodeRef: 'x@3', message: 'Skipped x@3' })
      ]);
    });

    it('execForRecords (byBatch) does not drop earlier chunk partial preActionModule results when a later chunk returns empty results', async () => {
      jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async ({ records }) => {
        if (records[0].id === 'x@1') {
          return {
            preProcessed: true,
            configMerged: false,
            hasError: false,
            results: [{ recordRef: 'x@1', disp: 'x@1', status: 'SKIPPED', message: 'Skipped x@1' }],
            preProcessedRecords: ['x@1']
          };
        }

        return {
          preProcessed: true,
          configMerged: false,
          hasError: false,
          results: [],
          preProcessedRecords: []
        };
      });

      let chunkCall = 0;
      currentHandlerImpl = async () => {
        chunkCall += 1;
        return { type: 'MESSAGE', data: { message: `M${chunkCall}` } };
      };

      const result = await recordActions.execForRecords(['x@1', 'x@2', 'x@3', 'x@4'], {
        id: 'msg-by-batch-partial-pre-empty-second',
        name: 'Partial preAction empty second chunk action',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 2,
        config: {}
      });

      expect(result).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [{ recordRef: 'x@1', disp: 'x@1', status: 'SKIPPED', message: 'Skipped x@1' }],
          message: 'M1\nM2'
        }
      });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.RESULTS);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.message).toBe('M1\nM2');
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.results).toEqual([
        expect.objectContaining({ nodeRef: 'x@1', message: 'Skipped x@1' })
      ]);
    });

    it('execForRecords (byBatch, parallel batches) accumulates partial preActionModule results across parallel workers without overwriting', async () => {
      jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async ({ records }) => {
        const firstId = records[0].id;
        return {
          preProcessed: true,
          configMerged: false,
          hasError: false,
          results: [{ recordRef: firstId, disp: firstId, status: 'SKIPPED', message: `Skipped ${firstId}` }],
          preProcessedRecords: [firstId]
        };
      });

      currentHandlerImpl = async records => ({
        type: 'MESSAGE',
        data: { message: `Handled ${records.map(r => r.id).join(',')}` }
      });

      // 6 records with batchSize=2 -> 3 chunks; chunk(chunks, 2) spawns 2 parallel workers ([c1, c2] and [c3])
      const result = await recordActions.execForRecords(['x@1', 'x@2', 'x@3', 'x@4', 'x@5', 'x@6'], {
        id: 'msg-by-batch-parallel-partial-pre',
        name: 'Parallel partial preAction batch action',
        type: RecordsOnlyExecutor.ACTION_ID,
        execForRecordsBatchSize: 2,
        execForRecordsParallelBatchesCount: 2,
        config: {}
      });

      expect(result.type).toBe(ResultTypes.RESULTS);
      expect(result.data.results).toHaveLength(3);
      expect(result.data.results).toEqual(
        expect.arrayContaining([
          { recordRef: 'x@1', disp: 'x@1', status: 'SKIPPED', message: 'Skipped x@1' },
          { recordRef: 'x@3', disp: 'x@3', status: 'SKIPPED', message: 'Skipped x@3' },
          { recordRef: 'x@5', disp: 'x@5', status: 'SKIPPED', message: 'Skipped x@5' }
        ])
      );
      expect(result.data.message.split('\n').sort()).toEqual(['Handled x@2', 'Handled x@4', 'Handled x@6']);
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.RESULTS);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.results).toHaveLength(3);
    });

    it('execForQuery (direct) displays ActionResultMessage in DialogManager.showCustomDialog', async () => {
      TEST_ACTION_CONFIG.callback = () => ({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });

      const result = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        { ...TEST_ACTION_CONFIG, name: 'Direct query action' }
      );

      expect(result).toEqual({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.MSG);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data).toEqual({ message: 'Line 1\nLine 2' });
    });

    it('execForQuery (execAsForRecords) collects and joins ResultTypes.MSG across pages and shows DetailActionResult instead of generic done', async () => {
      let pageNum = 0;
      jest.spyOn(Records, 'query').mockImplementation(async () => {
        pageNum += 1;
        if (pageNum === 1) {
          return {
            records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
            totalCount: 2
          };
        }
        return {
          records: [{ id: 'emodel/doc@2', _created: '2026-01-02T00:00:00Z' }],
          totalCount: 2
        };
      });

      currentHandlerImpl = async records => ({
        type: 'MESSAGE',
        data: { message: `Page ${records[0].id}` }
      });

      const result = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'query-msg-act',
          name: 'Query msg action',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {}
        }
      );

      expect(result).toEqual({
        type: ResultTypes.MSG,
        data: { message: 'Page emodel/doc@1\nPage emodel/doc@2' }
      });
      expect(showInfoDialogSpy.mock.calls.some(([props]) => props.title === 'success')).toBe(false);
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.MSG);
      expect(showCustomDialogSpy.mock.calls[0][0].body.props.data).toEqual({
        message: 'Page emodel/doc@1\nPage emodel/doc@2'
      });
    });

    it('execForQuery (execAsForRecords) with noResultModal: true still suppresses result modal for ResultTypes.MSG', async () => {
      jest.spyOn(Records, 'query').mockResolvedValueOnce({
        records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
        totalCount: 1
      });
      currentHandlerImpl = async () => ({
        type: 'MESSAGE',
        data: { message: 'Hidden message' }
      });

      const result = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'query-msg-silent-act',
          name: 'Query silent msg action',
          type: RecordsOnlyExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: { noResultModal: true }
        }
      );

      expect(result).toBe(false);
      expect(showInfoDialogSpy.mock.calls.some(([props]) => props.title === 'success')).toBe(false);
      expect(showResultSpy).not.toHaveBeenCalled();
      expect(showCustomDialogSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['MSG then RESULTS', true],
      ['RESULTS then MSG', false]
    ])(
      'execForQuery (execAsForRecords) mixed MSG + RESULTS across 2 pages (%s) preserves both results and message',
      async (_label, msgFirst) => {
        let pageNum = 0;
        jest.spyOn(Records, 'query').mockImplementation(async () => {
          pageNum += 1;
          if (pageNum === 1) {
            return {
              records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
              totalCount: 2
            };
          }
          return {
            records: [{ id: 'emodel/doc@2', _created: '2026-01-02T00:00:00Z' }],
            totalCount: 2
          };
        });

        currentHandlerImpl = async records => {
          const isMsgPage = msgFirst ? records[0].id === 'emodel/doc@1' : records[0].id === 'emodel/doc@2';

          if (isMsgPage) {
            return { type: 'MESSAGE', data: { message: 'Page message\nSecond line' } };
          }

          return {
            type: ResultTypes.RESULTS,
            data: {
              results: [{ recordRef: records[0].id, disp: records[0].id, status: 'OK', message: 'Row ok' }]
            }
          };
        };

        const expectedRowId = msgFirst ? 'emodel/doc@2' : 'emodel/doc@1';
        const result = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: `query-mixed-msg-results-${msgFirst}`,
            name: 'Mixed query action',
            type: RecordsOnlyExecutor.ACTION_ID,
            execForRecordsBatchSize: 1,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(result).toEqual({
          type: ResultTypes.RESULTS,
          data: {
            results: [{ recordRef: expectedRowId, disp: expectedRowId, status: 'OK', message: 'Row ok' }],
            message: 'Page message\nSecond line'
          }
        });
        expect(showInfoDialogSpy.mock.calls.some(([props]) => props.title === 'success')).toBe(false);
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(result, expect.any(Object));
        expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.type).toBe(ResultTypes.RESULTS);
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.message).toBe('Page message\nSecond line');
        expect(showCustomDialogSpy.mock.calls[0][0].body.props.data.results).toEqual([
          expect.objectContaining({ nodeRef: expectedRowId, message: 'Row ok' })
        ]);
      }
    );
  });
});
