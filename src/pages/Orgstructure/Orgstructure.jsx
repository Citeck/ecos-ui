import { URL, SourcesId } from '@citeck/constants';
import { DashboardTypes } from '@citeck/constants/dashboard';
import classNames from 'classnames';
import cloneDeep from 'lodash/cloneDeep';
import find from 'lodash/find';
import get from 'lodash/get';
import isArray from 'lodash/isArray';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isNil from 'lodash/isNil';
import * as queryString from 'query-string';
import React from 'react';
import { connect } from 'react-redux';

import Dashboard from '../Dashboard/Dashboard';

import Structure from './components/Structure';

import { getDashboardConfig, saveDashboardConfig, setLoading } from '@/actions/dashboard';
import { setSelectedPerson } from '@/actions/orgstructure';
import { OrgStructApi } from '@/api/orgStruct';
import { DndUtils } from '@/components/common/DragAndDrop';
import Layout from '@/components/layout/Layout';
import { Loader, ScrollArrow, Tabs } from '@/components/common';
import { OrgstructProvider } from '@/components/common/Orgstruct/OrgstructContext';
import {
  AUTHORITY_TYPE_GROUP,
  AUTHORITY_TYPE_USER,
  DataTypes,
  GroupTypes,
  ROOT_GROUP_NAME,
  TabTypes
} from '@/components/common/Orgstruct/constants';
import { decodeLink, getSearchParams, getSortedUrlParams, pushHistoryLink, replaceHistoryLink, updateCurrentUrl } from '@/helpers/urls';
import { t } from '@/helpers/util';
import { selectDashboardConfigVersion } from '@/selectors/dashboard';
import { selectSelectedPerson } from '@/selectors/orgstructure';
import DashboardService from '@/services/dashboard';
import PageTabList from '@/services/pageTabs/PageTabList';

import './style.scss';

const api = new OrgStructApi();

const controlProps = {
  label: 'SelectOrgstruct',
  key: 'selectOrgstruct',
  type: 'selectOrgstruct',
  allowedAuthorityTypes: [AUTHORITY_TYPE_USER, AUTHORITY_TYPE_GROUP].join(', '),
  allowedGroupTypes: [GroupTypes.ROLE, GroupTypes.BRANCH].join(', '),
  rootGroupName: ROOT_GROUP_NAME,
  allowedGroupSubTypes: [],
  currentUserByDefault: false,
  excludeAuthoritiesByName: '',
  excludeAuthoritiesByType: [],
  openByDefault: true,
  modalTitle: null,
  isSelectedValueAsText: false,
  hideTabSwitcher: false,
  defaultTab: TabTypes.LEVELS,
  dataType: DataTypes.NODE_REF,
  userSearchExtraFields: '',
  isIncludedAdminGroup: false,
  onError: console.error,
  onChange: () => {},
  multiple: false,
  liveSearch: true
};

const Labels = {
  NO_DATA_TEXT: 'orgstructure-page-no-picked-person-hint',
  LOAD_FAILED: 'dashboard.error.get-config',
  BACK_TO_ORGSTRUCT: 'orgstructure-page-back-link'
};

const getStateId = state => {
  return state.enableCache ? state.tabId || DashboardService.key : null;
};

class Orgstructure extends React.Component {
  state = {
    urlParams: getSortedUrlParams(),
    activeLayoutId: get(queryString.parse(window.location.search), 'activeLayoutId'),
    activeTab: null
  };

