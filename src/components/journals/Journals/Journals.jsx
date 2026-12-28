import { JournalUrlParams as JUP, SourcesId } from '@citeck/constants';
import { WidgetsKeys } from '@citeck/constants/widgets';
import Records from '@citeck/records-core';
import classNames from 'classnames';
import debounce from 'lodash/debounce';
import get from 'lodash/get';
import isBoolean from 'lodash/isBoolean';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import merge from 'lodash/merge';
import throttle from 'lodash/throttle';
import PropTypes from 'prop-types';
import React from 'react';
import { connect } from 'react-redux';
import ReactResizeDetector from 'react-resize-detector';

import { ActionTypes } from '@/components/core/Records/actions/constants';

import JournalsHead from './JournalsHead';
import JournalsMenu from './JournalsMenu';
import { DocLibView, KanbanView, PreviewListView, TableView } from './Views';
import {
  isDocLib,
  isUnknownView,
  JOURNAL_MIN_HEIGHT,
  JOURNAL_MIN_HEIGHT_MOB,
  PADDING_NEW_JOURNAL,
  JOURNAL_VIEW_MODE as JVM,
  Labels,
  isTable,
  isKanban,
  isHierarchy,
  isKanbanOrDocLib,
  isPreview,
  isPreviewList,
  HEIGHT_BREADCRUMBS,
  INITIAL_WIDTH_DASHBOARD
} from './constants';

import { getTypeRef } from '@/actions/docLib';
import { checkHierarchyEnabled } from '@/actions/hierarchy';
import { execJournalAction, fetchBreadcrumbs, reloadGrid, setUrl, toggleViewMode } from '@/actions/journals';
import { getBoardList } from '@/actions/kanban';
import { updateTab } from '@/actions/pageTabs';
import JournalsPreviewWidgets, {
  isSameWidgetsComposition
} from '@/components/journals/Journals/JournalsPreviewWidgets/JournalsPreviewWidgets';
import { ResizeBoxes } from '@/components/common';
import { Well } from '@/components/common/form';
import { pagesStore } from '@/helpers/indexedDB';
import { wrapArgs } from '@/helpers/redux';
import { showModalJson } from '@/helpers/tools';
import { getSearchParams, updateCurrentUrl } from '@/helpers/urls';
import { animateScrollTo, getBool, getCurrentUserName, t } from '@/helpers/util';
import { selectCommonJournalPageProps, selectJournalConfig, selectWidgetsConfig } from '@/selectors/journals';
import { selectJournalsPageFixedPageSize } from '@/selectors/view';
import PageService, { PageTypes } from '@/services/PageService';
import pageTabList from '@/services/pageTabs/PageTabList';

import './style.scss';

const HierarchyView = React.lazy(() => import('./Views/HierarchyView'));

const mapStateToProps = (state, props) => {
  const commonProps = selectCommonJournalPageProps(state, props.stateId);
  const journalConfig = selectJournalConfig(state, props.stateId);
  const widgetsConfig = selectWidgetsConfig(state, props.stateId);
  const searchParams = getSearchParams();

  return {
    isAdmin: get(state, 'user.isAdmin'),
    isMobile: get(state, 'view.isMobile'),
    pageTabsIsShow: get(state, 'pageTabs.isShow'),
    location: get(state, 'router.location', {}),
    hasFixedPageSize: !!selectJournalsPageFixedPageSize(state),
    searchParams,
    widgetsConfig,
    journalConfig,
    ...commonProps
  };
};

