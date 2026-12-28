import { applyMiddleware, combineReducers, createStore } from 'redux';
import createSagaMiddleware, { runSaga } from 'redux-saga';

import {
  applyJournalSetting,
  cancelInitJournal,
  cancelReloadGrid,
  getJournalsData,
  getNextPage,
  goToJournalsPage,
  initState,
  reloadGrid,
  resetState,
  runSearch,
  selectJournal,
  selectPreset,
  setForceUpdate,
  setGrid,
  setSearching,
  setUrl
} from '../../actions/journals';
import { reloadBoardData } from '../../actions/kanban';
import { GROUPED_QUERY_MAX_ITEMS, JOURNAL_VIEW_MODE } from '@/components/journals/Journals/constants';
import JournalsService, { PresetsServiceApi } from '@/components/journals/Journals/service';
import { wrapArgs } from '../../helpers/redux';
import journalsReducer from '../../reducers/journals';
import JournalApi from '../__mocks__/journalApi';
import KanbanApi from '../__mocks__/kanbanApi';
import { JournalsApi } from '@/api/journals';
import * as journals from '../journals';
import { t } from '../../helpers/util';
import DialogManager from '@/components/common/dialogs/Manager';
import { NotificationManager } from '@/services/notifications';
import PageService from '@/services/PageService';

jest.mock('@/components/common/dialogs/Manager', () => ({
  __esModule: true,
  default: { showInfoDialog: jest.fn() }
}));

jest.mock('@/services/notifications', () => ({
  NotificationManager: {
    error: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
    info: jest.fn()
  }
}));

const stateId = 'stateId',
  boardId = 'boardId',
  templateId = 'templateId';

const api = {
  kanban: new KanbanApi(),
  journals: new JournalApi()
};

console.error = jest.fn();

beforeEach(() => {
  delete window.location;
  window.location = {};
});

afterEach(() => {
  jest.clearAllMocks();
});

async function wrapRunSaga(sagaFun, payload = {}, state = {}) {
  const dispatched = [];
  const w = wrapArgs(stateId);

  await runSaga(
    {
      dispatch: action => dispatched.push(action),
      getState: () => state
    },
    sagaFun,
    { api, w },
    { payload: { stateId, boardId, templateId, ...payload } }
  ).done;

  return dispatched;
}

describe('journals sagas tests', () => {
  it('sagaToggleViewMode > viewMode is not kanban', async () => {
    const dispatched = await wrapRunSaga(
      journals.sagaToggleViewMode,
      {},
      {
        journals: {
          [stateId]: {
            forceUpdate: true,
            viewMode: JOURNAL_VIEW_MODE.TABLE
          }
        },
        kanban: {
          [stateId]: {
            isFirstLoading: false
          }
        }
      }
    );

    expect(console.error).not.toHaveBeenCalled();
    expect(dispatched).toHaveLength(0);
  });

  it('sagaToggleViewMode > all conditionals are resolved', async () => {
    const dispatched = await wrapRunSaga(
      journals.sagaToggleViewMode,
      { stateId },
      {
        payload: {
          stateId
        },
        journals: {
          [stateId]: {
            forceUpdate: true,
            viewMode: JOURNAL_VIEW_MODE.KANBAN
          }
        },
        kanban: {
          [stateId]: {
            isFirstLoading: false
          }
        }
      }
    );

    const [first, second] = dispatched;

    expect(first.type).toEqual(reloadBoardData().type);
    expect(second.type).toEqual(setForceUpdate().type);

    expect(second.payload._args).toEqual(false);

    expect(console.error).not.toHaveBeenCalled();
    expect(dispatched).toHaveLength(2);
  });
});

describe('getGridData > page size of the records query', () => {
  const pagination = { skipCount: 0, maxItems: 10, page: 1 };
  const columns = [{ attribute: 'priority', dataField: 'priority', type: 'TEXT' }];

  function journalsState(extra = {}) {
    return {
      journals: {
        [stateId]: {
          recordRef: '',
          journalConfig: { id: 'test-journal', typeRef: 'emodel/type@test', columns },
          journalSetting: {},
          grid: { columns },
          grouping: { groupBy: [], columns: [] },
          ...extra
        }
      }
    };
  }

  async function runGetGridData(params, state) {
    await runSaga(
      {
        dispatch: () => {},
        getState: () => state
      },
      journals.getGridData,
      api,
      params,
      stateId
    ).done;
  }

  let getJournalData;

  beforeEach(() => {
    getJournalData = jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [], totalCount: 0 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});
    jest.spyOn(JournalsService, 'resolveColumns').mockResolvedValue(columns);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('a grouped query is capped at GROUPED_QUERY_MAX_ITEMS instead of going out without a page size', async () => {
    const grouping = { groupBy: ['priority'], columns };

    await runGetGridData({ columns, pagination, groupBy: ['priority'], grouping, predicates: [] }, journalsState({ grouping }));

    expect(getJournalData).toHaveBeenCalledTimes(1);
    const settings = getJournalData.mock.calls[0][1];
    expect(settings.groupBy).toEqual(['priority']);
    expect(settings.page).toEqual({ skipCount: 0, page: 1, maxItems: GROUPED_QUERY_MAX_ITEMS });
    expect(GROUPED_QUERY_MAX_ITEMS).toBe(100);
  });

  it('a plain query keeps the pagination the grid asked for', async () => {
    await runGetGridData({ columns, pagination, groupBy: [], predicates: [] }, journalsState());

    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].page).toEqual(pagination);
  });
});

describe('getGridData > category filter from the URL (COREDEV-556)', () => {
  const pagination = { skipCount: 0, maxItems: 10, page: 1 };
  const columns = [{ attribute: 'priority', dataField: 'priority', type: 'TEXT' }];
  const categoryPredicate = { att: 'tree-search:path', t: 'eq', val: 'emodel/category@abc' };

  // The type of this journal carries no `has-category` aspect: records get `has-category:category`
  // one by one (drag&drop into the tree, or the form on create), so the filter must not depend on it.
  const state = {
    journals: {
      [stateId]: {
        recordRef: '',
        journalConfig: { id: 'test-journal', typeRef: 'emodel/type@contract', columns },
        journalSetting: {},
        grid: { columns },
        grouping: { groupBy: [], columns: [] }
      }
    }
  };

  // `window.location` is captured here, at collection time: the global `beforeEach` replaces it with
  // a bare object, and `getSearchParams()` reads `window.location.search`.
  const realLocation = window.location;
  const previousUrl = window.location.href;

  let getJournalData;

  function setUrl(search) {
    window.location = realLocation;
    window.history.replaceState({}, '', `/v2/journals${search}`);
  }

  async function runGetGridData() {
    await runSaga(
      {
        dispatch: () => {},
        getState: () => state
      },
      journals.getGridData,
      api,
      { columns, pagination, groupBy: [], predicates: [] },
      stateId
    ).done;
  }

  beforeEach(() => {
    getJournalData = jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [], totalCount: 0 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});
    jest.spyOn(JournalsService, 'resolveColumns').mockResolvedValue(columns);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.history.replaceState({}, '', previousUrl);
  });

  it('a category ref in the URL is sent as a `tree-search:path` predicate, whatever the type aspects are', async () => {
    setUrl('?journalId=test-journal&recordRef=emodel/category@abc');

    await runGetGridData();

    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].predicates).toEqual([categoryPredicate]);
  });

  it('a non-category recordRef is not turned into a category predicate', async () => {
    setUrl('?journalId=test-journal&recordRef=emodel/some-doc@1');

    await runGetGridData();

    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].predicates).toEqual([]);
  });

  it('the `null` recordRef of the "all records" tree node is not a category', async () => {
    setUrl('?journalId=test-journal&recordRef=null');

    await runGetGridData();

    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].predicates).toEqual([]);
  });

  it('a category ref without a journalId in the URL (a dashboard) adds no predicate', async () => {
    setUrl('?recordRef=emodel/category@abc');

    await runGetGridData();

    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].predicates).toEqual([]);
  });
});

