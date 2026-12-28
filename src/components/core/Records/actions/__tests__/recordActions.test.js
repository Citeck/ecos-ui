/**
 * @jest-environment jsdom
 */
import Records, { configure } from '@citeck/records-core';
import { getConfig } from '@citeck/records-core/config';
import i18next from 'i18next';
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

import { RecordActionsApi } from '@/api/recordActions';
import DialogManager from '@/components/common/dialogs/Manager';
import * as util from '@/helpers/util';
import { runSaga } from 'redux-saga';
import { NotificationManager } from '@/services/notifications';
import * as actionUtils from '../util/actionUtils';
import { isErrorNotified, markErrorNotified } from '../util/errorUtils';
import TransformAction from '../handler/executor/TransformAction';
import DeleteAction from '../handler/executor/DeleteAction';
import SetTaskAssignee from '../handler/executor/workflow/SetTaskAssignee';
import { backExecuteAction } from '@/actions/recordActions';
import { sagaExecuteAction } from '@/sagas/recordActions';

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

  describe('Unified error notification, deduplication, timeout isolation, and cancellation hygiene', () => {
    class UnifiedErrorTestExecutor extends ActionsExecutor {
      static ACTION_ID = 'unified-error-test-executor';

      constructor(implGetter) {
        super();
        this._implGetter = implGetter;
      }

      async execForRecord(record, action, context) {
        return this._implGetter().execForRecord(record, action, context);
      }

      async execForRecords(records, action, context) {
        return this._implGetter().execForRecords(records, action, context);
      }

      async execForQuery(query, action, context) {
        return this._implGetter().execForQuery(query, action, context);
      }
    }

    let impl;

    beforeAll(() => {
      actionsRegistry.register(new UnifiedErrorTestExecutor(() => impl));
      actionsRegistry.register(new TransformAction());
      actionsRegistry.register(new DeleteAction());
      actionsRegistry.register(new SetTaskAssignee());
    });

    beforeEach(() => {
      impl = {
        execForRecord: async () => true,
        execForRecords: async () => true,
        execForQuery: async () => true
      };
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('execForRecord notifies ONCE with ProblemDetail detail when TransformAction fails, marks error notified, and rethrows', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: { get: () => 'application/problem+json' },
        text: () => Promise.resolve(JSON.stringify({ detail: 'Неподдерживаемый формат файла' }))
      });

      try {
        let caught;
        try {
          await recordActions.execForRecord('emodel/doc@1', { id: 'tfm-act', type: TransformAction.ACTION_ID, config: {} });
        } catch (e) {
          caught = e;
        }

        expect(caught).toBeInstanceOf(Error);
        expect(caught.message).toBe('Неподдерживаемый формат файла');
        expect(isErrorNotified(caught)).toBe(true);
        expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
        expect(notifyFailureSpy).toHaveBeenCalledWith('Неподдерживаемый формат файла');
      } finally {
        fetchSpy.mockRestore();
        consoleErrorSpy.mockRestore();
      }
    });

    it('execForRecord sanitizes unsafe errors (HTML, stack traces, TypeError, serialized JSON) to localized fallback', async () => {
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const fallback = util.t('record-action.msg.error.text');

      const unsafeErrors = [
        new Error('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>'),
        new Error('java.lang.NullPointerException\n\tat ru.citeck.Service.run(Service.java:10)'),
        new TypeError("Cannot read properties of undefined (reading 'foo')"),
        new Error('{"status":500,"error":"Internal Server Error"}')
      ];

      for (const err of unsafeErrors) {
        notifyFailureSpy.mockClear();
        impl.execForRecord = async () => {
          throw err;
        };

        await expect(
          recordActions.execForRecord('emodel/doc@1', { id: 'unsafe-act', type: UnifiedErrorTestExecutor.ACTION_ID, config: {} })
        ).rejects.toBe(err);

        expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
        expect(notifyFailureSpy).toHaveBeenCalledWith(fallback);
        expect(isErrorNotified(err)).toBe(true);
      }
    });

    it('does not show duplicate notifications across nested execForRecord calls or RecordActionsApi.executeAction', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const rootErr = new Error('Nested action failed');

      let depth = 0;
      impl.execForRecord = async (record, action) => {
        depth += 1;
        if (depth === 1) {
          return recordActions.execForRecord(record.id, action);
        }
        throw rootErr;
      };

      const api = new RecordActionsApi();
      const apiResult = await api.executeAction({
        records: 'emodel/doc@1',
        action: { id: 'nested-act', type: UnifiedErrorTestExecutor.ACTION_ID, config: {} }
      });

      expect(apiResult).toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Nested action failed');
      expect(isErrorNotified(rootErr)).toBe(true);
      consoleErrorSpy.mockRestore();
    });

    it('RecordActionsApi.executeAction notifies once if underlying rejection was not yet notified and skips silent false rejections', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const api = new RecordActionsApi();

      const unnotifiedErr = new Error('Direct rejection');
      const execSpy = jest.spyOn(recordActions, 'execForRecord').mockRejectedValueOnce(unnotifiedErr);

      const res1 = await api.executeAction({ records: 'emodel/doc@1', action: { type: 'any' } });
      expect(res1).toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Direct rejection');
      expect(isErrorNotified(unnotifiedErr)).toBe(true);

      notifyFailureSpy.mockClear();
      execSpy.mockRejectedValueOnce(false);
      const res2 = await api.executeAction({ records: 'emodel/doc@1', action: { type: 'any' } });
      expect(res2).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });

    it('does not notify on successful false return (TransformAction download), confirm cancel, DeleteAction dialog/cancel, or SetTaskAssignee Promise.reject(false)', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const updateSpy = jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      // 1. Successful TransformAction download returns false -> 0 error notifications
      const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ result: 'emodel/temp-file@ok' })
      });
      const tfmRes = await recordActions.execForRecord('emodel/doc@1', { id: 'tfm-ok', type: TransformAction.ACTION_ID, config: {} });
      expect(tfmRes).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      // 2. Confirm dialog cancel -> 0 error notifications
      jest.spyOn(recordActions.constructor, '_checkConfirmAction').mockResolvedValueOnce(false);
      const cancelRes = await recordActions.execForRecord('emodel/doc@1', {
        id: 'cancel-act',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        config: {}
      });
      expect(cancelRes).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      // 3. DeleteAction cancel & DeleteAction own error dialog -> 0 notifyFailure
      jest.spyOn(DialogManager, 'showRemoveDialog').mockImplementationOnce(({ onCancel }) => onCancel());
      const delCancelRes = await recordActions.execForRecord('emodel/doc@1', {
        id: 'del-cancel',
        type: DeleteAction.ACTION_ID,
        config: {}
      });
      expect(delCancelRes).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      jest.spyOn(Records, 'remove').mockRejectedValueOnce(new Error('Cannot delete'));
      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementationOnce(({ onClose }) => onClose());
      const delErrRes = await recordActions.execForRecord('emodel/doc@1', {
        id: 'del-err',
        type: DeleteAction.ACTION_ID,
        config: { withoutConfirm: true }
      });
      expect(delErrRes).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      // 4. SetTaskAssignee calls notifyFailure once itself then returns Promise.reject(false) -> no duplicate notification!
      await expect(
        recordActions.execForRecord('emodel/task@1', { id: 'set-assignee', type: SetTaskAssignee.ACTION_ID, config: {} })
      ).rejects.toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);

      fetchSpy.mockRestore();
      clickSpy.mockRestore();
      updateSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('execForRecords (non-batched) routes ONLY confirmed timeouts to _showTimeoutMessageDialog and notifies + hides preview + rethrows on non-timeout rejections', async () => {
      const previewHide = jest.fn();
      jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const timeoutSpy = jest.spyOn(recordActions.constructor, '_showTimeoutMessageDialog').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);

      // 1. Confirmed timeout (status 504) -> timeout dialog, hide preview, 0 notifyFailure, resolves false
      impl.execForRecords = async () => {
        const err = new Error('Gateway Timeout');
        err.status = 504;
        throw err;
      };
      const timeoutRes = await recordActions.execForRecords(['emodel/doc@1'], {
        id: 'grp-timeout',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        config: {}
      });
      expect(timeoutRes).toBe(false);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      expect(previewHide).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).not.toHaveBeenCalled();

      // 2. Non-timeout rejection -> NO timeout dialog, hides preview, notifies ONCE, rethrows
      timeoutSpy.mockClear();
      previewHide.mockClear();
      notifyFailureSpy.mockClear();
      const nonTimeoutErr = new Error('Server validation failed');
      impl.execForRecords = async () => {
        throw nonTimeoutErr;
      };

      await expect(
        recordActions.execForRecords(['emodel/doc@1'], {
          id: 'grp-fail',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          config: {}
        })
      ).rejects.toBe(nonTimeoutErr);

      expect(timeoutSpy).not.toHaveBeenCalled();
      expect(previewHide).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Server validation failed');
      expect(isErrorNotified(nonTimeoutErr)).toBe(true);

      // 3. Structured { error } result (e.g. RecordsExport) with preProcessedRecords -> NO timeout dialog, shows DetailActionResult
      timeoutSpy.mockClear();
      notifyFailureSpy.mockClear();
      showResultSpy.mockClear();
      jest.spyOn(recordActions.constructor, '_preProcessAction').mockResolvedValueOnce({
        preProcessed: true,
        configMerged: false,
        hasError: false,
        results: [],
        preProcessedRecords: ['emodel/doc@2']
      });
      impl.execForRecords = async () => ({ error: 'Export failed: no columns' });

      const exportErrRes = await recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
        id: 'grp-export-err',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        config: {}
      });

      expect(exportErrRes).toEqual({ error: 'Export failed: no columns' });
      expect(timeoutSpy).not.toHaveBeenCalled();
      expect(notifyFailureSpy).not.toHaveBeenCalled();
      expect(showResultSpy).toHaveBeenCalledTimes(1);
    });

    it('execForRecords (byBatch) hides preview popup, notifies once, and rethrows when a chunk rejects', async () => {
      const previewHide = jest.fn();
      jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const timeoutSpy = jest.spyOn(recordActions.constructor, '_showTimeoutMessageDialog').mockImplementation(() => {});

      const chunkErr = new Error('Batch chunk failed');
      impl.execForRecords = async () => {
        throw chunkErr;
      };

      await expect(
        recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2'], {
          id: 'grp-batch-fail',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          config: {}
        })
      ).rejects.toBe(chunkErr);

      expect(previewHide).toHaveBeenCalledTimes(1);
      expect(timeoutSpy).not.toHaveBeenCalled();
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Batch chunk failed');
    });

    it('execForQuery (plain) notifies once and rethrows on executor rejection, and RecordActionsApi does not duplicate', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const queryErr = new Error('Query action failed');
      impl.execForQuery = async () => {
        throw queryErr;
      };

      const api = new RecordActionsApi();
      const res = await api.executeAction({
        records: { sourceId: 'emodel/doc', query: {} },
        action: { id: 'q-fail', type: UnifiedErrorTestExecutor.ACTION_ID, config: {} }
      });

      expect(res).toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Query action failed');
      consoleErrorSpy.mockRestore();
    });

    it('execForQueryAsForRecords does not show duplicate error dialog when execForRecords rejects, cleans up dialogs, and sanitizes iterator load errors', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const infoDialogs = [];
      const showInfoSpy = jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
        const dialog = { props, hide: jest.fn(), setVisible: jest.fn() };
        infoDialogs.push(dialog);
        return dialog;
      });
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
      const timeoutSpy = jest.spyOn(recordActions.constructor, '_showTimeoutMessageDialog').mockImplementation(() => {});

      // 1. Nested execForRecords rejection -> 1 notifyFailure, 0 error info dialogs, start dialog hidden, rethrown once without duplicate
      jest.spyOn(Records, 'query').mockResolvedValueOnce({
        records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
        totalCount: 1
      });
      const nestedErr = new Error('Inner records execution failed');
      impl.execForRecords = async () => {
        throw nestedErr;
      };

      await expect(
        recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-as-recs-fail',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForRecordsBatchSize: 1,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        )
      ).rejects.toBe(nestedErr);

      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Inner records execution failed');
      expect(infoDialogs[0].hide).toHaveBeenCalledTimes(1);
      expect(infoDialogs.some(d => d.props.title === 'error')).toBe(false);
      expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);

      // 2. Nested execForRecords timeout -> timeout dialog only, no error dialog, no success dialog, returns false
      infoDialogs.length = 0;
      notifyFailureSpy.mockClear();
      timeoutSpy.mockClear();
      jest.spyOn(Records, 'query').mockResolvedValueOnce({
        records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
        totalCount: 2
      });
      impl.execForRecords = async () => {
        const err = new Error('Timed out');
        err.code = 'ETIMEDOUT';
        throw err;
      };

      const timeoutRes = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'q-as-recs-timeout',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {}
        }
      );

      expect(timeoutRes).toBe(false);
      expect(timeoutSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).not.toHaveBeenCalled();
      expect(infoDialogs.some(d => d.props.title === 'error')).toBe(false);
      expect(infoDialogs.some(d => d.props.title === 'success')).toBe(false);

      // 3. Iterator load error with raw HTML -> sanitized fallback in info dialog, no notifyFailure
      infoDialogs.length = 0;
      showInfoSpy.mockClear();
      jest.spyOn(Records, 'query').mockRejectedValueOnce(new Error('<html><body>502 Bad Gateway</body></html>'));

      const htmlErrRes = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'q-as-recs-html-err',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {}
        }
      );

      expect(htmlErrRes).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();
      expect(infoDialogs.some(d => d.props.title === 'error' && d.props.text === util.t('record-action.msg.error.text'))).toBe(true);
      consoleErrorSpy.mockRestore();
    });

    it('sagaExecuteAction skips duplicate notification when an already-notified error reaches catch, and notifies for un-notified errors', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});

      const runExecute = async executeActionImpl => {
        const dispatched = [];
        await runSaga(
          {
            dispatch: action => dispatched.push(action),
            getState: () => ({})
          },
          sagaExecuteAction,
          { api: { recordActions: { executeAction: executeActionImpl } } },
          { payload: { record: 'emodel/doc@1', action: { type: 'transform' }, stateId: 'st-1' } }
        ).done;
        return dispatched;
      };

      // RecordActionsApi.executeAction returns false after failure -> no extra notification in saga
      const dispatchedFalse = await runExecute(jest.fn().mockResolvedValue(false));
      expect(dispatchedFalse).toContainEqual(backExecuteAction({ stateId: 'st-1' }));
      expect(notifyErrorSpy).not.toHaveBeenCalled();

      // Already-notified error reaching saga catch -> no duplicate notification
      const alreadyNotified = markErrorNotified(new Error('Already shown'));
      const dispatched1 = await runExecute(jest.fn().mockRejectedValue(alreadyNotified));
      expect(dispatched1).toContainEqual(backExecuteAction({ stateId: 'st-1' }));
      expect(notifyErrorSpy).not.toHaveBeenCalled();

      // Un-notified error reaching saga catch -> notifies once
      const dispatched2 = await runExecute(jest.fn().mockRejectedValue(new Error('Unexpected saga error')));
      expect(dispatched2).toContainEqual(backExecuteAction({ stateId: 'st-1' }));
      expect(notifyErrorSpy).toHaveBeenCalledTimes(1);

      consoleErrorSpy.mockRestore();
    });

    it.each([
      ['without preProcessedRecords', false],
      ['with preProcessedRecords', true]
    ])(
      'execForQueryAsForRecords (non-batched) handles { error, code: 403 } and { error, code: 504 } without false done-name success (%s)',
      async (_label, withPreProcessed) => {
        const singletonInfoDialog = {
          visible: false,
          props: null,
          history: [],
          hide() {
            this.visible = false;
          },
          setVisible(v) {
            this.visible = Boolean(v);
          }
        };
        jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
          singletonInfoDialog.props = props;
          singletonInfoDialog.visible = true;
          singletonInfoDialog.history.push(props);
          return singletonInfoDialog;
        });
        const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
        const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});
        jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

        if (withPreProcessed) {
          jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async ({ records }, feature) => {
            if (feature === 'execForRecords') {
              return {
                preProcessed: true,
                configMerged: false,
                hasError: false,
                results: [],
                preProcessedRecords: ['emodel/doc@excluded']
              };
            }
            return { preProcessed: false, configMerged: false, hasError: false };
          });
        }

        // 1. Non-timeout { error: 'Forbidden', code: 403 } -> shows error result dialog, NO done-name success dialog
        const querySpy = jest.spyOn(Records, 'query').mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 2
        });
        impl.execForRecords = async () => ({ error: 'Forbidden', code: 403 });

        const forbiddenRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: `q-non-batch-403-${withPreProcessed}`,
            name: 'Server group query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(forbiddenRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: 'Forbidden' }
        });
        expect(querySpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(forbiddenRes, expect.any(Object));
        expect(singletonInfoDialog.history.some(p => p.title === 'success')).toBe(false);
        expect(notifyFailureSpy).not.toHaveBeenCalled();

        // 2. Confirmed timeout { error: 'Gateway Timeout', code: 504 } -> stops iterating, timeout dialog visible after cleanup, returns false
        singletonInfoDialog.history.length = 0;
        singletonInfoDialog.visible = false;
        singletonInfoDialog.props = null;
        showResultSpy.mockClear();
        querySpy.mockReset();
        querySpy.mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 2
        });
        impl.execForRecords = async () => ({ error: 'Gateway Timeout', code: 504 });

        const timeoutRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: `q-non-batch-504-${withPreProcessed}`,
            name: 'Server group query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(timeoutRes).toBe(false);
        expect(querySpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).not.toHaveBeenCalled();
        expect(singletonInfoDialog.history.some(p => p.title === 'success')).toBe(false);
        expect(singletonInfoDialog.visible).toBe(true);
        expect(singletonInfoDialog.props.text).toBe(util.t('records-actions.background-mode.message'));
        expect(notifyFailureSpy).not.toHaveBeenCalled();

        // 3. Ordinary false return still preserves legacy non-error behavior (no error result dialog)
        singletonInfoDialog.history.length = 0;
        singletonInfoDialog.visible = false;
        showResultSpy.mockClear();
        querySpy.mockReset();
        querySpy.mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 1
        });
        impl.execForRecords = async () => false;

        const falseRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: `q-non-batch-false-${withPreProcessed}`,
            name: 'Server group query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: { noResultModal: true }
          }
        );

        expect(falseRes).toBe(false);
        expect(showResultSpy).not.toHaveBeenCalled();
        expect(notifyFailureSpy).not.toHaveBeenCalled();
      }
    );

    it('execForQueryAsForRecords keeps singleton INFO_DIALOG_ID timeout dialog visible when page 1 shows progress and page 2 times out', async () => {
      const singletonInfoDialog = {
        visible: false,
        props: null,
        history: [],
        hide() {
          this.visible = false;
        },
        setVisible(v) {
          this.visible = Boolean(v);
        }
      };
      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
        singletonInfoDialog.props = props;
        singletonInfoDialog.visible = true;
        singletonInfoDialog.history.push(props);
        return singletonInfoDialog;
      });
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});

      let page = 0;
      jest.spyOn(Records, 'query').mockImplementation(async () => {
        page += 1;
        if (page === 1) {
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

      impl.execForRecords = async records => {
        if (records[0].id === 'emodel/doc@1') {
          return true;
        }
        const timeoutErr = new Error('Gateway Timeout');
        timeoutErr.status = 504;
        throw timeoutErr;
      };

      const res = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'q-page2-timeout-singleton',
          name: 'Multi-page action',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {}
        }
      );

      expect(res).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();
      expect(singletonInfoDialog.history.some(p => p.title === 'success')).toBe(false);
      expect(singletonInfoDialog.visible).toBe(true);
      expect(singletonInfoDialog.props.text).toBe(util.t('records-actions.background-mode.message'));
    });

    it('execForQueryAsForRecords hides custom preview/status dialog (separate from INFO_DIALOG_ID) when page 1 returns RESULTS and page 2 throws or cancels', async () => {
      const singletonInfoDialog = {
        visible: false,
        props: null,
        hide() {
          this.visible = false;
        },
        setVisible(v) {
          this.visible = Boolean(v);
        }
      };
      const singletonCustomDialog = {
        visible: false,
        hideCalls: 0,
        hide() {
          this.visible = false;
          this.hideCalls += 1;
        },
        setVisible(v) {
          this.visible = Boolean(v);
          if (!v) {
            this.hideCalls += 1;
          }
        }
      };
      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => {
        singletonInfoDialog.props = props;
        singletonInfoDialog.visible = true;
        return singletonInfoDialog;
      });
      jest.spyOn(DetailActionResult, 'showPreviewRecords').mockImplementation(async () => {
        singletonCustomDialog.visible = true;
        return singletonCustomDialog;
      });
      jest.spyOn(DetailActionResult, 'setStatus').mockImplementation(async () => {
        singletonCustomDialog.visible = true;
        return singletonCustomDialog;
      });
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});

      // Case A: page 1 returns RESULTS, page 2 throws
      let page = 0;
      const querySpy = jest.spyOn(Records, 'query').mockImplementation(async () => {
        page += 1;
        return {
          records: [{ id: `emodel/doc@${page}`, _created: `2026-01-0${page}T00:00:00Z` }],
          totalCount: 2
        };
      });

      const page2Err = new Error('Page 2 exploded');
      impl.execForRecords = async records => {
        if (records[0].id === 'emodel/doc@1') {
          return {
            type: ResultTypes.RESULTS,
            data: { results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' }] }
          };
        }
        throw page2Err;
      };

      await expect(
        recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-page1-results-page2-throw',
            name: 'Batch query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForRecordsBatchSize: 1,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        )
      ).rejects.toBe(page2Err);

      expect(singletonCustomDialog.visible).toBe(false);
      expect(singletonCustomDialog.hideCalls).toBeGreaterThanOrEqual(1);
      expect(singletonInfoDialog.visible).toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Page 2 exploded');

      // Case B: page 1 returns RESULTS, page 2 cancels batchContext
      page = 0;
      singletonCustomDialog.visible = false;
      singletonCustomDialog.hideCalls = 0;
      singletonInfoDialog.visible = false;
      notifyFailureSpy.mockClear();
      querySpy.mockClear();

      impl.execForRecords = async (records, _action, context) => {
        if (records[0].id === 'emodel/doc@1') {
          return {
            type: ResultTypes.RESULTS,
            data: { results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' }] }
          };
        }
        context.batchContext.cancel();
        return false;
      };

      const cancelRes = await recordActions.execForQuery(
        { sourceId: 'emodel/doc', language: 'predicate', query: {} },
        {
          id: 'q-page1-results-page2-cancel',
          name: 'Batch query cancel',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForQueryConfig: { execAsForRecords: true },
          config: {}
        }
      );

      expect(cancelRes).toBe(false);
      expect(singletonCustomDialog.visible).toBe(false);
      expect(singletonCustomDialog.hideCalls).toBeGreaterThanOrEqual(1);
      expect(singletonInfoDialog.visible).toBe(false);
      expect(notifyFailureSpy).not.toHaveBeenCalled();
    });

    it('execForRecords (parallel batches) aborts sibling branches after first rejection without re-opening dialogs or running subsequent chunks', async () => {
      const createDeferred = () => {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        });
        return { promise, resolve, reject };
      };

      const customDialog = {
        visible: false,
        hideCalls: 0,
        hide() {
          this.visible = false;
          this.hideCalls += 1;
        }
      };
      const showPreviewSpy = jest.spyOn(DetailActionResult, 'showPreviewRecords').mockImplementation(async () => {
        customDialog.visible = true;
        return customDialog;
      });
      const setStatusSpy = jest.spyOn(DetailActionResult, 'setStatus').mockImplementation(async () => {
        customDialog.visible = true;
        return customDialog;
      });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});

      const d1 = createDeferred();
      const d3 = createDeferred();
      const executedIds = [];

      impl.execForRecords = async records => {
        const id = records[0].id;
        executedIds.push(id);
        if (id === 'emodel/doc@1') {
          return d1.promise;
        }
        if (id === 'emodel/doc@3') {
          return d3.promise;
        }
        return {
          type: ResultTypes.RESULTS,
          data: { results: [{ recordRef: id, disp: id, status: 'OK', message: '' }] }
        };
      };

      const execPromise = recordActions.execForRecords(['emodel/doc@1', 'emodel/doc@2', 'emodel/doc@3', 'emodel/doc@4'], {
        id: 'parallel-abort-test',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        execForRecordsParallelBatchesCount: 2,
        config: {}
      });

      // Wait until both parallel branches have started their first chunks (doc@1 and doc@3)
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(executedIds).toEqual(['emodel/doc@1', 'emodel/doc@3']);
      expect(showPreviewSpy).toHaveBeenCalledTimes(1); // Only initial preview

      // Branch 1 rejects with an error
      const branch1Err = new Error('Branch 1 failed');
      d1.reject(branch1Err);

      await expect(execPromise).rejects.toBe(branch1Err);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);
      expect(notifyFailureSpy).toHaveBeenCalledWith('Branch 1 failed');
      expect(customDialog.visible).toBe(false);
      expect(customDialog.hideCalls).toBe(1);

      // Now in-flight doc@3 in branch 2 resolves with RESULTS -> MUST NOT re-open dialogs or execute doc@4!
      d3.resolve({
        type: ResultTypes.RESULTS,
        data: { results: [{ recordRef: 'emodel/doc@3', disp: 'Doc 3', status: 'OK', message: '' }] }
      });
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(showPreviewSpy).toHaveBeenCalledTimes(1); // Still only initial preview
      expect(setStatusSpy).not.toHaveBeenCalled();
      expect(customDialog.visible).toBe(false);
      expect(executedIds).toEqual(['emodel/doc@1', 'emodel/doc@3']); // Neither doc@2 nor doc@4 ever executed
    });

    it.each([
      ['without preProcessedRecords', false],
      ['with preProcessedRecords', true]
    ])(
      'direct non-batched execForRecords handles { error, code: 504 }, { error, code: 403 }, and false with at most one dialog (%s)',
      async (_label, withPreProcessed) => {
        const previewHide = jest.fn();
        jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
        jest
          .spyOn(recordActions, '_getActionAllowedInfoForRecords')
          .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
        jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
        const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
        const infoDialogSpy = jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
          props,
          hide: jest.fn(),
          setVisible: jest.fn()
        }));
        const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});

        if (withPreProcessed) {
          jest.spyOn(recordActions.constructor, '_preProcessAction').mockImplementation(async () => ({
            preProcessed: true,
            configMerged: false,
            hasError: false,
            results: [],
            preProcessedRecords: ['emodel/doc@excluded']
          }));
        }

        // 1. 504 timeout object -> closes popupExecution, does NOT call DetailActionResult.showResult, shows ONLY single timeout dialog, returns false
        impl.execForRecords = async () => ({ error: 'Gateway Timeout', code: 504 });
        const timeoutRes = await recordActions.execForRecords(['emodel/doc@1'], {
          id: `direct-504-${withPreProcessed}`,
          type: UnifiedErrorTestExecutor.ACTION_ID,
          config: {}
        });

        expect(timeoutRes).toBe(false);
        expect(previewHide).toHaveBeenCalledTimes(1);
        expect(showResultSpy).not.toHaveBeenCalled();
        expect(infoDialogSpy).toHaveBeenCalledTimes(1);
        expect(infoDialogSpy).toHaveBeenCalledWith({ text: util.t('records-actions.background-mode.message') });
        expect(notifyFailureSpy).not.toHaveBeenCalled();

        // 2. Non-timeout 403 error object -> calls DetailActionResult.showResult ONCE, NO timeout dialog
        previewHide.mockClear();
        showResultSpy.mockClear();
        infoDialogSpy.mockClear();
        impl.execForRecords = async () => ({ error: 'Forbidden', code: 403 });

        const forbiddenRes = await recordActions.execForRecords(['emodel/doc@1'], {
          id: `direct-403-${withPreProcessed}`,
          type: UnifiedErrorTestExecutor.ACTION_ID,
          config: {}
        });

        expect(forbiddenRes).toEqual({ error: 'Forbidden', code: 403 });
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith({ error: 'Forbidden', code: 403 }, expect.any(Object));
        expect(infoDialogSpy).not.toHaveBeenCalled();
        expect(notifyFailureSpy).not.toHaveBeenCalled();

        // 3. Ordinary false -> closes popupExecution, NO DetailActionResult.showResult, NO timeout dialog
        previewHide.mockClear();
        showResultSpy.mockClear();
        infoDialogSpy.mockClear();
        impl.execForRecords = async () => false;

        const falseRes = await recordActions.execForRecords(['emodel/doc@1'], {
          id: `direct-false-${withPreProcessed}`,
          type: UnifiedErrorTestExecutor.ACTION_ID,
          config: {}
        });

        expect(falseRes).toBe(false);
        expect(previewHide).toHaveBeenCalledTimes(1);
        expect(showResultSpy).not.toHaveBeenCalled();
        expect(infoDialogSpy).not.toHaveBeenCalled();
        expect(notifyFailureSpy).not.toHaveBeenCalled();
      }
    );

    it('real DetailActionResult.showPreviewRecords / setStatus do not overwrite or hide a newer unrelated custom dialog when deferred .disp resolves after parallel branch failure', async () => {
      const createDeferred = () => {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => {
          resolve = res;
          reject = rej;
        });
        return { promise, resolve, reject };
      };

      const singletonCustomDialog = {
        visible: false,
        title: null,
        showCalls: [],
        hideCalls: 0,
        hide() {
          this.visible = false;
          this.hideCalls += 1;
        },
        setVisible(v) {
          this.visible = Boolean(v);
          if (!v) {
            this.hideCalls += 1;
          }
        }
      };

      jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(props => {
        singletonCustomDialog.visible = true;
        singletonCustomDialog.title = props.title;
        singletonCustomDialog.showCalls.push(props.title);
        return singletonCustomDialog;
      });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const notifyFailureSpy = jest.spyOn(actionUtils, 'notifyFailure').mockImplementation(() => {});

      // Case A: Branch 2 is awaiting deferred .disp inside REAL DetailActionResult.showPreviewRecords
      const d1 = createDeferred();
      const dispDeferred = createDeferred();
      let loadCallsForDoc3 = 0;

      ['emodel/doc@r5-1', 'emodel/doc@r5-2', 'emodel/doc@r5-3', 'emodel/doc@r5-4'].forEach(id => {
        jest.spyOn(Records.get(id), 'load').mockImplementation(() => {
          if (id === 'emodel/doc@r5-3') {
            loadCallsForDoc3 += 1;
            // 1st call is the initial preview before chunks; 2nd call is inside chunk showPreviewRecords!
            if (loadCallsForDoc3 === 2) {
              return dispDeferred.promise;
            }
          }
          return Promise.resolve(id);
        });
      });

      const executedIds = [];
      impl.execForRecords = async records => {
        const id = records[0].id;
        executedIds.push(id);
        if (id === 'emodel/doc@r5-1') {
          return d1.promise;
        }
        return {
          type: ResultTypes.RESULTS,
          data: { results: [{ recordRef: id, disp: id, status: 'OK', message: '' }] }
        };
      };

      const execPromise = recordActions.execForRecords(['emodel/doc@r5-1', 'emodel/doc@r5-2', 'emodel/doc@r5-3', 'emodel/doc@r5-4'], {
        id: 'parallel-real-preview-race',
        name: 'Failing batch action',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        execForRecordsParallelBatchesCount: 2,
        config: {}
      });

      // Wait until branch 2 (doc@r5-3) has entered real showPreviewRecords and is awaiting deferred .disp
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(executedIds).toEqual(['emodel/doc@r5-1', 'emodel/doc@r5-3']);
      expect(loadCallsForDoc3).toBe(2);

      // Branch 1 rejects -> execForRecords exits and hides its popup
      const branch1Err = new Error('Branch 1 failed mid-preview');
      d1.reject(branch1Err);

      await expect(execPromise).rejects.toBe(branch1Err);
      expect(singletonCustomDialog.visible).toBe(false);
      expect(notifyFailureSpy).toHaveBeenCalledTimes(1);

      // Another unrelated action now opens a new Custom dialog (reusing singletonCustomDialog)
      DialogManager.showCustomDialog({ title: 'Unrelated action dialog' });
      const showCallsBeforeLateDisp = singletonCustomDialog.showCalls.length;
      const hideCallsBeforeLateDisp = singletonCustomDialog.hideCalls;
      expect(singletonCustomDialog.visible).toBe(true);
      expect(singletonCustomDialog.title).toBe('Unrelated action dialog');

      // Now branch 2's deferred .disp resolves -> MUST NOT overwrite or hide the unrelated custom dialog!
      dispDeferred.resolve('Doc R5-3');
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(singletonCustomDialog.visible).toBe(true);
      expect(singletonCustomDialog.title).toBe('Unrelated action dialog');
      expect(singletonCustomDialog.showCalls).toHaveLength(showCallsBeforeLateDisp);
      expect(singletonCustomDialog.hideCalls).toBe(hideCallsBeforeLateDisp);
      expect(executedIds).toEqual(['emodel/doc@r5-1', 'emodel/doc@r5-3']);

      // Case B: Branch 2 is awaiting deferred .disp inside REAL DetailActionResult.setStatus (isQueryRecords with chunkedRecords)
      notifyFailureSpy.mockClear();
      singletonCustomDialog.showCalls.length = 0;
      singletonCustomDialog.hideCalls = 0;
      singletonCustomDialog.visible = false;
      singletonCustomDialog.title = null;

      const d1b = createDeferred();
      const setStatusDispDeferred = createDeferred();
      let setStatusLoadCalls = 0;

      ['emodel/doc@r5b-1', 'emodel/doc@r5b-2', 'emodel/doc@r5b-3', 'emodel/doc@r5b-4'].forEach(id => {
        jest.spyOn(Records.get(id), 'load').mockImplementation(() => {
          if (id === 'emodel/doc@r5b-3') {
            setStatusLoadCalls += 1;
            // 1st call is inside showPreviewRecords; 2nd call is inside setStatus!
            if (setStatusLoadCalls === 2) {
              return setStatusDispDeferred.promise;
            }
          }
          return Promise.resolve(id);
        });
      });

      const executedIdsB = [];
      impl.execForRecords = async records => {
        const id = records[0].id;
        executedIdsB.push(id);
        if (id === 'emodel/doc@r5b-1') {
          return d1b.promise;
        }
        return {
          type: ResultTypes.RESULTS,
          data: { results: [{ recordRef: id, disp: id, status: 'OK', message: '' }] }
        };
      };

      const execPromiseB = recordActions.execForRecords(
        ['emodel/doc@r5b-1', 'emodel/doc@r5b-2', 'emodel/doc@r5b-3', 'emodel/doc@r5b-4'],
        {
          id: 'parallel-real-setstatus-race',
          name: 'Failing query batch action',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          execForRecordsParallelBatchesCount: 2,
          config: {}
        },
        { fromFeature: 'execForQuery' }
      );

      await new Promise(resolve => setTimeout(resolve, 20));
      expect(executedIdsB).toEqual(['emodel/doc@r5b-1', 'emodel/doc@r5b-3']);
      expect(setStatusLoadCalls).toBe(2);

      const branch1ErrB = new Error('Branch 1 failed mid-setStatus');
      d1b.reject(branch1ErrB);

      await expect(execPromiseB).rejects.toBe(branch1ErrB);
      expect(singletonCustomDialog.visible).toBe(false);

      DialogManager.showCustomDialog({ title: 'Unrelated action dialog B' });
      const showCallsBeforeLateDispB = singletonCustomDialog.showCalls.length;
      const hideCallsBeforeLateDispB = singletonCustomDialog.hideCalls;

      setStatusDispDeferred.resolve('Doc R5B-3');
      await new Promise(resolve => setTimeout(resolve, 20));

      expect(singletonCustomDialog.visible).toBe(true);
      expect(singletonCustomDialog.title).toBe('Unrelated action dialog B');
      expect(singletonCustomDialog.showCalls).toHaveLength(showCallsBeforeLateDispB);
      expect(singletonCustomDialog.hideCalls).toBe(hideCallsBeforeLateDispB);
      expect(executedIdsB).toEqual(['emodel/doc@r5b-1', 'emodel/doc@r5b-3']);
    });

    it.each([
      [
        'MSG with status',
        { type: ResultTypes.MSG, data: { status: 'OK', message: 'Processed 10 records' } },
        'OK: Processed 10 records\nForbidden'
      ],
      ['plain MSG without status', { type: 'MESSAGE', data: { message: 'Processed 10 records' } }, 'Processed 10 records\nForbidden']
    ])(
      'execForQueryAsForRecords (non-batched) preserves prior page %s alongside Page 2 { error: "Forbidden", code: 403 }',
      async (_label, page1Result, expectedMessage) => {
        jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
          props,
          hide: jest.fn(),
          setVisible: jest.fn()
        }));
        const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
        jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

        let page = 0;
        const page1Records = Array.from({ length: 10 }, (_, idx) => ({
          id: `emodel/doc@r7-p1-${idx + 1}`,
          _created: `2026-01-01T00:00:${String(idx).padStart(2, '0')}Z`
        }));
        const page2Records = [{ id: 'emodel/doc@r7-p2-1', _created: '2026-01-02T00:00:00Z' }];

        jest.spyOn(Records, 'query').mockImplementation(async () => {
          page += 1;
          if (page === 1) {
            return { records: page1Records, totalCount: 11 };
          }
          return { records: page2Records, totalCount: 11 };
        });

        impl.execForRecords = async records => {
          if (records[0].id === 'emodel/doc@r7-p1-1') {
            return page1Result;
          }
          return { error: 'Forbidden', code: 403 };
        };

        const res = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: `q-msg-then-403-${expectedMessage.length}`,
            name: 'Multi-page MSG then 403',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(page).toBe(2);
        expect(res).toEqual({
          type: ResultTypes.ERROR,
          data: { message: expectedMessage }
        });
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(res, expect.any(Object));
      }
    );

    it('translates DEFAULT_ACTION_ERROR_KEY (not raw key) for unsafe { error: "<b>Forbidden</b>", code: 403 } without double-translating safe server messages', async () => {
      const localizedFallback = 'Ошибка при выполнении действия';
      const origExists = i18next.exists.bind(i18next);
      const origT = i18next.t.bind(i18next);
      const existsSpy = jest.spyOn(i18next, 'exists').mockImplementation(key => {
        if (key === 'record-action.msg.error.text' || key === 'Forbidden') {
          return true;
        }
        return origExists(key);
      });
      const tSpy = jest.spyOn(i18next, 't').mockImplementation((key, ...args) => {
        if (key === 'record-action.msg.error.text') {
          return localizedFallback;
        }
        if (key === 'Forbidden') {
          return 'SHOULD_NOT_TRANSLATE_SAFE_SERVER_MESSAGE';
        }
        return origT(key, ...args);
      });

      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
        props,
        hide: jest.fn(),
        setVisible: jest.fn()
      }));
      const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
      const previewHide = jest.fn();
      jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: previewHide });
      jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: previewHide });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

      try {
        // 1. execForQueryAsForRecords with unsafe HTML error -> translated fallback string, NOT literal key
        jest.spyOn(Records, 'query').mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@r8-1', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 1
        });
        impl.execForRecords = async () => ({ error: '<b>Forbidden</b>', code: 403 });

        const unsafeQueryRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-unsafe-html-403',
            name: 'Unsafe HTML 403',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(unsafeQueryRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: localizedFallback }
        });
        expect(unsafeQueryRes.data.message).not.toBe('record-action.msg.error.text');
        expect(showResultSpy).toHaveBeenCalledWith(unsafeQueryRes, expect.any(Object));

        // 2. execForQueryAsForRecords with safe server message -> preserved as-is, NOT double-translated
        showResultSpy.mockClear();
        jest.spyOn(Records, 'query').mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@r8-2', _created: '2026-01-01T00:00:00Z' }],
          totalCount: 1
        });
        impl.execForRecords = async () => ({ error: 'Forbidden', code: 403 });

        const safeQueryRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-safe-403',
            name: 'Safe 403',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(safeQueryRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: 'Forbidden' }
        });

        // 3. Direct non-batched execForRecords with unsafe HTML error -> passes translated fallback to DetailActionResult.showResult
        showResultSpy.mockClear();
        impl.execForRecords = async () => ({ error: '<b>Forbidden</b>', code: 403 });

        await recordActions.execForRecords(['emodel/doc@r8-3'], {
          id: 'direct-unsafe-html-403',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          config: {}
        });

        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(expect.objectContaining({ error: localizedFallback, code: 403 }), expect.any(Object));

        // 4. Batched execForRecords chunk with unsafe HTML error -> RESULTS row gets translated fallback (not HTML or raw key)
        showResultSpy.mockClear();
        impl.execForRecords = async () => ({ error: '<b>Forbidden</b>', code: 403 });

        const batchUnsafeRes = await recordActions.execForRecords(['emodel/doc@r8-4'], {
          id: 'batch-unsafe-html-403',
          type: UnifiedErrorTestExecutor.ACTION_ID,
          execForRecordsBatchSize: 1,
          config: {}
        });

        expect(batchUnsafeRes).toEqual({
          type: ResultTypes.RESULTS,
          data: {
            results: [{ nodeRef: 'emodel/doc@r8-4', status: 'ERROR', message: localizedFallback }]
          }
        });
      } finally {
        existsSpy.mockRestore();
        tSpy.mockRestore();
      }
    });

    it('batched execForRecords preserves per-record RESULTS and shows timeout dialog when a chunk returns { error, code: 504 }', async () => {
      jest.spyOn(DetailActionResult, 'showPreviewRecords').mockResolvedValue({ hide: jest.fn() });
      jest.spyOn(DetailActionResult, 'setStatus').mockResolvedValue({ hide: jest.fn() });
      jest
        .spyOn(recordActions, '_getActionAllowedInfoForRecords')
        .mockImplementation(allowedRecords => ({ allowedRecords, notAllowedRecords: [] }));
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});
      const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
      const infoDialogSpy = jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
        props,
        hide: jest.fn(),
        setVisible: jest.fn()
      }));

      impl.execForRecords = async records => {
        if (records[0].id === 'emodel/doc@b504-1') {
          return {
            type: ResultTypes.RESULTS,
            data: { results: [{ recordRef: 'emodel/doc@b504-1', disp: 'Doc 1', status: 'OK', message: 'Done' }] }
          };
        }
        return { error: 'Gateway Timeout', code: 504 };
      };

      const res = await recordActions.execForRecords(['emodel/doc@b504-1', 'emodel/doc@b504-2'], {
        id: 'batch-chunk-504',
        type: UnifiedErrorTestExecutor.ACTION_ID,
        execForRecordsBatchSize: 1,
        config: {}
      });

      expect(res).toEqual({
        type: ResultTypes.RESULTS,
        data: {
          results: [
            { recordRef: 'emodel/doc@b504-1', disp: 'Doc 1', status: 'OK', message: 'Done' },
            { nodeRef: 'emodel/doc@b504-2', status: 'ERROR', message: 'Gateway Timeout' }
          ]
        }
      });
      expect(showResultSpy).toHaveBeenCalledTimes(1);
      expect(infoDialogSpy).toHaveBeenCalledTimes(1);
      expect(infoDialogSpy).toHaveBeenCalledWith({ text: util.t('records-actions.background-mode.message') });
    });

    it('preserves long (>1000 chars) aggregated multi-page MSG + { error: "Forbidden", code: 403 } in both return value and DetailActionResult.showResult while still sanitizing raw unmarked ERROR results', async () => {
      const localizedFallback = 'Ошибка при выполнении действия';
      const origExists = i18next.exists.bind(i18next);
      const origT = i18next.t.bind(i18next);
      const existsSpy = jest.spyOn(i18next, 'exists').mockImplementation(key => {
        if (key === 'record-action.msg.error.text') {
          return true;
        }
        return origExists(key);
      });
      const tSpy = jest.spyOn(i18next, 't').mockImplementation((key, ...args) => {
        if (key === 'record-action.msg.error.text') {
          return localizedFallback;
        }
        return origT(key, ...args);
      });

      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
        props,
        hide: jest.fn(),
        setVisible: jest.fn()
      }));
      const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

      try {
        // 1. 25 short MSG pages WITH status (>1000 chars combined) followed by Page 26 { error: 'Forbidden', code: 403 }
        let page = 0;
        const totalMsgPages = 25;
        const querySpy = jest.spyOn(Records, 'query').mockImplementation(async () => {
          page += 1;
          const isErrorPage = page === totalMsgPages + 1;
          const count = isErrorPage ? 1 : 10;
          const records = Array.from({ length: count }, (_, idx) => ({
            id: `emodel/doc@r7long-p${page}-${idx + 1}`,
            _created: `2026-01-${String(page).padStart(2, '0')}T00:00:${String(idx).padStart(2, '0')}Z`
          }));
          return { records, totalCount: totalMsgPages * 10 + 1 };
        });

        impl.execForRecords = async records => {
          const match = records[0].id.match(/@r7long-p(\d+)-/);
          const pageNum = Number(match[1]);
          if (pageNum <= totalMsgPages) {
            return {
              type: ResultTypes.MSG,
              data: {
                status: 'OK',
                message: `Processed batch page ${String(pageNum).padStart(2, '0')} with 10 items successfully`
              }
            };
          }
          return { error: 'Forbidden', code: 403 };
        };

        const expectedMultiPageMessage = [
          ...Array.from(
            { length: totalMsgPages },
            (_, idx) => `OK: Processed batch page ${String(idx + 1).padStart(2, '0')} with 10 items successfully`
          ),
          'Forbidden'
        ].join('\n');
        expect(expectedMultiPageMessage.length).toBeGreaterThan(1000);

        const multiPageRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-long-multipage-msg-403',
            name: 'Long multi-page query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(page).toBe(totalMsgPages + 1);
        expect(multiPageRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: expectedMultiPageMessage }
        });
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(
          { type: ResultTypes.ERROR, data: { message: expectedMultiPageMessage } },
          expect.any(Object)
        );

        // 2. Single 994-char plain MSG (without status) followed by Page 2 { error: 'Forbidden', code: 403 } (combined = 1004 chars)
        showResultSpy.mockClear();
        querySpy.mockReset();
        let page2Case = 0;
        querySpy.mockImplementation(async () => {
          page2Case += 1;
          if (page2Case === 1) {
            return {
              records: Array.from({ length: 10 }, (_, idx) => ({
                id: `emodel/doc@r7plain-p1-${idx + 1}`,
                _created: `2026-02-01T00:00:${String(idx).padStart(2, '0')}Z`
              })),
              totalCount: 11
            };
          }
          return {
            records: [{ id: 'emodel/doc@r7plain-p2-1', _created: '2026-02-02T00:00:00Z' }],
            totalCount: 11
          };
        });

        const longPlainMsg = 'A'.repeat(994);
        impl.execForRecords = async records => {
          if (records[0].id.startsWith('emodel/doc@r7plain-p1-')) {
            return { type: 'MESSAGE', data: { message: longPlainMsg } };
          }
          return { error: 'Forbidden', code: 403 };
        };

        const expectedPlainCombined = `${longPlainMsg}\nForbidden`;
        expect(expectedPlainCombined.length).toBe(1004);

        const plainLongRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-long-plain-msg-403',
            name: 'Long plain MSG query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(plainLongRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: expectedPlainCombined }
        });
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(
          { type: ResultTypes.ERROR, data: { message: expectedPlainCombined } },
          expect.any(Object)
        );

        // 3. Raw unmarked >1000-char or HTML ResultTypes.ERROR returned directly by handler.execForQuery is STILL sanitized
        showResultSpy.mockClear();
        impl.execForQuery = async () => ({
          type: ResultTypes.ERROR,
          data: { message: 'Z'.repeat(1005) }
        });

        await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-raw-long-error',
            name: 'Raw long error query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            config: {}
          }
        );

        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith({ type: ResultTypes.ERROR, data: { message: localizedFallback } }, expect.any(Object));

        showResultSpy.mockClear();
        impl.execForQuery = async () => ({ error: '<b>Bad gateway</b>' });

        await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-raw-html-error',
            name: 'Raw HTML error query',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            config: {}
          }
        );

        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith({ error: localizedFallback }, expect.any(Object));
      } finally {
        existsSpy.mockRestore();
        tSpy.mockRestore();
      }
    });

    it('sanitizes each prior MSG page entry individually when combining into multi-page ResultTypes.ERROR without leaking JVM diagnostics or HTML', async () => {
      const localizedFallback = 'Ошибка при выполнении действия';
      const origExists = i18next.exists.bind(i18next);
      const origT = i18next.t.bind(i18next);
      const existsSpy = jest.spyOn(i18next, 'exists').mockImplementation(key => {
        if (key === 'record-action.msg.error.text') {
          return true;
        }
        return origExists(key);
      });
      const tSpy = jest.spyOn(i18next, 't').mockImplementation((key, ...args) => {
        if (key === 'record-action.msg.error.text') {
          return localizedFallback;
        }
        return origT(key, ...args);
      });

      jest.spyOn(DialogManager, 'showInfoDialog').mockImplementation(props => ({
        props,
        hide: jest.fn(),
        setVisible: jest.fn()
      }));
      const showResultSpy = jest.spyOn(DetailActionResult, 'showResult').mockResolvedValue(true);
      jest.spyOn(recordActions.constructor, '_updateRecords').mockImplementation(() => {});

      try {
        // 1. Page 1 unsafe JVM diagnostic MSG with status 'ERROR' -> Page 2 { error: 'Forbidden', code: 403 }
        let page1Run = 0;
        const querySpy = jest.spyOn(Records, 'query').mockImplementation(async () => {
          page1Run += 1;
          if (page1Run === 1) {
            return {
              records: Array.from({ length: 10 }, (_, idx) => ({
                id: `emodel/doc@r9jvm-p1-${idx + 1}`,
                _created: `2026-03-01T00:00:${String(idx).padStart(2, '0')}Z`
              })),
              totalCount: 11
            };
          }
          return {
            records: [{ id: 'emodel/doc@r9jvm-p2-1', _created: '2026-03-02T00:00:00Z' }],
            totalCount: 11
          };
        });

        impl.execForRecords = async records => {
          if (records[0].id.startsWith('emodel/doc@r9jvm-p1-')) {
            return {
              type: 'MESSAGE',
              data: { status: 'ERROR', message: 'java.lang.Exception: Cannot read /srv/doc' }
            };
          }
          return { error: 'Forbidden', code: 403 };
        };

        const jvmRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-r9-jvm-msg-then-403',
            name: 'Unsafe JVM MSG then 403',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        const expectedJvmMessage = `ERROR: ${localizedFallback}\nForbidden`;
        expect(jvmRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: expectedJvmMessage }
        });
        expect(jvmRes.data.message).not.toContain('java.lang.Exception');
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith({ type: ResultTypes.ERROR, data: { message: expectedJvmMessage } }, expect.any(Object));

        // 2. Page 1 HTML MSG + Page 2 safe MSG ('Accepted') + Page 3 unsafe status MSG + Page 4 long safe MSG (>1000 chars combined) + Page 5 403
        showResultSpy.mockClear();
        querySpy.mockReset();
        let page2Run = 0;
        const totalPages = 5;
        querySpy.mockImplementation(async () => {
          page2Run += 1;
          const count = page2Run === totalPages ? 1 : 10;
          return {
            records: Array.from({ length: count }, (_, idx) => ({
              id: `emodel/doc@r9mix-p${page2Run}-${idx + 1}`,
              _created: `2026-04-0${page2Run}T00:00:${String(idx).padStart(2, '0')}Z`
            })),
            totalCount: (totalPages - 1) * 10 + 1
          };
        });

        const longSafePage4 = 'B'.repeat(980);
        impl.execForRecords = async records => {
          const id = records[0].id;
          if (id.startsWith('emodel/doc@r9mix-p1-')) {
            return { type: 'MESSAGE', data: { message: '<b>Bad</b>' } };
          }
          if (id.startsWith('emodel/doc@r9mix-p2-')) {
            return { type: 'MESSAGE', data: { message: 'Accepted' } };
          }
          if (id.startsWith('emodel/doc@r9mix-p3-')) {
            return { type: 'MESSAGE', data: { status: '<b>BadStatus</b>', message: 'Partial' } };
          }
          if (id.startsWith('emodel/doc@r9mix-p4-')) {
            return { type: 'MESSAGE', data: { message: longSafePage4 } };
          }
          return { error: 'Forbidden', code: 403 };
        };

        const expectedMixedMessage = [localizedFallback, 'Accepted', 'Partial', longSafePage4, 'Forbidden'].join('\n');
        expect(expectedMixedMessage.length).toBeGreaterThan(1000);

        const mixedRes = await recordActions.execForQuery(
          { sourceId: 'emodel/doc', language: 'predicate', query: {} },
          {
            id: 'q-r9-mixed-msg-then-403',
            name: 'Mixed HTML and safe MSG then 403',
            type: UnifiedErrorTestExecutor.ACTION_ID,
            execForQueryConfig: { execAsForRecords: true },
            config: {}
          }
        );

        expect(mixedRes).toEqual({
          type: ResultTypes.ERROR,
          data: { message: expectedMixedMessage }
        });
        expect(mixedRes.data.message).not.toContain('<b>');
        expect(showResultSpy).toHaveBeenCalledTimes(1);
        expect(showResultSpy).toHaveBeenCalledWith(
          { type: ResultTypes.ERROR, data: { message: expectedMixedMessage } },
          expect.any(Object)
        );
      } finally {
        existsSpy.mockRestore();
        tSpy.mockRestore();
      }
    });
  });
});