const mapDispatchToProps = (dispatch, props) => {
  const w = wrapArgs(props.stateId);

  return {
    setUrl: urlParams => dispatch(setUrl(w(urlParams))),
    toggleViewMode: viewMode => dispatch(toggleViewMode(w({ viewMode, stateId: props.stateId }))),
    execJournalAction: (records, action, context) => dispatch(execJournalAction(w({ records, action, context }))),
    getTypeRef: journalId => dispatch(getTypeRef(w({ journalId }))),
    getBoardList: journalId => dispatch(getBoardList({ journalId, stateId: props.stateId })),
    checkHierarchyEnabled: journalId => dispatch(checkHierarchyEnabled(w({ journalId }))),
    fetchBreadcrumbs: () => dispatch(fetchBreadcrumbs(w())),
    reloadGrid: pagination => dispatch(reloadGrid(w({ pagination }))),
    updateTab: tab => dispatch(updateTab({ tab }))
  };
};

const defaultDisplayElements = {
  menu: true,
  header: true,
  settings: true,
  pagination: true,
  groupActions: true,
  editJournal: true
};

const ViewLabels = {
  [JVM.TABLE]: Labels.Views.JOURNAL,
  [JVM.DOC_LIB]: Labels.Views.DOC_LIB,
  [JVM.KANBAN]: Labels.Views.KANBAN
};

class Journals extends React.Component {
  _journalRef = null;
  _journalContainerRef = React.createRef();
  _journalBodyTopRef = null;
  _journalFooterRef = null;
  _journalMenuRef = null;
  _toggleMenuTimerId = null;
  _lastActiveSearchParams = null;

  constructor(props) {
    super(props);

    this.userName = getCurrentUserName();

    this.state = {
      menuOpen: false,
      menuOpenAnimate: false,
      journalId: undefined,
      maxHeightJournal: 0,
      recordId: null,
      initiatedWidgetsConfig: false,
      isDragging: false
    };
  }

  static getDerivedStateFromProps(props, state) {
    const journalId = get(props, ['urlParams', JUP.JOURNAL_ID]);
    let newState = {};

    if (!journalId || state.journalId) {
      return null;
    }

    if (props.isActivePage && journalId !== state.journalId) {
      newState = merge(newState, { journalId });
    }

    if (isEmpty(newState)) {
      return null;
    }

    return newState;
  }

  normalizeSearchParams = (rawSearchParams = this.props.searchParams) => {
    const searchParams = { ...rawSearchParams };
    let viewMode = searchParams[JUP.VIEW_MODE];

    if (isPreview(viewMode)) {
      viewMode = JVM.TABLE;
      searchParams[JUP.VIEW_WIDGET_PREVIEW] = 'true';
      searchParams[JUP.VIEW_MODE] = viewMode;
    } else if (isUnknownView(viewMode)) {
      viewMode = JVM.TABLE;
      searchParams[JUP.VIEW_MODE] = viewMode;
    }

    return { searchParams, viewMode };
  };

  updateViewMode = viewMode => {
    this.props.toggleViewMode(viewMode);
    if (get(this.props, 'searchParams.journalId')) {
      updateCurrentUrl({ viewMode });
    }
  };

  componentDidMount() {
    const rawViewMode = get(this.props, ['searchParams', JUP.VIEW_MODE]);
    const { searchParams, viewMode } = this.normalizeSearchParams();

    if (isPreview(rawViewMode)) {
      updateCurrentUrl({ viewWidgets: true });
    }

    this.props.fetchBreadcrumbs();

    this.updateViewMode(viewMode);

    this._lastActiveSearchParams = this.props.isActivePage !== false ? searchParams : null;

    if (!isEqual(searchParams, this.props.urlParams)) {
      this.props.setUrl(searchParams);
    }

    if (!this.state.initiatedWidgetsConfig) {
      pagesStore
        .get(searchParams.journalId)
        .then(indexedDBConfig => {
          this.setState({ indexedDBConfig: get(indexedDBConfig, this.userName, {}) });
        })
        .catch(e => {
          console.error(e);
        })
        .finally(() => this.setState({ initiatedWidgetsConfig: true }));
    }
  }