describe('sagaSaveRecords: a failed inline save is visible (COREDEV-466)', () => {
  const rowId = 'workspace://SpacesStore/row-1';
  const column = { attribute: 'summary', dataField: 'summary', type: 'text', attSchema: 'summary' };
  const state = { journals: { [stateId]: { grid: { columns: [column], data: [{ id: rowId, summary: 'old' }], editingRules: {} } } } };

  const run = async journalsApi => {
    const dispatched = [];

    await runSaga(
      { dispatch: action => dispatched.push(action), getState: () => state },
      journals.sagaSaveRecords,
      { api: { journals: { checkRowEditRules: async () => false, ...journalsApi } }, stateId, w: wrapArgs(stateId) },
      { payload: { id: rowId, attributes: { summary: 'new' } } }
    ).done;

    return dispatched.filter(action => action.type === setGrid.toString()).map(action => action.payload._args.data[0]);
  };

  it('shows the server text and puts the old value back when the save fails', async () => {
    const text = 'Изменения строки не прошли внешнюю проверку: Нельзя изменить строку Е';
    const rows = await run({
      saveRecords: async () => {
        throw new Error(text);
      }
    });

    // A modal, not a toast: the toast faded before a long server text could be read
    expect(DialogManager.showInfoDialog).toHaveBeenCalledTimes(1);
    expect(DialogManager.showInfoDialog).toHaveBeenCalledWith({ title: t('journal.inline-edit.save-error'), text });
    expect(NotificationManager.error).not.toHaveBeenCalled();
    expect(rows[0]).toEqual({ id: rowId, summary: 'new' }); // the optimistic put
    expect(rows[rows.length - 1]).toEqual({ id: rowId, summary: 'old', error: 'summary' }); // rolled back and marked
  });

  it('keeps the saved value when only the re-read after a successful save fails', async () => {
    const rows = await run({
      saveRecords: async () => ({}),
      getRecord: async () => {
        throw new Error('re-read failed');
      }
    });

    expect(DialogManager.showInfoDialog).toHaveBeenCalledTimes(1);
    expect(DialogManager.showInfoDialog.mock.calls[0][0].text).toBe('re-read failed');
    expect(rows[rows.length - 1]).toEqual({ id: rowId, summary: 'new' });
  });

  it('shows the generic text alone when the error carries no message', async () => {
    await run({
      saveRecords: async () => {
        throw new Error('');
      }
    });

    expect(DialogManager.showInfoDialog).toHaveBeenCalledTimes(1);
    expect(DialogManager.showInfoDialog).toHaveBeenCalledWith({ title: t('journal.inline-edit.save-error'), text: '' });
  });
});

describe('loadGrid: a header search that matches no column still loads the grid (COREDEV-478)', () => {
  const searchableColumn = (attribute, type) => ({
    attribute,
    dataField: attribute,
    name: attribute,
    type,
    visible: true,
    default: true,
    searchable: true
  });
  const numeric = searchableColumn('amount', 'double');
  const text = searchableColumn('title', 'text');
  const userConfigId = 'shared-settings';

  // `getJournalSharedSettings` short-circuits `getJournalSetting`, keeping the fixture to the
  // search branch under test rather than the whole preset-resolution path.
  const apiWithSharedSettings = columns => ({
    ...api,
    journals: { ...api.journals, checkRowEditRules: async () => false },
    userConfig: { getConfig: async () => ({ id: userConfigId, columns, predicate: {} }) }
  });

  const state = columns => ({
    journals: {
      [stateId]: {
        searching: true, // the search box dispatched `runSearch`, which is what defers the first fetch
        url: { search: '000012' },
        recordRef: '',
        journalConfig: { id: 'test-journal', typeRef: 'emodel/type@test', columns },
        journalSetting: { columns },
        journalSettings: [],
        grid: { columns, data: [{ id: 'stale-row' }], total: 1 },
        grouping: { groupBy: [], columns: [] }
      }
    }
  });

  const run = async columns => {
    const dispatched = [];

    await runSaga(
      { dispatch: action => dispatched.push(action), getState: () => state(columns) },
      journals.loadGrid,
      apiWithSharedSettings(columns),
      { journalConfig: { id: 'test-journal', typeRef: 'emodel/type@test', columns }, stateId, userConfigId },
      wrapArgs(stateId)
    ).done;

    return dispatched;
  };

  let getJournalData;

  beforeEach(() => {
    getJournalData = jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [{ id: 'fresh-row' }], totalCount: 1 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});
    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async columns => columns);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const searching = dispatched => dispatched.filter(action => action.type === setSearching().type).map(action => action.payload._args);
  const grids = dispatched => dispatched.filter(action => action.type === setGrid.toString()).map(action => action.payload._args);

  it('a padded number against only-numeric columns: the grid is fetched unfiltered, not left stale', async () => {
    // `000012` excludes the numeric columns, so there is no search predicate left to fetch with.
    const dispatched = await run([numeric]);

    expect(console.error).not.toHaveBeenCalled();
    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(getJournalData.mock.calls[0][1].filter).toEqual([]); // no search predicate went out
    expect(searching(dispatched)).toEqual([false]); // the spinner stops
    expect(grids(dispatched).some(grid => grid.data)).toBe(true); // fresh rows, not the shallow-merged {}
  });

  it('a text column still searches, and the predicate goes out with the query', async () => {
    const dispatched = await run([text, numeric]);

    expect(console.error).not.toHaveBeenCalled();
    expect(getJournalData).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(getJournalData.mock.calls[0][1].filter)).toContain('000012');
    expect(searching(dispatched)).toEqual([false]);
  });
});

