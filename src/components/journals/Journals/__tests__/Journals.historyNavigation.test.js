import { act, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { applyMiddleware, combineReducers, createStore } from 'redux';
import createSagaMiddleware from 'redux-saga';

import Journals from '../Journals';

import { initState, setGrid } from '@/actions/journals';
import JournalsService, { PresetsServiceApi } from '@/components/journals/Journals/service';
import { wrapArgs } from '@/helpers/redux';
import journalsReducer from '@/reducers/journals';
import journalsSaga from '@/sagas/journals';

jest.mock('react-resize-detector', () => ({
  __esModule: true,
  default: ({ children }) => children
}));

jest.mock('../JournalsHead', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../JournalsMenu', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../CommonBar', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../JournalsContent', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../PreviewListContent', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../JournalsDashletPagination', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../JournalsDashletPagination/JournalsDashletPagination', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../DocLib/DocLibView', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../Views/KanbanView', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../Views/HierarchyView', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('@/components/journals/Journals/JournalsPreviewWidgets/JournalsPreviewWidgets', () => ({
  __esModule: true,
  default: () => null,
  isSameWidgetsComposition: () => true
}));

jest.mock('@/helpers/indexedDB', () => ({
  pagesStore: {
    get: jest.fn().mockResolvedValue({}),
    put: jest.fn().mockResolvedValue(undefined)
  }
}));

jest.mock('@/helpers/urls', () => {
  const actual = jest.requireActual('@/helpers/urls');
  return {
    ...actual,
    updateCurrentUrl: jest.fn()
  };
});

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