  componentDidUpdate(prevProps, prevState, snapshot) {
    const {
      isActivePage,
      stateId,
      viewMode,
      tabId,
      widgetsConfig,
      isLoadingGrid,
      searchParams,
      urlParams,
      location,
      journalConfig,
      reloadGrid
    } = this.props;
    const { reloadDataOnFocus } = journalConfig;
    const { journalId, initiatedWidgetsConfig } = this.state;

    if (
      reloadDataOnFocus &&
      !isEqual(prevProps.location, location) &&
      (get(location, 'search', '').includes(journalId) || get(prevProps.location, 'search', '').includes(journalId)) &&
      !isLoadingGrid
    ) {
      reloadGrid();
    }

    const { isLeftPositionWidgets } = widgetsConfig || {};
    const prevIsLeftPositionWidgets = get(prevProps, 'widgetsConfig.isLeftPositionWidgets');

    if (
      initiatedWidgetsConfig &&
      isBoolean(isLeftPositionWidgets) &&
      isBoolean(prevIsLeftPositionWidgets) &&
      prevIsLeftPositionWidgets !== isLeftPositionWidgets
    ) {
      this.swapContentSizesBox();
    }

    if (isLoadingGrid && !prevProps.isLoadingGrid) {
      this.setState({ recordId: null });
    }

    if (
      get(prevProps, ['urlParams', JUP.VIEW_WIDGET_PREVIEW]) !== get(this.props, ['urlParams', JUP.VIEW_WIDGET_PREVIEW]) ||
      !isSameWidgetsComposition(prevProps.widgetsConfig, widgetsConfig)
    ) {
      this.setState({ recordId: null });
    }

    if (prevProps.viewMode !== viewMode && (isTable(viewMode) || isKanban(viewMode) || isPreviewList(viewMode) || isDocLib(viewMode))) {
      this.setState({ menuOpen: false });
    }

    if (isActivePage) {
      const { searchParams: normalizedSearchParams, viewMode: nextViewMode } = this.normalizeSearchParams(searchParams);
      const prevActiveSearchParams = this._lastActiveSearchParams;
      const isSearchParamsChanged = !isEqual(normalizedSearchParams, prevActiveSearchParams);
      const prevActiveViewMode = get(prevActiveSearchParams, JUP.VIEW_MODE);

      if (
        journalId &&
        prevActiveSearchParams &&
        !isEqual(get(normalizedSearchParams, JUP.RECORD_REF), get(prevActiveSearchParams, JUP.RECORD_REF))
      ) {
        this.props.fetchBreadcrumbs();
        this.props.reloadGrid({ skipCount: 0, page: 1 });
      }

      if (viewMode && prevProps.viewMode === viewMode && nextViewMode !== viewMode && nextViewMode !== prevActiveViewMode) {
        this.componentDidMount();
        return;
      }

      if (journalId && journalId !== prevState.journalId) {
        this.props.getTypeRef(journalId);
        this.props.getBoardList(journalId);
        this.props.checkHierarchyEnabled(journalId);
      }

      if ((journalId && isSearchParamsChanged) || prevProps.stateId !== stateId) {
        this._lastActiveSearchParams = normalizedSearchParams;
        if (!isEqual(normalizedSearchParams, urlParams) || prevProps.stateId !== stateId) {
          this.props.setUrl(normalizedSearchParams);
        }
      } else if (isSearchParamsChanged) {
        this._lastActiveSearchParams = normalizedSearchParams;
      }
    } else if (journalId && journalId !== prevState.journalId) {
      this.props.getTypeRef(journalId);
      this.props.getBoardList(journalId);
      this.props.checkHierarchyEnabled(journalId);
    }

    if (tabId && journalId && journalId !== prevState.journalId) {
      this.mountJournalUpdateWatcher();
    }
  }

  componentWillUnmount() {
    this.setHeight.cancel();
    this.handleEditJournal.cancel();

    if (this._toggleMenuTimerId) {
      window.clearTimeout(this._toggleMenuTimerId);
      this._toggleMenuTimerId = null;
    }

    this.unmountJournalUpdateWatcher();
  }

