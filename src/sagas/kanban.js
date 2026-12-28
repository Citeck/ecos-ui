import { JournalUrlParams, KanbanUrlParams, SourcesId } from '@citeck/constants';
import Records from '@citeck/records-core';
import { PREDICATE_EQ } from '@citeck/records-core/predicates/predicates';
import * as RecordUtils from '@citeck/records-core/utils/recordUtils';
import { ParserPredicate } from '@citeck/records-predicates';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isNil from 'lodash/isNil';
import set from 'lodash/set';
import * as queryString from 'query-string';
import { call, cancel, fork, put, select, takeEvery, takeLatest, all, race, take } from 'redux-saga/effects';

import { applyJournalSetting, execRecordsActionComplete, runSearch, setJournalSetting, setPredicate } from '../actions/journals';
import {
  applyFilter,
  getBoardConfig,
  getBoardData,
  getBoardList,
  getNextPage,
  moveCard,
  reloadBoardData,
  resetFilter,
  runAction,
  runSearchCard,
  selectBoardId,
  selectTemplateId,
  setBoardConfig,
  setBoardList,
  setDataCards,
  setFormProps,
  setIsEnabled,
  setIsFiltered,
  setLoading,
  setLoadingColumns,
  setPagination,
  setRelatedFilter,
  setRefreshing,
  setResolvedActions,
  setDefaultBoardAndTemplate,
  setTotalCount,
  setOriginKanbanSettings,
  setKanbanSettings,
  applyPreset,
  cancelGetNextBoardPage,
  setSwimlaneGrouping,
  changeSwimlaneGrouping,
  setSwimlaneValues,
  setSwimlaneCellData,
  loadMoreSwimlaneCell,
  setSwimlaneCellLoading,
  setSwimlaneMoving,
  moveSwimlaneCard,
  refreshCardData
} from '../actions/kanban';
import EcosFormUtils from '@/components/forms/EcosForm/EcosFormUtils';
import { DEFAULT_PAGINATION, isKanban, KANBAN_SELECTOR_MODE } from '@/components/journals/Journals/constants';
import { isSwimlaneBusy } from '@/components/journals/Journals/Kanban/utils';
import JournalsService from '@/components/journals/Journals/service/journalsService';
import {
  buildOnlyLinkedPredicate,
  getOnlyLinkedConfig,
  resolveOnlyLinkedJournalId
} from '@/components/journals/Journals/service/onlyLinked';
import RecordActions from '@/components/core/Records/actions/recordActions';
import JournalsConverter from '../dto/journals';
import KanbanConverter, { buildBoardCardsFilter, getAfterCardRef } from '../dto/kanban';
import { t } from '../helpers/export/util';
import { wrapArgs, wrapSaga } from '../helpers/redux';
import { decodeLink, getSearchParams, getUrlWithoutOrigin, getWorkspaceId } from '../helpers/urls';
import { isExistValue } from '../helpers/util';
import { emptyJournalConfig } from '../reducers/journals';
import { selectJournalData, selectNewVersionDashletConfig, selectSettingsData, selectViewMode } from '../selectors/journals';
import { selectKanban, selectKanbanPageProps, selectPagination, selectSwimlaneGrouping } from '../selectors/kanban';
import PageService from '../services/PageService';

import { getGridParams, getJournalConfig, getJournalSettingFully } from './journals';

import AuthorityService from '@/services/authrority/AuthorityService';
import { NotificationManager } from '@/services/notifications';

// How many swimlane rows load concurrently (one board-cards request per row).
export const SWIMLANE_ROWS_CHUNK = 20;

// The window a cell (re)load must request: everything the user has already expanded with
// "show more". records.length covers cards inserted without a pagination update (DnD);
// pagination.maxItems covers a stored window wider than what is currently loaded.
function swimlaneCellWindow(cell) {
  return Math.max(get(cell, 'records.length', 0), get(cell, 'pagination.maxItems') || 0, DEFAULT_PAGINATION.maxItems);
}

// The badge must never show fewer cards than the cell visibly holds: board-cards may omit
// totalCount for a column or report it lower than the returned page (same guard as the flat path).
function cellTotalCount(entry, records) {
  const serverTotalCount = typeof get(entry, 'totalCount') === 'number' ? entry.totalCount : 0;
  return Math.max(serverTotalCount, records.length);
}

function buildCardAttrMap(formProps, boardConfig) {
  const { attributes, inputByKey } = EcosFormUtils.preProcessingAttrs(get(formProps, 'formFields', []));
  const attrMap = { ...attributes, ...KanbanConverter.getCardAttributes() };

  if (boardConfig.cardTitleTemplate) {
    const templateAttrs = EcosFormUtils.getAttrsFromTemplate(boardConfig.cardTitleTemplate);
    templateAttrs.forEach(key => {
      attrMap[key] = key;
    });
  }

  if (boardConfig.coloredAttr) {
    attrMap['_colorAttrValue'] = boardConfig.coloredAttr + '?str';
  }

  return { attrMap, inputByKey };
}

function collectRecordRefsFromSwimlanes(swimlanes, columns) {
  return columns.map(col => {
    const refs = [];
    (swimlanes || []).forEach(sl => {
      const cell = sl.cells[col.id];
      if (cell && cell.records) {
        cell.records.forEach(rec => {
          if (rec.cardId) refs.push(rec.cardId);
        });
      }
    });
    return refs;
  });
}

/**
 * `newRecordRefs` for sagaGetActions covering only the given cells: indexed by boardConfig.columns
 * (the order sagaGetActions reads them in), undefined for every other column so its resolved
 * actions stay as they are.
 */
function collectRecordRefsForCells(boardConfig, recordsByStatus) {
  return get(boardConfig, 'columns', []).map(column => {
    const refs = (recordsByStatus[column.id] || []).map(rec => rec && rec.cardId).filter(Boolean);
    return isEmpty(refs) ? undefined : refs;
  });
}

function findCardInSwimlanes(swimlanes, recordRef) {
  for (const sl of swimlanes) {
    for (const colId of Object.keys(sl.cells)) {
      const cell = sl.cells[colId];
      if (cell?.records?.some(r => r.id === recordRef || r.cardId === recordRef)) {
        return { swimlaneId: sl.id, statusId: colId };
      }
    }
  }
  return null;
}

function findCardInDataCards(dataCards, recordRef) {
  for (let i = 0; i < dataCards.length; i++) {
    const records = get(dataCards, [i, 'records'], []);
    const idx = records.findIndex(r => r.id === recordRef || r.cardId === recordRef);
    if (idx >= 0) {
      return { columnIndex: i, cardIndex: idx };
    }
  }
  return null;
}

function* buildSwimlaneCellQueryParams({
  api,
  stateId,
  boardConfig,
  formProps,
  swimlaneGrouping,
  swimlaneId,
  journalConfig,
  journalSetting
}) {
  const params = yield getGridParams({ journalConfig, journalSetting, pagination: DEFAULT_PAGINATION });
  const predicates = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate(params.predicates));
  const { relatedFilter } = yield select(selectKanban, stateId);

  const urlProps = getSearchParams();
  const searchText = urlProps[JournalUrlParams.SEARCH];
  const searchPredicate = isExistValue(searchText)
    ? ParserPredicate.getSearchPredicates({
        text: searchText,
        columns: ParserPredicate.getAvailableSearchColumns(journalSetting.columns)
      })
    : [];

  const { attrMap, inputByKey } = buildCardAttrMap(formProps, boardConfig);

  delete params.columns;
  delete params.groupBy;
  delete params.groupActions;
  delete params.attributes;

  const swimlaneAttrPredicate =
    swimlaneId === '__unassigned__'
      ? { t: 'empty', att: swimlaneGrouping.attribute }
      : { t: 'eq', att: swimlaneGrouping.attribute, val: swimlaneId };

  return {
    queryParams: { params, predicates, searchPredicate, attrMap, swimlaneAttrPredicate, relatedFilter },
    inputByKey
  };
}

function processCardRecords(records, inputByKey, boardConfig) {
  return (records || []).map(recordData => {
    let newData = EcosFormUtils.postProcessingAttrsData({ recordData, inputByKey });
    if (boardConfig.cardTitleTemplate) {
      newData.cardTitle = EcosFormUtils.renderByTemplate(boardConfig.cardTitleTemplate, newData);
    }
    return newData;
  });
}

function* updateBoardConfigColors({ boardConfig, journalConfig, stateId }) {
  if (!boardConfig || !journalConfig) {
    return;
  }
  const coloredColumn = (journalConfig.columns || []).find(col => get(col, 'newFormatter.type') === 'colored');
  if (coloredColumn) {
    boardConfig.coloredAttr = coloredColumn.attribute || coloredColumn.dataField;
    boardConfig.colorMap = get(coloredColumn, 'newFormatter.config.color', {});
  } else {
    delete boardConfig.coloredAttr;
    delete boardConfig.colorMap;
  }
  yield put(setBoardConfig({ boardConfig, stateId }));
}

/**
 * Predicate of the "show only linked records" board setting, in two steps — exactly like the journal
 * widget (see `getGridData` in sagas/journals):
 *
 *  1. DIRECT association (the current record points at the cards): the refs are either handed over by
 *     the widget (`payload.recordRefs`) or loaded from the record (`attr[]?id`) → `id EQ [...]`.
 *  2. REVERSE association (the cards point at the current record): nothing to load from the record, so
 *     filter by the cards' own attribute → `OR[CONTAINS(attr, recordRef)]`.
 *
 * The board settings live either in the widget payload (kanban dashlet plugin) or in the journal
 * dashlet config (kanban tab of a journal widget) — both are read here, so neither entry point
 * depends on the other.
 *
 * @returns {{ relatedFilter: ?Object, journalId: ?String }} the predicate to AND into every
 *   board-cards request (or null when not filtered) plus the journal it was resolved for — the
 *   store keeps both, so the keep-previous fallback below can never leak another journal's filter.
 */