  static getDerivedStateFromProps(props, state) {
    const newState = {};
    const newUrlParams = getSortedUrlParams();
    const firstLayoutId = get(props.config, '[0].id');
    const activeTab = get(queryString.parse(window.location.search), 'activeTab', null);
    const activeLayoutId = get(queryString.parse(window.location.search), 'activeLayoutId');

    const isExistLayoutById = isArray(props.config) && !!props.config.find(layout => layout.id === activeLayoutId);
    const isExistLayoutByTab = isArray(props.config) && !isNil(activeTab) && !!props.config[Number(activeTab)];

    if (isNil(state.activeTab) && !isEmpty(props.config)) {
      newState.activeTab = isExistLayoutByTab ? Number(activeTab) : 0;
    }

    if (!state.activeLayoutId && !isEmpty(props.config)) {
      newState.activeLayoutId = isExistLayoutById ? activeLayoutId : firstLayoutId;
    }

    if (JSON.stringify(props.config) !== JSON.stringify(state.config)) {
      newState.config = props.config;
    }

    if (state.urlParams !== newUrlParams) {
      if (!props.enableCache) {
        props.resetDashboardConfig();
      }

      newState.urlParams = newUrlParams;
    }

    if (state.urlParams === newUrlParams && props.isLoadingDashboard && !isEmpty(props.config)) {
      props.setLoading(false);
    }

    if (!Object.keys(newState).length) {
      return null;
    }

    if (!isNil(newState.activeTab)) {
      Dashboard.updateTabLink();
    }

    return newState;
  }

  componentDidMount() {
    const { config, recordRef, setLoading } = this.props;

    // The store may still hold the dashboard of another person, and the tab was looked for among its tabs
    if (!isEmpty(config) && this.addressPerson !== recordRef) {
      this.setState({ activeTab: this.addressTab });
    }

    setLoading(true);
    this.openPerson(this.addressPerson);
  }

  shouldComponentUpdate(nextProps, nextState) {
    const { recordRef, dashboardType, identificationId, isLoading, warningMessage, isActiveTab } = this.props;
    const { urlParams, activeTab, config } = this.state;

    if (nextState.urlParams !== urlParams || nextState.activeTab !== activeTab) {
      return true;
    }

    if (!isEqual(nextProps.config, config)) {
      return true;
    }

    if (nextProps.recordRef !== recordRef) {
      return true;
    }

    if (nextProps.dashboardType !== dashboardType || nextProps.identificationId !== identificationId) {
      return true;
    }

    if (nextProps.isLoading !== isLoading || nextProps.warningMessage !== warningMessage || nextProps.isActiveTab !== isActiveTab) {
      return true;
    }

    return false;
  }

  componentDidUpdate(prevProps, prevState, snapshot) {
    const { config, recordRef, tabId, isLoading, isActiveTab, warningMessage, getDashboardConfig } = this.props;
    // Only the address of this page tells whether a person is picked: while the tab is being left
    // (browser Back) it renders once more under the address of the next page, which has no recordRef
    // A hidden tab renders under the address of the active one, which may be another orgstructure page
    const isOwnAddress = window.location.pathname.includes(URL.ORGSTRUCTURE) && (!tabId || PageTabList.isActiveTab(tabId));

    // While the page tab is hidden, the address belongs to another page and may look the same
    const isAddressChanged = prevState.urlParams !== this.state.urlParams || (isActiveTab && !prevProps.isActiveTab);

    // The page tab reopens by its own link, and browser Back changes the address alone
    if (isOwnAddress && isAddressChanged) {
      Dashboard.updateTabLink();
    }

    if (isOwnAddress && this.addressPerson !== recordRef) {
      // The other dashboard opens on the tab named by the address, whatever tab the previous one was on
      this.setState({ activeTab: this.addressTab });
      this.openPerson(this.addressPerson);

      return;
    }

    // Dashboards of all page tabs share one request: a dashboard opened meanwhile has abandoned the loading of this one
    if (isActiveTab && !prevProps.isActiveTab && isLoading) {
      getDashboardConfig({ recordRef });
    }

    // Browser Back may lead to another tab of the same person. Only a change of the address counts: a click on
    // a tab changes the state first, and the address after it
    if (isOwnAddress && isAddressChanged) {
      const { activeTab, activeLayoutId } = getSearchParams();
      const { addressTab } = this;
      const isNamedByLayout = isNil(activeTab) && !!activeLayoutId;

      if (!isNamedByLayout && !isNil(this.state.activeTab) && this.state.activeTab !== addressTab) {
        this.setState({ activeTab: addressTab });
      }
    }

    // Until the matching dashboard arrives, its tabs are unknown: the address must not be checked against the other
    // ones. The store holds the dashboard of the previous person while the next one is loading or is not available
    if (isOwnAddress && !isEmpty(config) && this.isDashboardForSelection && !isLoading && !warningMessage) {
      const activeTabIndex = get(queryString.parse(decodeLink(window.location.search)), 'activeTab');
      const layoutId = get(queryString.parse(decodeLink(window.location.search)), 'activeLayoutId');
      const isExistLayout = isArray(config) && !isNil(activeTabIndex) && !!config[Number(activeTabIndex)];

      if (!isNil(activeTabIndex) && !isExistLayout) {
        this.toggleToFirstTab();
      }

      if (isNil(activeTabIndex) && !!layoutId) {
        const searchParams = queryString.parse(window.location.search);
        const tabIndex = config.findIndex(layout => layout.id === layoutId);
        delete searchParams.activeLayoutId;

        if (config.length > 1) {
          searchParams.activeTab = tabIndex === -1 ? 0 : tabIndex;
        }

        this.setState(
          {
            activeTab: tabIndex === -1 ? 0 : tabIndex
          },
          () => this.addSearchParams(searchParams)
        );
      }
    }
  }

