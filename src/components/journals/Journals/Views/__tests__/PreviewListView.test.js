import { act, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import createSagaMiddleware from 'redux-saga';

import PreviewListView from '../PreviewListView';

import { initState, reloadGrid, setGrid, setLoading, setSelectedRecords, setUrl } from '@/actions/journals';
import JournalsService, { PresetsServiceApi } from '@/components/journals/Journals/service';
import { wrapArgs } from '@/helpers/redux';
import journalsReducer from '@/reducers/journals';
import journalsSaga from '@/sagas/journals';

jest.mock('../../CommonBar', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../PreviewListContent', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../JournalsDashletPagination/JournalsDashletPagination', () => ({
  __esModule: true,
  default: () => null
}));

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

const flush = async (ticks = 12) => {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
};

const titleColumn = {
  attribute: 'title',
  dataField: 'title',
  name: 'title',
  type: 'text',
  searchable: true,
  searchableByText: true,
  visible: true,
  default: true
};

const journalConfig = {
  id: 'contracts',
  sourceId: 'emodel/contract',
  typeRef: 'emodel/type@contract',
  columns: [titleColumn],
  meta: { createVariants: [], actions: [], groupActions: [] },
  listViewInfo: {}
};

describe('PreviewListView connected Back/Forward search sync', () => {
  beforeEach(() => {
    jest.spyOn(JournalsService, 'isNotExistsJournal').mockResolvedValue(false);
    jest.spyOn(JournalsService, 'getJournalConfig').mockResolvedValue(journalConfig);
    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => cols || []);
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});
    jest.spyOn(PresetsServiceApi, 'getJournalPresets').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reloads with cleared search on Browser Back and re-applies search on Browser Forward', async () => {
    const stateId = 'preview-back-forward';
    const w = wrapArgs(stateId);
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'row-1', title: 'Contract 1' }], totalCount: 1 };
    });

    const sagaMiddleware = createSagaMiddleware();
    const rootReducer = combineReducers({
      journals: journalsReducer,
      kanban: (s = {}) => s,
      docLib: (s = {}) => s,
      previewList: (s = {}) => s,
      hierarchy: (s = {}) => s,
      view: (s = { isMobile: false }) => s,
      user: (s = { isAdmin: false }) => s
    });
    const store = createStore(rootReducer, applyMiddleware(sagaMiddleware));
    const sagaApi = {
      journals: {
        fetchLinkedRefs: jest.fn().mockResolvedValue([]),
        getLsJournalSettingId: jest.fn().mockResolvedValue(''),
        setLsJournalSettingId: jest.fn().mockResolvedValue(undefined),
        checkRowEditRules: jest.fn().mockResolvedValue(false),
        getTotalSum: jest.fn().mockResolvedValue({})
      },
      userConfig: {
        getConfig: jest.fn().mockResolvedValue(null)
      }
    };
    const rootTask = sagaMiddleware.run(journalsSaga, { api: sagaApi });

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'NEEDLE' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <PreviewListView
          stateId={stateId}
          journalId={journalId}
          isActivePage
          withForceUpdate={false}
          getMaxHeight={() => 500}
          hasBtnEdit={() => false}
          onEditJournal={jest.fn()}
          onClickOpenMenu={jest.fn()}
          onRowClick={jest.fn()}
        />
      </Provider>
    );

    const { rerender, unmount } = render(renderView(''));
    // Trigger initial mount/open transition (journalId '' -> 'contracts')
    await act(async () => {
      rerender(renderView('contracts'));
      await flush();
    });

    expect(store.getState().journals[stateId].grid.search).toBe('NEEDLE');
    expect(seenRequests[seenRequests.length - 1].predicate).toContain('NEEDLE');

    // Simulate user having navigated to page 2 before clicking Back
    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 10, maxItems: 10 } })));
      await flush();
    });

    // 1. Browser Back: URL loses `search` without runSearch running
    const requestsBeforeBack = seenRequests.length;
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list' })));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeBack + 1);
    const backRequest = seenRequests[seenRequests.length - 1];
    expect(backRequest.predicate).not.toContain('NEEDLE');
    expect(backRequest.page).toBe(1);
    expect(backRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.search).toBe('');

    // 2. Browser Forward: URL gets `search=ALPHA` without runSearch running
    const requestsBeforeForward = seenRequests.length;
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'ALPHA' })));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeForward + 1);
    const forwardRequest = seenRequests[seenRequests.length - 1];
    expect(forwardRequest.predicate).toContain('ALPHA');
    expect(forwardRequest.page).toBe(1);
    expect(forwardRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.search).toBe('ALPHA');

    unmount();
    rootTask.cancel();
  });

  it('re-initializes cleanly when search changes via Back/Forward before the first setGrid completes', async () => {
    const stateId = 'preview-search-before-ready';
    const w = wrapArgs(stateId);
    const createDeferred = () => {
      let resolve;
      const promise = new Promise(res => {
        resolve = res;
      });
      return { promise, resolve };
    };

    const firstConfigDeferred = createDeferred();
    let configCalls = 0;
    jest.spyOn(JournalsService, 'getJournalConfig').mockImplementation(() => {
      configCalls += 1;
      if (configCalls === 1) {
        return firstConfigDeferred.promise;
      }
      return Promise.resolve(journalConfig);
    });

    const firstDataAfterConfig = createDeferred();
    let dataCalls = 0;
    const seenRequests = [];
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      dataCalls += 1;
      const filterStr = JSON.stringify(settings.filter || []);
      seenRequests.push({
        sourceId: settings.customSourceId,
        predicate: filterStr,
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });

      // Delay the first data fetch after config resolves so we also test Back/Forward
      // when journalConfig is already committed but grid.journalId is still unset
      if (dataCalls === 1) {
        return firstDataAfterConfig.promise;
      }

      if (filterStr.includes('BETA')) {
        return { records: [{ id: 'beta-row', title: 'Beta contract' }], totalCount: 1 };
      }

      return { records: [{ id: 'all-row', title: 'All contracts' }], totalCount: 1 };
    });

    const sagaMiddleware = createSagaMiddleware();
    const rootReducer = combineReducers({
      journals: journalsReducer,
      kanban: (s = {}) => s,
      docLib: (s = {}) => s,
      previewList: (s = {}) => s,
      hierarchy: (s = {}) => s,
      view: (s = { isMobile: false }) => s,
      user: (s = { isAdmin: false }) => s
    });
    const store = createStore(rootReducer, applyMiddleware(sagaMiddleware));
    const sagaApi = {
      journals: {
        fetchLinkedRefs: jest.fn().mockResolvedValue([]),
        getLsJournalSettingId: jest.fn().mockResolvedValue(''),
        setLsJournalSettingId: jest.fn().mockResolvedValue(undefined),
        checkRowEditRules: jest.fn().mockResolvedValue(false),
        getTotalSum: jest.fn().mockResolvedValue({})
      },
      userConfig: {
        getConfig: jest.fn().mockResolvedValue(null)
      }
    };
    const rootTask = sagaMiddleware.run(journalsSaga, { api: sagaApi });

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'INITIAL' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <PreviewListView
          stateId={stateId}
          journalId={journalId}
          isActivePage
          withForceUpdate={false}
          getMaxHeight={() => 500}
          hasBtnEdit={() => false}
          onEditJournal={jest.fn()}
          onClickOpenMenu={jest.fn()}
          onRowClick={jest.fn()}
        />
      </Provider>
    );

    const { rerender, unmount } = render(renderView(''));
    // 1. Start initial open — blocked on firstConfigDeferred (journalConfig empty, grid empty)
    await act(async () => {
      rerender(renderView('contracts'));
      await flush();
    });

    expect(store.getState().journals[stateId].journalConfig.id).toBeUndefined();
    expect(store.getState().journals[stateId].grid.journalId).toBeUndefined();

    // 2. User navigates search while config is still loading -> must trigger initJournal, not partial reloadGrid
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'ALPHA' })));
      await flush();
    });

    // Now config #2 resolved and committed journalConfig, but data fetch #1 is still pending (grid.journalId still unset)
    expect(store.getState().journals[stateId].journalConfig.id).toBe('contracts');
    expect(store.getState().journals[stateId].grid.journalId).toBeUndefined();

    // 3. User navigates search again BEFORE first setGrid completes -> must still re-initialize cleanly with BETA
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'BETA' })));
      await flush();
    });

    // Resolve earlier cancelled promises to ensure they cannot overwrite the final state
    await act(async () => {
      firstConfigDeferred.resolve(journalConfig);
      firstDataAfterConfig.resolve({ records: [{ id: 'stale-row', title: 'Stale' }], totalCount: 1 });
      await flush();
    });

    const finalRequest = seenRequests[seenRequests.length - 1];
    expect(finalRequest.sourceId).toBe('emodel/contract');
    expect(finalRequest.predicate).toContain('BETA');
    expect(finalRequest.page).toBe(1);
    expect(finalRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.journalId).toBe('contracts');
    expect(store.getState().journals[stateId].grid.search).toBe('BETA');
    expect(store.getState().journals[stateId].grid.data).toEqual([{ id: 'beta-row', title: 'Beta contract' }]);

    unmount();
    rootTask.cancel();
  });

  it('runs a single initialization with page reset when search and userConfigId change together', async () => {
    const stateId = 'preview-search-and-user-config';
    const w = wrapArgs(stateId);
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'shared-1', title: 'Shared contract' }], totalCount: 1 };
    });

    const sagaMiddleware = createSagaMiddleware();
    const rootReducer = combineReducers({
      journals: journalsReducer,
      kanban: (s = {}) => s,
      docLib: (s = {}) => s,
      previewList: (s = {}) => s,
      hierarchy: (s = {}) => s,
      view: (s = { isMobile: false }) => s,
      user: (s = { isAdmin: false }) => s
    });
    const store = createStore(rootReducer, applyMiddleware(sagaMiddleware));
    const sharedConfig = {
      predicate: { t: 'eq', att: 'title', val: 'Shared' },
      selectedItems: ['shared-1']
    };
    const sharedConfig3 = {
      predicate: { t: 'eq', att: 'title', val: 'Shared3' },
      selectedItems: ['shared-3']
    };
    const sharedConfig4 = {
      predicate: { t: 'eq', att: 'title', val: 'Shared4' },
      search: 'SAVED_SEARCH'
    };
    const getConfigMock = jest.fn().mockImplementation(arg => {
      if (arg?.id === 'cfg-2') {
        return Promise.resolve(sharedConfig);
      }
      if (arg?.id === 'cfg-3') {
        return Promise.resolve(sharedConfig3);
      }
      if (arg?.id === 'cfg-4') {
        return Promise.resolve(sharedConfig4);
      }
      return Promise.resolve({});
    });
    const sagaApi = {
      journals: {
        fetchLinkedRefs: jest.fn().mockResolvedValue([]),
        getLsJournalSettingId: jest.fn().mockResolvedValue(''),
        setLsJournalSettingId: jest.fn().mockResolvedValue(undefined),
        checkRowEditRules: jest.fn().mockResolvedValue(false),
        getTotalSum: jest.fn().mockResolvedValue({})
      },
      userConfig: {
        getConfig: getConfigMock
      }
    };
    const rootTask = sagaMiddleware.run(journalsSaga, { api: sagaApi });

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'OLD' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <PreviewListView
          stateId={stateId}
          journalId={journalId}
          isActivePage
          withForceUpdate={false}
          getMaxHeight={() => 500}
          hasBtnEdit={() => false}
          onEditJournal={jest.fn()}
          onClickOpenMenu={jest.fn()}
          onRowClick={jest.fn()}
        />
      </Provider>
    );

    const { rerender, unmount } = render(renderView(''));
    await act(async () => {
      rerender(renderView('contracts'));
      await flush();
    });

    // Move to page 2 before navigating to a link that changes both search and userConfigId
    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 10, maxItems: 10 } })));
      await flush();
    });

    const getConfigCallsBefore = getConfigMock.mock.calls.length;
    const requestsBeforeNav = seenRequests.length;
    let resolveDelayedConfig;
    getConfigMock.mockImplementationOnce(
      () =>
        new Promise(res => {
          resolveDelayedConfig = res;
        })
    );

    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'NEW_SEARCH', userConfigId: 'cfg-2' })));
      await flush();
    });

    // Click Refresh while userConfig.getConfig is still pending on an already-loaded page-2 grid
    await act(async () => {
      store.dispatch(reloadGrid(w()));
      await flush();
    });

    // Refresh must NOT abort the pending userConfig init or fetch stale page 2
    expect(seenRequests).toHaveLength(requestsBeforeNav);

    await act(async () => {
      resolveDelayedConfig(sharedConfig);
      await flush();
    });

    // Only one initialization should have fetched userConfig 'cfg-2', with pagination reset to page 1
    expect(getConfigMock.mock.calls.slice(getConfigCallsBefore)).toEqual([[{ id: 'cfg-2' }]]);
    const lastRequest = seenRequests[seenRequests.length - 1];
    expect(lastRequest.page).toBe(1);
    expect(lastRequest.skipCount).toBe(0);
    expect(lastRequest.predicate).toContain('NEW_SEARCH');
    expect(lastRequest.predicate).toContain('Shared');
    expect(store.getState().journals[stateId].selectedRecords).toEqual(['shared-1']);

    // Now simulate Back/Forward changing only `search` while a userConfigId init is waiting on getJournalData
    let resolveDelayedData;
    const delayedDataPromise = new Promise(res => {
      resolveDelayedData = res;
    });
    jest.spyOn(JournalsService, 'getJournalData').mockImplementationOnce(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return delayedDataPromise;
    });

    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'MID_LOAD', userConfigId: 'cfg-3' })));
      await flush();
    });

    // While cfg-3's data fetch is still pending (loading === true), Back/Forward changes only `search`
    expect(store.getState().journals[stateId].loading).toBe(true);
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'FINAL_SEARCH', userConfigId: 'cfg-3' })));
      await flush();
    });

    await act(async () => {
      resolveDelayedData({ records: [{ id: 'stale-mid', title: 'Stale' }], totalCount: 1 });
      await flush();
    });

    const finalReq = seenRequests[seenRequests.length - 1];
    expect(finalReq.page).toBe(1);
    expect(finalReq.skipCount).toBe(0);
    expect(finalReq.predicate).toContain('FINAL_SEARCH');
    expect(finalReq.predicate).toContain('Shared3');
    expect(store.getState().journals[stateId].grid.search).toBe('FINAL_SEARCH');
    expect(store.getState().journals[stateId].selectedRecords).toEqual(['shared-3']);

    // Back to URL without `search` when sharedConfig4 itself has a saved `search` must still clear search to ''
    let resolveDelayedClear;
    const delayedClearPromise = new Promise(res => {
      resolveDelayedClear = res;
    });
    jest.spyOn(JournalsService, 'getJournalData').mockImplementationOnce(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return delayedClearPromise;
    });

    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'BEFORE_CLEAR', userConfigId: 'cfg-4' })));
      await flush();
    });
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', userConfigId: 'cfg-4' })));
      await flush();
    });
    await act(async () => {
      resolveDelayedClear({ records: [], totalCount: 0 });
      await flush();
    });

    const clearedReq = seenRequests[seenRequests.length - 1];
    expect(clearedReq.predicate).not.toContain('SAVED_SEARCH');
    expect(clearedReq.predicate).not.toContain('BEFORE_CLEAR');
    expect(clearedReq.predicate).toContain('Shared4');
    expect(store.getState().journals[stateId].grid.search).toBe('');

    // Normal search flow (`sagaSearch` sets loading=true before URL changes) on a ready grid must keep selectedRecords
    await act(async () => {
      store.dispatch(setSelectedRecords(w(['keep-selected-1'])));
      store.dispatch(setLoading(w(true)));
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'preview-list', search: 'USER_TYPED', userConfigId: 'cfg-4' })));
      await flush();
    });

    expect(store.getState().journals[stateId].grid.search).toBe('USER_TYPED');
    expect(store.getState().journals[stateId].selectedRecords).toEqual(['keep-selected-1']);

    unmount();
    rootTask.cancel();
  });
});