export function* resolveRelatedFilter({ api }, { payload = {} }) {
  const { stateId, recordRefs } = payload;

  const { recordRef: stateRecordRef, journalConfig } = yield select(selectJournalData, stateId);
  const config = yield select(selectNewVersionDashletConfig, stateId);
  const journalId = resolveOnlyLinkedJournalId(config, journalConfig) || null;

  if (get(recordRefs, 'length')) {
    return { relatedFilter: { t: PREDICATE_EQ, att: 'id', val: recordRefs }, journalId };
  }

  const { customJournalMode } = config || {};

  const configSettings = getOnlyLinkedConfig(config, journalId);
  const onlyLinked = payload.onlyLinked ?? configSettings.onlyLinked;
  const attrsToLoad = payload.attrsToLoad ?? configSettings.attrsToLoad;

  const urlProps = getSearchParams();
  const recordRef = payload.recordRef || urlProps[JournalUrlParams.RECORD_REF] || stateRecordRef;

  if (onlyLinked === undefined) {
    // Nothing to decide from (a board reload triggered by e.g. a completed record action carries no
    // settings) — keep the filter resolved on the initial load instead of silently dropping it.
    // Only for the SAME journal: on a multi-journal dashlet the journal we switched to may simply
    // have no only-linked entry, and the previous journal's filter must not stick to it.
    const { relatedFilter, relatedFilterJournalId } = yield select(selectKanban, stateId);
    return { relatedFilter: (relatedFilterJournalId === journalId && relatedFilter) || null, journalId };
  }

  if (!onlyLinked || !recordRef) {
    return { relatedFilter: null, journalId };
  }

  const linkedRefs = yield call(api.journals.fetchLinkedRefs, recordRef, attrsToLoad);

  if (get(linkedRefs, 'length')) {
    return { relatedFilter: { t: PREDICATE_EQ, att: 'id', val: linkedRefs }, journalId };
  }

  const onlyLinkedPredicate = buildOnlyLinkedPredicate({
    onlyLinked,
    attrsToLoad,
    recordRef,
    columns: get(journalConfig, 'columns') || [],
    isCustomJournalMode: !!customJournalMode
  });

  // An empty OR would be dropped (or, worse, flip the meaning) on predicate cleanup — treat it as "no filter".
  if (!get(onlyLinkedPredicate, 'val.length')) {
    return { relatedFilter: null, journalId };
  }

  const relatedFilter = yield call([RecordUtils, RecordUtils.replaceAttrValuesForRecord], onlyLinkedPredicate, recordRef);
  return { relatedFilter, journalId };
}

export function* sagaGetBoardList({ api }, { payload }) {
  try {
    const { journalId, stateId } = payload;

    const boardList = yield call(api.kanban.getBoardList, { journalId });
    const isEnabled = !isEmpty(boardList);

    let templateList = [];

    if (isEnabled) {
      try {
        templateList = yield call(api.kanban.getBoardSettings, journalId);
      } catch (e) {
        // The boards can be opened without the presets
        console.error('[kanban/sagaGetBoardList saga] presets error', e);
      }
    }

    // Together, once the presets are here: the switch to the view must not come before the boards to show in it
    yield put(setIsEnabled({ isEnabled, stateId }));
    // An empty list is stored too: the boards of this journal may have been deleted or closed to the user since the last visit
    yield put(
      setBoardList({
        templateList,
        boardList: KanbanConverter.prepareList(boardList),
        stateId
      })
    );
  } catch (e) {
    console.error('[kanban/sagaGetBoardList saga] error', e);
  }
}

export function* sagaRecordActionComplete({ stateId, w, ...otherProps }, { payload, ...extra }) {
  try {
    const { records } = payload || {};
    const isBoard = records && (records.startsWith(SourcesId.BOARD) || records.startsWith(SourcesId.RESOLVED_BOARD));

    if (isBoard) {
      yield put(setLoading({ stateId, isLoading: true }));
      yield put(getBoardData({ stateId, boardId: payload.records }));
    }
  } catch (e) {
    console.error('[kanban/sagaGetBoardConfig saga] error', e);
  }
}

export function* sagaGetBoardConfig({ api }, { payload }) {
  try {
    const { boardId, templateId, stateId } = payload;
    const { boardDef, ...config } = yield call(api.kanban.getBoardConfig, { boardId, templateId });
    const boardConfig = KanbanConverter.prepareConfig(config);

    if (config) {
      boardId && (boardConfig.id = boardId);
      templateId && (boardConfig.templateId = templateId);
    }

    yield put(setBoardConfig({ boardConfig, stateId }));

    if (boardConfig) {
      const typeRef = boardConfig.typeRef;
      if (typeRef) {
        const unPreparedStatuses = yield call(api.kanban.getTypeStatuses, typeRef);
        const statuses = KanbanConverter.prepareStatuses(unPreparedStatuses);
        yield put(setOriginKanbanSettings({ originKanbanSettings: { statuses }, stateId }));
      }
    }

    return boardConfig;
  } catch (e) {
    console.error('[kanban/sagaGetBoardConfig saga] error', e);
  }
}

export function* sagaFormProps({ api }, { payload: { stateId, formId } }) {
  try {
    if (!formId) {
      throw new Error('No form ID ' + formId);
    }

    const form = yield call(EcosFormUtils.getFormById, formId, { formDefinition: 'definition?json', formI18n: 'i18n?json' });

    if (!form.formDefinition) {
      throw new Error('Form is not found for ID ' + formId);
    }

    const formFields = EcosFormUtils.getFormInputs(form.formDefinition);
    const formProps = { ...form, formFields };

    yield put(setFormProps({ stateId, formProps }));

    return formProps;
  } catch (e) {
    yield put(setFormProps({ stateId, formProps: {} }));
    NotificationManager.error(t('kanban.error.form-not-found'), t('error'));
    console.error('[kanban/sagaFormProps saga] error', e);
  }
}

export function* sagaGetBoardData({ api }, { payload }) {
  try {
    const { stateId } = payload;
    const boardConfig = yield sagaGetBoardConfig({ api }, { payload });
    const formProps = yield sagaFormProps({ api }, { payload: { formId: boardConfig.cardFormRef, stateId } });
    let { journalConfig, journalSetting } = yield select(selectJournalData, stateId);

    if (!!boardConfig.journalRef && (isEmpty(journalConfig) || isEqual(journalConfig, emptyJournalConfig))) {
      const w = wrapArgs(stateId);

      journalConfig = yield getJournalConfig({ api, w, force: true }, boardConfig.journalRef);
      journalSetting = yield getJournalSettingFully(api, { journalConfig, stateId }, w);
    }

    yield updateBoardConfigColors({ boardConfig, journalConfig, stateId });

    const pagination = DEFAULT_PAGINATION;

    yield put(setPagination({ stateId, pagination }));

    // Resolve the "only linked records" filter once per board load and keep it in the store: every
    // later request (next page, search, filter/preset, reload, swimlanes) reads it from there.
    const { relatedFilter, journalId: relatedFilterJournalId } = yield call(resolveRelatedFilter, { api }, { payload });
    yield put(setRelatedFilter({ stateId, relatedFilter, relatedFilterJournalId }));

    // Grouping survives a board/preset switch, so the board data must be (re)loaded through the
    // swimlane path here too — same branch as sagaApplyFilter/sagaApplyPreset/sagaReloadBoardData.
    // Otherwise only the flat dataCards were refreshed while the rendered swimlanes kept the numbers
    // of the PREVIOUS board (the reducer clears them, so without this branch the rows stay empty).
    const swimlaneGrouping = yield select(selectSwimlaneGrouping, stateId);

    if (swimlaneGrouping && swimlaneGrouping.attribute) {
      yield sagaLoadSwimlaneValues({ api }, { payload: { stateId } });
    } else {
      yield sagaGetData(
        { api },
        { payload: { stateId, boardConfig, journalSetting, journalConfig, formProps, pagination, relatedFilter } }
      );
    }

    const { boardId, templateId, isDefaultBoardAndTemplate } = payload;

    if (isDefaultBoardAndTemplate && (!isNil(boardId) || !isNil(templateId))) {
      yield call(sagaSetDefaultBoardAndTemplate, { api }, { payload: { boardId, templateId, stateId } });
    }
    yield put(setLoading({ stateId, isLoading: false }));
  } catch (e) {
    console.error('[kanban/sagaGetBoardData saga] error', e);
  }
}

/**
 * A failed load must still end the loading: only setDataCards lowers `isFirstLoading`, so without it the
 * columns stay on skeletons forever. The cards already on screen are kept, and every column that was not
 * fully loaded gets the error marker — it shows the error text and is requested again by the next fetch.
 *
 * The load sagas run under takeEvery, so a slow request outlives a board switch, a filter or a grouping
 * change. Each of them replaces `dataCards` in the reducer, so another reference (or another board) means
 * that the failed request is outdated and must not touch the newer data.
 */
function* handleGetDataError({ stateId, boardConfig, journalSetting }, requestDataCards) {
  const { dataCards: prevDataCards, boardConfig: currentBoardConfig } = yield select(selectKanban, stateId);
  const isOtherBoard = !!currentBoardConfig && get(currentBoardConfig, 'id') !== get(boardConfig, 'id');

  if (prevDataCards !== requestDataCards || isOtherBoard) {
    return;
  }

  const boardColumns = get(journalSetting, 'kanban.columns') || get(boardConfig, 'columns') || [];
  const message = t('kanban.error.get-data');

  const dataCards = boardColumns.map((column, i) => {
    const records = get(prevDataCards, [i, 'records']) || [];
    const prevTotalCount = get(prevDataCards, [i, 'totalCount']);
    const isFullyLoaded = records.length === prevTotalCount && !get(prevDataCards, [i, 'error']);

    return {
      records,
      totalCount: prevTotalCount || 0,
      status: get(prevDataCards, [i, 'status']) || get(column, 'id', ''),
      error: isFullyLoaded ? undefined : message
    };
  });

  yield put(setDataCards({ stateId, dataCards }));
  yield put(setTotalCount({ stateId, totalCount: dataCards.reduce((count, col) => count + col.totalCount, 0) }));
  yield put(setLoading({ stateId, isLoading: false }));

  NotificationManager.error(message, t('error'));
}