  get addressTab() {
    return Number(get(getSearchParams(), 'activeTab')) || 0;
  }

  /**
   * The person named by the address, or an empty string when nobody is picked.
   */
  get addressPerson() {
    const recordRef = get(getSearchParams(), 'recordRef') || '';

    return recordRef.startsWith(SourcesId.PERSON) ? recordRef : '';
  }

  openPerson(person) {
    const { recordRef, onSelectPerson, getDashboardConfig } = this.props;

    if (person !== recordRef) {
      onSelectPerson(person);
    }

    getDashboardConfig({ recordRef: person });
  }

  clearSelectPerson = () => {
    updateCurrentUrl({ recordRef: '' });
  };

  get activeLayout() {
    const { config } = this.props;
    const { activeTab } = this.state;

    return get(config, [activeTab]) || {};
  }

  /**
   * The page shows the dashboard of the picked person, or its own dashboard when nobody is picked.
   * Right after the pick changes, the store still holds the dashboard of the other state, which is not
   * rendered until the matching one arrives: a person's widgets have no record to show without a person.
   */
  get isDashboardForSelection() {
    const { recordRef, dashboardType } = this.props;
    const isOrgstructureDashboard = dashboardType === DashboardTypes.ORGSTRUCTURE_HOME;

    return recordRef ? !isOrgstructureDashboard : isOrgstructureDashboard;
  }

  updateActiveConfig(activeLayout) {
    const { config } = this.props;
    const { activeTab } = this.state;
    const upConfig = cloneDeep(config || []);

    upConfig[activeTab] = activeLayout;

    return upConfig;
  }

  saveDashboardConfig = payload => {
    this.props.saveDashboardConfig(payload);
  };

  prepareWidgetsConfig = (data, dnd) => {
    const activeLayout = cloneDeep(this.activeLayout);
    const columns = activeLayout.columns || [];

    const { isWidget, columnFrom, columnTo } = data;
    const { source, destination } = dnd;

    if (isWidget) {
      let widgetsFrom = columns[columnFrom].widgets || [];
      let widgetsTo = columns[columnTo].widgets || [];
      let result = [];

      if (+columnFrom !== +columnTo) {
        result = DndUtils.move(widgetsFrom, widgetsTo, source, destination);
        widgetsFrom = result[source.droppableId];
        widgetsTo = result[destination.droppableId];

        activeLayout.columns[columnTo].widgets = widgetsTo;
        activeLayout.columns[columnFrom].widgets = widgetsFrom;
      } else {
        widgetsFrom = DndUtils.reorder(widgetsFrom, data.positionFrom, data.positionTo);
        activeLayout.columns[columnFrom].widgets = widgetsFrom;
      }
    }

    const config = this.updateActiveConfig(activeLayout);

    this.saveDashboardConfig({ config });
  };

