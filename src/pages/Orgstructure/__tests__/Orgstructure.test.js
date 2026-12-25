import { DashboardTypes } from '@citeck/constants/dashboard';
import { act, render, screen } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { combineReducers, createStore } from 'redux';

import ConnectedOrgstructure from '../Orgstructure';

import { setDashboardConfig, setDashboardIdentification } from '@/actions/dashboard';
import { setSelectedPerson } from '@/actions/orgstructure';
import { Loader } from '@/components/common';
import dashboardReducer from '@/reducers/dashboard';
import reducer from '@/reducers/orgstructure';
import { selectSelectedPerson } from '@/selectors/orgstructure';
import PageService from '@/services/PageService';
import PageTabList from '@/services/pageTabs/PageTabList';

jest.mock('../components/Structure', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/layout/Layout', () => ({
  __esModule: true,
  default: ({ columns }) => <div data-testid="layout">{columns[0].name}</div>
}));

// The orgstructure page shows the dashboard of the picked person, and a dashboard of its own
// (`orgstructure-dashboard`) while nobody is picked. Both arrive through the same store slot, so
// right after the pick changes the slot still holds the dashboard of the other state: it must not be
// rendered — a person's widgets have no record to show without a person.
describe('Orgstructure page', () => {
  const Orgstructure = ConnectedOrgstructure.WrappedComponent;
  const person = 'emodel/person@ivan';

  const layout = id => ({ id, tab: { label: id, idLayout: id }, type: '1-column', columns: [{ name: id, widgets: [] }] });

  const personDashboard = {
    identificationId: 'orgstructure-person-dashboard',
    dashboardType: DashboardTypes.PROFILE,
    config: [layout('person-info'), layout('person-documents')]
  };

  const orgstructureDashboard = {
    identificationId: 'orgstructure-dashboard',
    dashboardType: DashboardTypes.ORGSTRUCTURE_HOME,
    config: [layout('orgstructure-main')]
  };

  const createPage = (props = {}, state = {}) => {
    const instance = new Orgstructure({
      tabId: 'orgstructure-tab',
      isMobile: false,
      recordRef: '',
      config: [],
      getDashboardConfig: jest.fn(),
      setLoading: jest.fn(),
      onSelectPerson: jest.fn(),
      saveDashboardConfig: jest.fn(),
      ...props
    });

    Object.assign(instance.state, { activeTab: 0 }, state);

    instance.setState = jest.fn((update, callback) => {
      Object.assign(instance.state, typeof update === 'function' ? update(instance.state) : update);
      callback && callback();
    });

    return instance;
  };

  const isPlaceholder = element => element.props.className === 'orgstructure-page__grid-empty-widgets';
  const isLoader = element => isPlaceholder(element) && element.props.children.type === Loader;
  const isEmptyText = element => isPlaceholder(element) && !isLoader(element);
  const findLayout = element => element.props.children.find(child => child && child.props && 'onSaveWidgetProps' in child.props);

  beforeEach(() => {
    jest.spyOn(PageTabList, 'isActiveTab').mockReturnValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  describe('loading', () => {
    it('loads the page dashboard when nobody is picked', () => {
      window.history.replaceState({}, '', '/v2/orgstructure');
      const page = createPage();

      page.componentDidMount();

      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: '' });
      expect(page.props.onSelectPerson).not.toHaveBeenCalled();
    });

    it('loads the dashboard of the person named by the address', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}`);
      const page = createPage();

      page.componentDidMount();

      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: person });
      expect(page.props.getDashboardConfig).not.toHaveBeenCalledWith({ recordRef: '' });
      expect(page.props.onSelectPerson).toHaveBeenCalledWith(person);
    });

    it('goes back to the page dashboard, on its first tab, once the pick is cleared', () => {
      window.history.replaceState({}, '', '/v2/orgstructure');
      const page = createPage({ recordRef: person, ...personDashboard }, { activeTab: 1 });

      page.componentDidUpdate({}, {});

      expect(page.props.onSelectPerson).toHaveBeenCalledWith('');
      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: '' });
      expect(page.state.activeTab).toBe(0);
    });

    it('keeps the pick while the tab renders under the address of the page it is left for', () => {
      window.history.replaceState({}, '', '/v2/journals?journalId=bpmn-active-tasks');
      const page = createPage({ recordRef: person, ...personDashboard }, { activeTab: 1 });

      page.componentDidUpdate({}, {});

      expect(page.props.onSelectPerson).not.toHaveBeenCalled();
      expect(page.props.getDashboardConfig).not.toHaveBeenCalled();
      expect(page.state.activeTab).toBe(1);
    });
  });

  describe('the pick and the address', () => {
    it('drops the pick left in the tab when the page opens without a person', () => {
      window.history.replaceState({}, '', '/v2/orgstructure');
      const page = createPage({ recordRef: person, ...personDashboard });

      page.componentDidMount();

      expect(page.props.onSelectPerson).toHaveBeenCalledWith('');
      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: '' });
    });

    it('ignores a record of the address which is not a person', () => {
      window.history.replaceState({}, '', '/v2/orgstructure?recordRef=emodel/authority-group@company');
      const page = createPage();

      page.componentDidMount();

      expect(page.props.onSelectPerson).not.toHaveBeenCalled();
      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: '' });
    });

    it('picks the person again, on the tab of the address, once the browser goes back to them', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}&activeTab=1`);
      const page = createPage({ ...orgstructureDashboard });

      page.componentDidUpdate({}, {});

      expect(page.props.onSelectPerson).toHaveBeenCalledWith(person);
      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: person });
      expect(page.state.activeTab).toBe(1);
    });

    it("does not check the tab of the address against the other dashboard while the person's one is loading", () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}&activeTab=1`);
      const page = createPage({ recordRef: person, isLoading: true, ...orgstructureDashboard }, { activeTab: 1 });

      page.componentDidUpdate({}, {});

      expect(page.state.activeTab).toBe(1);
      expect(window.location.search).toContain('activeTab=1');
    });

    it('loads nothing while the pick matches the address', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}`);
      const page = createPage({ recordRef: person, ...personDashboard });

      page.componentDidUpdate({}, {});

      expect(page.props.getDashboardConfig).not.toHaveBeenCalled();
    });

    it('keeps the pick of a hidden tab while another orgstructure tab is active', () => {
      PageTabList.isActiveTab.mockReturnValue(false);
      window.history.replaceState({}, '', '/v2/orgstructure');
      const page = createPage({ recordRef: person, ...personDashboard });

      page.componentDidUpdate({}, {});

      expect(page.props.onSelectPerson).not.toHaveBeenCalled();
      expect(page.props.getDashboardConfig).not.toHaveBeenCalled();
    });

    it('starts the abandoned loading again once the tab is active again', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}`);
      const page = createPage({ recordRef: person, isLoading: true, isActiveTab: true, ...orgstructureDashboard });

      page.componentDidUpdate({ isActiveTab: true }, {});
      expect(page.props.getDashboardConfig).not.toHaveBeenCalled();

      page.componentDidUpdate({ isActiveTab: false }, {});
      expect(page.props.getDashboardConfig).toHaveBeenCalledTimes(1);
      expect(page.props.getDashboardConfig).toHaveBeenCalledWith({ recordRef: person });
    });

    it('does not check the tab of the address against the dashboard of the previous person', () => {
      const address = `?recordRef=${person}&activeTab=1`;
      const previousDashboard = { ...personDashboard, config: [layout('only')] };

      window.history.replaceState({}, '', `/v2/orgstructure${address}`);

      [{ isLoading: true }, { warningMessage: 'No access' }].forEach(props => {
        const page = createPage({ recordRef: person, ...previousDashboard, ...props }, { activeTab: 1 });

        page.componentDidUpdate({}, {});

        expect(page.state.activeTab).toBe(1);
        expect(window.location.search).toBe(address);
      });
    });

    it('a click on a tab is not undone before the address has changed', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}&activeTab=0`);
      const page = createPage({ recordRef: person, ...personDashboard }, { activeTab: 1 });

      page.componentDidUpdate({}, { urlParams: page.state.urlParams });

      expect(page.state.activeTab).toBe(1);
    });

    it('does not rewrite the address of the page which is open instead of the tab', () => {
      window.history.replaceState({}, '', '/v2/dashboard?activeTab=1');
      const page = createPage({ ...orgstructureDashboard });
      page.toggleToFirstTab = jest.fn();

      page.componentDidUpdate({}, {});

      expect(page.toggleToFirstTab).not.toHaveBeenCalled();
    });

    it('stores the pick of every tab separately', () => {
      const state = { orgstructure: reducer(undefined, setSelectedPerson({ recordRef: person, key: 'tab-1' })) };

      expect(selectSelectedPerson(state, 'tab-1')).toBe(person);
      expect(selectSelectedPerson(state, 'tab-2')).toBe('');
    });
  });

  describe('rendering', () => {
    it('shows the loader instead of the text while a dashboard is loading', () => {
      expect(isLoader(createPage({ isLoading: true }).renderDashboard())).toBe(true);
      expect(isLoader(createPage({ isLoading: true, recordRef: person, ...orgstructureDashboard }).renderDashboard())).toBe(true);
      expect(isLoader(createPage({ isLoading: true, ...personDashboard }).renderDashboard())).toBe(true);
    });

    it('keeps the dashboard on the screen while it is refreshed', () => {
      expect(isPlaceholder(createPage({ isLoading: true, ...orgstructureDashboard }).renderDashboard())).toBe(false);
    });

    it('renders again once the loading ends without a dashboard', () => {
      const page = createPage({ isLoading: true });
      page.state.config = page.props.config;

      expect(page.shouldComponentUpdate({ ...page.props, isLoading: false }, page.state)).toBe(true);
      expect(page.shouldComponentUpdate(page.props, page.state)).toBe(false);
    });

    it("tells why the picked person's dashboard is not shown", () => {
      const element = createPage({ recordRef: person, warningMessage: 'No permission' }).renderDashboard();

      expect(element.props.children).toBe('No permission');
    });

    it('does not leave the dashboard of the previous person on the screen when the next one is not available', () => {
      const element = createPage({ recordRef: person, ...personDashboard, warningMessage: 'No permission' }).renderDashboard();

      expect(element.props.children).toBe('No permission');
    });

    it('does not claim that nobody is picked when the dashboard of the picked person has failed to load', () => {
      const textOf = props => createPage(props).renderDashboard().props.children;

      expect(textOf({ recordRef: person })).not.toBe(textOf({}));
    });

    it('shows the page dashboard while nobody is picked', () => {
      const element = createPage({ ...orgstructureDashboard }).renderDashboard();

      expect(isEmptyText(element)).toBe(false);
      expect(findLayout(element).props.dashboardId).toBe('orgstructure-dashboard');
    });

    it("does not show a person's dashboard once the pick is cleared, until the page dashboard arrives", () => {
      expect(isEmptyText(createPage({ ...personDashboard }).renderDashboard())).toBe(true);
    });

    it('does not show the page dashboard once a person is picked, until their dashboard arrives', () => {
      expect(isEmptyText(createPage({ recordRef: person, ...orgstructureDashboard }).renderDashboard())).toBe(true);
    });

    it("shows the picked person's dashboard", () => {
      const element = createPage({ recordRef: person, ...personDashboard }).renderDashboard();

      expect(isEmptyText(element)).toBe(false);
      expect(findLayout(element).props.dashboardId).toBe('orgstructure-person-dashboard');
    });

    it('shows the text when no dashboard has been loaded', () => {
      expect(isEmptyText(createPage().renderDashboard())).toBe(true);
    });

    it('shows the tabs only when there is more than one to switch to', () => {
      const tabsOf = element => element.props.children[0];

      expect(tabsOf(createPage({ ...orgstructureDashboard }).renderDashboard())).toBeNull();
      expect(tabsOf(createPage({ recordRef: person, ...personDashboard }).renderDashboard())).not.toBeNull();
    });
  });

  describe('on a phone', () => {
    const [tree, dashboard] = [0, 1];
    const parts = page => page.render().props.children;

    it('shows only the tree while nobody is picked, even with the page dashboard loaded', () => {
      const children = parts(createPage({ isMobile: true, ...orgstructureDashboard }));

      expect(children[tree]).toBeTruthy();
      expect(children[dashboard]).toBeFalsy();
    });

    it("keeps the tree until the picked person's dashboard arrives", () => {
      const children = parts(createPage({ isMobile: true, recordRef: person, ...orgstructureDashboard }));

      expect(children[tree]).toBeTruthy();
      expect(children[dashboard]).toBeFalsy();
    });

    it('keeps the tree when the next person is not available and the store holds the dashboard of the previous one', () => {
      const children = parts(createPage({ isMobile: true, recordRef: person, ...personDashboard, warningMessage: 'No access' }));

      expect(children[tree]).toBeTruthy();
      expect(children[dashboard]).toBeFalsy();
    });

    it("shows the picked person's dashboard instead of the tree", () => {
      const children = parts(createPage({ isMobile: true, recordRef: person, ...personDashboard }));

      expect(children[tree]).toBeFalsy();
      expect(children[dashboard]).toBeTruthy();
    });
  });

  // The real store and rendering: the address, the pick and the dashboard change at different moments
  describe('going back to a profile', () => {
    const other = 'emodel/person@petr';
    const tabId = 'orgstructure-tab';
    const oneTab = [layout('only')];
    const address = (recordRef, activeTab) =>
      `/v2/orgstructure?recordRef=${recordRef}${activeTab === undefined ? '' : `&activeTab=${activeTab}`}`;

    const open = (url, prepare) => {
      const store = createStore(
        combineReducers({
          orgstructure: reducer,
          dashboard: dashboardReducer,
          view: () => ({ isMobile: false }),
          pageTabs: (state = { tabs: [{ id: tabId, isActive: true }] }, { type, isActive }) =>
            type === 'activate' ? { tabs: [{ id: tabId, isActive }] } : state
        })
      );
      const page = () => (
        <Provider store={store}>
          <ConnectedOrgstructure enableCache tabId={tabId} location={{ search: window.location.search }} />
        </Provider>
      );

      prepare && prepare(store);
      window.history.replaceState({}, '', url);
      const { rerender } = render(page());

      const setActive = isActive => {
        PageTabList.isActiveTab.mockReturnValue(isActive);
        act(() => {
          store.dispatch({ type: 'activate', isActive });
        });
      };

      return {
        setActive,
        // The router passes a new `location` to the page after every change of the address
        go: link => {
          window.history.replaceState({}, '', link);
          rerender(page());
        },
        answer: config =>
          act(() => {
            store.dispatch(
              setDashboardIdentification({ key: tabId, identification: { key: tabId, id: 'profile', type: DashboardTypes.PROFILE } })
            );
            store.dispatch(setDashboardConfig({ key: tabId, config }));
          })
      };
    };

    const shownLayout = () => screen.getByTestId('layout').textContent;

    it('opens the tab of the address when the person is the same', () => {
      const { go, answer } = open(address(person, 0));

      answer(personDashboard.config);
      expect(shownLayout()).toBe('person-info');

      go(address(person, 1));
      expect(shownLayout()).toBe('person-documents');

      go(address(person));
      expect(shownLayout()).toBe('person-info');
    });

    it('opens the tab of the address when the page is mounted anew over the dashboard of another person', () => {
      const { answer } = open(address(person, 1), store => {
        store.dispatch(setSelectedPerson({ recordRef: other, key: tabId }));
        store.dispatch(
          setDashboardIdentification({ key: tabId, identification: { key: tabId, id: 'profile', type: DashboardTypes.PROFILE } })
        );
        store.dispatch(setDashboardConfig({ key: tabId, config: oneTab }));
      });

      answer(personDashboard.config);

      expect(shownLayout()).toBe('person-documents');
      expect(window.location.search).toContain('activeTab=1');
    });

    it('the page tab remembers the address it was brought back to', () => {
      const changeUrlLink = jest.spyOn(PageService, 'changeUrlLink');
      const { go, answer } = open(address(person, 1));

      answer(personDashboard.config);
      changeUrlLink.mockClear();
      go(address(person, 0));

      expect(changeUrlLink).toHaveBeenLastCalledWith(address(person, 0), { updateUrl: true });

      go(address(other, 1));
      expect(changeUrlLink).toHaveBeenLastCalledWith(address(other, 1), { updateUrl: true });

      // The address of another page is not its own
      go('/v2/journals?journalId=tasks');
      expect(changeUrlLink).toHaveBeenLastCalledWith(address(other, 1), { updateUrl: true });
    });

    it('drops the name of the only layout from the address', () => {
      const { answer } = open(`${address(person)}&activeLayoutId=only`);

      answer(oneTab);

      expect(shownLayout()).toBe('only');
      expect(window.location.search).toBe(`?recordRef=${person}`);
    });

    it('keeps the tab of the address until the dashboard with it arrives', () => {
      const { go, answer } = open(address(other));

      answer(oneTab);
      expect(shownLayout()).toBe('only');

      go(address(person, 1));
      expect(window.location.search).toContain('activeTab=1');

      answer(personDashboard.config);
      expect(shownLayout()).toBe('person-documents');
      expect(window.location.search).toContain('activeTab=1');
    });

    it('opens the tab of the address when the page left for has had the same parameters', () => {
      const { go, setActive, answer } = open(address(person, 1));

      answer(personDashboard.config);
      expect(shownLayout()).toBe('person-documents');

      setActive(false);
      go(`/v2/dashboard?recordRef=${person}&activeTab=0`);
      go(address(person, 0));

      const changeUrlLink = jest.spyOn(PageService, 'changeUrlLink');

      setActive(true);

      expect(shownLayout()).toBe('person-info');
      expect(changeUrlLink).toHaveBeenLastCalledWith(address(person, 0), { updateUrl: true });
    });

    it('corrects the address without new history entries when the only tab of the dashboard is not the one it names', () => {
      const { go, answer } = open(address(other, 2));
      const { length } = window.history;

      answer(oneTab);
      go(window.location.href);

      expect(shownLayout()).toBe('only');
      expect(window.location.search).not.toContain('activeTab');
      expect(window.location.search).toContain('recordRef');
      expect(window.history.length).toBe(length);
    });

    it('a tab picked by a click replaces the layout named by the address', () => {
      window.history.replaceState({}, '', `/v2/orgstructure?recordRef=${person}&activeLayoutId=person-info`);
      const page = createPage({ recordRef: person, ...personDashboard });

      page.toggleTabLayout(1);

      expect(window.location.search).toContain('activeTab=1');
      expect(window.location.search).not.toContain('activeLayoutId');
    });

    it('opens the first tab when the dashboard that has arrived does not have the one of the address', () => {
      const { answer } = open(address(person, 5));

      answer(personDashboard.config);

      expect(shownLayout()).toBe('person-info');
      expect(window.location.search).toContain('activeTab=0');
    });
  });

  describe('saving a widget', () => {
    it('saves the changed props of a widget into the dashboard it belongs to', () => {
      const originalConfig = {
        version: 'v2',
        v2: {
          widgets: [{ id: 'html-widget', name: 'html', props: { id: 'html-widget', config: { htmlString: { ru: 'old' } } } }],
          desktop: [],
          mobile: []
        }
      };
      const page = createPage({ ...orgstructureDashboard, originalConfig, configVersion: 'v2' });
      const callback = jest.fn();

      page.handleSaveWidgetProps('html-widget', { config: { htmlString: { ru: 'new' } } }, callback);

      expect(page.props.saveDashboardConfig).toHaveBeenCalledTimes(1);

      const [{ config, recordRef, callback: passedCallback }] = page.props.saveDashboardConfig.mock.calls[0];

      expect(config.v2.widgets[0].props).toEqual({ id: 'html-widget', config: { htmlString: { ru: 'new' } } });
      expect(originalConfig.v2.widgets[0].props.config.htmlString.ru).toBe('old');
      expect(recordRef).toBe('');
      expect(passedCallback).toBe(callback);
    });

    it('saves a widget moved inside a layout of an old-format dashboard', () => {
      const first = { id: 'first', name: 'html', props: { id: 'first' } };
      const second = { id: 'second', name: 'html', props: { id: 'second' } };
      const config = [{ ...layout('orgstructure-main'), columns: [{ widgets: [first, second] }] }];
      const page = createPage({ ...orgstructureDashboard, config });

      page.prepareWidgetsConfig(
        { isWidget: true, columnFrom: 0, columnTo: 0, positionFrom: 0, positionTo: 1 },
        { source: { droppableId: '0', index: 0 }, destination: { droppableId: '0', index: 1 } }
      );

      const [{ config: saved }] = page.props.saveDashboardConfig.mock.calls[0];

      expect(saved[0].columns[0].widgets.map(widget => widget.id)).toEqual(['second', 'first']);
    });
  });
});