export function* sagaGetData({ api }, { payload }) {
  let isDataSet = false;
  let requestDataCards;

  try {
    const {
      boardConfig = {},
      journalConfig = {},
      journalSetting = {},
      formProps = {},
      pagination: _pagination = {},
      stateId,
      isHandlePagination
    } = payload;

    let pagination = _pagination;
    if (isHandlePagination && get(pagination, 'page') >= 0 && get(pagination, 'maxItems') >= 0) {
      pagination.skipCount = pagination.page * pagination.maxItems;
      pagination.page += 1;
    }

    // First of all: the error handler compares this reference to tell a current request from an outdated one.
    const { dataCards: prevDataCards, kanbanSettings, relatedFilter: storedRelatedFilter } = yield select(selectKanban, stateId);
    requestDataCards = prevDataCards;

    let params = yield getGridParams({ journalConfig, journalSetting, pagination });

    // Fresh board load hands the resolved filter over in the payload; every repeated load (next page,
    // search, filter/preset, reload) has no payload and reads the one kept in the store.
    const relatedFilter = (payload.relatedFilter === undefined ? storedRelatedFilter : payload.relatedFilter) || null;

    const urlProps = getSearchParams();
    const searchText = urlProps[JournalUrlParams.SEARCH];

    delete params.columns;
    delete params.groupBy;
    delete params.groupActions;
    delete params.attributes;

    const { attrMap, inputByKey } = buildCardAttrMap(formProps, boardConfig);
    params.attributes = attrMap;

    const predicates = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate(params.predicates));

    const searchPredicate = isExistValue(searchText)
      ? ParserPredicate.getSearchPredicates({
          text: searchText,
          columns: ParserPredicate.getAvailableSearchColumns(journalSetting.columns)
        })
      : [];

    if (get(journalSetting, 'kanban.columns') && get(boardConfig, 'columns', []).some(col => col.additionalFilter)) {
      journalSetting.kanban.columns = journalSetting.kanban.columns.map(col => {
        if (col && col.id) {
          const foundConfigColumn = (boardConfig.columns || []).find(c => c.id && c.id === col.id);
          if (foundConfigColumn) {
            col.additionalFilter = foundConfigColumn.additionalFilter;
          }
        }

        return col;
      });
    }

    const boardColumns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];

    // board-cards applies per-column `_status` itself; each column's own `additionalFilter` (e.g. the
    // hideOldItems cutoff) is sent per-column below — only AND the shared filter here.
    const filter = buildBoardCardsFilter([predicates, searchPredicate, relatedFilter]);
    const maxItems = get(params, 'pagination.maxItems', DEFAULT_PAGINATION.maxItems);

    // Request only columns that aren't already fully loaded. Fully-loaded columns are omitted
    // and keep their previous dataCards entry. Per-column skip = that column's loaded record count.
    // A column whose previous entry carries an error marker is always requested again — a failed
    // load leaves records.length === totalCount (0 === 0) and would otherwise be skipped forever.
    const requestedColumns = [];
    const requestedIndexes = new Set();
    boardColumns.forEach((column, i) => {
      const isFullyLoaded = get(prevDataCards, [i, 'records', 'length'], 0) === get(prevDataCards, [i, 'totalCount']);
      if (isFullyLoaded && !get(prevDataCards, [i, 'error'])) {
        return;
      }
      const colLoadedCount = get(prevDataCards, [i, 'records', 'length'], 0);
      requestedIndexes.add(i);
      requestedColumns.push({
        id: column.id,
        skipCount: colLoadedCount,
        maxItems,
        additionalFilter: KanbanConverter.getAdditionalFilter(column)
      });
    });

    const boardCards =
      requestedColumns.length > 0
        ? yield call(api.kanban.getBoardCards, {
            boardRef: boardConfig.id,
            columns: requestedColumns,
            filter,
            maxItemsPerColumn: maxItems,
            grouping: '',
            attributes: attrMap
          })
        : [];

    const boardCardsByColumn = new Map((boardCards || []).map(entry => [entry.columnId, entry]));

    // Build a result array aligned to boardColumns: fetched columns map by columnId,
    // omitted (fully-loaded) columns reuse their previous dataCards entry.
    const result = boardColumns.map(column => {
      const status = column.id || '';
      const entry = boardCardsByColumn.get(column.id);
      // Omitted (fully-loaded) columns return {} so the downstream forEach reuses prevDataCards[i]
      // (records already post-processed) instead of re-processing.
      if (!entry) {
        return {};
      }
      return { records: entry.records, totalCount: entry.totalCount, status, error: entry.error };
    });

    if (result && isHandlePagination) {
      yield put(setPagination({ stateId, pagination }));
    }

    const dataCards = [];
    const newRecordRefs = [];

    result.forEach((data = {}, i) => {
      const prevRecords = get(prevDataCards, [i, 'records'], []);
      const prevTotalCount = get(prevDataCards, [i, 'totalCount'], 0);
      const prevStatus = get(prevDataCards, [i, 'status'], '');

      if (!data.records || data.error) {
        data.error && console.error('[kanban/sagaGetData saga] error column', data.error);
        // Only a column that was actually requested this round and came back errored/missing gets
        // a truthy error marker (so later fetches retry it); a column that lands here because it
        // was omitted as fully loaded must stay clean, or it would be re-requested forever.
        const requestedButFailed = requestedIndexes.has(i);
        dataCards.push({
          totalCount: prevTotalCount,
          records: prevRecords,
          error: requestedButFailed ? get(data, 'error.message') || 'not loaded' : undefined,
          // A first-load failure has no previous entry — keep the real column id, not ''.
          status: prevStatus || get(boardColumns, [i, 'id'], '')
        });
      } else {
        const preparedRecords = data.records.map(recordData => {
          let newData = EcosFormUtils.postProcessingAttrsData({ recordData, inputByKey });

          if (boardConfig.cardTitleTemplate) {
            newData.cardTitle = EcosFormUtils.renderByTemplate(boardConfig.cardTitleTemplate, newData);
          }

          return newData;
        });

        newRecordRefs.push(preparedRecords.map(rec => rec.cardId));

        // only unique records
        const allRecords = [...new Map([...prevRecords, ...preparedRecords].map(record => [record.id, record])).values()];

        // End-of-data detection: only cap when the fetch made literally no progress
        // (server returned nothing new after dedup). A short page (returnedCount < maxItems)
        // alone doesn't mean end — could just be the last partial page with more records
        // still legitimate. Capping on short page caused real records to disappear from
        // the badge after scroll (41 → 37).
        const reachedEnd = data.records.length === 0 && allRecords.length === prevRecords.length;
        const serverTotalCount = typeof data.totalCount === 'number' ? data.totalCount : prevTotalCount;
        const nextTotalCount = reachedEnd ? allRecords.length : Math.max(serverTotalCount || 0, allRecords.length);

        if (nextTotalCount >= allRecords.length) {
          dataCards.push({ totalCount: nextTotalCount, records: [...allRecords], status: data.status });
        } else {
          dataCards.push({ totalCount: nextTotalCount, records: [...preparedRecords], status: data.status });
        }
      }
    });

    const kanbanColumnsIds = get(boardConfig, 'columns', []).length > 0 ? boardConfig.columns.map(col => col.id) : null;
    const totalCount = dataCards
      .filter(column => (kanbanColumnsIds ? kanbanColumnsIds.includes(column.status) : true))
      .reduce((count, col) => count + get(col, 'totalCount', 0), 0);

    yield put(setDataCards({ stateId, dataCards }));
    isDataSet = true;
    yield put(setTotalCount({ stateId, totalCount }));
    if (isEmpty(kanbanSettings)) {
      const hasWritePermission = yield call([AuthorityService, AuthorityService.hasConfigWritePermission], boardConfig.id);
      yield put(setKanbanSettings({ stateId, kanbanSettings: journalSetting.kanban || {}, hasWritePermission }));
    }
    yield sagaGetActions({ api }, { payload: { boardConfig, newRecordRefs, stateId } });
  } catch (e) {
    console.error('[kanban/sagaGetData saga] error', e);

    // A failure after the cards are in the store (permissions, actions) leaves the board usable.
    if (!isDataSet) {
      yield call(handleGetDataError, payload, requestDataCards);
    }
  }
}

export function* sagaGetActions({ api }, { payload }) {
  try {
    const { boardConfig = {}, newRecordRefs = [], stateId } = payload;
    const columns = boardConfig.columns || [];

    // Skip columns whose records didn't change (undefined entry) — keep previously resolved actions.
    // Reduces redundant queries to uiserv/record-actions after partial reloads (e.g. card move).
    const fetched = yield all(
      columns.map((column, i) =>
        newRecordRefs[i] === undefined ? null : call([JournalsService, JournalsService.getRecordActions], boardConfig, newRecordRefs[i])
      )
    );

    // Merge into the state as it is AFTER the requests, not into a snapshot taken before them:
    // moves in different swimlane rows and «Ещё» in a cell resolve their columns concurrently, and
    // writing back a stale snapshot erased the other callers' results (COREDEV-426).
    const { resolvedActions: prevResolvedActions = [] } = yield select(selectKanban, stateId);

    const resolvedActions = columns.map((column, i) => {
      const status = column.id || '';
      const prev = get(prevResolvedActions, [i], {});

      if (!fetched[i]) {
        return { ...prev, status };
      }

      return { ...prev, ...fetched[i].forRecord, status };
    });

    yield put(setResolvedActions({ stateId, resolvedActions }));
  } catch (e) {
    console.error('[kanban/sagaGetActions saga] error', e);
  }
}

export function* sagaSelectFromUrl({ api }, { payload }) {
  try {
    const urlData = queryString.parseUrl(getUrlWithoutOrigin());
    const { boardId, stateId, templateId, type = KANBAN_SELECTOR_MODE.BOARD, settings } = payload;

    const path = type === KANBAN_SELECTOR_MODE.TEMPLATES ? KanbanUrlParams.TEMPLATE_ID : KanbanUrlParams.BOARD_ID;
    const toggleId = type === KANBAN_SELECTOR_MODE.TEMPLATES ? templateId : boardId;
    if (toggleId !== undefined && get(urlData, ['query', path]) !== toggleId) {
      set(urlData, ['query', path], toggleId);
    }

    yield put(setLoading({ stateId, isLoading: true }));

    if (type === KANBAN_SELECTOR_MODE.TEMPLATES && settings) {
      yield sagaApplyFilter({ api }, { payload });
    }

    yield call([PageService, PageService.changeUrlLink], decodeLink(queryString.stringifyUrl(urlData)), { updateUrl: true });
  } catch (e) {
    console.error('[kanban/sagaSelectBoard saga] error', e);
  }
}

export function* sagaGetNextPage({ api }, { payload }) {
  try {
    const { stateId, isSkipPagination } = payload;

    const { canceled } = yield race({
      task: call(function* () {
        const { formProps, boardConfig, isLoading, isRefreshing, totalCount } = yield select(selectKanban, stateId);

        // Also gated on isRefreshing: a silent refresh re-fetches every loaded record from the top,
        // so a concurrent next-page fetch would race it over the same window.
        if (!isLoading && !isRefreshing) {
          yield put(setLoading({ stateId, isLoading: true }));

          const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);
          const pagination = yield select(selectPagination, stateId);

          const nextSkipCount = pagination.page * pagination.maxItems;

          if (!isSkipPagination) {
            pagination.skipCount = nextSkipCount;
            pagination.page += 1;

            yield put(setPagination({ stateId, pagination }));
          }

          if (totalCount > nextSkipCount) {
            yield sagaGetData(
              { api },
              {
                payload: {
                  stateId,
                  boardConfig,
                  journalSetting,
                  journalConfig,
                  formProps,
                  pagination,
                  isHandlePagination: isSkipPagination
                }
              }
            );
          }
        }

        yield put(setLoading({ stateId, isLoading: false }));
      }),
      canceled: take(cancelGetNextBoardPage().type)
    });

    if (canceled) {
      yield put(setLoading({ stateId, isLoading: false }));
    }
  } catch (e) {
    console.error('[kanban/sagaGetNextPage saga] error', e);
  }
}

export function* sagaRunAction({ api }, { payload }) {
  try {
    const { recordRef, action, stateId } = payload;

    const result = yield call([RecordActions, RecordActions.execForRecord], recordRef, action);

    if (!result) {
      return;
    }

    if (action && (action.type === 'view' || action.type === 'edit')) {
      yield put(refreshCardData({ stateId, recordRef, actionType: action.type }));
    } else {
      yield put(reloadBoardData({ stateId }));
    }
  } catch (e) {
    console.error('[kanban/sagaRunAction saga] error', e);
  }
}