const flush = async (ticks = 14) => {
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

const LOCATION_ACTION = 'TEST/SET_LOCATION';

const setBrowserUrl = (store, url) => {
  window.history.replaceState({}, '', url);
  const parsed = new URL(url, window.location.origin);
  store.dispatch({
    type: LOCATION_ACTION,
    payload: { pathname: parsed.pathname, search: parsed.search }
  });
};

describe('Journals multi-tab Back/Forward history navigation', () => {
  beforeEach(() => {
    jest.spyOn(JournalsService, 'isNotExistsJournal').mockResolvedValue(false);
    jest.spyOn(JournalsService, 'getJournalConfig').mockResolvedValue(journalConfig);
    jest.spyOn(JournalsService, 'resolveColumns').mockImplementation(async cols => cols || []);
    jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue({});
    jest.spyOn(PresetsServiceApi, 'getJournalPresets').mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  const createTestHarness = () => {
    const sagaMiddleware = createSagaMiddleware();
    const routerReducer = (state = { location: { pathname: '/v2/journals', search: '' } }, action) => {
      if (action.type === LOCATION_ACTION) {
        return { location: action.payload };
      }
      return state;
    };
    const rootReducer = combineReducers({
      journals: journalsReducer,
      router: routerReducer,
      kanban: (s = {}) => s,
      docLib: (s = {}) => s,
      previewList: (s = {}) => s,
      hierarchy: (s = {}) => s,
      pageTabs: (s = { isShow: true }) => s,
      view: (s = { isMobile: false }) => s,
      user: (s = { isAdmin: false }) => s
    });
    const store = createStore(rootReducer, applyMiddleware(sagaMiddleware));
    const sagaApi = {
      journals: {
        fetchBreadcrumbs: jest.fn().mockResolvedValue([]),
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
    return { store, rootTask };
  };

  test.each([
    ['table', '/v2/journals?ws=default&journalId=other-journal&viewMode=table'],
    ['table', '/v2/dashboard?ws=default&recordRef=emodel/contract@99'],
    ['preview-list', '/v2/journals?ws=default&journalId=other-journal&viewMode=preview-list'],
    ['preview-list', '/v2/dashboard?ws=default&recordRef=emodel/contract@99']
  ])('syncs search and resets to page 1 on Back/Forward across tabs (%s view, other tab %s)', async (viewMode, otherTabUrl) => {
    const stateId = `journal-history-${viewMode}-${otherTabUrl.includes('dashboard') ? 'dash' : 'journal'}`;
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
      return {
        records: [{ id: `all-page-${settings.page?.page || 1}`, title: 'Record' }],
        totalCount: 60
      };
    });

    const { store, rootTask } = createTestHarness();
    store.dispatch(initState({ stateId }));

    const baseUrl = `/v2/journals?ws=default&journalId=contracts&viewMode=${viewMode}`;
    const searchUrl = `${baseUrl}&search=%D0%90%D0%BB%D1%8C%D1%84%D0%B0`;

    // Step 1: Open journal (60 records) and search "Альфа"
    setBrowserUrl(store, baseUrl);
    const renderJournals = isActivePage => (
      <Provider store={store}>
        <Journals stateId={stateId} isActivePage={isActivePage} />
      </Provider>
    );

    const { rerender, unmount } = render(renderJournals(true));
    await act(async () => {
      await flush();
    });

    expect(store.getState().journals[stateId].grid.total).toBe(60);

    await act(async () => {
      setBrowserUrl(store, searchUrl);
      await flush();
    });

    expect(store.getState().journals[stateId].url.search).toBe('Альфа');
    expect(store.getState().journals[stateId].grid.search).toBe('Альфа');
    expect(store.getState().journals[stateId].grid.total).toBe(25);

    // Step 2: Switch to another app tab and return to the journal tab
    const requestsBeforeTabSwitch = seenRequests.length;
    await act(async () => {
      setBrowserUrl(store, otherTabUrl);
      rerender(renderJournals(false));
      await flush();
    });

    // Inactive tab must keep its own viewMode and url intact
    expect(store.getState().journals[stateId].viewMode).toBe(viewMode);
    expect(store.getState().journals[stateId].url.journalId).toBe('contracts');
    expect(store.getState().journals[stateId].url.search).toBe('Альфа');

    await act(async () => {
      setBrowserUrl(store, searchUrl);
      rerender(renderJournals(true));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeTabSwitch);

    // Step 3: Clear search and move to page 2
    await act(async () => {
      setBrowserUrl(store, baseUrl);
      await flush();
    });

    expect(store.getState().journals[stateId].url.search).toBeUndefined();
    expect(store.getState().journals[stateId].grid.search).toBe('');
    expect(store.getState().journals[stateId].grid.total).toBe(60);

    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 25, maxItems: 25 } })));
      await flush();
    });

    // Step 4: Browser Back #1 (to other tab) -> Browser Back #2 (to journal with ?search=Альфа)
    const requestsBeforeBack1 = seenRequests.length;
    await act(async () => {
      setBrowserUrl(store, otherTabUrl);
      rerender(renderJournals(false));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeBack1);
    expect(store.getState().journals[stateId].viewMode).toBe(viewMode);
    expect(store.getState().journals[stateId].url.search).toBeUndefined();

    await act(async () => {
      setBrowserUrl(store, searchUrl);
      rerender(renderJournals(true));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeBack1 + 1);
    const back2Request = seenRequests[seenRequests.length - 1];
    expect(back2Request.predicate).toContain('Альфа');
    expect(back2Request.page).toBe(1);
    expect(back2Request.skipCount).toBe(0);
    expect(store.getState().journals[stateId].url.search).toBe('Альфа');
    expect(store.getState().journals[stateId].grid.search).toBe('Альфа');
    expect(store.getState().journals[stateId].grid.pagination.page).toBe(1);
    expect(store.getState().journals[stateId].grid.pagination.skipCount).toBe(0);
    expect(store.getState().journals[stateId].grid.data).toEqual([{ id: 'alpha-1', title: 'Альфа 1' }]);

    // Step 5: Browser Forward #1 (to other tab) -> Forward #2 (back to journal without search)
    const requestsBeforeForward = seenRequests.length;
    await act(async () => {
      setBrowserUrl(store, otherTabUrl);
      rerender(renderJournals(false));
      await flush();
    });
    await act(async () => {
      setBrowserUrl(store, baseUrl);
      rerender(renderJournals(true));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeForward + 1);
    const forwardRequest = seenRequests[seenRequests.length - 1];
    expect(forwardRequest.predicate).not.toContain('Альфа');
    expect(forwardRequest.page).toBe(1);
    expect(forwardRequest.skipCount).toBe(0);
    expect(store.getState().journals[stateId].url.search).toBeUndefined();
    expect(store.getState().journals[stateId].grid.search).toBe('');

    unmount();
    rootTask.cancel();
  });

  it('preserves page 2 without reloading when switching to a record dashboard tab and back', async () => {
    const stateId = 'journal-normal-tab-switch';
    const w = wrapArgs(stateId);
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenRequests.push({ page: settings.page?.page, skipCount: settings.page?.skipCount });
      return { records: [{ id: 'row-1', title: 'Contract 1' }], totalCount: 60 };
    });

    const { store, rootTask } = createTestHarness();
    store.dispatch(initState({ stateId }));

    const journalUrl = '/v2/journals?ws=default&journalId=contracts&viewMode=table';
    const dashboardCardUrl = '/v2/dashboard?ws=default&recordRef=emodel/contract@42';

    setBrowserUrl(store, journalUrl);
    const renderJournals = isActivePage => (
      <Provider store={store}>
        <Journals stateId={stateId} isActivePage={isActivePage} />
      </Provider>
    );

    const { rerender, unmount } = render(renderJournals(true));
    await act(async () => {
      await flush();
    });

    await act(async () => {
      store.dispatch(setGrid(w({ pagination: { page: 2, skipCount: 25, maxItems: 25 } })));
      await flush();
    });

    const requestsBeforeSwitch = seenRequests.length;
    await act(async () => {
      setBrowserUrl(store, dashboardCardUrl);
      rerender(renderJournals(false));
      await flush();
    });
    await act(async () => {
      setBrowserUrl(store, journalUrl);
      rerender(renderJournals(true));
      await flush();
    });

    expect(seenRequests).toHaveLength(requestsBeforeSwitch);
    expect(store.getState().journals[stateId].grid.pagination.page).toBe(2);
    expect(store.getState().journals[stateId].grid.pagination.skipCount).toBe(25);

    unmount();
    rootTask.cancel();
  });

  it('syncs viewMode and search when Browser Back returns to a different viewMode across tabs', async () => {
    const stateId = 'journal-cross-view-back';
    const seenRequests = [];

    jest.spyOn(JournalsService, 'getJournalData').mockImplementation(async (_cfg, settings) => {
      seenRequests.push({
        predicate: JSON.stringify(settings.filter || []),
        page: settings.page?.page,
        skipCount: settings.page?.skipCount
      });
      return { records: [{ id: 'row-1', title: 'Альфа' }], totalCount: 1 };
    });

    const { store, rootTask } = createTestHarness();
    store.dispatch(initState({ stateId }));

    const previewUrl = '/v2/journals?ws=default&journalId=contracts&viewMode=preview-list';
    const tableSearchUrl = '/v2/journals?ws=default&journalId=contracts&viewMode=table&search=%D0%90%D0%BB%D1%8C%D1%84%D0%B0';
    const otherTabUrl = '/v2/dashboard?ws=default';

    setBrowserUrl(store, previewUrl);
    const renderJournals = isActivePage => (
      <Provider store={store}>
        <Journals stateId={stateId} isActivePage={isActivePage} />
      </Provider>
    );

    const { rerender, unmount } = render(renderJournals(true));
    await act(async () => {
      await flush();
    });

    expect(store.getState().journals[stateId].viewMode).toBe('preview-list');

    // Back #1 to other tab, Back #2 to table view with search="Альфа"
    await act(async () => {
      setBrowserUrl(store, otherTabUrl);
      rerender(renderJournals(false));
      await flush();
    });
    await act(async () => {
      setBrowserUrl(store, tableSearchUrl);
      rerender(renderJournals(true));
      await flush();
    });

    expect(store.getState().journals[stateId].viewMode).toBe('table');
    expect(store.getState().journals[stateId].url.search).toBe('Альфа');
    const lastRequest = seenRequests[seenRequests.length - 1];
    expect(lastRequest.predicate).toContain('Альфа');
    expect(lastRequest.page).toBe(1);
    expect(lastRequest.skipCount).toBe(0);

    unmount();
    rootTask.cancel();
  });
});