describe('journals root saga > per-stateId cancellation of concurrent grid loads', () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  const flush = async (ticks = 30) => {
    for (let i = 0; i < ticks; i += 1) {
      await Promise.resolve();
    }
  };

  const titleColumn = {
    attribute: 'title',
    dataField: 'title',
    name: 'title',
    type: 'text',
    visible: true,
    default: true,
    searchable: true
  };

  const amountColumn = {
    attribute: 'amount',
    dataField: 'amount',
    name: 'amount',
    type: 'double',
    visible: true,
    default: true,
    hasTotalSumField: true
  };

  const makeJournalConfig = (columns = [titleColumn]) => ({
    id: 'contracts',
    sourceId: 'emodel/contract',
    typeRef: 'emodel/type@contract',
    columns,
    meta: { createVariants: [], actions: [], groupActions: [] }
  });

  const createTestStore = (apiOverrides = {}) => {
    const sagaMiddleware = createSagaMiddleware();
    const rootReducer = combineReducers({
      journals: journalsReducer,
      kanban: (s = {}) => s
    });
    const store = createStore(rootReducer, applyMiddleware(sagaMiddleware));
    const sagaApi = {
      journals: {
        fetchLinkedRefs: jest.fn().mockResolvedValue([]),
        getLsJournalSettingId: jest.fn().mockResolvedValue(''),
        setLsJournalSettingId: jest.fn().mockResolvedValue(undefined),
        checkRowEditRules: jest.fn().mockResolvedValue(false),
        getTotalSum: jest.fn().mockResolvedValue({}),
        ...apiOverrides.journals
      },
      userConfig: {
        getConfig: jest.fn().mockResolvedValue(null),
        ...apiOverrides.userConfig
      }
    };
    const rootTask = sagaMiddleware.run(journals.default, { api: sagaApi });
    return { store, api: sagaApi, rootTask };
  };

  beforeEach(() => {
    jest.spyOn(JournalsService, 'isNotExistsJournal').mockResolvedValue(false);
    jest.spyOn(JournalsService, 'getJournalConfig').mockResolvedValue(makeJournalConfig());
    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => cols || []);
    jest.spyOn(PresetsServiceApi, 'getJournalPresets').mockResolvedValue([]);
    jest.spyOn(PageService, 'changeUrlLink').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('cancels slow initial initJournal (in getGridEditingRules) when a search initJournal starts on the same stateId', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const editRules1 = deferred();
    const { store, rootTask } = createTestStore({
      journals: {
        checkRowEditRules: jest.fn(rowId => (rowId === 'row-1' ? editRules1.promise : Promise.resolve(false)))
      }
    });

    const unfilteredRows = Array.from({ length: 16 }, (_, i) => ({ id: `row-${i + 1}`, title: `Contract ${i + 1}` }));
    const filteredRows = [{ id: 'row-match', title: 'Contract NEEDLE' }];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      if (JSON.stringify(settings.filter || []).includes('NEEDLE')) {
        return { records: filteredRows, totalCount: 1 };
      }
      return { records: unfilteredRows, totalCount: 911 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // Progressive first render: rows are visible and loadingGrid is false while #1 awaits editingRules
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);
    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].grid.total).toBe(911);

    // User triggers search while #1 is still in getGridEditingRules
    store.dispatch(runSearch({ stateId: tabId, text: 'NEEDLE' }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].grid.total).toBe(1);
    expect(store.getState().journals[tabId].grid.data).toEqual(filteredRows);
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    // Late resolution of #1 must not overwrite the filtered grid
    editRules1.resolve(false);
    await flush();

    expect(store.getState().journals[tabId].grid.total).toBe(1);
    expect(store.getState().journals[tabId].grid.data).toEqual(filteredRows);
    expect(console.error).not.toHaveBeenCalled();

    rootTask.cancel();
  });

  it('cancels initial initJournal stuck in getRecordActions without firing a duplicate search fetch', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const actions1 = deferred();
    const { store, rootTask } = createTestStore();

    const unfilteredRows = [{ id: 'row-1', title: 'Contract 1' }];
    const filteredRows = [{ id: 'row-match', title: 'Contract NEEDLE' }];

    const getJournalData = jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      if (JSON.stringify(settings.filter || []).includes('NEEDLE')) {
        return { records: filteredRows, totalCount: 1 };
      }
      return { records: unfilteredRows, totalCount: 100 };
    });

    let actionsCall = 0;
    jest.spyOn(JournalsService, 'getRecordActions').mockImplementation(() => {
      actionsCall += 1;
      return actionsCall === 1 ? actions1.promise : Promise.resolve({});
    });

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    store.dispatch(runSearch({ stateId: tabId, text: 'NEEDLE' }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    actions1.resolve({});
    await flush();

    // Exactly two getJournalData calls total (initial #1 + search #2), no duplicate from cancelled #1
    expect(getJournalData).toHaveBeenCalledTimes(2);
    expect(store.getState().journals[tabId].grid.data).toEqual(filteredRows);
    expect(store.getState().journals[tabId].grid.total).toBe(1);

    rootTask.cancel();
  });

  it('cancels initial initJournal stuck in getColumnsSum so unfiltered footer sum cannot overwrite filtered sum', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const sum1 = deferred();
    const sum2 = deferred();
    let sumCall = 0;

    jest.spyOn(JournalsService, 'getJournalConfig').mockResolvedValue(makeJournalConfig([titleColumn, amountColumn]));
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      if (JSON.stringify(settings.filter || []).includes('NEEDLE')) {
        return { records: [{ id: 'row-match', title: 'NEEDLE', amount: 50 }], totalCount: 1, query: { sourceId: 'emodel/contract' } };
      }
      return { records: [{ id: 'row-1', title: 'Other', amount: 9000 }], totalCount: 911, query: { sourceId: 'emodel/contract' } };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore({
      journals: {
        getTotalSum: jest.fn(() => {
          sumCall += 1;
          return sumCall === 1 ? sum1.promise : sum2.promise;
        })
      }
    });

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(true);

    // Search starts while #1 is waiting in getColumnsSum
    store.dispatch(runSearch({ stateId: tabId, text: 'NEEDLE' }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // #2 resolves its filtered sum first
    sum2.resolve({ 'sum(amount)': 50 });
    await flush();
    expect(store.getState().journals[tabId].footerValue).toEqual({ amount: 50 });

    // Late resolution of #1's unfiltered sum must be ignored and produce no error toast
    sum1.resolve({ 'sum(amount)': 9000 });
    await flush();
    expect(store.getState().journals[tabId].footerValue).toEqual({ amount: 50 });
    expect(NotificationManager.error).not.toHaveBeenCalled();

    rootTask.cancel();
  });

  it('cancels in-flight initJournal when reloadGrid (sort/filter) runs and keeps loading flags owned by reloadGrid', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const actions1 = deferred();
    const data2 = deferred();

    let dataCall = 0;
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(() => {
      dataCall += 1;
      if (dataCall === 1) {
        return Promise.resolve({ records: [{ id: 'row-1', title: 'ZZZ' }], totalCount: 911 });
      }
      return data2.promise;
    });

    let actionsCall = 0;
    jest.spyOn(JournalsService, 'getRecordActions').mockImplementation(() => {
      actionsCall += 1;
      return actionsCall === 1 ? actions1.promise : Promise.resolve({});
    });

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // User clicks column sort while #1 is in getRecordActions
    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'title', ascending: true }] })));
    await flush();

    // Cancellation of #1 must NOT prematurely clear loading/loadingGrid while reloadGrid #2 is in flight
    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].loadingGrid).toBe(true);

    // #2 finishes, then #1's stale actions promise resolves
    data2.resolve({ records: [{ id: 'sorted-1', title: 'AAA' }], totalCount: 911 });
    await flush();
    actions1.resolve({});
    await flush();

    expect(store.getState().journals[tabId].grid.data[0].id).toBe('sorted-1');
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('cancels earlier reloadGrid on a second reloadGrid or selectPreset without prematurely clearing loading', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const reload1 = deferred();
    const reload2 = deferred();
    const presetData = deferred();

    let callNum = 0;
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(() => {
      callNum += 1;
      if (callNum === 1) return reload1.promise;
      if (callNum === 2) return reload2.promise;
      return presetData.promise;
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'title', ascending: true }] })));
    await flush();

    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'title', ascending: false }] })));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].loadingGrid).toBe(true);

    // Preset selection cancels reload2 and keeps loaders active until preset load finishes
    store.dispatch(selectPreset(w('')));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].loadingGrid).toBe(true);

    reload1.resolve({ records: [{ id: 'from-reload-1' }], totalCount: 1 });
    reload2.resolve({ records: [{ id: 'from-reload-2' }], totalCount: 1 });
    await flush();

    // Still loading presetData; stale reload1/reload2 neither wrote data nor cleared loaders
    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].loadingGrid).toBe(true);
    expect(store.getState().journals[tabId].grid.data).toEqual([]);

    presetData.resolve({ records: [{ id: 'from-preset' }], totalCount: 1 });
    await flush();

    expect(store.getState().journals[tabId].grid.data[0].id).toBe('from-preset');
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('isolates cancellation per stateId: reload or cancel on stateId A does not cancel stateId B', async () => {
    const stateA = 'tab-a';
    const stateB = 'tab-b';
    const wA = wrapArgs(stateA);
    const wB = wrapArgs(stateB);

    const dataA = deferred();
    const dataB = deferred();
    const startedIds = [];

    jest
      .spyOn(JournalsService, 'getJournalConfig')
      .mockImplementation(journalId => Promise.resolve({ ...makeJournalConfig(), id: journalId, sourceId: `emodel/${journalId}` }));

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(cfg => {
      startedIds.push(cfg.id);
      if (cfg.id === 'journal-a') {
        return dataA.promise;
      }
      return dataB.promise;
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: stateA }));
    store.dispatch(initState({ stateId: stateB }));
    store.dispatch(setUrl(wA({ journalId: 'journal-a' })));
    store.dispatch(setUrl(wB({ journalId: 'journal-b' })));

    store.dispatch(getJournalsData(wB({ force: false })));
    store.dispatch(getJournalsData(wA({ force: false })));
    await flush();

    // Both independent requests must actually be in flight before cancelling A
    expect(startedIds).toEqual(['journal-b', 'journal-a']);

    // Explicit stateId-scoped cancel on A must cancel A and reset A's loaders, leaving B untouched
    store.dispatch(cancelReloadGrid(wA()));
    await flush();

    expect(store.getState().journals[stateA].loading).toBe(false);
    expect(store.getState().journals[stateA].loadingGrid).toBe(false);
    expect(store.getState().journals[stateB].loading).toBe(true);
    expect(store.getState().journals[stateB].loadingGrid).toBe(true);

    // Resolving A after cancel does nothing; resolving B finishes B normally
    dataA.resolve({ records: [{ id: 'row-a' }], totalCount: 1 });
    dataB.resolve({ records: [{ id: 'row-b' }], totalCount: 1 });
    await flush();

    expect(store.getState().journals[stateA].grid.data).toEqual([]);
    expect(store.getState().journals[stateB].grid.data).toEqual([{ id: 'row-b' }]);
    expect(store.getState().journals[stateB].loading).toBe(false);
    expect(store.getState().journals[stateB].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('resetState(string stateId) cancels in-flight grid load for that stateId', async () => {
    const tabId = 'dashlet-1';
    const w = wrapArgs(tabId);
    const pendingData = deferred();

    jest.spyOn(JournalsService, 'getJournalData').mockReturnValue(pendingData.promise);
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    store.dispatch(resetState(tabId));
    await flush();

    pendingData.resolve({ records: [{ id: 'stale-after-reset' }], totalCount: 1 });
    await flush();

    expect(store.getState().journals[tabId].grid.data).toEqual([]);

    rootTask.cancel();
  });

  it('clears searching flag and stale grid.search when search is cleared or removed via URL navigation', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);

    const getJournalData = jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      if (JSON.stringify(settings.filter || []).includes('NEEDLE')) {
        return { records: [{ id: 'row-match', title: 'NEEDLE' }], totalCount: 1 };
      }
      return { records: [{ id: 'row-all', title: 'All' }], totalCount: 50 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // 1. Search with text
    store.dispatch(runSearch({ stateId: tabId, text: 'NEEDLE' }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].grid.search).toBe('NEEDLE');
    expect(store.getState().journals[tabId].searching).toBe(false);
    expect(store.getState().journals[tabId].grid.total).toBe(1);

    // 2. Navigate back (URL no longer has search, without runSearch clearing grid.search)
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].grid.search).toBe('');
    expect(store.getState().journals[tabId].grid.total).toBe(50);

    // 3. Explicit search clear via runSearch('') resets searching to false
    store.dispatch(setSearching(w(true)));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].searching).toBe(false);
    // And journals with 0 presets do not re-fetch presets on subsequent non-force searches
    expect(PresetsServiceApi.getJournalPresets).toHaveBeenCalledTimes(1);
    expect(getJournalData).toHaveBeenCalled();

    rootTask.cancel();
  });

  it('commits journalConfig and journalSettings atomically so cancelling mid-presets still loads both on retry', async () => {
    const tabId = 'contracts-tab';
    const w = wrapArgs(tabId);
    const presets1 = deferred();
    const presets2 = deferred();

    let presetCalls = 0;
    jest.spyOn(PresetsServiceApi, 'getJournalPresets').mockImplementation(() => {
      presetCalls += 1;
      return presetCalls === 1 ? presets1.promise : presets2.promise;
    });
    jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [{ id: 'r1', title: 'A' }], totalCount: 1 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // #1 is blocked inside getJournalPresets; journalConfig must not have been committed prematurely
    expect(store.getState().journals[tabId].journalConfig.id).toBeUndefined();

    // #2 arrives with force: false -> still reloads config and presets cleanly
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    presets2.resolve([{ id: 'preset-1', name: 'My preset', settings: {} }]);
    presets1.resolve([]);
    await flush();

    expect(store.getState().journals[tabId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[tabId].journalSettings.some(p => p.id === 'preset-1')).toBe(true);

    rootTask.cancel();
  });

  it('clears both loading and loadingGrid when getNextPage replaces an in-flight initJournal', async () => {
    const tabId = 'preview-tab';
    const w = wrapArgs(tabId);
    const editRules1 = deferred();

    jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [{ id: 'r1', title: 'Row 1' }], totalCount: 20 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore({
      journals: {
        checkRowEditRules: jest.fn(() => editRules1.promise)
      }
    });

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(true);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    // getNextPage cancels initJournal and must not leave loading stuck at true
    store.dispatch(getNextPage(w({})));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    editRules1.resolve(false);
    await flush();

    rootTask.cancel();
  });

  it('cancels in-flight initJournalSettingData on applyJournalSetting so late resolveColumns does not overwrite applied settings', async () => {
    const tabId = 'settings-race-tab';
    const w = wrapArgs(tabId);
    const settingResolve = deferred();
    let resolveCall = 0;

    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => {
      resolveCall += 1;
      // Call #1 is inside getJournalSetting; call #2 is inside sagaInitJournalSettingData
      if (resolveCall === 2) {
        return settingResolve.promise;
      }
      return cols || [];
    });
    jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [{ id: 'r1', title: 'Row 1' }], totalCount: 1 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // initJournalSettingData is suspended on resolveColumns call #2
    expect(resolveCall).toBeGreaterThanOrEqual(2);
    expect(store.getState().journals[tabId].originGridSettings.columnsSetup.columns).toEqual([]);

    // User applies custom filter & sort while initJournalSettingData is still in flight
    const appliedPredicate = { t: 'and', val: [{ t: 'eq', att: 'title', val: 'Filtered' }] };
    const appliedSortBy = [{ attribute: 'title', ascending: true }];
    store.dispatch(
      applyJournalSetting(
        w({
          settings: {
            columns: [titleColumn],
            groupBy: [],
            sortBy: appliedSortBy,
            predicate: appliedPredicate,
            grouping: { needCount: false, columns: [], groupBy: [] }
          }
        })
      )
    );
    await flush();

    expect(store.getState().journals[tabId].predicate).toEqual(appliedPredicate);
    expect(store.getState().journals[tabId].columnsSetup.sortBy).toEqual(appliedSortBy);

    // Late resolveColumns from the cancelled initJournalSettingData must NOT overwrite applied settings
    settingResolve.resolve([titleColumn]);
    await flush();

    expect(store.getState().journals[tabId].predicate).toEqual(appliedPredicate);
    expect(store.getState().journals[tabId].columnsSetup.sortBy).toEqual(appliedSortBy);
    expect(store.getState().journals[tabId].originGridSettings.columnsSetup.columns).toEqual([]);

    rootTask.cancel();
  });

  it('cancels in-flight initJournalSettingData on cancelInitJournal, whereas reloadGrid lets it finish', async () => {
    const tabId = 'settings-cancel-tab';
    const w = wrapArgs(tabId);
    const settingResolve1 = deferred();
    let resolveCall = 0;

    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => {
      resolveCall += 1;
      // Call #1 is inside getJournalSetting; call #2 is inside sagaInitJournalSettingData
      if (resolveCall === 2) {
        return settingResolve1.promise;
      }
      return cols || [];
    });
    jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({ records: [{ id: 'r1', title: 'Row 1' }], totalCount: 1 });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(resolveCall).toBeGreaterThanOrEqual(2);
    expect(store.getState().journals[tabId].originGridSettings.columnsSetup.columns).toEqual([]);

    // reloadGrid (e.g. quick sort/pagination) must NOT cancel initJournalSettingData
    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'title', ascending: false }] })));
    await flush();

    settingResolve1.resolve([titleColumn]);
    await flush();

    expect(store.getState().journals[tabId].originGridSettings.columnsSetup.columns).toHaveLength(1);

    // Explicit cancelInitJournal MUST cancel an in-flight initJournalSettingData
    const settingResolve2 = deferred();
    let resolveCall2 = 0;
    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => {
      resolveCall2 += 1;
      if (resolveCall2 === 2) {
        return settingResolve2.promise;
      }
      return cols || [];
    });

    const tabId2 = 'settings-cancel-tab-2';
    const w2 = wrapArgs(tabId2);
    store.dispatch(initState({ stateId: tabId2 }));
    store.dispatch(setUrl(w2({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w2({ force: false })));
    await flush();

    expect(resolveCall2).toBeGreaterThanOrEqual(2);
    expect(store.getState().journals[tabId2].originGridSettings.columnsSetup.columns).toEqual([]);

    store.dispatch(cancelInitJournal(w2()));
    await flush();

    settingResolve2.resolve([titleColumn]);
    await flush();

    expect(store.getState().journals[tabId2].originGridSettings.columnsSetup.columns).toEqual([]);

    rootTask.cancel();
  });

  it('ignores stale reloadGrid, selectPreset, and goToJournalsPage during selectJournal instead of reloading the old journal', async () => {
    const dashletId = 'dashlet-switch';
    const w = wrapArgs(dashletId);
    const configBDeferred = deferred();

    const configA = {
      ...makeJournalConfig(),
      id: 'journal-a',
      sourceId: 'emodel/journal-a'
    };
    const configB = {
      ...makeJournalConfig(),
      id: 'journal-b',
      sourceId: 'emodel/journal-b'
    };

    jest.spyOn(JournalsService, 'getJournalConfig').mockImplementation(journalId => {
      if (journalId === 'journal-b') {
        return configBDeferred.promise;
      }
      return Promise.resolve(configA);
    });

    const dataRequests = [];
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (cfg, settings) => {
      dataRequests.push({ configId: cfg.id, sourceId: settings.customSourceId, sortBy: settings.sortBy });
      if (cfg.id === 'journal-b') {
        return { records: [{ id: 'b-1', title: 'Row B' }], totalCount: 1 };
      }
      return { records: [{ id: 'a-1', title: 'Row A' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    // 1. Load journal A initially
    store.dispatch(initState({ stateId: dashletId }));
    store.dispatch(setUrl(w({ journalId: 'journal-a' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[dashletId].journalConfig.id).toBe('journal-a');
    expect(store.getState().journals[dashletId].grid.data[0].id).toBe('a-1');
    expect(dataRequests).toHaveLength(1);

    // 2. Switch to journal B (blocked on config B); stale actions from journal A arrive while switching
    store.dispatch(selectJournal(w('journal-b')));
    await flush();
    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'stale-a-col', ascending: false }] })));
    store.dispatch(selectPreset(w('preset-from-a')));
    store.dispatch(goToJournalsPage(w({ id: 'group-from-a' })));
    await flush();

    // Stale actions must NOT cancel selectJournal or fetch journal A again
    expect(dataRequests).toHaveLength(1);

    // 3. Config B resolves -> journal B loads cleanly in a single fetch with no stale sort/columns from A
    configBDeferred.resolve(configB);
    await flush();

    expect(store.getState().journals[dashletId].journalConfig.id).toBe('journal-b');
    expect(store.getState().journals[dashletId].grid.sourceId).toBe('emodel/journal-b');
    expect(store.getState().journals[dashletId].grid.data[0].id).toBe('b-1');
    expect(store.getState().journals[dashletId].loading).toBe(false);
    expect(store.getState().journals[dashletId].loadingGrid).toBe(false);
    expect(dataRequests).toEqual([
      { configId: 'journal-a', sourceId: 'emodel/journal-a', sortBy: [] },
      { configId: 'journal-b', sourceId: 'emodel/journal-b', sortBy: [] }
    ]);

    rootTask.cancel();
  });

  it('reloads the newly selected journal cleanly (including footer sum and explicit search/pagination) after a failed selectJournal', async () => {
    const dashletId = 'dashlet-switch-fail';
    const w = wrapArgs(dashletId);

    const amountColumn = {
      attribute: 'amount',
      dataField: 'amount',
      name: 'amount',
      type: 'number',
      visible: true,
      default: true,
      hasTotalSumField: true
    };
    const configA = {
      ...makeJournalConfig(),
      id: 'journal-a',
      sourceId: 'emodel/journal-a',
      columns: [...makeJournalConfig().columns, amountColumn]
    };
    const configB = {
      ...makeJournalConfig(),
      id: 'journal-b',
      sourceId: 'emodel/journal-b',
      columns: [...makeJournalConfig().columns, amountColumn]
    };

    jest
      .spyOn(JournalsService, 'getJournalConfig')
      .mockImplementation(journalId => Promise.resolve(journalId === 'journal-b' ? configB : configA));

    let bAttempts = 0;
    const dataRequests = [];
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (cfg, settings) => {
      dataRequests.push({
        configId: cfg.id,
        sourceId: settings.customSourceId,
        filter: JSON.stringify(settings.filter || []),
        page: settings.page?.page
      });
      if (cfg.id === 'journal-b') {
        bAttempts += 1;
        if (bAttempts === 1) {
          throw new Error('Temporary failure loading B');
        }
        return { records: [{ id: 'b-1', title: 'Row B' }], totalCount: 1 };
      }
      return { records: [{ id: 'a-1', title: 'Row A' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore({
      journals: {
        getTotalSum: jest.fn().mockImplementation(recordsQuery => {
          if (recordsQuery?.sourceId === 'emodel/journal-b') {
            return Promise.resolve({ 'sum(amount)': 250 });
          }
          return Promise.resolve({ 'sum(amount)': 100 });
        })
      }
    });

    store.dispatch(initState({ stateId: dashletId }));
    store.dispatch(setUrl(w({ journalId: 'journal-a' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[dashletId].footerValue).toEqual({ amount: 100 });

    // selectJournal(B) commits config B, then its first data fetch fails before setGrid
    store.dispatch(selectJournal(w('journal-b')));
    await flush();

    expect(store.getState().journals[dashletId].journalConfig.id).toBe('journal-b');
    expect(store.getState().journals[dashletId].loading).toBe(false);
    expect(store.getState().journals[dashletId].loadingGrid).toBe(false);
    // Old sum from A is still sitting in state until recovery runs
    expect(store.getState().journals[dashletId].footerValue).toEqual({ amount: 100 });

    // User triggers reload -> must load B from scratch, apply explicit search/pagination, and recompute footer sum for B
    store.dispatch(reloadGrid(w({ search: 'TARGET_B', pagination: { page: 1, skipCount: 0, maxItems: 10 } })));
    await flush();

    expect(store.getState().journals[dashletId].grid.sourceId).toBe('emodel/journal-b');
    expect(store.getState().journals[dashletId].grid.search).toBe('TARGET_B');
    expect(store.getState().journals[dashletId].grid.data[0].id).toBe('b-1');
    expect(store.getState().journals[dashletId].footerValue).toEqual({ amount: 250 });
    expect(dataRequests[dataRequests.length - 1]).toMatchObject({
      configId: 'journal-b',
      sourceId: 'emodel/journal-b',
      page: 1
    });
    expect(dataRequests[dataRequests.length - 1].filter).toContain('TARGET_B');

    rootTask.cancel();
  });

  it('ignores getNextPage while reloadGrid is in flight so infinite scroll cannot abort a filter/sort reload', async () => {
    const tabId = 'scroll-during-reload';
    const w = wrapArgs(tabId);
    const reloadDeferred = deferred();

    let callCount = 0;
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(() => {
      callCount += 1;
      if (callCount === 1) {
        return Promise.resolve({
          records: Array.from({ length: 10 }, (_, i) => ({ id: `init-${i + 1}`, title: `Init ${i + 1}` })),
          totalCount: 25
        });
      }
      return reloadDeferred.promise;
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // Start reloadGrid (e.g. filter/sort), then scroll triggers getNextPage while reload is in flight
    store.dispatch(reloadGrid(w({ sortBy: [{ attribute: 'title', ascending: true }] })));
    await flush();
    store.dispatch(getNextPage(w({})));
    await flush();

    // Only 2 requests total (initial + reloadGrid); getNextPage must have been ignored
    expect(callCount).toBe(2);

    reloadDeferred.resolve({
      records: [{ id: 'reloaded-1', title: 'Reloaded 1' }],
      totalCount: 1
    });
    await flush();

    expect(store.getState().journals[tabId].grid.data).toEqual([{ id: 'reloaded-1', title: 'Reloaded 1' }]);
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('does not mutate Redux pagination in getNextPage when cancelled or failed, so page 2 is never skipped', async () => {
    const tabId = 'tiles-tab';
    const w = wrapArgs(tabId);
    const page2FirstAttempt = deferred();
    const page2SecondAttempt = deferred();
    const requestedPages = [];

    let callCount = 0;
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation((_cfg, settings) => {
      callCount += 1;
      requestedPages.push({
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });

      if (callCount === 1) {
        return Promise.resolve({
          records: Array.from({ length: 10 }, (_, i) => ({ id: `p1-${i + 1}`, title: `Item ${i + 1}` })),
          totalCount: 25
        });
      }
      if (callCount === 2) {
        return page2FirstAttempt.promise;
      }
      if (callCount === 3) {
        return page2SecondAttempt.promise;
      }
      return Promise.reject(new Error('Network error on page 3'));
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].grid.pagination).toEqual({ skipCount: 0, maxItems: 10, page: 1 });

    // Start loading page 2, suspend in flight
    store.dispatch(getNextPage(w({})));
    await flush();

    // Redux pagination must remain untouched while request is in flight
    expect(store.getState().journals[tabId].grid.pagination).toEqual({ skipCount: 0, maxItems: 10, page: 1 });

    // Second getNextPage cancels the first and must STILL request page 2 (skipCount 10), not page 3
    store.dispatch(getNextPage(w({})));
    await flush();

    expect(requestedPages[1]).toEqual({ page: 2, skipCount: 10 });
    expect(requestedPages[2]).toEqual({ page: 2, skipCount: 10 });

    page2SecondAttempt.resolve({
      records: Array.from({ length: 10 }, (_, i) => ({ id: `p2-${i + 1}`, title: `Item ${i + 11}` })),
      totalCount: 25
    });
    page2FirstAttempt.resolve({
      records: [{ id: 'stale-p2', title: 'Stale' }],
      totalCount: 25
    });
    await flush();

    expect(store.getState().journals[tabId].grid.data).toHaveLength(20);
    expect(store.getState().journals[tabId].grid.pagination).toEqual({ skipCount: 10, maxItems: 10, page: 2 });

    // Failed page 3 request must also keep pagination at page 2
    store.dispatch(getNextPage(w({})));
    await flush();

    expect(requestedPages[3]).toEqual({ page: 3, skipCount: 20 });
    expect(store.getState().journals[tabId].grid.pagination).toEqual({ skipCount: 10, maxItems: 10, page: 2 });
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('clears stuck loading footerValue and searching flag on explicit cancel, error, and non-sum replacement worker', async () => {
    const tabId = 'footer-cancel-tab';
    const w = wrapArgs(tabId);
    const sum1 = deferred();
    const sum2 = deferred();
    let sumCall = 0;

    jest.spyOn(JournalsService, 'getJournalConfig').mockResolvedValue(makeJournalConfig([titleColumn, amountColumn]));
    jest.spyOn(JournalsService, 'getJournalData').mockResolvedValue({
      records: [{ id: 'r1', title: 'Row 1', amount: 100 }],
      totalCount: 20
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore({
      journals: {
        getTotalSum: jest.fn(() => {
          sumCall += 1;
          return sumCall === 1 ? sum1.promise : sum2.promise;
        })
      }
    });

    // 1. Explicit cancel while getColumnsSum is waiting with footerValue = { amount: 'loading' }
    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].footerValue).toEqual({ amount: 'loading' });

    store.dispatch(setSearching(w(true)));
    store.dispatch(cancelInitJournal(w()));
    await flush();

    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);
    expect(store.getState().journals[tabId].searching).toBe(false);
    expect(store.getState().journals[tabId].footerValue).toBeNull();

    // Late resolution of cancelled sum must be ignored
    sum1.resolve({ 'sum(amount)': 999 });
    await flush();
    expect(store.getState().journals[tabId].footerValue).toBeNull();

    // 2. Preemption during getColumnsSum by a worker that does not compute sums (getNextPage)
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();
    expect(store.getState().journals[tabId].footerValue).toEqual({ amount: 'loading' });

    store.dispatch(getNextPage(w({})));
    await flush();

    expect(store.getState().journals[tabId].footerValue).toBeNull();
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(store.getState().journals[tabId].loadingGrid).toBe(false);

    sum2.resolve({ 'sum(amount)': 500 });
    await flush();
    expect(store.getState().journals[tabId].footerValue).toBeNull();

    rootTask.cancel();
  });

  it('resets searching flag when an active search fails and supports legacy unscoped cancelReloadGrid() across tabs', async () => {
    const tabA = 'legacy-a';
    const tabB = 'legacy-b';
    const wA = wrapArgs(tabA);
    const wB = wrapArgs(tabB);
    const dataA = deferred();
    const dataB = deferred();

    let call = 0;
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(() => {
      call += 1;
      if (call === 1) return dataA.promise;
      if (call === 2) return dataB.promise;
      return Promise.reject(new Error('Search failed'));
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabA }));
    store.dispatch(initState({ stateId: tabB }));
    store.dispatch(setUrl(wA({ journalId: 'contracts' })));
    store.dispatch(setUrl(wB({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(wA({ force: false })));
    store.dispatch(getJournalsData(wB({ force: false })));
    await flush();

    // Legacy unscoped cancelReloadGrid() cancels active tasks on every stateId
    store.dispatch(cancelReloadGrid());
    await flush();

    expect(store.getState().journals[tabA].loading).toBe(false);
    expect(store.getState().journals[tabA].loadingGrid).toBe(false);
    expect(store.getState().journals[tabB].loading).toBe(false);
    expect(store.getState().journals[tabB].loadingGrid).toBe(false);

    // Search failure resets searching back to false
    store.dispatch(runSearch({ stateId: tabA, text: 'BROKEN' }));
    store.dispatch(setUrl(wA({ journalId: 'contracts', search: 'BROKEN' })));
    store.dispatch(getJournalsData(wA({ force: false })));
    await flush();

    expect(store.getState().journals[tabA].searching).toBe(false);
    expect(store.getState().journals[tabA].loading).toBe(false);
    expect(store.getState().journals[tabA].loadingGrid).toBe(false);

    rootTask.cancel();
  });

  it('falls back to originParams.columns for searchPredicate when isDeferredToSearch runs with empty grid.columns', async () => {
    const tabId = 'empty-cols-search-tab';
    const w = wrapArgs(tabId);
    const seenPredicates = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenPredicates.push(JSON.stringify(settings.filter || []));
      return { records: [{ id: 'hit-1', title: 'NEEDLE hit' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    // First init has not populated grid.columns yet (e.g. cancelled before setGrid), user starts search immediately
    store.dispatch(initState({ stateId: tabId }));
    expect(store.getState().journals[tabId].grid.columns).toEqual([]);

    store.dispatch(runSearch({ stateId: tabId, text: 'NEEDLE' }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(seenPredicates).toHaveLength(1);
    expect(seenPredicates[0]).toContain('NEEDLE');
    expect(store.getState().journals[tabId].searching).toBe(false);

    rootTask.cancel();
  });

  it('applies explicit payload.search overrides (including empty string) in sagaReloadGrid', async () => {
    const tabId = 'reload-search-tab';
    const w = wrapArgs(tabId);
    const seenPredicates = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenPredicates.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'r1', title: 'Row 1' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', search: 'NEEDLE' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    expect(store.getState().journals[tabId].grid.search).toBe('NEEDLE');
    store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 10, maxItems: 10 } })));

    // Clear search via reloadGrid payload (Browser Back in PreviewListView)
    store.dispatch(reloadGrid(w({ search: '', pagination: { skipCount: 0, page: 1 } })));
    await flush();

    const afterClear = seenPredicates[seenPredicates.length - 1];
    expect(afterClear.predicate).not.toContain('NEEDLE');
    expect(afterClear.page).toBe(1);
    expect(afterClear.skipCount).toBe(0);
    expect(store.getState().journals[tabId].grid.search).toBe('');

    // Re-apply search via reloadGrid payload (Browser Forward in PreviewListView)
    store.dispatch(reloadGrid(w({ search: 'ALPHA', pagination: { skipCount: 0, page: 1 } })));
    await flush();

    const afterForward = seenPredicates[seenPredicates.length - 1];
    expect(afterForward.predicate).toContain('ALPHA');
    expect(store.getState().journals[tabId].grid.search).toBe('ALPHA');

    rootTask.cancel();
  });

  it('does not let Refresh abort initial initJournal before journalConfig is loaded and recovers after config failure', async () => {
    const tabId = 'refresh-before-config';
    const w = wrapArgs(tabId);
    const configDeferred = deferred();
    const dataCalls = [];

    jest.spyOn(JournalsService, 'getJournalConfig').mockImplementationOnce(() => configDeferred.promise);
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      dataCalls.push(settings.customSourceId);
      return { records: [{ id: 'row-1', title: 'Contract 1' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId: tabId }));
    store.dispatch(setUrl(w({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(w({ force: false })));
    await flush();

    // User clicks Refresh while initial getJournalConfig is still pending
    store.dispatch(reloadGrid(w()));
    await flush();

    expect(dataCalls).toHaveLength(0);
    expect(store.getState().journals[tabId].loading).toBe(true);

    // Resolving initial config finishes the original initJournal cleanly
    configDeferred.resolve(makeJournalConfig());
    await flush();

    expect(store.getState().journals[tabId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[tabId].grid.data).toEqual([{ id: 'row-1', title: 'Contract 1' }]);
    expect(store.getState().journals[tabId].loading).toBe(false);
    expect(dataCalls).toEqual(['emodel/contract']);

    // Also verify Refresh recovers if initial getJournalConfig failed before committing journalConfig
    const failedTabId = 'refresh-after-config-fail';
    const wFail = wrapArgs(failedTabId);
    jest
      .spyOn(JournalsService, 'getJournalConfig')
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(makeJournalConfig());

    store.dispatch(initState({ stateId: failedTabId }));
    store.dispatch(setUrl(wFail({ journalId: 'contracts' })));
    store.dispatch(getJournalsData(wFail({ force: false })));
    await flush();

    expect(store.getState().journals[failedTabId].journalConfig.id).toBeUndefined();
    expect(store.getState().journals[failedTabId].loading).toBe(false);

    store.dispatch(reloadGrid(wFail()));
    await flush();

    expect(store.getState().journals[failedTabId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[failedTabId].grid.data).toEqual([{ id: 'row-1', title: 'Contract 1' }]);
    expect(store.getState().journals[failedTabId].loading).toBe(false);

    rootTask.cancel();
  });

  it('preserves URL userConfigId and journalSettingId when reloadGrid interrupts initJournal before setGrid', async () => {
    // 1. URL with userConfigId: Refresh interrupts initJournal during delayed userConfig.getConfig
    const tabSharedId = 'reload-during-user-config';
    const wShared = wrapArgs(tabSharedId);
    const firstUserConfigDeferred = deferred();
    const sharedConfig = {
      predicate: { t: 'eq', att: 'title', val: 'SharedFilter' },
      selectedItems: ['shared-row-1']
    };
    const seenSharedRequests = [];

    const getConfigMock = jest
      .fn()
      .mockImplementationOnce(() => firstUserConfigDeferred.promise)
      .mockResolvedValue(sharedConfig);

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenSharedRequests.push({
        sourceId: settings.customSourceId,
        filter: JSON.stringify(settings.filter || []),
        sortBy: settings.sortBy
      });
      return { records: [{ id: 'shared-row-1', title: 'SharedFilter' }], totalCount: 1 };
    });
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});

    const { store, rootTask } = createTestStore({
      userConfig: {
        getConfig: getConfigMock
      }
    });

    store.dispatch(initState({ stateId: tabSharedId }));
    store.dispatch(setUrl(wShared({ journalId: 'contracts', userConfigId: 'shared-cfg-1' })));
    store.dispatch(getJournalsData(wShared({ force: false })));
    await flush();

    // journalConfig is committed, but initJournal is blocked inside userConfig.getConfig before setGrid
    expect(store.getState().journals[tabSharedId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[tabSharedId].grid.journalId).toBeUndefined();

    // Refresh arrives during delayed getConfig -> recovery branch must preserve userConfigId filter & selection
    store.dispatch(reloadGrid(wShared()));
    await flush();

    firstUserConfigDeferred.resolve(sharedConfig);
    await flush();

    expect(getConfigMock).toHaveBeenCalledWith({ id: 'shared-cfg-1' });
    expect(seenSharedRequests).toHaveLength(1);
    expect(seenSharedRequests[0].sourceId).toBe('emodel/contract');
    expect(seenSharedRequests[0].filter).toContain('SharedFilter');
    expect(store.getState().journals[tabSharedId].selectedRecords).toEqual(['shared-row-1']);

    // 2. URL with journalSettingId: Refresh interrupts initJournal during delayed first getJournalData
    const tabPresetId = 'reload-during-preset-init';
    const wPreset = wrapArgs(tabPresetId);
    const firstPresetDataDeferred = deferred();
    const seenPresetRequests = [];

    const urlPreset = {
      id: 'preset-url',
      name: 'URL Preset',
      journalId: 'contracts',
      settings: {
        sortBy: [{ attribute: 'title', ascending: true }]
      }
    };
    jest.spyOn(PresetsServiceApi, 'getJournalPresets').mockResolvedValue([urlPreset]);
    jest.spyOn(PresetsServiceApi, 'getPreset').mockResolvedValue(urlPreset);
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation((_cfg, settings) => {
      seenPresetRequests.push({ sortBy: settings.sortBy });
      if (seenPresetRequests.length === 1) {
        return firstPresetDataDeferred.promise;
      }
      return Promise.resolve({ records: [{ id: 'preset-row-1', title: 'Preset row' }], totalCount: 1 });
    });

    store.dispatch(initState({ stateId: tabPresetId }));
    store.dispatch(setUrl(wPreset({ journalId: 'contracts', journalSettingId: 'preset-url' })));
    store.dispatch(getJournalsData(wPreset({ force: false })));
    await flush();

    expect(store.getState().journals[tabPresetId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[tabPresetId].grid.journalId).toBeUndefined();

    store.dispatch(reloadGrid(wPreset()));
    await flush();

    firstPresetDataDeferred.resolve({ records: [{ id: 'stale-row' }], totalCount: 1 });
    await flush();

    expect(seenPresetRequests[seenPresetRequests.length - 1].sortBy).toEqual([{ attribute: 'title', ascending: true }]);
    expect(store.getState().journals[tabPresetId].grid.data).toEqual([{ id: 'preset-row-1', title: 'Preset row' }]);

    rootTask.cancel();
  });
});

describe('sagaUpdateJournalWidgetsConfig', () => {
  const w = wrapArgs(stateId);
  const getConfigWidgets = jest.fn();
  // Every change makes a new state object: the selectors are memoized by reference.
  const run = (store, payload) =>
    runSaga(
      {
        dispatch: ({ payload: { _args } }) => {
          store.state = { journals: { [stateId]: { ...store.state.journals[stateId], widgetsConfig: { ..._args } } } };
        },
        getState: () => store.state
      },
      journals.sagaUpdateJournalWidgetsConfig,
      { w, api: { journals: { getConfigWidgets } }, stateId },
      { payload }
    ).done;
  const createState = () => ({
    state: { journals: { [stateId]: { journalConfig: { id: 'issues' }, widgetsConfig: { a: 0, b: 0 } } } }
  });

  afterEach(() => jest.restoreAllMocks());

  it('builds the second change on top of the first one, whose response has not arrived yet', async () => {
    const save = jest.spyOn(JournalsApi, 'saveConfigWidgets').mockResolvedValue();
    const store = createState();

    await Promise.all([run(store, { a: 1 }), run(store, { b: 1 })]);

    expect(save.mock.calls.map(([{ config }]) => config)).toEqual([
      { a: 1, b: 0 },
      { a: 1, b: 1 }
    ]);
  });

  it('returns the previous config and reports when the save is refused', async () => {
    jest.spyOn(JournalsApi, 'saveConfigWidgets').mockRejectedValue(new Error('denied'));
    const store = createState();

    await run(store, { a: 1 });

    expect(store.state.journals[stateId].widgetsConfig).toEqual({ a: 0, b: 0 });
    expect(NotificationManager.error).toHaveBeenCalledWith(t('journals.widgets-preview.save-error'));
  });

  it('returns to what the server holds when two saves in a row are refused', async () => {
    jest.spyOn(JournalsApi, 'saveConfigWidgets').mockRejectedValue(new Error('denied'));
    const store = createState();

    await Promise.all([run(store, { a: 1 }), run(store, { b: 1 })]);

    expect(store.state.journals[stateId].widgetsConfig).toEqual({ a: 0, b: 0 });
  });

  it('does not replace a stored panel, not loaded yet, with the default set', async () => {
    const save = jest.spyOn(JournalsApi, 'saveConfigWidgets').mockResolvedValue();
    const stored = { widgets: [[{ name: 'properties' }]] };
    const store = createState();
    getConfigWidgets.mockResolvedValueOnce(stored);

    await run(store, { widgets: [[{ name: 'doc-preview' }]] });

    expect(save).not.toHaveBeenCalled();
    expect(store.state.journals[stateId].widgetsConfig).toEqual(stored);
  });

  it('saves the default set when the server has no panel', async () => {
    const save = jest.spyOn(JournalsApi, 'saveConfigWidgets').mockResolvedValue();
    const widgets = [[{ name: 'doc-preview' }]];
    getConfigWidgets.mockResolvedValueOnce(null);

    await run(createState(), { widgets });

    expect(save.mock.calls[0][0].config.widgets).toEqual(widgets);
  });
});
