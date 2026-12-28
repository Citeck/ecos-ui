import classNames from 'classnames';
import get from 'lodash/get';
import isBoolean from 'lodash/isBoolean';
import isEmpty from 'lodash/isEmpty';
import React from 'react';
import { connect } from 'react-redux';

import Bar from '../CommonBar';
import JournalsContent from '../JournalsContent';
import JournalsDashletPagination from '../JournalsDashletPagination';
import { CLASSNAME_JOURNAL_BODY_TOP, isTableOrPreview } from '@/components/journals/Journals/constants';

import {
  applyJournalSetting,
  createJournalSetting,
  deselectAllRecords,
  execRecordsAction,
  getJournalsData,
  reloadJournalConfig,
  reloadGrid,
  resetFiltering,
  runSearch,
  saveJournalSetting,
  selectPreset,
  setGrid,
  setSelectAllPageRecords,
  setSelectedRecords,
  setUrl
} from '@/actions/journals';
import { JournalUrlParams, JournalUrlParams as JUP, SourcesId } from '@citeck/constants';
import { wrapArgs } from '@/helpers/redux';
import { getSearchParams } from '@/helpers/urls';
import { selectCommonJournalPageProps, selectJournalPageProps } from '@/selectors/journals';
import { selectKanbanPageProps } from '@/selectors/kanban';
import { selectIsAdmin } from '@/selectors/user';

function mapStateToProps(state, props) {
  const commonProps = selectCommonJournalPageProps(state, props.stateId);
  const ownProps = selectKanbanPageProps(state, props.stateId);
  const journalProps = selectJournalPageProps(state, props.stateId);

  return {
    isMobile: get(state, 'view.isMobile'),
    isAdmin: selectIsAdmin(state),
    urlParams: getSearchParams(),
    ...ownProps,
    ...commonProps,
    ...journalProps
  };
}

function mapDispatchToProps(dispatch, props) {
  const w = wrapArgs(props.stateId);

  return {
    applySettings: settings => dispatch(applyJournalSetting(w(settings))),
    resetFiltering: () => dispatch(resetFiltering(w())),
    clearSearch: () => dispatch(setGrid(w({ search: '' }))),
    createJournalSetting: (journalId, settings, callback) => dispatch(createJournalSetting(w({ journalId, settings, callback }))),
    execRecordsAction: (records, action, context) => dispatch(execRecordsAction(w({ records, action, context }))),
    getJournalsData: options => dispatch(getJournalsData(w(options))),
    reloadJournalConfig: (journalId, force, callback) => dispatch(reloadJournalConfig(w({ journalId, w, force, callback }))),
    reloadGrid: (options = {}) => dispatch(reloadGrid(w(options))),
    runSearch: text => dispatch(runSearch({ text, stateId: props.stateId })),
    saveJournalSetting: (id, settings, callback) => dispatch(saveJournalSetting(w({ id, settings, callback }))),
    setSelectedRecords: records => dispatch(setSelectedRecords(w(records))),
    setSelectAllPageRecords: need => dispatch(setSelectAllPageRecords(w(need))),
    deselectAllRecords: stateId => dispatch(deselectAllRecords({ stateId })),
    setUrl: urlParams => dispatch(setUrl(w(urlParams))),
    selectPreset: id => dispatch(selectPreset(w(id)))
  };
}

class TableView extends React.Component {
  state = {
    isClose: true,
    settingsVisible: false
  };