function* reloadColumns({ api, stateId, boardConfig, columnIds }) {
  const { formProps, relatedFilter } = yield select(selectKanban, stateId);
  const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);
  const { dataCards: currentDataCards } = yield select(selectKanban, stateId);

  const params = getGridParams({ journalConfig, journalSetting, pagination: DEFAULT_PAGINATION });
  const { attrMap, inputByKey } = buildCardAttrMap(formProps, boardConfig);

  delete params.columns;
  delete params.groupBy;
  delete params.groupActions;
  delete params.attributes;
  params.attributes = attrMap;

  const predicates = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate(params.predicates));

  const urlProps = getSearchParams();
  const searchText = urlProps[JournalUrlParams.SEARCH];
  const searchPredicate = isExistValue(searchText)
    ? ParserPredicate.getSearchPredicates({
        text: searchText,
        columns: ParserPredicate.getAvailableSearchColumns(journalSetting.columns)
      })
    : [];

  const columns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];

  const updatedDataCards = currentDataCards.map(col => ({ ...col }));

  // board-cards applies per-column `_status` itself; each column's own `additionalFilter` is sent
  // per-column below — only AND the shared filter here.
  const filter = buildBoardCardsFilter([predicates, searchPredicate, relatedFilter]);

  // Build one columns[] request: each column from index 0, capped maxItems = reloadMaxItems(id).
  const reloadColumnsArg = [];
  let maxItemsPerColumn = DEFAULT_PAGINATION.maxItems;
  columnIds.forEach(columnId => {
    const colIndex = currentDataCards.findIndex(c => c.status === columnId);
    if (colIndex === -1) return;
    const loadedCount = (currentDataCards[colIndex].records || []).length;
    const reloadMaxItems = Math.max(loadedCount, DEFAULT_PAGINATION.maxItems);
    maxItemsPerColumn = Math.max(maxItemsPerColumn, reloadMaxItems);
    const column = columns.find(c => c.id === columnId);
    reloadColumnsArg.push({
      id: columnId,
      skipCount: 0,
      maxItems: reloadMaxItems,
      additionalFilter: KanbanConverter.getAdditionalFilter(column)
    });
  });

  if (reloadColumnsArg.length > 0) {
    const boardCards = yield call(api.kanban.getBoardCards, {
      boardRef: boardConfig.id,
      columns: reloadColumnsArg,
      filter,
      maxItemsPerColumn,
      grouping: '',
      attributes: attrMap
    });

    (boardCards || []).forEach(entry => {
      const colIndex = currentDataCards.findIndex(c => c.status === entry.columnId);
      if (colIndex === -1) return;

      const records = processCardRecords(entry.records, inputByKey, boardConfig);
      const serverTotalCount = typeof entry.totalCount === 'number' ? entry.totalCount : 0;
      const totalCount = Math.max(serverTotalCount, records.length);
      updatedDataCards[colIndex] = { ...updatedDataCards[colIndex], records, totalCount, error: undefined };
    });
  }

  const kanbanColumnsIds = columns.length > 0 ? columns.map(col => col.id) : null;
  const totalCount = updatedDataCards
    .filter(column => (kanbanColumnsIds ? kanbanColumnsIds.includes(column.status) : true))
    .reduce((count, col) => count + get(col, 'totalCount', 0), 0);

  yield put(setDataCards({ stateId, dataCards: updatedDataCards }));
  yield put(setTotalCount({ stateId, totalCount }));

  // Only refresh actions for the columns we actually reloaded — sagaGetActions keeps prev for the rest.
  const affected = new Set(columnIds);
  const newRecordRefs = updatedDataCards.map(card =>
    affected.has(card.status) ? (card.records || []).map(record => record.id) : undefined
  );
  yield sagaGetActions({ api }, { payload: { boardConfig, newRecordRefs, stateId } });
}

export function* reloadSwimlaneCells({ api, stateId, boardConfig, swimlaneGrouping, cells }) {
  const { formProps, swimlanes = [] } = yield select(selectKanban, stateId);
  const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);
  const columns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];

  // Group affected cells by swimlane row → ONE getBoardCards call per row.
  const cellsBySwimlane = new Map();
  cells.forEach(({ swimlaneId, statusId }) => {
    if (!columns.find(c => c.id === statusId)) return;
    if (!cellsBySwimlane.has(swimlaneId)) cellsBySwimlane.set(swimlaneId, []);
    cellsBySwimlane.get(swimlaneId).push(statusId);
  });

  const rowEntries = [...cellsBySwimlane.entries()];

  // Same bound as the initial row load: the silent refresh passes every row of the board here,
  // and an unchunked all() would fire one request per row all at once on a high-cardinality grouping.
  for (let chunkStart = 0; chunkStart < rowEntries.length; chunkStart += SWIMLANE_ROWS_CHUNK) {
    yield all(
      rowEntries.slice(chunkStart, chunkStart + SWIMLANE_ROWS_CHUNK).map(function* ([swimlaneId, statusIds]) {
        try {
          const { queryParams, inputByKey } = yield call(buildSwimlaneCellQueryParams, {
            api,
            stateId,
            boardConfig,
            formProps,
            swimlaneGrouping,
            swimlaneId,
            journalConfig,
            journalSetting
          });

          // board-cards applies per-column `_status` itself; each column's own `additionalFilter` is sent
          // per-column below.
          const filter = buildBoardCardsFilter([
            queryParams.predicates,
            queryParams.swimlaneAttrPredicate,
            queryParams.searchPredicate,
            queryParams.relatedFilter
          ]);

          // Reload each cell's WHOLE expanded window — the single default page here collapsed a cell
          // the user had expanded with "show more" (the same rule as sagaLoadSwimlaneCells).
          const swimlane = swimlanes.find(sl => sl.id === swimlaneId);
          const columnsArg = statusIds.map(statusId => ({
            id: statusId,
            skipCount: 0,
            maxItems: swimlaneCellWindow(get(swimlane, ['cells', statusId])),
            additionalFilter: KanbanConverter.getAdditionalFilter(columns.find(c => c.id === statusId))
          }));
          const maxItemsPerColumn = columnsArg.reduce((max, col) => Math.max(max, col.maxItems), DEFAULT_PAGINATION.maxItems);
          const windowByStatus = new Map(columnsArg.map(col => [col.id, col.maxItems]));

          const boardCards = yield call(api.kanban.getBoardCards, {
            boardRef: boardConfig.id,
            columns: columnsArg,
            filter,
            maxItemsPerColumn,
            grouping: swimlaneGrouping.attribute,
            attributes: queryParams.attrMap
          });

          const byColumn = new Map((boardCards || []).map(entry => [entry.columnId, entry]));

          yield all(
            statusIds.map(function* (statusId) {
              const entry = byColumn.get(statusId);
              const records = processCardRecords(get(entry, 'records', []), inputByKey, boardConfig);
              yield put(
                setSwimlaneCellData({
                  stateId,
                  swimlaneId,
                  statusId,
                  records,
                  totalCount: cellTotalCount(entry, records),
                  pagination: { skipCount: 0, maxItems: windowByStatus.get(statusId) }
                })
              );
            })
          );
        } catch (e) {
          // Keep what the row already showed, but never leave its cells on isLoading: a row created
          // by the refresh merge starts on skeleton cells, and a stuck flag now also means the row
          // rejects every drop and hides «Ещё» for good (COREDEV-426).
          yield all(
            statusIds.map(function* (statusId) {
              const prevCell =
                get(
                  swimlanes.find(sl => sl.id === swimlaneId),
                  ['cells', statusId]
                ) || {};

              yield put(
                setSwimlaneCellData({
                  stateId,
                  swimlaneId,
                  statusId,
                  records: prevCell.records || [],
                  totalCount: typeof prevCell.totalCount === 'number' ? prevCell.totalCount : 0,
                  pagination: prevCell.pagination,
                  error: e.message
                })
              );
            })
          );
          console.error('[kanban/reloadSwimlaneCells] row error', e);
        }
      })
    );
  }
}

export function* sagaMoveCard({ api }, { payload }) {
  let rollbackCards = [];
  try {
    const { stateId, cardIndex, toIndex, fromColumnRef, toColumnRef } = payload;
    const { dataCards: prevDataCards = [], boardConfig = {}, pagination = {} } = yield select(selectKanban, stateId);

    if (!boardConfig || isEmpty(boardConfig.columns)) {
      throw new Error('No columns in config?!');
    }

    const dataCards = cloneDeep(prevDataCards);
    rollbackCards = cloneDeep(prevDataCards);

    const fromColumnIndex = dataCards.findIndex(col => col.status === fromColumnRef);
    const toColumnIndex = dataCards.findIndex(col => col.status === toColumnRef);

    if (fromColumnIndex === -1 || toColumnIndex === -1) {
      throw new Error('Column not found in dataCards');
    }

    yield put(setLoadingColumns({ stateId, isLoadingColumns: [fromColumnRef, toColumnRef] }));

    const [card] = dataCards[fromColumnIndex].records.splice(cardIndex, 1);
    if (!card) {
      throw new Error('Card not found in source column');
    }
    const recordRef = card.id || card.cardId;

    if (!Array.isArray(get(dataCards, [toColumnIndex, 'records']))) {
      set(dataCards, [toColumnIndex, 'records'], []);
    }

    // afterCard from the target list as it will look after the move (moved card excluded).
    const afterCard = getAfterCardRef(dataCards[toColumnIndex].records, toIndex, recordRef);

    // Optimistic insert at the dropped slot (clamped). totalCount left alone (eventual consistency).
    const insertAt = Math.max(0, Math.min(typeof toIndex === 'number' ? toIndex : 0, dataCards[toColumnIndex].records.length));
    dataCards[toColumnIndex].records.splice(insertAt, 0, card);
    yield put(setDataCards({ stateId, dataCards }));

    yield call(api.kanban.moveCard, {
      boardRef: boardConfig.id,
      card: recordRef,
      column: toColumnRef,
      afterCard,
      grouping: '',
      // The move API only needs the cards above the drop slot and one below it; but always send at
      // least the first page (the board's ACTUAL page size, which can exceed the default) so the whole
      // "new" (unranked) block gets materialized — unranked cards left out of this list sink below the
      // ranked block on the server.
      cards: dataCards[toColumnIndex].records
        .slice(0, Math.max(insertAt + 2, get(pagination, 'maxItems') || DEFAULT_PAGINATION.maxItems))
        .map(r => r.id || r.cardId)
    });

    // Reload affected columns from server to settle ordering + counts.
    // Dedupe: a within-column reorder has fromColumnRef === toColumnRef (avoid requesting the column twice).
    yield call(reloadColumns, { api, stateId, boardConfig, columnIds: [...new Set([fromColumnRef, toColumnRef])] });
  } catch (e) {
    yield put(setDataCards({ stateId: payload.stateId, dataCards: rollbackCards }));
    NotificationManager.error(e.message || t('kanban.error.card-not-moved'), t('error'));
    console.error('[kanban/sagaMoveCard saga] error', e);
  } finally {
    yield put(setLoadingColumns({ stateId: payload.stateId, isLoadingColumns: [] }));
  }
}

