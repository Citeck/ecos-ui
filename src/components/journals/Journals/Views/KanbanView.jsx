import { JournalUrlParams, JournalUrlParams as JUP, KanbanUrlParams as KUP, SourcesId } from '@citeck/constants';
import classNames from 'classnames';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isEqualWith from 'lodash/isEqualWith';
import isNil from 'lodash/isNil';
import React from 'react';
import { connect } from 'react-redux';

import { Dropdown } from '@/components/common/form';
import Kanban, { Bar } from '../Kanban';
import SwimlaneGroupingDropdown from '../Kanban/SwimlaneGroupingDropdown';
import ViewTabs from '../ViewTabs';
import { isKanban, Labels } from '@/components/journals/Journals/constants';

import {
  applyJournalSetting,
  createJournalSetting,
  deselectAllRecords,
  execRecordsAction,
  getJournalsData,
  reloadGrid,
  reloadJournalConfig,
  runSearch,
  saveJournalSetting,
  selectPreset,
  setGrid,
  setSelectAllPageRecords,
  setSelectedRecords,
  setUrl
} from '@/actions/journals';
import { applyFilter, getBoardData, reloadBoardData, resetFilter, selectBoardId, changeSwimlaneGrouping } from '@/actions/kanban';
import { t } from '@/helpers/export/util';
import { wrapArgs } from '@/helpers/redux';
import { getSearchParams } from '@/helpers/urls';
import { selectViewMode } from '@/selectors/journals';
import { selectKanbanPageProps } from '@/selectors/kanban';
import { selectIsAdmin } from '@/selectors/user';

import '../style.scss';

function mapStateToProps(state, props) {
  const viewMode = selectViewMode(state, props.stateId);
  const ownProps = selectKanbanPageProps(state, props.stateId);
  const newState = get(state, ['journals', props.stateId]) || {};
  const journalConfig = get(newState, 'journalConfig') || {};
  const groupableColumns = (journalConfig.columns || []).filter(c => c.groupable);

  return {
    predicate: newState.journalSetting?.predicate || {},
    urlParams: getSearchParams(),
    isAdmin: selectIsAdmin(state),
    viewMode,
    groupableColumns,
    ...ownProps
  };
}

function mapDispatchToProps(dispatch, props) {
  const w = wrapArgs(props.stateId);

  return {
    resetFiltering: () => dispatch(resetFilter({ stateId: props.stateId })),
    applyFiltering: settings => dispatch(applyFilter({ stateId: props.stateId, settings })),
    getBoardData: (boardId, templateId) => dispatch(getBoardData({ boardId, templateId, stateId: props.stateId })),
    reloadBoardData: options => dispatch(reloadBoardData({ stateId: props.stateId, ...options })),
    selectBoardId: boardId => dispatch(selectBoardId({ boardId, stateId: props.stateId })),
    selectPreset: id => dispatch(selectPreset(w(id))),
    applySettings: settings => dispatch(applyJournalSetting(w(settings))),
    clearSearch: () => dispatch(setGrid(w({ search: '' }))),
    createJournalSetting: (journalId, settings, callback) => dispatch(createJournalSetting(w({ journalId, settings, callback }))),
    execRecordsAction: (records, action, context) => dispatch(execRecordsAction(w({ records, action, context }))),
    getJournalsData: options => dispatch(getJournalsData(w(options))),
    reloadJournalConfig: (journalId, force, callback) => dispatch(reloadJournalConfig(w({ journalId, w, force, callback }))),
    reloadGrid: () => dispatch(reloadGrid(w({}))),
    runSearch: text => dispatch(runSearch({ text, stateId: props.stateId })),
    saveJournalSetting: (id, settings, callback) => dispatch(saveJournalSetting(w({ id, settings, callback }))),
    setSelectedRecords: records => dispatch(setSelectedRecords(w(records))),
    setSelectAllPageRecords: need => dispatch(setSelectAllPageRecords(w(need))),
    deselectAllRecords: stateId => dispatch(deselectAllRecords({ stateId })),
    setUrl: urlParams => dispatch(setUrl(w(urlParams))),
    changeSwimlaneGrouping: swimlaneGrouping => dispatch(changeSwimlaneGrouping({ stateId: props.stateId, swimlaneGrouping }))
  };
}