  componentDidUpdate(prevProps, prevState, snapshot) {
    const { isActivePage, viewMode, stateId, journalId, urlParams = {}, withForceUpdate: force, deselectAllRecords } = this.props;

    if (!journalId || !isActivePage || !isTableOrPreview(urlParams[JournalUrlParams.VIEW_MODE] || viewMode)) {
      if (prevProps.journalId !== journalId) {
        deselectAllRecords(prevProps.stateId);
      }

      return;
    }

    const isSearchChanged = urlParams[JUP.SEARCH] !== get(prevProps, ['urlParams', JUP.SEARCH]);
    const isUserConfigChanged = urlParams[JUP.USER_CONFIG_ID] !== get(prevProps, ['urlParams', JUP.USER_CONFIG_ID]);

    if (prevProps.journalId !== journalId || (stateId && prevProps.stateId !== stateId) || this.state.isClose) {
      this.setState({ isClose: false }, () =>
        this.props.getJournalsData({
          force,
          ...(isSearchChanged ? { forcePagination: true, search: urlParams[JUP.SEARCH] || '' } : {})
        })
      );
    } else if (isUserConfigChanged) {
      // A reused/persisted journal tab (deduped by journalId) keeps its previously loaded grid when only
      // userConfigId changes (e.g. an assistant "link to selection"), so the saved filter isn't re-applied.
      // setUrl synchronously refreshes store.url before the saga reads userConfigId from it (didUpdate runs
      // child-before-parent, so Journals' own setUrl hasn't fired yet). savePredicate:false prevents the new
      // userConfig predicate from being overwritten by the stale one already in the store.
      this.props.setUrl(urlParams);
      this.props.getJournalsData({
        force: true,
        savePredicate: false,
        ...(isSearchChanged ? { forcePagination: true, search: urlParams[JUP.SEARCH] || '' } : {})
      });
    } else if (isSearchChanged) {
      const { journalConfig, grid } = this.props;
      const isGridReady = Boolean(get(journalConfig, 'id') && get(grid, 'journalId') === get(journalConfig, 'id'));
      const search = urlParams[JUP.SEARCH] || '';

      if (isGridReady) {
        this.props.reloadGrid({ search, pagination: { skipCount: 0, page: 1 } });
      } else {
        this.props.getJournalsData({ force, forcePagination: true, search });
      }
    }
  }

  componentWillUnmount() {
    this.setState({ isClose: true });
  }

  handleToggleSettings = flag => {
    this.setState(({ settingsVisible }) => ({ settingsVisible: isBoolean(flag) ? flag : !settingsVisible }));
  };

  RightBarChild = ({ hasPageSize, noData, maxHeight, hasTotalSumField }) => {
    const { stateId, isMobile } = this.props;

    return (
      <JournalsDashletPagination
        isDecrementLastRow={hasTotalSumField}
        stateId={stateId}
        hasPageSize={hasPageSize}
        noData={noData}
        maxHeightJournalData={maxHeight}
        isMobile={isMobile}
        className={classNames('ecos-journal__pagination', 'fitnesse-ecos-journal__pagination', {
          'ecos-journal__pagination_mobile': isMobile
        })}
      />
    );
  };

  render() {
    const { isClose } = this.state;

    if (isClose) {
      return null;
    }

    const {
      viewMode,
      stateId,
      isMobile,
      bodyTopForwardedRef,
      bodyClassName,
      showWidgets,
      onRowClick,
      minHeight,
      getMaxHeight,
      isActivePage,
      onEditJournal,
      hasBtnEdit,
      draggableEvents,

      onClickOpenMenu,
      journalConfig
    } = this.props;
    const maxHeight = getMaxHeight();
    const configRec = journalConfig.id && `${SourcesId.JOURNAL}@${journalConfig.id}`;
    const hasTotalSumField = get(journalConfig, 'columns', []).some(col => col.hasTotalSumField === true);

    return (
      <div hidden={!isTableOrPreview(viewMode)} className={classNames('ecos-journal-view__table', bodyClassName)}>
        <div className={classNames(CLASSNAME_JOURNAL_BODY_TOP, 'ecos-journal__body-top_new')} ref={bodyTopForwardedRef}>
          <Bar
            {...this.props}
            settingsVisible={this.state.settingsVisible}
            onToggleSettings={this.handleToggleSettings}
            hasWritePermission={get(journalConfig, 'hasWritePermission', false)}
            hasBtnEdit={hasBtnEdit(configRec)}
            onEditJournal={() => onEditJournal(configRec)}
            onClickOpenMenu={e => onClickOpenMenu(e, journalConfig)}
            rightChild={isMobile ? <this.RightBarChild noData hasTotalSumField={hasTotalSumField} maxHeight={maxHeight} /> : null}
            rightBarChild={!isMobile ? <this.RightBarChild hasPageSize hasTotalSumField={hasTotalSumField} maxHeight={maxHeight} /> : null}
          />
        </div>

        <JournalsContent
          draggableEvents={draggableEvents}
          showWidgets={showWidgets}
          onRowClick={onRowClick}
          stateId={stateId}
          maxHeight={maxHeight}
          minHeight={minHeight}
          isActivePage={isActivePage}
          onOpenSettings={this.handleToggleSettings}
        />
      </div>
    );
  }
}

export default connect(mapStateToProps, mapDispatchToProps)(TableView);
