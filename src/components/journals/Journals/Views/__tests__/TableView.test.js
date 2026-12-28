import { act, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import createSagaMiddleware from 'redux-saga';

import TableView from '../TableView';

import { initState, reloadGrid, setGrid, setUrl } from '@/actions/journals';
import JournalsService, { PresetsServiceApi } from '@/components/journals/Journals/service';
import { wrapArgs } from '@/helpers/redux';
import journalsReducer from '@/reducers/journals';
import journalsSaga from '@/sagas/journals';

jest.mock('../../CommonBar', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../JournalsContent', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../JournalsDashletPagination', () => ({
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
  meta: { createVariants: [], actions: [], groupActions: [] }
};

describe('TableView connected Back/Forward search sync', () => {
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

  const createTestStore = (getConfigMock = jest.fn().mockResolvedValue(null)) => {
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
        getConfig: getConfigMock
      }
    };
    const rootTask = sagaMiddleware.run(journalsSaga, { api: sagaApi });
    return { store, rootTask };
  };

  it('resets pagination to page 1 when search changes via Browser Back/Forward on page 2', async () => {
    const stateId = 'table-back-forward';
    const w = wrapArgs(stateId);
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      const predicate = JSON.stringify(settings.filter || []);
      seenRequests.push({
        predicate,
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      if (predicate.includes('Альфа')) {
        return {
          records: settings.page?.skipCount === 0 ? [{ id: 'alpha-1', title: 'Альфа 1' }] : [],
          totalCount: 25
        };
      }
      return { records: [{ id: 'row-1', title: 'Contract 1' }], totalCount: 60 };
    });

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <TableView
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

    expect(store.getState().journals[stateId].grid.total).toBe(60);

    // Move to page 2 (26-50 of 60)
    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 25, maxItems: 25 } })));
      await flush();
    });

    // Browser Back restores search='Альфа' (only 25 total records — staying on page 2 would show "26-25 of 25" and empty list)
    const requestsBeforeBack = seenRequests.length;
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table', search: 'Альфа' })));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeBack + 1);
    const backRequest = seenRequests[seenRequests.length - 1];
    expect(backRequest.predicate).toContain('Альфа');
    expect(backRequest.page).toBe(1);
    expect(backRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.search).toBe('Альфа');
    expect(store.getState().journals[stateId].grid.pagination.page).toBe(1);
    expect(store.getState().journals[stateId].grid.pagination.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.data).toEqual([{ id: 'alpha-1', title: 'Альфа 1' }]);

    // Browser Forward clears search from page 2
    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 25, maxItems: 25 } })));
      await flush();
    });
    const requestsBeforeForward = seenRequests.length;
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table' })));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeForward + 1);
    const forwardRequest = seenRequests[seenRequests.length - 1];
    expect(forwardRequest.predicate).not.toContain('Альфа');
    expect(forwardRequest.page).toBe(1);
    expect(forwardRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.search).toBe('');

    unmount();
    rootTask.cancel();
  });

  it('re-initializes cleanly when search changes before initial grid load finishes', async () => {
    const stateId = 'table-search-before-ready';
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
      return configCalls === 1 ? firstConfigDeferred.promise : Promise.resolve(journalConfig);
    });

    const seenRequests = [];
    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      const predicate = JSON.stringify(settings.filter || []);
      seenRequests.push({
        predicate,
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'beta-1', title: 'Beta' }], totalCount: 1 };
    });

    const { store, rootTask } = createTestStore();

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table', search: 'INITIAL' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <TableView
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

    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table', search: 'BETA' })));
      await flush();
    });

    await act(async () => {
      firstConfigDeferred.resolve(journalConfig);
      await flush();
    });

    const finalRequest = seenRequests[seenRequests.length - 1];
    expect(finalRequest.predicate).toContain('BETA');
    expect(finalRequest.page).toBe(1);
    expect(finalRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.search).toBe('BETA');

    unmount();
    rootTask.cancel();
  });

  it('runs a single initialization with page reset when search and userConfigId change together', async () => {
    const stateId = 'table-search-and-user-config';
    const w = wrapArgs(stateId);
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'shared-1', title: 'Shared' }], totalCount: 1 };
    });

    const getConfigMock = jest.fn().mockResolvedValue({
      predicate: { t: 'eq', att: 'title', val: 'Shared' },
      search: 'SAVED_SEARCH'
    });
    const { store, rootTask } = createTestStore(getConfigMock);

    store.dispatch(initState({ stateId }));
    store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table', search: 'OLD' })));

    const renderView = (journalId = 'contracts') => (
      <Provider store={store}>
        <TableView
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

    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 25, maxItems: 25 } })));
      await flush();
    });

    const callsBefore = getConfigMock.mock.calls.length;
    await act(async () => {
      store.dispatch(setUrl(w({ journalId: 'contracts', viewMode: 'table', search: 'NEW_SEARCH', userConfigId: 'cfg-2' })));
      await flush();
    });

    expect(getConfigMock.mock.calls.slice(callsBefore)).toEqual([[{ id: 'cfg-2' }]]);
    const lastRequest = seenRequests[seenRequests.length - 1];
    expect(lastRequest.page).toBe(1);
    expect(lastRequest.skipCount).toBe(0);
    expect(lastRequest.predicate).toContain('NEW_SEARCH');
    expect(lastRequest.predicate).toContain('Shared');

    // Reload with no options still works (reloadGrid defaults options to {})
    const beforeManualReload = seenRequests.length;
    await act(async () => {
      store.dispatch(reloadGrid(w({})));
      await flush();
    });
    expect(seenRequests.length).toBeGreaterThan(beforeManualReload);

    unmount();
    rootTask.cancel();
  });
});