class KanbanView extends React.Component {
  state = {
    isClose: true
  };

  // Board of the last load this view started. `boardConfig` cannot tell it: until the answer arrives the
  // store still holds the previous board.
  requestedBoardId = undefined;

  componentDidUpdate(prevProps, prevState, snapshot) {
    const { isActivePage, stateId, urlParams = {}, boardList, journalId, withForceUpdate: force } = this.props;

    if (!isActivePage || !isKanban(urlParams[JournalUrlParams.VIEW_MODE])) {
      return;
    }

    // `urlParams` is read from window.location, which always describes the ACTIVE page tab — not this
    // one. prevProps.urlParams belongs to whichever tab was active before this commit, so when this
    // tab was inactive that is another tab's URL — comparing against it would make every param look
    // "changed": boardId, search and templateId all fired at once and re-ran the full board load —
    // skeletons over the whole board and the scroll thrown back to the first page (COREDEV-426).
    // Substitute the current params so only genuine changes register.
    const prevUrlParams = prevProps.isActivePage ? get(prevProps, 'urlParams', {}) : urlParams;

    // The board of the address is compared with the one requested last, not with the previous address:
    // the address may change while a board is loading, or while this page tab is not the active one.
    // Without a loaded list there is no board to open: its arrival opens the board itself, and an empty
    // list means that the view is unavailable.
    const selectedBoardId = this.getSelectedBoardFromUrl();
    const hasBoards = !isEmpty(boardList);
    const isBoardChanged = hasBoards && selectedBoardId !== this.requestedBoardId;

    if (hasBoards && !prevProps.isActivePage && isActivePage && !isBoardChanged) {
      // Coming back to this page tab: the URL diff above is neutralized, so trigger the in-place data
      // refresh explicitly. The saga drops the dispatch if a refresh/load is already in flight (e.g. the
      // one sagaToggleViewMode fires when the view mode really changed), so double dispatch is safe.
      this.props.reloadBoardData({ silent: true });
    }

    if (prevProps.journalId !== journalId || (stateId && prevProps.stateId !== stateId)) {
      this.props.getJournalsData({ force, savePredicate: true });
    }

    if (hasBoards && urlParams[JUP.SEARCH] !== prevUrlParams[JUP.SEARCH]) {
      // The silent reload re-reads the search text from the URL while refreshing the loaded volumes
      // in place — a full skeleton reload here is exactly what COREDEV-426 removes.
      this.props.reloadBoardData({ silent: true });
    }

    if (!hasBoards) {
      this.requestedBoardId = undefined;
      !this.state.isClose && this.setState({ isClose: true });

      return;
    }

    if (!isEqualWith(boardList, prevProps.boardList, isEqual) || this.state.isClose || isBoardChanged) {
      this.requestedBoardId = selectedBoardId;
      this.setState({ isClose: false }, () => {
        this.props.getBoardData(selectedBoardId, urlParams.journalSettingId || '');
      });
    }

    if (urlParams[KUP.TEMPLATE_ID] !== prevUrlParams[KUP.TEMPLATE_ID]) {
      this.setState({ isClose: true });
    }
  }

  componentWillUnmount() {
    this.setState({ isClose: true });
  }

  get boardId() {
    const id = get(this.props, 'boardConfig.id') || '';

    if (!id) {
      return id;
    }

    if (id.indexOf(SourcesId.BOARD) === 0) {
      return id;
    }

    return `${SourcesId.BOARD}@${id}`;
  }

