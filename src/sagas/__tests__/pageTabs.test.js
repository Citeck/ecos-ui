jest.mock('@/helpers/util', () => ({
  getCurrentLocale: jest.fn(() => 'en'),
  getCurrentUserName: jest.fn(() => 'admin'),
  getEnabledWorkspaces: jest.fn(() => false)
}));

jest.mock('@/services/PageService', () => ({
  __esModule: true,
  default: {
    getPage: jest.fn(() => ({
      getTitle: jest.fn().mockResolvedValue('Tab Title')
    }))
  }
}));

import { push } from 'connected-react-router';
import { runSaga } from 'redux-saga';

import { deleteTab, setTab, setTabs } from '@/actions/pageTabs';
import pageTabsSaga from '@/sagas/pageTabs';
import PageTabList from '@/services/pageTabs/PageTabList';

const getSagaSetOneTab = () => {
  const gen = pageTabsSaga({});
  const setTabType = setTab().type;
  let step = gen.next();

  while (!step.done) {
    const effect = step.value;
    const args = effect?.payload?.args || effect?.FORK?.args;

    if (Array.isArray(args) && args[0] === setTabType && typeof args[1] === 'function') {
      return args[1];
    }

    step = gen.next();
  }

  throw new Error('Could not locate sagaSetOneTab handler in pageTabs saga');
};

describe('pageTabs saga: sagaSetOneTab closeActiveTab ordering (COREDEV-555)', () => {
  const sagaSetOneTab = getSagaSetOneTab();
  const oldTab = { id: 'tab-old', link: '/v2/journals?journalId=source', isActive: true, workspace: 'default' };
  const newTab = { id: 'tab-new', link: '/v2/dashboard?recordRef=emodel/doc@1', isActive: true, workspace: 'default' };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('activates the new tab before deleting the previous active tab when closeActiveTab is true', async () => {
    const events = [];
    let activeTab = oldTab;
    let storeList = [oldTab];

    jest.spyOn(PageTabList, 'activeTab', 'get').mockImplementation(() => activeTab);
    jest.spyOn(PageTabList, 'activeTabId', 'get').mockImplementation(() => activeTab?.id || null);
    jest.spyOn(PageTabList, 'storeList', 'get').mockImplementation(() => storeList);
    jest.spyOn(PageTabList, 'setTab').mockImplementation(() => {
      events.push('setTab');
      activeTab = newTab;
      storeList = [oldTab, newTab];
      return newTab;
    });

    const dispatched = [];
    await runSaga(
      {
        dispatch: action => {
          events.push(`dispatch:${action.type}`);
          dispatched.push(action);
        },
        getState: () => ({})
      },
      sagaSetOneTab,
      { api: {} },
      setTab({ data: { link: newTab.link }, params: { openNewTab: true, closeActiveTab: true } })
    ).done;

    const pushIdx = events.indexOf(`dispatch:${push(newTab.link).type}`);
    const deleteIdx = events.indexOf(`dispatch:${deleteTab().type}`);
    const setTabIdx = events.indexOf('setTab');

    expect(setTabIdx).toBeGreaterThanOrEqual(0);
    expect(pushIdx).toBeGreaterThan(setTabIdx);
    expect(deleteIdx).toBeGreaterThan(pushIdx);

    const deleteActions = dispatched.filter(action => action.type === deleteTab().type);
    expect(deleteActions).toHaveLength(1);
    expect(deleteActions[0].payload).toEqual(oldTab);
    expect(PageTabList.activeTabId).toBe(newTab.id);
    expect(dispatched.some(action => action.type === setTabs().type)).toBe(true);
  });

  it('does not delete the active tab when reopening the same tab with closeActiveTab', async () => {
    let activeTab = oldTab;

    jest.spyOn(PageTabList, 'activeTab', 'get').mockImplementation(() => activeTab);
    jest.spyOn(PageTabList, 'activeTabId', 'get').mockImplementation(() => activeTab?.id || null);
    jest.spyOn(PageTabList, 'storeList', 'get').mockImplementation(() => [oldTab]);
    jest.spyOn(PageTabList, 'setTab').mockImplementation(() => {
      activeTab = oldTab;
      return oldTab;
    });

    const dispatched = [];
    await runSaga(
      {
        dispatch: action => dispatched.push(action),
        getState: () => ({})
      },
      sagaSetOneTab,
      { api: {} },
      setTab({ data: { link: oldTab.link }, params: { reopen: true, closeActiveTab: true } })
    ).done;

    expect(dispatched.filter(action => action.type === deleteTab().type)).toHaveLength(0);
    expect(PageTabList.activeTabId).toBe(oldTab.id);
  });

  it('does not delete the previous active tab when the target tab does not become active', async () => {
    const inactiveNewTab = { ...newTab, isActive: false };

    jest.spyOn(PageTabList, 'activeTab', 'get').mockImplementation(() => oldTab);
    jest.spyOn(PageTabList, 'activeTabId', 'get').mockImplementation(() => oldTab.id);
    jest.spyOn(PageTabList, 'storeList', 'get').mockImplementation(() => [oldTab, inactiveNewTab]);
    jest.spyOn(PageTabList, 'setTab').mockImplementation(() => inactiveNewTab);

    const dispatched = [];
    await runSaga(
      {
        dispatch: action => dispatched.push(action),
        getState: () => ({})
      },
      sagaSetOneTab,
      { api: {} },
      setTab({ data: { link: inactiveNewTab.link }, params: { openNewTab: true, closeActiveTab: true } })
    ).done;

    expect(dispatched.filter(action => action.type === deleteTab().type)).toHaveLength(0);
    expect(PageTabList.activeTabId).toBe(oldTab.id);
  });
});