  handleSaveWidgetProps = (id, props = {}, callback) => {
    const { configVersion, recordRef } = this.props;

    if (configVersion) {
      const originalConfig = cloneDeep(this.props.originalConfig);
      const widgets = get(originalConfig, [configVersion, 'widgets'], []);
      const widget = widgets.find(widget => widget.id === id);

      if (widget) {
        widget.props = DashboardService.mergeWidgetProps(widget.props, props);
      }

      this.saveDashboardConfig({ config: originalConfig, recordRef, callback });

      return;
    }

    const activeLayout = cloneDeep(this.activeLayout);
    const columns = activeLayout.columns || [];
    const eachColumns = column => {
      const index = column.widgets.findIndex(widget => widget.id === id);

      if (index !== -1) {
        column.widgets[index].props = DashboardService.mergeWidgetProps(column.widgets[index].props, props);
        return false;
      }

      return true;
    };

    columns.forEach(column => {
      if (isArray(column)) {
        column.forEach(eachColumns);
      } else {
        eachColumns(column);
      }
    });
    activeLayout.columns = columns;

    const config = this.updateActiveConfig(activeLayout);

    this.saveDashboardConfig({ config, callback });
  };

  toggleToFirstTab = () => {
    const { config } = this.props;

    if (!config) {
      return;
    }
    const tabs = config.map((item, index) => ({ ...item.tab, index }));

    this.setActiveLink(0, tabs);
  };

  toggleTabLayout = index => {
    const { config } = this.props;

    if (!config) {
      return null;
    }

    const tabs = config.map((item, index) => ({ ...item.tab, index }));
    const tab = get(tabs, [index], {});
    this.setActiveLink(tab.index, tabs);
  };

  setActiveLink = (activeTabIndex, tabs) => {
    const searchParams = queryString.parse(window.location.search);

    // The tab is named by its index from now on, and a lone one is not named at all
    delete searchParams.activeLayoutId;
    delete searchParams.activeTab;

    if (tabs && tabs.length > 1) {
      searchParams.activeTab = activeTabIndex;
    }
    const idLayout = get(tabs[Number(activeTabIndex)], 'idLayout');
    this.setState({ activeTab: Number(activeTabIndex), activeLayoutId: idLayout }, () => this.addSearchParams(searchParams));
  };

  addSearchParams = searchParams => {
    const { urlParams } = this.state;
    const prevSearchParams = queryString.parse(urlParams);
    const isEqualLayoutIndexes = get(prevSearchParams, 'activeTab', '') === get(searchParams, 'activeTab');
    const search = decodeLink(queryString.stringify(searchParams));

    if (!urlParams || !isEqualLayoutIndexes) {
      replaceHistoryLink(this.props.history, `${URL.ORGSTRUCTURE}${search && `?${search}`}`, true);
    } else {
      pushHistoryLink(
        undefined,
        {
          pathname: URL.ORGSTRUCTURE,
          search
        },
        true
      );
    }

    Dashboard.updateTabLink();
  };

  renderTabs() {
    const { config } = this.props;

    // As on a dashboard page, a lone tab is not shown: there is nothing to switch to
    if (!config || config.length < 2) {
      return null;
    }
    const tabs = config.map(item => item.tab);

    const { isMobile } = this.props;
    const { activeTab } = this.state;

    if (isMobile) {
      return (
        <div className="ecos-dashboard__tabs ecos-dashboard__tabs_mobile">
          <Tabs
            isMobile
            items={tabs}
            onClick={this.toggleTabLayout}
            keyField="idLayout"
            activeTabKey={get(tabs[Number(activeTab)], 'idLayout')}
          />
        </div>
      );
    }

    return (
      <div className="orgstructure-page__tabs-wrapper">
        <ScrollArrow className="orgstructure-page__tabs-arrows" small>
          <Tabs
            hasHover
            hasHint
            narrow
            className="orgstructure-page__tabs-block"
            classNameTab="orgstructure-page__tabs-item"
            items={tabs}
            onClick={this.toggleTabLayout}
            keyField="idLayout"
            activeTabKey={get(tabs[Number(activeTab)], 'idLayout')}
          />
        </ScrollArrow>
      </div>
    );
  }