  /**
   * Board requested by the page address, or the default one when the address names no board of the list.
   *
   * The address holds the workspace and the board independently, so it may name a board of another
   * workspace. Its cards are still selected by the current workspace, i.e. it would open with the
   * columns of one workspace and the cards of another — such a board is not opened (COREDEV-725).
   */
  getSelectedBoardFromUrl() {
    const { urlParams = {}, boardList } = this.props;
    const boardId = urlParams[KUP.BOARD_ID];
    // A link may name the board by its local id alone, as `getLinkTargetRefs` allows
    const boardRef = boardId && !boardId.includes('@') ? `${SourcesId.BOARD}@${boardId}` : boardId;
    const requested = (boardList || []).find(({ id }) => id === boardRef);

    return get(requested, 'id') || get(boardList, '[0].id');
  }

  handleChangeBoard = board => {
    // The open board is not loaded again, so there would be nothing to end the loading started by the selection
    if (!isNil(board) && board.id !== this.getSelectedBoardFromUrl()) {
      this.props.selectBoardId(board.id);
    }
  };

  RightBarChild = () => {
    const { totalCount: count } = this.props;
    return <span className="ecos-pagination__text">{t(Labels.Kanban.BAR_TOTAL, { count })}</span>;
  };

  handleChangeSwimlaneGrouping = grouping => {
    this.props.changeSwimlaneGrouping(grouping);
  };

  LeftBarChild = () => {
    const { boardList, groupableColumns, swimlaneGrouping } = this.props;

    return (
      <>
        <Dropdown
          isButton
          isStatic
          source={boardList}
          value={this.getSelectedBoardFromUrl()}
          valueField="id"
          titleField="name"
          onChange={this.handleChangeBoard}
          controlLabel={t(Labels.Kanban.BOARD_LIST)}
          controlClassName={classNames('ecos-btn_drop-down ecos-btn_hover_blue2 ecos-journal__btn_new ecos-btn_grey3')}
          menuClassName="ecos-kanban__dropdown-menu"
        />
        {!isEmpty(groupableColumns) && (
          <SwimlaneGroupingDropdown
            groupableColumns={groupableColumns}
            swimlaneGrouping={swimlaneGrouping}
            onChangeSwimlaneGrouping={this.handleChangeSwimlaneGrouping}
          />
        )}
      </>
    );
  };

  /**
   * The page address may ask for the kanban view of a journal that has no board to show: a saved link,
   * or a journal whose boards all belong to other workspaces. No board is ever opened then, so without
   * this the page stays blank, with no way to choose another view (COREDEV-725).
   */
  renderUnavailable() {
    const { UnavailableView, isEnabled, viewMode, stateId, bodyClassName } = this.props;

    // `isEnabled` is undefined until the board list is loaded
    if (isEnabled !== false || !isKanban(viewMode)) {
      return null;
    }

    return (
      <div className={classNames('ecos-journal-view__kanban px-3', bodyClassName)}>
        <div className="ecos-journal-view__kanban-top d-flex justify-content-end mb-2">
          <ViewTabs stateId={stateId} />
        </div>
        <UnavailableView />
      </div>
    );
  }

  render() {
    const { isClose } = this.state;

    if (isClose) {
      return this.renderUnavailable();
    }

    const {
      UnavailableView,
      boardConfig,
      stateId,
      isLoading,
      isEnabled,
      viewMode,
      bodyTopForwardedRef,
      bodyClassName,
      getMaxHeight,
      urlParams,
      isActivePage,
      hasBtnEdit,
      onEditJournal
    } = this.props;
    const maxHeight = getMaxHeight();

    return (
      <div hidden={!isKanban(viewMode)} className={classNames('ecos-journal-view__kanban', bodyClassName)}>
        <div ref={bodyTopForwardedRef} className="ecos-journal-view__kanban-top">
          <Bar
            {...this.props}
            hasBtnEdit={hasBtnEdit(this.boardId)}
            onEditJournal={() => onEditJournal(this.boardId)}
            urlParams={urlParams}
            isActivePage={isActivePage}
            stateId={stateId}
            leftChild={<this.LeftBarChild />}
            rightChild={<this.RightBarChild />}
          />
        </div>
        {!isEnabled && !isLoading && <UnavailableView />}
        <Kanban stateId={stateId} maxHeight={maxHeight} boardConfig={boardConfig} />
      </div>
    );
  }
}

export default connect(mapStateToProps, mapDispatchToProps)(KanbanView);