export function* sagaApplyFilter({ api }, { payload }) {
  try {
    const {
      settings: { predicate, kanban },
      stateId
    } = payload;
    const { journalConfig, journalSetting: _journalSetting, originGridSettings } = yield select(selectJournalData, stateId);
    const { formProps, boardConfig, swimlaneGrouping } = yield select(selectKanban, stateId);
    const pagination = DEFAULT_PAGINATION;
    const w = wrapArgs(stateId);
    const journalSetting = cloneDeep(_journalSetting);
    journalSetting.predicate = predicate;
    journalSetting.kanban = kanban;

    yield put(setPredicate(w(predicate)));
    yield put(setJournalSetting(w({ predicate, kanban })));
    yield put(setKanbanSettings({ stateId, kanbanSettings: kanban || {} }));
    yield put(setPagination({ stateId, pagination }));

    yield updateBoardConfigColors({ boardConfig, journalConfig, stateId });

    if (swimlaneGrouping) {
      yield sagaLoadSwimlaneValues({ api }, { payload: { stateId } });
    } else {
      yield sagaGetData({ api }, { payload: { stateId, boardConfig, journalSetting, journalConfig, formProps, pagination } });
    }

    const settings = {
      columns: get(originGridSettings, 'columnsSetup.columns'),
      sortBy: get(originGridSettings, 'columnsSetup.sortBy'),
      grouping: get(originGridSettings, 'grouping'),
      predicate
    };

    yield put(applyJournalSetting(w({ settings })));
    yield put(setLoading({ stateId, isLoading: false }));
  } catch (e) {
    console.error('[kanban/sagaApplyFilter saga] error', e);
  }
}

export function* sagaApplyPreset({ api }, { payload }) {
  try {
    const {
      settings: { predicate, kanban },
      stateId
    } = payload;
    const { journalConfig, journalSetting: _journalSetting } = yield select(selectJournalData, stateId);
    const { formProps, boardConfig, swimlaneGrouping } = yield select(selectKanban, stateId);
    const viewMode = yield select(selectViewMode, stateId);
    const pagination = DEFAULT_PAGINATION;
    const w = wrapArgs(stateId);

    const journalSetting = cloneDeep(_journalSetting);
    journalSetting.kanban = kanban;

    if (isKanban(viewMode)) {
      journalSetting.predicate = predicate;

      yield put(setPredicate(w(predicate)));
      yield put(setJournalSetting(w({ predicate, kanban })));
    }

    yield put(setKanbanSettings({ stateId, kanbanSettings: kanban || {} }));
    yield put(setPagination({ stateId, pagination }));

    yield updateBoardConfigColors({ boardConfig, journalConfig, stateId });

    if (swimlaneGrouping) {
      yield sagaLoadSwimlaneValues({ api }, { payload: { stateId } });
    } else {
      yield sagaGetData({ api }, { payload: { stateId, boardConfig, journalSetting, journalConfig, formProps, pagination } });
    }

    yield put(setLoading({ stateId, isLoading: false }));
  } catch (e) {
    console.error('[kanban/sagaApplyPreset saga] error', e);
  }
}

export function* sagaSetDefaultBoardAndTemplate({ api }, { payload }) {
  try {
    const { stateId, boardId, templateId } = payload;
    yield call(sagaSelectFromUrl, { api }, { payload: { stateId, boardId } });

    const kanbanProps = yield select(selectKanbanPageProps, stateId);
    const { templateList } = kanbanProps;
    const template = templateList.find(template => template.id === templateId);

    if (template) {
      yield call(
        sagaSelectFromUrl,
        { api },
        {
          payload: {
            templateId,
            settings: template.settings,
            stateId,
            type: KANBAN_SELECTOR_MODE.TEMPLATES
          }
        }
      );
    }
  } catch (e) {
    console.error('[kanban/sagaSetDefaultBoardAndTemplate saga error', e);
  }
}

export function* sagaResetFilter({ api }, { payload }) {
  try {
    const { stateId } = payload;
    const settings = yield select(selectSettingsData, stateId);
    const predicate = get(settings, 'originGridSettings.predicate', {});

    yield sagaApplyFilter({ api }, { payload: { stateId, settings: { predicate } } });
    yield put(setIsFiltered({ stateId, isFiltered: false }));
  } catch (e) {
    console.error('[kanban/sagaResetFilter saga error', e);
  }
}

export function* sagaRunSearchCard({ api }, { payload }) {
  try {
    const urlData = queryString.parseUrl(getUrlWithoutOrigin());
    const { text, stateId } = payload;
    const searchText = text || undefined;

    yield put(runSearch({ stateId, text: searchText }));

    if (get(urlData, ['query', JournalUrlParams.SEARCH]) !== searchText) {
      set(urlData, ['query', JournalUrlParams.SEARCH], searchText);
    }

    if (!isEqual(getSearchParams(), urlData.query)) {
      yield call([PageService, PageService.changeUrlLink], decodeLink(queryString.stringifyUrl(urlData)), { updateUrl: true });
    }
  } catch (e) {
    console.error('[kanban/sagaRunSearchCard saga error', e);
  }
}

export function* sagaSetSwimlaneGrouping({ api }, { payload }) {
  try {
    const { stateId, swimlaneGrouping } = payload;

    if (!swimlaneGrouping || !swimlaneGrouping.attribute) {
      yield put(setSwimlaneGrouping({ stateId, swimlaneGrouping: null }));
      yield sagaReloadBoardData({ api }, { payload: { stateId } });
      return;
    }

    yield put(setSwimlaneGrouping({ stateId, swimlaneGrouping }));
    yield sagaLoadSwimlaneValues({ api }, { payload: { stateId } });
  } catch (e) {
    console.error('[kanban/sagaSetSwimlaneGrouping saga] error', e);
  }
}

/**
 * The shared "what rows does this board have" query: current predicates + search text →
 * `getDistinctValues` → sorted swimlane values, the color map from the journal column's colored
 * formatter and the effective kanban columns. Used by the first swimlane load and by the in-place
 * refresh (which merges the result with the rows already on screen).
 */
function* querySwimlaneValues({ api, stateId }) {
  const { boardConfig, swimlaneGrouping, relatedFilter } = yield select(selectKanban, stateId);
  const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);

  const params = yield getGridParams({ journalConfig, journalSetting, pagination: DEFAULT_PAGINATION });
  const predicates = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate(params.predicates));
  const sourceId = journalConfig.sourceId;

  const urlProps = getSearchParams();
  const searchText = urlProps[JournalUrlParams.SEARCH];
  const searchPredicate = isExistValue(searchText)
    ? ParserPredicate.getSearchPredicates({
        text: searchText,
        columns: ParserPredicate.getAvailableSearchColumns(journalSetting.columns)
      })
    : [];

  const allPredicates = [...predicates];
  if (journalConfig.predicate) {
    allPredicates.push(journalConfig.predicate);
  }
  if (searchPredicate && searchPredicate.length) {
    allPredicates.push(...(Array.isArray(searchPredicate) ? searchPredicate : [searchPredicate]));
  }
  // The swimlane list must be built from the same record set as the cards — otherwise a board
  // filtered by a linked record still shows rows for values that only exist outside the filter.
  if (relatedFilter) {
    allPredicates.push(relatedFilter);
  }

  const distinctValues = yield call(api.kanban.getDistinctValues, {
    sourceId,
    attribute: swimlaneGrouping.attribute,
    predicates: allPredicates,
    workspaces: [getWorkspaceId()]
  });

  const sortedValues = KanbanConverter.prepareSwimlaneValues(distinctValues);

  // Extract color map from journal column formatter if available
  const swimlaneColumn = (journalConfig.columns || []).find(
    col => col.attribute === swimlaneGrouping.attribute || col.dataField === swimlaneGrouping.attribute
  );
  const formatterConfig = get(swimlaneColumn, 'newFormatter', {});
  const colorMap = formatterConfig.type === 'colored' ? get(formatterConfig, 'config.color', {}) : {};

  const columns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];

  return { sortedValues, colorMap, columns };
}

function buildSwimlaneRow(val, colorMap, columns) {
  return {
    id: val.id,
    label: val.label,
    color: colorMap[val.id] || colorMap[val.label] || null,
    isCollapsed: false,
    cells: columns.reduce((acc, col) => {
      acc[col.id] = {
        records: [],
        totalCount: 0,
        pagination: { ...DEFAULT_PAGINATION },
        isLoading: true
      };
      return acc;
    }, {})
  };
}

export function* sagaLoadSwimlaneValues({ api }, { payload }) {
  try {
    const { stateId } = payload;
    const { boardConfig, swimlaneGrouping } = yield select(selectKanban, stateId);

    if (!swimlaneGrouping || !swimlaneGrouping.attribute) {
      return;
    }

    const { sortedValues, colorMap, columns } = yield call(querySwimlaneValues, { api, stateId });
    const swimlanes = sortedValues.map(val => buildSwimlaneRow(val, colorMap, columns));

    yield put(setSwimlaneValues({ stateId, swimlanes }));

    // Each row costs one board-cards request. With the group list bounded by MAX_SWIMLANE_GROUPS
    // (up to 500), an unchunked all() would fire that many concurrent requests on a
    // high-cardinality grouping — load the rows in bounded batches instead.
    for (let i = 0; i < swimlanes.length; i += SWIMLANE_ROWS_CHUNK) {
      yield all(
        swimlanes
          .slice(i, i + SWIMLANE_ROWS_CHUNK)
          .map(sl => call(sagaLoadSwimlaneCells, { api }, { payload: { stateId, swimlaneId: sl.id } }))
      );
    }

    // Load actions for all swimlane records
    const updatedState = yield select(selectKanban, stateId);
    const newRecordRefs = collectRecordRefsFromSwimlanes(updatedState.swimlanes, columns);
    yield sagaGetActions({ api }, { payload: { boardConfig, newRecordRefs, stateId } });

    yield put(setLoading({ stateId, isLoading: false }));
  } catch (e) {
    yield put(setLoading({ stateId: payload.stateId, isLoading: false }));
    console.error('[kanban/sagaLoadSwimlaneValues saga] error', e);
  }
}