  swapContentSizesBox = () => {
    const { indexedDBConfig } = this.state;

    const { widgetsConfig: { boxSizes } = {} } = indexedDBConfig || {};
    const { left: right, right: left } = boxSizes || {};

    if (!right || !left) {
      return;
    }

    this.onResizeWidgets({ left, right }).then(() =>
      this.setState({
        indexedDBConfig: {
          ...indexedDBConfig,
          widgetsConfig: {
            ...get(indexedDBConfig, 'widgetsConfig', {}),
            boxSizes: {
              left,
              right
            }
          }
        }
      })
    );
  };

  mountJournalUpdateWatcher() {
    this.journalRecord.watch(['_modified'], this.handleUpdateJournal);
  }

  unmountJournalUpdateWatcher() {
    this.props.tabId && this.journalRecord.unwatch(['_modified']);
  }

  get journalRecord() {
    return Records.get(`${SourcesId.JOURNAL}@${this.state.journalId}`);
  }

  get minHeight() {
    return this.props.isMobile ? JOURNAL_MIN_HEIGHT_MOB : JOURNAL_MIN_HEIGHT;
  }

  get draggableEventsProps() {
    const { widgetsConfig } = this.props;
    const { isDragging } = this.state;

    const { widgets } = widgetsConfig || {};
    const isDraggable = !!get(widgets, 0, []).find(widget => widget.name === WidgetsKeys.HIERARCHICAL_TREE);

    return {
      isDragging,
      draggable: isDraggable,
      onDragStart: this.onDragStartRowElement,
      onDragEnd: this.onDragEndRowElement
    };
  }

  getDisplayElements = () => {
    return {
      ...defaultDisplayElements,
      ...(this.props.displayElements || {}),
      editJournal: get(this.props, 'displayElements.editJournal', true) && this.props.isAdmin
    };
  };

  getCommonProps = () => {
    const { bodyClassName, stateId, isActivePage, pageTabsIsShow, isMobile, withForceUpdate, searchParams } = this.props;
    const { journalId, recordId } = this.state;
    const displayElements = this.getDisplayElements();
    const showWidgets = getBool(get(searchParams, JUP.VIEW_WIDGET_PREVIEW));

    return {
      stateId,
      journalId,
      isActivePage,
      withForceUpdate,
      showWidgets,
      selectedRecordId: recordId,
      onRowClick: this.onRowClick,
      onEditJournal: configRec => this.handleEditJournal(configRec),
      // For the settings bar the admin gate must NOT apply: there the button is driven by
      // journalConfig.hasWritePermission, which also admits a manager of the current shared
      // workspace — for them it opens the "create a local copy" flow (COREDEV-440). Only the
      // external displayElements flag and a resolvable config record are required here; the
      // admin-only verdict stays on the old-view header button (getDisplayElements).
      hasBtnEdit: configRec => get(this.props, 'displayElements.editJournal', true) && !!configRec,
      hasBtnMenu: displayElements.menu,
      onToggleMenu: this.handleToggleMenu,
      Header: this.Header,
      UnavailableView: this.UnavailableView,
      displayElements: this.getDisplayElements(),
      minHeight: this.minHeight,
      getMaxHeight: this.getJournalContentMaxHeight,
      bodyTopForwardedRef: this.setJournalBodyTopRef,
      footerForwardedRef: this.setJournalFooterRef,
      draggableEvents: this.draggableEventsProps,
      bodyClassName: classNames('ecos-journal__body', bodyClassName, {
        'ecos-journal__body_with-tabs': pageTabsIsShow,
        'ecos-journal__body_mobile': isMobile
      })
    };
  };

  onDragStartRowElement = (e, id = '') => {
    const searchParams = new URLSearchParams('?' + id.includes('http') && id.includes('recordRef=') ? id.split('?')[1] : `recordRef=${id}`);
    const recordRef = searchParams.get('recordRef');
    this.setState({ isDragging: true }, () => recordRef && e.dataTransfer.setData('text/plain', recordRef));
  };