  /**
   * Stands in for the dashboard which is still loading, or has not been loaded at all.
   */
  renderPlaceholder() {
    const { isLoading, recordRef, warningMessage } = this.props;
    const failureText = recordRef && (warningMessage || t(Labels.LOAD_FAILED));

    if (isLoading) {
      return (
        <div className="orgstructure-page__grid-empty-widgets">
          <Loader />
        </div>
      );
    }

    return <div className="orgstructure-page__grid-empty-widgets">{failureText || t(Labels.NO_DATA_TEXT)}</div>;
  }

  renderDashboard(isRenderBackText = false) {
    const { config = {}, menuType, isMobile, tabId, isLoading, recordRef, identificationId, warningMessage } = this.props;
    const { activeTab } = this.state;
    const activeLayout = config[activeTab];
    // With a warning, the store still holds the dashboard of the person shown before the unavailable one
    const isUnavailable = !!recordRef && !!warningMessage;

    if (!activeLayout || !this.isDashboardForSelection || isUnavailable) {
      return this.renderPlaceholder();
    }

    const { columns, type } = activeLayout ? activeLayout : get(config, '0') || {};

    return (
      <div className="orgstructure-page__grid-layout">
        {this.renderTabs()}
        {isRenderBackText && (
          <h4 className="orgstructure-page__back-link" onClick={this.clearSelectPerson}>
            {t(Labels.BACK_TO_ORGSTRUCT)}
          </h4>
        )}
        <Layout
          className={classNames({ 'ecos-layout_mobile': isMobile })}
          menuType={menuType}
          isMobile={isMobile}
          columns={columns}
          type={type}
          tabId={tabId}
          recordRef={recordRef}
          dashboardId={identificationId}
          isActiveLayout={PageTabList.isActiveTab(tabId)}
          isLoading={isLoading}
          onSaveWidget={this.prepareWidgetsConfig}
          onSaveWidgetProps={this.handleSaveWidgetProps}
        />
      </div>
    );
  }

  render() {
    const { config = {}, recordRef, isMobile, warningMessage } = this.props;
    const { activeTab } = this.state;
    const activeLayout = config[activeTab];
    // Without the tree, a phone would show the warning alone, with no way back
    const hasDashboardContent = !!activeLayout && !!recordRef && this.isDashboardForSelection && !warningMessage;
    const isViewOrgstructure = !isMobile || (isMobile && !hasDashboardContent);

    return (
      <div className={classNames('orgstructure-page__grid-container', { mobile: isMobile })}>
        {isViewOrgstructure && (
          <div className={classNames('orgstructure-page__grid-main', { mobile: isMobile })}>
            <OrgstructProvider orgStructApi={api} controlProps={controlProps}>
              <Structure tabId={this.props.tabId} />
            </OrgstructProvider>
          </div>
        )}
        {(!isViewOrgstructure || !isMobile) && this.renderDashboard(!isViewOrgstructure && isMobile)}
      </div>
    );
  }
}

const mapStateToProps = (state, ownProps) => {
  const dashboardState = get(state, ['dashboard', ownProps.tabId]);

  return {
    isMobile: get(state, 'view.isMobile'),
    recordRef: selectSelectedPerson(state, ownProps.tabId),
    isActiveTab: !!get(find(get(state, 'pageTabs.tabs'), ['id', ownProps.tabId]), 'isActive'),
    config: get(dashboardState, 'config'),
    isLoading: get(dashboardState, 'isLoading'),
    warningMessage: get(dashboardState, 'warningMessage', ''),
    dashboardType: get(dashboardState, ['identification', 'type']),
    identificationId: get(dashboardState, ['identification', 'id']),
    originalConfig: get(dashboardState, 'originalConfig', {}),
    configVersion: selectDashboardConfigVersion(dashboardState)
  };
};

const mapDispatchToProps = (dispatch, state) => ({
  setLoading: status => dispatch(setLoading({ status, key: getStateId(state) })),
  getDashboardConfig: ({ recordRef }) => dispatch(getDashboardConfig({ key: state.tabId, recordRef })),
  saveDashboardConfig: payload => dispatch(saveDashboardConfig({ ...payload, key: state.tabId })),
  onSelectPerson: recordRef => dispatch(setSelectedPerson({ recordRef: recordRef, key: state.tabId }))
});

export default connect(mapStateToProps, mapDispatchToProps)(Orgstructure);