export function* sagaLoadSwimlaneCells({ api }, { payload }) {
  try {
    const { stateId, swimlaneId } = payload;
    const { boardConfig, formProps, swimlaneGrouping, swimlanes } = yield select(selectKanban, stateId);
    const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);

    if (!swimlaneGrouping) {
      return;
    }

    const columns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];
    const { queryParams, inputByKey } = yield call(buildSwimlaneCellQueryParams, {
      api,
      stateId,
      boardConfig,
      formProps,
      swimlaneGrouping,
      swimlaneId,
      journalConfig,
      journalSetting
    });

    const swimlane = swimlanes.find(sl => sl.id === swimlaneId);

    // board-cards applies per-column `_status` itself; each column's own `additionalFilter` is sent
    // per-column below — only AND the row + search filter here.
    const filter = buildBoardCardsFilter([
      queryParams.predicates,
      queryParams.swimlaneAttrPredicate,
      queryParams.searchPredicate,
      queryParams.relatedFilter
    ]);

    // ONE call for the whole row: all columns, each reloading the WHOLE window it currently shows.
    // Always from skipCount 0 — setSwimlaneCellData replaces the cell's records, so requesting the
    // "next" page here would throw away everything the user had already expanded with "show more"
    // (same rule as the flat reloadColumns).
    const columnsArg = columns.map(column => ({
      id: column.id,
      skipCount: 0,
      maxItems: swimlaneCellWindow(get(swimlane, ['cells', column.id])),
      additionalFilter: KanbanConverter.getAdditionalFilter(column)
    }));

    const maxItemsPerColumn = columnsArg.reduce((max, col) => Math.max(max, col.maxItems), DEFAULT_PAGINATION.maxItems);

    try {
      const boardCards = yield call(api.kanban.getBoardCards, {
        boardRef: boardConfig.id,
        columns: columnsArg,
        filter,
        maxItemsPerColumn,
        grouping: swimlaneGrouping.attribute,
        attributes: queryParams.attrMap
      });

      const byColumn = new Map((boardCards || []).map(entry => [entry.columnId, entry]));

      yield all(
        columns.map(function* (column, i) {
          const entry = byColumn.get(column.id);
          const records = processCardRecords(get(entry, 'records', []), inputByKey, boardConfig);
          const windowSize = get(columnsArg, [i, 'maxItems'], DEFAULT_PAGINATION.maxItems);
          yield put(
            setSwimlaneCellData({
              stateId,
              swimlaneId,
              statusId: column.id,
              records,
              totalCount: cellTotalCount(entry, records),
              pagination: { skipCount: 0, maxItems: windowSize }
            })
          );
        })
      );
    } catch (e) {
      // Keep whatever the row already showed: zeroing every cell of the row turned a single failed
      // request into "the whole row is empty" and silently shrank the column badges.
      yield all(
        columns.map(column => {
          const prevCell = get(swimlane, ['cells', column.id]) || {};

          return put(
            setSwimlaneCellData({
              stateId,
              swimlaneId,
              statusId: column.id,
              records: prevCell.records || [],
              totalCount: typeof prevCell.totalCount === 'number' ? prevCell.totalCount : 0,
              pagination: prevCell.pagination,
              error: e.message
            })
          );
        })
      );
      console.error('[kanban/sagaLoadSwimlaneCells saga] row error', e);
    }
  } catch (e) {
    console.error('[kanban/sagaLoadSwimlaneCells saga] error', e);
  }
}

export function* sagaLoadMoreSwimlaneCell({ api }, { payload }) {
  const { stateId, swimlaneId, statusId } = payload;
  let loadingStarted = false;

  try {
    const { boardConfig, formProps, swimlaneGrouping, swimlanes } = yield select(selectKanban, stateId);
    const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);

    if (!swimlaneGrouping) {
      return;
    }

    const swimlane = swimlanes.find(sl => sl.id === swimlaneId);
    const cell = get(swimlane, ['cells', statusId]);

    if (!cell || cell.isLoading || swimlane.isMoving) {
      return;
    }

    const loadedCount = (cell.records || []).length;
    if (typeof cell.totalCount === 'number' && cell.totalCount > 0 && loadedCount >= cell.totalCount) {
      return;
    }

    const columns = get(journalSetting, 'kanban.columns') || boardConfig.columns || [];
    const column = columns.find(c => c.id === statusId);

    if (!column) {
      return;
    }

    yield put(setSwimlaneCellLoading({ stateId, swimlaneId, statusId, isLoading: true }));
    loadingStarted = true;

    const { queryParams, inputByKey } = yield call(buildSwimlaneCellQueryParams, {
      api,
      stateId,
      boardConfig,
      formProps,
      swimlaneGrouping,
      swimlaneId,
      journalConfig,
      journalSetting
    });

    const prevPagination = cell.pagination || DEFAULT_PAGINATION;
    const newPagination = {
      skipCount: cell.records.length,
      maxItems: DEFAULT_PAGINATION.maxItems
    };

    // board-cards applies per-column `_status` itself; the column's own `additionalFilter` is sent below.
    const filter = buildBoardCardsFilter([
      queryParams.predicates,
      queryParams.swimlaneAttrPredicate,
      queryParams.searchPredicate,
      queryParams.relatedFilter
    ]);

    const boardCards = yield call(api.kanban.getBoardCards, {
      boardRef: boardConfig.id,
      columns: [
        {
          id: statusId,
          skipCount: newPagination.skipCount,
          maxItems: newPagination.maxItems,
          additionalFilter: KanbanConverter.getAdditionalFilter(column)
        }
      ],
      filter,
      maxItemsPerColumn: newPagination.maxItems,
      grouping: swimlaneGrouping.attribute,
      attributes: queryParams.attrMap
    });

    const entry = (boardCards || []).find(e => e.columnId === statusId) || null;
    if (!entry && (boardCards || []).length > 0) {
      // Server returned entries for other columns but not for statusId — leave cell unchanged.
      return;
    }
    const res = { records: get(entry, 'records', []), totalCount: get(entry, 'totalCount') };
    const newRecords = processCardRecords(res.records, inputByKey, boardConfig);

    // Dedup by id: overlapping pages must not inflate records.length.
    const mergedMap = new Map();
    (cell.records || []).forEach(r => r && mergedMap.set(r.id, r));
    newRecords.forEach(r => r && mergedMap.set(r.id, r));
    const allRecords = [...mergedMap.values()];

    // End-of-data detection: cap totalCount ONLY when the fetch made literally no progress — the
    // server returned nothing, or only records the cell already holds (skipCount = records.length
    // would never advance, leaving "show more" clickable forever). A short page is not the end — it
    // may just be the last partial page, and capping on it shrank the column badge right after
    // "show more" (the very bug COREDEV-82 fixed for the flat path in sagaGetData).
    const returnedCount = (res.records || []).length;
    const reachedEnd = returnedCount === 0 || allRecords.length === loadedCount;
    const serverTotalCount = typeof res.totalCount === 'number' ? res.totalCount : cell.totalCount;
    const nextTotalCount = reachedEnd ? allRecords.length : Math.max(serverTotalCount || 0, allRecords.length);

    yield put(
      setSwimlaneCellData({
        stateId,
        swimlaneId,
        statusId,
        records: allRecords,
        totalCount: nextTotalCount,
        // Remember the expanded window so a row reload restores all of it instead of the first page.
        pagination: { skipCount: 0, maxItems: Math.max(allRecords.length, prevPagination.maxItems || DEFAULT_PAGINATION.maxItems) }
      })
    );

    // Actions are resolved per column; the cards of the new page are not in this column's map yet
    // and would render without the "⋯" menu until a full reload (COREDEV-426).
    yield call(
      sagaGetActions,
      { api },
      { payload: { boardConfig, newRecordRefs: collectRecordRefsForCells(boardConfig, { [statusId]: newRecords }), stateId } }
    );
  } catch (e) {
    console.error('[kanban/sagaLoadMoreSwimlaneCell saga] error', e);
  } finally {
    if (loadingStarted) {
      yield put(setSwimlaneCellLoading({ stateId, swimlaneId, statusId, isLoading: false }));
    }
  }
}

export function* sagaMoveSwimlaneCard({ api }, { payload }) {
  let rollbackFromCell = null;
  let rollbackToCell = null;

  let movingStarted = false;

  try {
    const { stateId, cardIndex, toIndex, fromSwimlaneId, fromStatusId, toStatusId } = payload;
    const { swimlanes, boardConfig, swimlaneGrouping, pagination = {} } = yield select(selectKanban, stateId);

    const swimlane = swimlanes.find(sl => sl.id === fromSwimlaneId);
    // Moving reloads the whole row. It must not overlap another move or a pending page,
    // whose stale response could put the same draggable back in the source cell (COREDEV-426).
    if (!swimlane || isSwimlaneBusy(swimlane)) {
      return;
    }

    const fromCell = swimlane.cells[fromStatusId];
    const toCell = swimlane.cells[toStatusId];

    if (!fromCell || !fromCell.records[cardIndex]) {
      return;
    }

    movingStarted = true;
    yield put(setSwimlaneMoving({ stateId, swimlaneId: fromSwimlaneId, isMoving: true }));

    rollbackFromCell = { records: [...fromCell.records], totalCount: fromCell.totalCount };
    rollbackToCell = toCell ? { records: [...toCell.records], totalCount: toCell.totalCount } : { records: [], totalCount: 0 };

    const card = fromCell.records[cardIndex];
    const recordRef = card.id || card.cardId;
    const swimlaneId = fromSwimlaneId;
    const sameCell = fromStatusId === toStatusId;

    // afterCard against the destination cell as it will look after the move (moved card excluded by the helper).
    const baseToRecords = sameCell ? fromCell.records : toCell ? toCell.records : [];
    const afterCard = getAfterCardRef(baseToRecords, toIndex, recordRef);

    // Optimistic update.
    const newFromRecords = [...fromCell.records];
    newFromRecords.splice(cardIndex, 1);
    let toRecords;
    let insertAt;

    if (sameCell) {
      insertAt = Math.max(0, Math.min(typeof toIndex === 'number' ? toIndex : 0, newFromRecords.length));
      newFromRecords.splice(insertAt, 0, card);
      toRecords = newFromRecords;
    } else {
      const newToRecords = [...(toCell ? toCell.records : [])];
      insertAt = Math.max(0, Math.min(typeof toIndex === 'number' ? toIndex : 0, newToRecords.length));
      newToRecords.splice(insertAt, 0, card);
      toRecords = newToRecords;
    }

    // Records move optimistically, counters do NOT: sagaLoadSwimlaneCells below settles both cells
    // from the server a moment later, and an optimistic ±1 made every badge (and the board total)
    // flicker "43 → 44 → 43". Same eventual-consistency rule as the flat sagaMoveCard.
    yield put(
      setSwimlaneCellData({ stateId, swimlaneId, statusId: fromStatusId, records: newFromRecords, totalCount: fromCell.totalCount })
    );
    if (!sameCell) {
      yield put(
        setSwimlaneCellData({
          stateId,
          swimlaneId,
          statusId: toStatusId,
          records: toRecords,
          totalCount: toCell ? toCell.totalCount : 0
        })
      );
    }

    yield call(api.kanban.moveCard, {
      boardRef: boardConfig.id,
      card: recordRef,
      column: toStatusId,
      afterCard,
      grouping: get(swimlaneGrouping, 'attribute', ''),
      // Same trimming as sagaMoveCard: the prefix down to the drop slot +1, but at least the first page
      // (the board's actual page size) so the whole "new" (unranked) block gets materialized — off-list
      // unranked cards sink below the ranked block on the server.
      cards: toRecords
        .slice(0, Math.max(insertAt + 2, get(pagination, 'maxItems') || DEFAULT_PAGINATION.maxItems))
        .map(r => r.id || r.cardId)
    });

    // Reload swimlane cells from server to settle ordering. The row load re-fetches each cell's
    // whole expanded window (swimlaneCellWindow), so a "load more"-grown cell keeps its size.
    yield call(sagaLoadSwimlaneCells, { api }, { payload: { stateId, swimlaneId } });

    // Card actions are stored per column, so a card that lands in a column it has never been in has
    // no "⋯" menu there until they are resolved for that column (COREDEV-426). Resolve them for the
    // reloaded cells while the row is still locked: the move settles as one unit, and the card cannot
    // be dragged on (or its row paged) in the brief window where its menu is still missing. It costs
    // one record-actions round trip of extra lock time per move.
    const { swimlanes: reloadedSwimlanes = [] } = yield select(selectKanban, stateId);
    const reloadedRow = reloadedSwimlanes.find(sl => sl.id === swimlaneId);
    const newRecordRefs = collectRecordRefsForCells(boardConfig, {
      [fromStatusId]: get(reloadedRow, ['cells', fromStatusId, 'records']),
      [toStatusId]: get(reloadedRow, ['cells', toStatusId, 'records'])
    });
    yield call(sagaGetActions, { api }, { payload: { boardConfig, newRecordRefs, stateId } });
  } catch (e) {
    const { stateId, fromSwimlaneId, fromStatusId, toStatusId } = payload;
    const swimlaneId = fromSwimlaneId;

    if (rollbackFromCell) {
      yield put(
        setSwimlaneCellData({
          stateId,
          swimlaneId,
          statusId: fromStatusId,
          records: rollbackFromCell.records,
          totalCount: rollbackFromCell.totalCount
        })
      );
    }
    if (rollbackToCell) {
      yield put(
        setSwimlaneCellData({
          stateId,
          swimlaneId,
          statusId: toStatusId,
          records: rollbackToCell.records,
          totalCount: rollbackToCell.totalCount
        })
      );
    }

    NotificationManager.error(e.message || t('kanban.error.card-not-moved'), t('error'));
    console.error('[kanban/sagaMoveSwimlaneCard saga] error', e);
  } finally {
    if (movingStarted) {
      yield put(setSwimlaneMoving({ stateId: payload.stateId, swimlaneId: payload.fromSwimlaneId, isMoving: false }));
    }
  }
}