  onDragEndRowElement = () => {
    this.setState({ isDragging: false });
  };

  getJournalContentMaxHeight = () => {
    const { searchParams } = this.props;
    const { recordRef } = searchParams || {};
    const hasBreadcrumbs = !!recordRef && recordRef !== 'null';

    let headH = (this._journalBodyTopRef && get(this._journalBodyTopRef.getBoundingClientRect(), 'bottom')) || 0;
    const jFooterH = (this._journalFooterRef && get(this._journalFooterRef, 'offsetHeight')) || 0;
    const footerH = get(document.querySelector('.app-footer'), 'offsetHeight') || 0;
    const scrollHeight = get(document.querySelector('.ecos-kanban__scroll_h'), 'offsetHeight') || 0;
    const breadcrumbsHeight =
      get(document.querySelector('.ecos-journals-content__breadcrumbs'), 'offsetHeight') || hasBreadcrumbs ? HEIGHT_BREADCRUMBS : 0;
    const height = document.documentElement.clientHeight - headH - jFooterH - footerH - scrollHeight - breadcrumbsHeight;

    const maxHeightJournal = Math.max(height, this.minHeight) - PADDING_NEW_JOURNAL;

    // When switching between tabs, the table elements disappear, which is why the maxHeight changes.
    // Therefore, we remember the last correct maxHeight in the state.
    if (headH) {
      if (maxHeightJournal !== this.state.maxHeightJournal) {
        this.setState({ maxHeightJournal });
      }

      return maxHeightJournal;
    }

    // The first state may be incorrect when initializing the table.
    return this.state.maxHeightJournal || maxHeightJournal;
  };

  setJournalRef = ref => {
    if (ref) {
      this._journalRef = ref;
      this._journalContainerRef.current = ref;
    }
  };

  setJournalBodyTopRef = ref => !!ref && (this._journalBodyTopRef = ref);

  setJournalFooterRef = ref => !!ref && (this._journalFooterRef = ref);

  setJournalMenuRef = ref => !!ref && (this._journalMenuRef = ref);

  setHeight = debounce(height => this.setState({ height }), 500);

  handleUpdateJournal = () => {
    const getTitle = get(PageService, ['pageTypes', PageTypes.JOURNALS, 'getTitle']);

    if (!getTitle) {
      return;
    }

    const { updateTab, tabId } = this.props;
    const { journalId } = this.state;

    getTitle({ journalId, force: true }).then(title => {
      const tab = pageTabList.getTabById(tabId);

      if (!tab) {
        return;
      }

      updateTab({ ...tab, title });
    });
  };

  handleEditJournal = throttle(configRec => this.props.execJournalAction(configRec, { type: ActionTypes.EDIT }), 300, {
    leading: false,
    trailing: true
  });

  handleToggleMenu = () => {
    if (this._toggleMenuTimerId) {
      window.clearTimeout(this._toggleMenuTimerId);
    }

    this.setState(({ menuOpenAnimate }) => ({ menuOpenAnimate: !menuOpenAnimate }));

    if (this.state.menuOpen) {
      const scrollLeft = this._journalRef.scrollLeft - get(this, '_journalMenuRef.offsetWidth', 0);
      animateScrollTo(this._journalRef, { scrollLeft });
    }

    this._toggleMenuTimerId = window.setTimeout(
      () =>
        this.setState(
          ({ menuOpen }) => ({ menuOpen: !menuOpen }),
          () => {
            if (this.props.isMobile) {
              return;
            }

            if (this.state.menuOpen) {
              const scrollLeft = this._journalRef.scrollLeft + get(this, '_journalMenuRef.offsetWidth', 0);
              animateScrollTo(this._journalRef, { scrollLeft }, 500);
            }
          }
        ),
      this.state.menuOpen ? 500 : 0
    );
  };

  handleResize = (w, h) => {
    const height = parseInt(h);

    if (!h || Number.isNaN(height) || height === this.state.height) {
      return;
    }

    this.setHeight(height);
  };