function* refreshSwimlaneCard({ stateId, recordRef, newCardData, newStatus, swimlanes, swimlaneGrouping, columns, recordData }) {
  const location = findCardInSwimlanes(swimlanes, recordRef);
  if (!location) {
    return false;
  }

  const { swimlaneId: oldSwimlaneId, statusId: oldStatusId } = location;

  const targetColumn = columns.find(col => col.id === newStatus);
  const targetStatusId = targetColumn ? targetColumn.id : oldStatusId;

  let targetSwimlaneId = oldSwimlaneId;
  if (swimlaneGrouping.attribute) {
    const newSwimlaneValue = recordData._swimlaneValue || '';
    const matchingSwimlane = swimlanes.find(sl => sl.id === newSwimlaneValue);
    if (matchingSwimlane) {
      targetSwimlaneId = matchingSwimlane.id;
    } else if (newSwimlaneValue === '' || newSwimlaneValue === null) {
      const unassigned = swimlanes.find(sl => sl.id === '__unassigned__');
      if (unassigned) targetSwimlaneId = unassigned.id;
    } else {
      return false;
    }
  }

  if (oldSwimlaneId === targetSwimlaneId && oldStatusId === targetStatusId) {
    const swimlane = swimlanes.find(sl => sl.id === oldSwimlaneId);
    const cell = swimlane.cells[oldStatusId];
    const updatedRecords = cell.records.map(r => (r.id === recordRef || r.cardId === recordRef ? { ...r, ...newCardData } : r));
    yield put(
      setSwimlaneCellData({
        stateId,
        swimlaneId: oldSwimlaneId,
        statusId: oldStatusId,
        records: updatedRecords,
        totalCount: cell.totalCount
      })
    );
  } else {
    const oldSwimlane = swimlanes.find(sl => sl.id === oldSwimlaneId);
    const oldCell = oldSwimlane.cells[oldStatusId];
    const filteredRecords = oldCell.records.filter(r => r.id !== recordRef && r.cardId !== recordRef);
    yield put(
      setSwimlaneCellData({
        stateId,
        swimlaneId: oldSwimlaneId,
        statusId: oldStatusId,
        records: filteredRecords,
        totalCount: Math.max(0, oldCell.totalCount - 1)
      })
    );

    const targetSwimlane = swimlanes.find(sl => sl.id === targetSwimlaneId);
    if (!targetSwimlane || !targetSwimlane.cells[targetStatusId]) {
      return false;
    }
    const targetCell = targetSwimlane.cells[targetStatusId];
    yield put(
      setSwimlaneCellData({
        stateId,
        swimlaneId: targetSwimlaneId,
        statusId: targetStatusId,
        records: [newCardData, ...targetCell.records],
        totalCount: targetCell.totalCount + 1
      })
    );
  }

  return true;
}

function* refreshFlatCard({ stateId, recordRef, newCardData, newStatus, dataCards, columns }) {
  const location = findCardInDataCards(dataCards, recordRef);
  if (!location) {
    return false;
  }

  const { columnIndex: oldColumnIndex, cardIndex: cardIndexInColumn } = location;
  const targetColumnIndex = columns.findIndex(col => col.id === newStatus);
  const effectiveTargetIndex = targetColumnIndex >= 0 ? targetColumnIndex : oldColumnIndex;

  const updatedDataCards = dataCards.map(col => ({ ...col, records: [...col.records] }));

  if (oldColumnIndex === effectiveTargetIndex) {
    updatedDataCards[oldColumnIndex].records[cardIndexInColumn] = {
      ...updatedDataCards[oldColumnIndex].records[cardIndexInColumn],
      ...newCardData
    };
  } else {
    updatedDataCards[oldColumnIndex].records.splice(cardIndexInColumn, 1);
    updatedDataCards[oldColumnIndex].totalCount = Math.max(0, updatedDataCards[oldColumnIndex].totalCount - 1);

    if (!updatedDataCards[effectiveTargetIndex]) {
      updatedDataCards[effectiveTargetIndex] = { records: [], totalCount: 0, status: columns[effectiveTargetIndex].id };
    }
    updatedDataCards[effectiveTargetIndex].records.unshift(newCardData);
    updatedDataCards[effectiveTargetIndex].totalCount += 1;
  }

  yield put(setDataCards({ stateId, dataCards: updatedDataCards }));

  const kanbanColumnsIds = columns.length > 0 ? columns.map(col => col.id) : null;
  const totalCount = updatedDataCards
    .filter(column => (kanbanColumnsIds ? kanbanColumnsIds.includes(column.status) : true))
    .reduce((count, col) => count + get(col, 'totalCount', 0), 0);
  yield put(setTotalCount({ stateId, totalCount }));

  return true;
}

export function* sagaRefreshCard({ api }, { payload }) {
  try {
    const { stateId, recordRef, actionType } = payload;
    const { boardConfig, formProps, swimlaneGrouping } = yield select(selectKanban, stateId);
    const columns = get(boardConfig, 'columns', []);

    if (!boardConfig || isEmpty(columns)) {
      yield put(reloadBoardData({ stateId }));
      return;
    }

    const { attrMap, inputByKey } = buildCardAttrMap(formProps, boardConfig);
    attrMap['_status'] = '_status?id';

    if (swimlaneGrouping && swimlaneGrouping.attribute) {
      attrMap['_swimlaneValue'] = swimlaneGrouping.attribute + '?str';
    }

    const record = Records.get(recordRef);
    const recordData = yield call([record, record.load], attrMap);

    if (!recordData) {
      yield put(reloadBoardData({ stateId }));
      return;
    }

    // The load above is async, so rows selected before it are a stale snapshot: a move or a page
    // that committed meanwhile has already rewritten these cells. Re-read them, and leave a row
    // that is still moving alone — it reloads itself from the server when the move settles, while
    // writing the pre-move snapshot back would put the card into the cell it just left, i.e. the
    // same cardId in two Droppables (COREDEV-426).
    const { dataCards, swimlanes } = yield select(selectKanban, stateId);

    const cardLocation = findCardInSwimlanes(swimlanes || [], recordRef);
    const cardRow = cardLocation && (swimlanes || []).find(sl => sl.id === cardLocation.swimlaneId);

    if (get(cardRow, 'isMoving')) {
      return;
    }

    let newCardData = EcosFormUtils.postProcessingAttrsData({ recordData: { ...recordData, id: recordRef }, inputByKey });
    newCardData.id = recordRef;
    newCardData.cardId = recordData.cardId || recordRef;
    if (recordData.cardTitle !== undefined) newCardData.cardTitle = recordData.cardTitle;
    if (recordData.cardSubtitle !== undefined) newCardData.cardSubtitle = recordData.cardSubtitle;
    if (recordData._colorAttrValue !== undefined) newCardData._colorAttrValue = recordData._colorAttrValue;

    if (boardConfig.cardTitleTemplate) {
      newCardData.cardTitle = EcosFormUtils.renderByTemplate(boardConfig.cardTitleTemplate, newCardData);
    }

    const newStatus = recordData._status || '';
    let success;

    if (swimlaneGrouping && swimlanes && swimlanes.length > 0) {
      success = yield* refreshSwimlaneCard({
        stateId,
        recordRef,
        newCardData,
        newStatus,
        swimlanes,
        swimlaneGrouping,
        columns,
        recordData
      });
    } else {
      success = yield* refreshFlatCard({ stateId, recordRef, newCardData, newStatus, dataCards, columns });
    }

    if (!success) {
      // A full reload rebuilds every row through buildSwimlaneRow, which carries no isMoving: it
      // would re-enable «Ещё» and DnD on a row whose move-card is still pending. The move reloads
      // its own row when it settles, and the next refresh picks the rest up (COREDEV-426).
      if (!(swimlanes || []).some(sl => sl.isMoving)) {
        yield put(reloadBoardData({ stateId }));
      }

      return;
    }

    // Silent reload after edit to get correct sort order from server
    if (actionType === 'edit') {
      try {
        if (swimlaneGrouping && swimlanes && swimlanes.length > 0) {
          const oldLocation = findCardInSwimlanes(swimlanes, recordRef);
          const cellsToReload = [];

          if (oldLocation) {
            cellsToReload.push({ swimlaneId: oldLocation.swimlaneId, statusId: oldLocation.statusId });

            const targetColumn = columns.find(col => col.id === newStatus);
            const targetStatusId = targetColumn ? targetColumn.id : oldLocation.statusId;

            const newSwimlaneValue = recordData._swimlaneValue || '';
            let targetSwimlaneId = oldLocation.swimlaneId;
            const matchingSwimlane = swimlanes.find(sl => sl.id === newSwimlaneValue);
            if (matchingSwimlane) {
              targetSwimlaneId = matchingSwimlane.id;
            } else if (newSwimlaneValue === '') {
              const unassigned = swimlanes.find(sl => sl.id === '__unassigned__');
              if (unassigned) targetSwimlaneId = unassigned.id;
            }

            if (oldLocation.swimlaneId !== targetSwimlaneId || oldLocation.statusId !== targetStatusId) {
              cellsToReload.push({ swimlaneId: targetSwimlaneId, statusId: targetStatusId });
            }
          }

          // Same rule as the silent refresh: a response issued before the server applied move-card
          // would put the moved card back into the cell it just left (COREDEV-426).
          const idleCells = cellsToReload.filter(
            ({ swimlaneId }) =>
              !get(
                swimlanes.find(sl => sl.id === swimlaneId),
                'isMoving'
              )
          );

          if (idleCells.length > 0) {
            yield call(reloadSwimlaneCells, { api, stateId, boardConfig, swimlaneGrouping, cells: idleCells });
          }
        } else {
          const oldLocation = findCardInDataCards(dataCards, recordRef);
          const columnIdsToReload = new Set();

          if (oldLocation) {
            columnIdsToReload.add(columns[oldLocation.columnIndex].id);
          }

          const targetColumn = columns.find(col => col.id === newStatus);
          if (targetColumn) {
            columnIdsToReload.add(targetColumn.id);
          }

          if (columnIdsToReload.size > 0) {
            yield call(reloadColumns, { api, stateId, boardConfig, columnIds: [...columnIdsToReload] });
          }
        }
      } catch (e) {
        console.error('[kanban/sagaRefreshCard] silent reload after edit error', e);
      }
    }

    // Refresh actions for the updated card
    const updatedState = yield select(selectKanban, stateId);
    const newRecordRefs = swimlaneGrouping
      ? collectRecordRefsFromSwimlanes(updatedState.swimlanes, columns)
      : (updatedState.dataCards || []).map(cards => (cards.records || []).map(record => record.id));

    yield sagaGetActions({ api }, { payload: { boardConfig, newRecordRefs, stateId } });
  } catch (e) {
    console.error('[kanban/sagaRefreshCard saga] error', e);
    yield put(reloadBoardData({ stateId: payload.stateId }));
  }
}

/**
 * Refresh the board in place, without throwing the loaded pages away.
 *
 * The full reload below drops `dataCards` (reducer) and resets the pagination to page 1 / 10 items
 * (saga), so a board scrolled a few lazy-loaded pages down collapses back to the first page: the
 * scroll container shrinks, the browser clamps scrollTop, and every column flashes skeletons.
 * A silent refresh re-fetches exactly the volume that is already loaded per column/cell (the same
 * trick `reloadColumns` uses after a card move) and leaves the pagination alone, so `getNextPage`
 * keeps counting from the right place. Under swimlane grouping the row set is re-derived from the
 * server first (a record edit can add or empty a swimlane value) and merged with the rows on
 * screen: surviving rows keep their collapsed state and loaded cells, new rows get skeleton cells,
 * vanished rows are dropped. Only the «Обновить» button spins, via `isRefreshing`, which this saga
 * owns entirely — and which doubles as a mutual-exclusion flag: while a refresh or a load is in
 * flight, another refresh request is a no-op.
 */
export function* sagaRefreshBoardData({ api }, { payload }) {
  const { stateId } = payload;

  const { boardConfig, dataCards = [], swimlaneGrouping, swimlanes = [], isLoading, isRefreshing } = yield select(selectKanban, stateId);
  const columns = get(boardConfig, 'columns', []);

  // A refresh or a load is already in flight — it will deliver fresh data; a second concurrent
  // fetch over the same window would only race it.
  if (isRefreshing || isLoading) {
    return;
  }

  // Nothing on screen to refresh in place (first render, board switch, board without columns) —
  // there is no scroll position or card set worth preserving, so do the normal full reload.
  const hasLoadedData = swimlaneGrouping ? !isEmpty(swimlanes) : dataCards.some(col => !isEmpty(get(col, 'records')));

  if (isEmpty(columns) || !hasLoadedData) {
    yield call(sagaFullReloadBoardData, { api }, { payload });
    return;
  }

  try {
    yield put(setRefreshing({ stateId, isRefreshing: true }));

    if (swimlaneGrouping) {
      // Re-derive the row set from the server and merge it with what is on screen.
      const { sortedValues, colorMap, columns: swimlaneColumns } = yield call(querySwimlaneValues, { api, stateId });

      // querySwimlaneValues is a round trip, and setSwimlaneValues replaces the row array wholesale:
      // rebuild from the rows as they are NOW. A move that started meanwhile would otherwise have its
      // optimistic cells dropped and its isMoving lock erased, re-enabling «Ещё» and DnD on a row
      // whose move-card is still pending (COREDEV-426).
      const { swimlanes: loadedSwimlanes = [] } = yield select(selectKanban, stateId);

      const prevById = new Map(loadedSwimlanes.map(sl => [sl.id, sl]));
      const merged = sortedValues.map(val => {
        const prev = prevById.get(val.id);

        if (prev) {
          // The surviving row keeps its collapsed state and loaded cells; only the display bits
          // are re-derived.
          return { ...prev, label: val.label, color: colorMap[val.id] || colorMap[val.label] || null };
        }

        return buildSwimlaneRow(val, colorMap, swimlaneColumns);
      });

      yield put(setSwimlaneValues({ stateId, swimlanes: merged }));

      const cells = [];
      merged.forEach(swimlane => {
        // A row mid-move reloads itself when the move settles. Refreshing it here would write a
        // response issued before the server applied the move over the optimistic state and put the
        // card back into the cell it just left (COREDEV-426).
        if (swimlane.isMoving) {
          return;
        }

        Object.keys(get(swimlane, 'cells') || {}).forEach(statusId => cells.push({ swimlaneId: swimlane.id, statusId }));
      });

      if (!isEmpty(cells)) {
        yield call(reloadSwimlaneCells, { api, stateId, boardConfig, swimlaneGrouping, cells });
      }

      const updatedState = yield select(selectKanban, stateId);
      const newRecordRefs = collectRecordRefsFromSwimlanes(updatedState.swimlanes, swimlaneColumns);
      yield sagaGetActions({ api }, { payload: { boardConfig, newRecordRefs, stateId } });
    } else {
      const columnIds = dataCards.map(col => get(col, 'status')).filter(Boolean);

      if (!isEmpty(columnIds)) {
        yield call(reloadColumns, { api, stateId, boardConfig, columnIds });
      }
    }
  } catch (e) {
    console.error('[kanban/sagaRefreshBoardData saga] error', e);
  } finally {
    yield put(setRefreshing({ stateId, isRefreshing: false }));
  }
}

/**
 * Opening another board in the same page tab cancels the reload: its answer is about the board left, and
 * written later it would replace the cards of the new one (COREDEV-725).
 */
export function* sagaReloadBoardData({ api }, { payload }) {
  const { stateId, silent } = payload;

  yield race({
    reload: call(silent ? sagaRefreshBoardData : sagaFullReloadBoardData, { api }, { payload }),
    boardOpened: take(action => action.type === getBoardData().type && get(action, 'payload.stateId') === stateId)
  });
}

export function* sagaFullReloadBoardData({ api }, { payload }) {
  try {
    const { stateId } = payload;
    yield put(setLoading({ stateId, isLoading: true }));

    const pagination = DEFAULT_PAGINATION;
    yield put(setPagination({ stateId, pagination }));

    const { boardConfig, formProps, swimlaneGrouping } = yield select(selectKanban, stateId);
    const { journalConfig, journalSetting } = yield select(selectJournalData, stateId);

    yield updateBoardConfigColors({ boardConfig, journalConfig, stateId });

    if (swimlaneGrouping) {
      yield sagaLoadSwimlaneValues({ api }, { payload: { stateId } });
    } else {
      yield sagaGetData({ api }, { payload: { stateId, boardConfig, journalSetting, journalConfig, formProps, pagination } });
      yield put(setLoading({ stateId, isLoading: false }));
    }
  } catch (e) {
    console.error('[kanban/sagaFullReloadBoardData saga error', e);
  }
}

/**
 * A new board load replaces the one still running for the same page tab. Left to run together, the two
 * mixed their results: the answer for the board already left could arrive last and bring it back, or
 * leave the columns of the new one loading forever (COREDEV-725). Loads of other page tabs go on.
 */
export function* watchBoardData(ea) {
  const tasks = new Map();

  while (true) {
    const action = yield take(getBoardData().type);
    const { stateId } = action.payload;

    if (tasks.has(stateId)) {
      yield cancel(tasks.get(stateId));
    }

    // Every opened page tab gets an id of its own, so finished loads must not pile up here
    for (const [id, task] of tasks) {
      if (!task.isRunning()) {
        tasks.delete(id);
      }
    }

    tasks.set(stateId, yield fork(sagaGetBoardData, ea, action));
  }
}

export function* docStatusSaga(ea) {
  yield takeEvery(getBoardList().type, sagaGetBoardList, ea);
  yield takeEvery(getBoardConfig().type, sagaGetBoardConfig, ea);
  yield fork(watchBoardData, ea);
  yield takeEvery(setDefaultBoardAndTemplate().type, sagaSetDefaultBoardAndTemplate, ea);
  yield takeEvery(selectBoardId().type, sagaSelectFromUrl, ea);
  yield takeEvery(selectTemplateId().type, sagaSelectFromUrl, ea);
  yield takeEvery(getNextPage().type, sagaGetNextPage, ea);
  yield takeEvery(runAction().type, sagaRunAction, ea);
  yield takeEvery(moveCard().type, sagaMoveCard, ea);
  yield takeEvery(applyFilter().type, sagaApplyFilter, ea);
  yield takeEvery(applyPreset().type, sagaApplyPreset, ea);
  yield takeEvery(resetFilter().type, sagaResetFilter, ea);
  yield takeEvery(runSearchCard().type, sagaRunSearchCard, ea);
  yield takeEvery(reloadBoardData().type, sagaReloadBoardData, ea);
  yield takeLatest(changeSwimlaneGrouping().type, sagaSetSwimlaneGrouping, ea);
  yield takeEvery(loadMoreSwimlaneCell().type, sagaLoadMoreSwimlaneCell, ea);
  yield takeEvery(moveSwimlaneCard().type, sagaMoveSwimlaneCard, ea);
  yield takeEvery(refreshCardData().type, sagaRefreshCard, ea);
  yield takeEvery(execRecordsActionComplete().type, wrapSaga, { ...ea, saga: sagaRecordActionComplete });
}

export default docStatusSaga;