  handleDisplayConfigPopup = (event, props) => {
    if (event.shiftKey && (event.ctrlKey || event.metaKey)) {
      event.stopPropagation();

      const { config } = props;

      !!config && showModalJson(config, 'Config');
    }
  };

  Header = props => {
    const displayElements = this.getDisplayElements();

    if (displayElements.header) {
      const { menuOpen } = this.state;
      const { isMobile } = this.props;

      return (
        <JournalsHead
          title={props.title}
          labelBtnMenu={props.labelBtnMenu || (isMobile ? t(Labels.Journal.SHOW_MENU_SM) : t(Labels.Journal.SHOW_MENU))}
          isOpenMenu={menuOpen}
          isMobile={isMobile}
          hasBtnMenu={props.hasBtnMenu !== undefined ? props.hasBtnMenu : displayElements.menu}
          hasBtnEdit={displayElements.editJournal && !!props.configRec}
          onToggleMenu={this.handleToggleMenu}
          onEditJournal={() => this.handleEditJournal(props.configRec)}
          onClick={e => this.handleDisplayConfigPopup(e, props)}
        />
      );
    }

    return <React.Fragment />;
  };

  RightMenu = () => {
    const displayElements = this.getDisplayElements();

    if (displayElements.menu) {
      const { stateId, isActivePage } = this.props;
      const { menuOpen, menuOpenAnimate, height } = this.state;

      return (
        <JournalsMenu
          height={height}
          stateId={stateId}
          isActivePage={isActivePage}
          open={menuOpen}
          menuOpenAnimate={menuOpenAnimate}
          forwardedRef={this.setJournalMenuRef}
          onClose={this.handleToggleMenu}
        />
      );
    }

    return <React.Fragment />;
  };

  UnavailableView = () => {
    const { viewMode } = this.props;
    const name = t(ViewLabels[viewMode]);

    return (
      <div className="alert alert-secondary" role="alert">
        {t('journal.page.unavailable-view', { name })}
      </div>
    );
  };

  onRowClick = row => {
    if (get(row, 'id') === this.state.recordId) {
      this.setState({ recordId: null });
      return;
    }

    this.setState({ recordId: get(row, 'id', null) });
  };

  renderViews = () => {
    const commonProps = this.getCommonProps();
    return (
      <>
        <TableView {...commonProps} />
        <DocLibView {...commonProps} />
        <KanbanView {...commonProps} />
        <PreviewListView {...commonProps} />
        {isHierarchy(this.props.viewMode) && (
          <React.Suspense fallback={null}>
            <HierarchyView {...commonProps} />
          </React.Suspense>
        )}
        <this.RightMenu />
      </>
    );
  };

  onResizeWidgets = async ({ left, right }) => {
    const { journalId } = this.state;

    if (!journalId) {
      return;
    }

    try {
      let dbValue = (await pagesStore.get(journalId)) || {
        pageId: journalId,
        [this.userName]: {
          widgetsConfig: {},
          settings: {},
          columns: {}
        }
      };

      dbValue[this.userName] = {
        ...dbValue[this.userName],
        widgetsConfig: {
          boxSizes: {
            left,
            right
          }
        }
      };

      await pagesStore.put(dbValue);
    } catch (e) {
      console.error(e);
    }
  };

  renderWithWidgets = () => {
    const { widgetsConfig, stateId } = this.props;
    const { isLeftPositionWidgets } = widgetsConfig || {};
    const { recordId, indexedDBConfig } = this.state;
    const { widgetsConfig: { boxSizes = {} } = {} } = indexedDBConfig || {};

    const hasDBSises = !isEmpty(boxSizes);
    const wellClassNames = 'ecos-well_full ecos-journals-content__preview-well';
    const draggableEvents = this.draggableEventsProps;

    if (isLeftPositionWidgets) {
      const leftId = `_${stateId}-preview-left`;
      const rightId = `_${stateId}-grid-right`;

      return (
        <div className="ecos-journals-content__sides">
          <div
            id={leftId}
            className="ecos-journals-content__sides-small"
            style={{ ...(!hasDBSises && { width: `${INITIAL_WIDTH_DASHBOARD}%` }) }}
          >
            <Well className={wellClassNames}>
              <JournalsPreviewWidgets stateId={stateId} recordId={recordId} isDraggingRow={draggableEvents.isDragging} />
            </Well>
            <ResizeBoxes sizes={boxSizes} onResizeComplete={this.onResizeWidgets} leftId={leftId} rightId={rightId} isSimpleVertical />
          </div>
          <div
            id={rightId}
            className="ecos-journals-content__sides-large"
            style={{ ...(!hasDBSises && { width: `${100 - INITIAL_WIDTH_DASHBOARD}%` }) }}
          >
            {this.renderViews()}
          </div>
        </div>
      );
    }

    const leftId = `_${stateId}-grid-left`;
    const rightId = `_${stateId}-preview-right`;

    return (
      <div className="ecos-journals-content__sides">
        <div
          id={leftId}
          className="ecos-journals-content__sides-large"
          style={{ ...(!hasDBSises && { width: `${100 - INITIAL_WIDTH_DASHBOARD}%` }) }}
        >
          {this.renderViews()}
        </div>
        <div
          id={rightId}
          className="ecos-journals-content__sides-small"
          style={{ ...(!hasDBSises && { width: `${INITIAL_WIDTH_DASHBOARD}%` }) }}
        >
          <ResizeBoxes
            sizes={boxSizes}
            onResizeComplete={this.onResizeWidgets}
            leftId={leftId}
            rightId={rightId}
            autoRightSide
            isSimpleVertical
          />
          <Well className={wellClassNames}>
            <JournalsPreviewWidgets stateId={stateId} recordId={recordId} isDraggingRow={draggableEvents.isDragging} />
          </Well>
        </div>
      </div>
    );
  };

  render() {
    const { isMobile, className, hasFixedPageSize, viewMode } = this.props;
    const { height, initiatedWidgetsConfig } = this.state;
    const commonProps = this.getCommonProps();
    const { showWidgets } = commonProps || {};

    return (
      <ReactResizeDetector handleHeight={false} onResize={this.handleResize} targetRef={this._journalContainerRef}>
        <div
          ref={this.setJournalRef}
          className={classNames('ecos-journal ecos-journal_new', className, {
            'ecos-journal_new__not-mobile': !isMobile,
            'ecos-journal_fixed-page-size': hasFixedPageSize,
            'ecos-journal_mobile': isMobile,
            'ecos-journal_scroll': height <= commonProps.minHeight
          })}
        >
          {showWidgets && !isKanbanOrDocLib(viewMode) && !isMobile && initiatedWidgetsConfig
            ? this.renderWithWidgets()
            : this.renderViews()}
        </div>
      </ReactResizeDetector>
    );
  }
}

Journals.propTypes = {
  stateId: PropTypes.string,
  className: PropTypes.string,
  hasFixedPageSize: PropTypes.bool,
  bodyClassName: PropTypes.string,
  title: PropTypes.string,
  additionalHeights: PropTypes.number,
  widgetsConfig: PropTypes.shape({
    isLeftPositionWidgets: PropTypes.bool,
    widgets: PropTypes.array
  }),
  isActivePage: PropTypes.bool,
  displayElements: PropTypes.shape({
    menu: PropTypes.bool,
    header: PropTypes.bool,
    settings: PropTypes.bool,
    pagination: PropTypes.bool,
    groupActions: PropTypes.bool
  }),
  withForceUpdate: PropTypes.bool,
  tabId: PropTypes.string
};

Journals.defaultProps = {
  title: '',
  className: '',
  bodyClassName: '',
  additionalHeights: 0,
  displayElements: { ...defaultDisplayElements }
};

export default connect(mapStateToProps, mapDispatchToProps)(Journals);
