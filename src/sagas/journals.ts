import { JournalUrlParams, SourcesId } from '@citeck/constants';
import { GROUPING_COUNT_ALL } from '@citeck/constants/journal';
import Records from '@citeck/records-core';
import RecordImpl from '@citeck/records-core/Record';
import { PREDICATE_EQ } from '@citeck/records-core/predicates/predicates';
import { ParserPredicate } from '@citeck/records-predicates';
import cloneDeep from 'lodash/cloneDeep';
import getFirst from 'lodash/first';
import get from 'lodash/get';
import isArray from 'lodash/isArray';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isFunction from 'lodash/isFunction';
import isObject from 'lodash/isObject';
import isString from 'lodash/isString';
import omit from 'lodash/omit';
import set from 'lodash/set';
import * as queryString from 'query-string';
import { ParsedUrl } from 'query-string';
import { Task } from 'redux-saga';
import { call, cancel, cancelled, fork, put, all, select, take, takeEvery, takeLatest } from 'redux-saga/effects';

import JournalsConverter, { buildTotalSumQuery } from '../dto/journals'; // the shortened path is '@/...' breaks the tests

import { checkHierarchyEnabled, setIsHierarchyEnabled } from '@/actions/hierarchy';
import {
  applyJournalSetting,
  cancelGoToPageJournal,
  cancelInitJournal,
  cancelLoadGrid,
  cancelReloadGrid,
  checkConfig,
  createJournalSetting,
  deleteJournalSetting,
  editJournalSetting,
  execJournalAction,
  execRecordsAction,
  execRecordsActionComplete,
  fetchBreadcrumbs,
  getDashletConfig,
  getDashletEditorData,
  getJournalsData,
  getJournalWidgetsConfig,
  getNextPage,
  goToJournalsPage,
  initJournal,
  initJournalSettingData,
  openSelectedPreset,
  reloadGrid,
  reloadJournalConfig,
  resetFiltering,
  resetState,
  runSearch,
  saveDashlet,
  saveJournalSetting,
  saveRecords,
  selectJournal,
  selectPreset,
  setBreadcrumbs,
  setCheckLoading,
  setColumnsSetup,
  setDashletConfig,
  setDashletConfigByParams,
  setEditorMode,
  setFooterValue,
  setForceUpdate,
  setGrid,
  setGrouping,
  setJournalConfig,
  setJournalExistStatus,
  setJournalExpandableProp,
  setJournalSetting,
  setJournalSettings,
  setJournalWidgetsConfig,
  setLoading,
  setLoadingGrid,
  setOriginGridSettings,
  setPredicate,
  setSearching,
  setSelectAllPageRecords,
  setSelectAllRecordsVisible,
  setSelectedJournals,
  setSelectedRecords,
  setUrl,
  toggleViewMode,
  updateJournalWidgetsConfig
} from '@/actions/journals';
import { applyPreset, clearFiltered, reloadBoardData, selectTemplateId, setKanbanSettings } from '@/actions/kanban';
import { setIsEnabledPreviewList, setLoadingPreviewList, setPreviewListConfig } from '@/actions/previewList';
import { IJournalsApi, JournalsApi } from '@/api/journals';
import { ApiJournalConfigJsonType, JournalColumnType, JournalCreateVariantType } from '@/api/journals/types';
import { ApiType } from '@/api/types';
import { WidgetsConfigType } from '@/components/journals/Journals/JournalsPreviewWidgets/JournalsPreviewWidgets';
import {
  DEFAULT_PAGINATION,
  GROUPED_QUERY_MAX_ITEMS,
  isKanban,
  JOURNAL_DASHLET_CONFIG_VERSION
} from '@/components/journals/Journals/constants';
import JournalsService, { EditorService, PresetsServiceApi } from '@/components/journals/Journals/service';
import { isSavedAttValueEqual, isValidAttValueForType } from '@/components/journals/Journals/service/editors/editorUtils';
import { buildSaveAttKey } from '@/components/journals/Journals/service/journalColumnsResolver';
import { getOnlyLinkedConfig, resolveOnlyLinkedJournalId } from '@/components/journals/Journals/service/onlyLinked';
import ActionsRegistry from '@/components/core/Records/actions/actionsRegistry';
import { ActionTypes } from '@/components/core/Records/actions/constants';
import DialogManager from '@/components/common/dialogs/Manager';
import { wrapSaga } from '@/helpers/redux';
import { wrapArgs } from '@/helpers/store';
import { decodeLink, getSearchParams, getUrlWithoutOrigin, getWorkspaceId, removeUrlSearchParams } from '@/helpers/urls';
import { beArray, hasInString, isNodeRef, t } from '@/helpers/util';
import { emptyJournalConfig, initialStateGrouping } from '@/reducers/journals';
import {
  selectGridPaginationMaxItems,
  selectJournalConfig,
  selectJournalData,
  selectJournalPagination,
  selectJournalSetting,
  selectJournalSettings,
  selectJournalTotalCount,
  selectNewVersionDashletConfig,
  selectUrl,
  selectViewMode,
  selectWidgetsConfig
} from '@/selectors/journals';
import { selectKanban } from '@/selectors/kanban';
import PageService from '@/services/PageService';
import { NotificationManager } from '@/services/notifications';
import { PredicateType, PredicateValueType } from '@/types/predicates';
import { RootState, UnwrapArgsType } from '@/types/store';
import {
  ColumnsSetupType,
  DataGridType,
  GroupingJournalType,
  IJournalsExtraArgumentsStore,
  IJournalState,
  JournalConfigType,
  JournalDashletConfigVersionType,
  JournalSettingsItemType,
  PaginationType
} from '@/types/store/journals';

const attsForListView = {
  creator: '_creator{id:?id,disp:?disp}',
  created: '_created'
};

const getDefaultSortBy = (config: IJournalState['journalConfig']): Array<{ attribute: string; ascending: boolean }> => {
  const params = config.params;
  // eslint-disable-next-line
  const defaultSortBy = params && params.defaultSortBy ? eval('(' + params.defaultSortBy + ')') : [];

  return defaultSortBy.map((item: Record<string, string>) => ({
    attribute: item.id,
    ascending: item.order !== 'desc'
  }));
};

/**
 * Loads the total sum shown in the table footer.
 *
 * The query is composed by `buildTotalSumQuery`, which reuses the query the table has already run
 * (`gridQuery`) so the sum covers exactly the rows the table covers. `sourceId` is only the fallback
 * source, for the one caller that has no trustworthy executed query.
 *
 * The `has-category:category` leaf that used to be dug out of `grid.query` by hand (ECOSUI-3614) is
 * gone: on the main path the whole table predicate is carried over, category leaf included, so
 * fishing for it separately would only duplicate it. On the fallback path there is, by definition,
 * no query to fish in.
 */
function* getColumnsSum(
  api: ApiType,
  w: IJournalsExtraArgumentsStore['w'],
  columns: JournalColumnType[],
  predicates: PredicateType[],
  { gridQuery, sourceId }: { gridQuery?: IJournalState['grid']['query']; sourceId?: string }
) {
  try {
    if (!columns || !columns.length) {
      return;
    }

    const countFields: string[] = [];

    columns.forEach(column => {
      if (column.hasTotalSumField) {
        countFields.push(column.attribute);
      }
    });

    if (!countFields.length) {
      yield put(setFooterValue(w(null)));
      return;
    }

    const recordsQuery = buildTotalSumQuery({
      gridQuery,
      sourceId,
      predicates,
      columns,
      workspaces: [`${getWorkspaceId()}`]
    });

    if (!recordsQuery) {
      console.warn(
        '[journals getColumnsSum] no record source for the footer sum: neither the executed table query nor the journal config gave one'
      );
      yield put(setFooterValue(w(null)));
      return;
    }

    const sumFieldsLoading: Record<string, string> = {};

    countFields.forEach(countField => {
      sumFieldsLoading[countField] = 'loading';
    });

    yield put(setFooterValue(w(sumFieldsLoading)));

    const result: Awaited<ReturnType<IJournalsApi['getTotalSum']>> = yield call(api.journals.getTotalSum, recordsQuery, countFields);
    const sumFields: Record<string, number> = {};

    if (result) {
      Object.keys(result).forEach(key => {
        const attributeName = key.replace('sum(', '').replace(')', '');

        sumFields[attributeName] = result[key];
      });
    }

    yield put(setFooterValue(w(sumFields)));
  } catch (e) {
    yield put(setFooterValue(w(null)));
    NotificationManager.error(t('journal.footer-sum.error'));
    console.error('[journals getColumnsSum saga error', e);
  }
}

export function getDefaultJournalSetting(journalConfig: IJournalState['journalConfig']) {
  const { groupBy } = get(journalConfig, 'meta') || {};
  const columns = get(journalConfig, 'columns', []);

  return {
    sortBy: getDefaultSortBy(journalConfig).map(sort => ({ ...sort })),
    groupBy: groupBy ? Array.from(groupBy) : [],
    grouping: {
      needCount: false,
      columns: [],
      groupBy: []
    },
    needCount: false,
    columns: columns.map(col => ({ ...col })),
    predicate: ParserPredicate.getDefaultPredicates(columns, undefined, journalConfig.defaultFilters)
  };
}

export function getGridParams({
  journalConfig,
  journalSetting,
  pagination = DEFAULT_PAGINATION
}: {
  journalConfig: Partial<IJournalState['journalConfig']>;
  journalSetting: Partial<IJournalState['journalSetting']>;
  pagination: IJournalState['grid']['pagination'];
}) {
  const { createVariants, actions: journalActions, groupActions } = get(journalConfig, 'meta') || {};
  const { sourceId, id: journalId, columns: columnsConfig, listViewInfo } = journalConfig;
  const { sortBy = [], groupBy = [], columns: columnsSetting, predicate: journalSettingPredicate } = journalSetting;
  const predicates = beArray(journalSettingPredicate);

  const columns = columnsConfig || columnsSetting || [];

  const listViewAttrs = listViewInfo
    ? Object.keys(listViewInfo).reduce((result, key) => {
        if (listViewInfo[key] && !String(listViewInfo[key]).includes('undefined')) {
          return { ...result, [key]: listViewInfo[key] };
        }

        return result;
      }, {})
    : {};

  return {
    attributes: { ...attsForListView, ...listViewAttrs },
    groupActions: groupActions || [],
    journalId,
    journalActions,
    createVariants,
    sourceId,
    sortBy: sortBy.map(sort => ({ ...sort })),
    columns: columns.map(col => ({ ...col })),
    groupBy: Array.from(groupBy),
    isExpandedFromGrouped: false,
    predicates,
    pagination: { ...pagination },
    grouping: journalSetting.grouping
  };
}

function* sagaGetDashletEditorData(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof getDashletEditorData>>
) {
  try {
    const config = action.payload || {};
    yield getJournalSettings(api, config.journalId, w, stateId);
  } catch (e) {
    console.error('[journals sagaGetDashletEditorData saga error', e);
  }
}

function* sagaGetDashletConfig({ api, w }: IJournalsExtraArgumentsStore, action: UnwrapArgsType<ReturnType<typeof getDashletConfig>>) {
  try {
    const config: IJournalState['config'] = yield call(api.journals.getDashletConfig, action.payload);

    if (config) {
      const {
        journalId,
        journalSettingId = '',
        customJournal,
        customJournalMode,
        journalsListIds
      } = config as unknown as JournalDashletConfigVersionType;

      yield put(setEditorMode(w(isEmpty(journalsListIds))));
      yield put(setDashletConfig(w<JournalConfigType>(config)));
      if (journalId) {
        yield put(initJournal(w({ journalId, journalSettingId, customJournal, customJournalMode })));
      }
    } else {
      yield put(setEditorMode(w(true)));
    }
  } catch (e) {
    console.error('[journals sagaGetDashletConfig saga error', e);
  }
}

function* sagaSetDashletConfigFromParams(
  { api, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof setDashletConfigByParams>>
) {
  try {
    const { config, lsJournalId, recordRef } = action.payload;
    const configByVersion = config[JOURNAL_DASHLET_CONFIG_VERSION];

    if (isEmpty(config) || (config.version !== JOURNAL_DASHLET_CONFIG_VERSION && isEmpty(configByVersion))) {
      yield put(setEditorMode(w<boolean>(true)));
      yield put(setLoading(w(false)));
      return;
    }

    const { journalId: configJournalId, journalSettingId = '', customJournal, customJournalMode, journalsListIds } = configByVersion;

    const headJournalsListId = getFirst(journalsListIds);

    let editorMode = false;
    let journalId: string | undefined = configJournalId || lsJournalId;
    let dataInitJournal;

    switch (true) {
      case !!(customJournalMode && customJournal):
        journalId = yield _resolveTemplate(recordRef, customJournal);
        dataInitJournal = { journalId };
        break;
      case !!headJournalsListId:
        const selectedJournals: IJournalState['selectedJournals'] = yield call(api.journals.getJournalsByIds, journalsListIds || [], {
          id: 'id',
          title: '.disp'
        });
        yield put(setSelectedJournals(w(selectedJournals)));
        journalId = headJournalsListId;
        dataInitJournal = { journalId, journalSettingId };
        break;
      case !!journalId:
        dataInitJournal = { journalId, journalSettingId };
        break;
      default:
        editorMode = true;
        yield put(setLoading(w(false)));
        break;
    }

    yield put(setDashletConfig(w(config)));
    if (dataInitJournal) {
      yield put(initJournal(w({ ...dataInitJournal, journalId: dataInitJournal.journalId as string })));
    }
    yield put(setEditorMode(w(editorMode)));
  } catch (e) {
    console.error('[journals sagaSetDashletConfigFromParams saga error', e);
  }
}

function* _resolveTemplate(recordRef: string | null | undefined, template: string) {
  if (!recordRef || template.indexOf('$') === -1) {
    return template;
  }

  const keyExp = /\${(.+?)}/g;
  const attributesMap: Record<string, boolean> = {};
  let it = keyExp.exec(template);

  while (it) {
    attributesMap[it[1]] = true;
    it = keyExp.exec(template);
  }

  const attributes = Object.keys(attributesMap);

  if (!attributes.length) {
    return template;
  }

  const attsValues: Record<string, string> = yield Records.get(recordRef).load(attributes);

  for (const att in attsValues) {
    if (attsValues.hasOwnProperty(att)) {
      const value: string = attsValues[att] || '';
      template = template.split('${' + att + '}').join(value);
    }
  }

  return template;
}

function* sagaGetJournalsData(
  { stateId, w }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof getJournalsData>>
) {
  try {
    const url: IJournalState['url'] = yield select(selectUrl, stateId);
    const { journalId, journalSettingId = '', userConfigId } = url;

    yield put(setJournalExpandableProp(w(false)));

    yield put(initJournal(w({ journalId, journalSettingId, userConfigId, ...payload })));
  } catch (e) {
    console.error('[journals sagaGetJournalsData saga error', e);
  }
}

function* getJournalSettings(
  api: ApiType,
  journalId: string,
  w: IJournalsExtraArgumentsStore['w'],
  stateId: string,
  journalConfigOverride?: IJournalState['journalConfig']
) {
  const settings: IJournalState['journalSettings'] = yield call([PresetsServiceApi, PresetsServiceApi.getJournalPresets], { journalId });
  const journalConfig: IJournalState['journalConfig'] = journalConfigOverride || (yield select(selectJournalConfig, stateId));
  if (isArray(settings)) {
    settings.forEach(preset => {
      set(preset, 'settings.columns', JournalsConverter.filterColumnsByConfig(get(preset, 'columns'), journalConfig.columns));
    });
  }

  yield put(setJournalSettings(w(settings)));
  return settings;
}

export function* getJournalConfig(
  {
    w,
    force,
    callback,
    stateId,
    skipDispatch
  }: IJournalsExtraArgumentsStore & {
    force?: boolean;
    callback?: (createVariants?: JournalCreateVariantType[]) => void;
    skipDispatch?: boolean;
  },
  action: UnwrapArgsType<ReturnType<typeof reloadJournalConfig>>
) {
  const url: IJournalState['url'] = yield select(selectUrl, stateId);
  const { journalSettingId = '' } = url;

  const journalId = isString(action) ? action : get(action, 'payload.journalId');
  w = w || get(action, 'payload.w');
  force = get(action, 'payload.force') || force;
  callback = get(action, 'payload.callback') || callback;
  const journalConfig: IJournalState['journalConfig'] = yield call(
    [JournalsService, JournalsService.getJournalConfig],
    journalId,
    force,
    journalSettingId
  );

  if (!skipDispatch) {
    yield put(setJournalConfig(w(journalConfig)));
  }
  if (isFunction(callback)) {
    yield call(callback, journalConfig.createVariants);
  }

  return journalConfig;
}

function* getColumns({ stateId, force = false }: { stateId: string; force?: boolean }) {
  const { grid, journalConfig = {}, journalSetting, grouping }: IJournalState = yield select(selectJournalData, stateId);
  const groupingColumns = get(grouping, 'columns');
  const columns: JournalColumnType[] = yield JournalsService.resolveColumns(
    isEmpty(groupingColumns) || force ? journalConfig.columns : groupingColumns
  );

  if (grid.isExpandedFromGrouped) {
    return grid.columns;
  }

  if (columns.length) {
    const finalCols = columns.map(column => {
      const config = get(journalSetting, 'columns', []).find(setting => setting.attribute === column.attribute);
      return config ? { ...column, ...config } : column;
    });

    if (isArray(get(journalSetting, 'columns')) && journalSetting.columns?.length !== 0) {
      const journalColAttributes = journalSetting.columns?.map(journalCol => journalCol.attribute);

      const orderedCols = journalSetting.columns
        ?.map(journalCol => finalCols.find(finalCol => finalCol.attribute === journalCol.attribute))
        .filter(Boolean);

      const remainingCols = finalCols.filter(finalCol => !journalColAttributes?.includes(finalCol.attribute));

      return [...(orderedCols || []), ...remainingCols];
    }

    return finalCols;
  }

  return columns;
}

export function* getJournalSettingFully(
  api: ApiType,
  { journalConfig, stateId }: { journalConfig: JournalDashletConfigVersionType; stateId: string },
  w: IJournalsExtraArgumentsStore['w']
) {
  const url: IJournalState['url'] = yield select(selectUrl, stateId);
  const { journalSettingId = '', userConfigId } = url;

  const sharedSettings: Partial<IJournalState['journalSetting']> = yield getJournalSharedSettings(api, userConfigId) || {};

  if (!isEmpty(sharedSettings) && !isEmpty(sharedSettings.columns)) {
    sharedSettings.columns = yield JournalsService.resolveColumns(sharedSettings.columns);
  }

  const journalSetting: IJournalState['journalSetting'] = yield getJournalSetting(
    api,
    { journalSettingId, journalConfig, sharedSettings, stateId },
    w
  );

  return journalSetting;
}

function* getJournalSetting(
  api: ApiType,
  {
    journalSettingId,
    journalConfig,
    sharedSettings,
    stateId,
    initPredicate
  }: {
    journalSettingId?: string | null;
    journalConfig: IJournalState['journalConfig'];
    sharedSettings: Partial<IJournalState['journalSetting']>;
    stateId: string;
    initPredicate?: boolean;
  },
  w: IJournalsExtraArgumentsStore['w']
) {
  try {
    const { journalSetting: _journalSetting = {} } = yield select(selectJournalData, stateId);
    let journalSetting: Partial<IJournalState['journalSetting']> | null = null;

    if (sharedSettings) {
      journalSetting = sharedSettings;
      if (!sharedSettings.predicate) {
        journalSetting.predicate = getDefaultJournalSetting(journalConfig).predicate;
      }
    } else {
      journalSettingId = journalSettingId || journalConfig.journalSettingId;

      if (!journalSettingId) {
        journalSettingId = yield call(api.journals.getLsJournalSettingId, journalConfig.id);
      }

      if (journalSettingId) {
        const query = getSearchParams();
        const preset: JournalSettingsItemType = yield call([PresetsServiceApi, PresetsServiceApi.getPreset], { id: journalSettingId });
        const _journalConfig: IJournalState['journalConfig'] = yield call(
          [JournalsService, JournalsService.getJournalConfig],
          get(preset, 'journalId'),
          false,
          journalSettingId
        );

        if (isEmpty(preset) || isEmpty(preset.settings)) {
          if (get(query, 'journalSettingId') === journalSettingId) {
            NotificationManager.error(t('journal.presets.error.get-one'));
          }
          journalSetting = getDefaultJournalSetting(journalConfig);
        } else {
          if (!get(preset.settings, 'grouping') && !isEmpty(get(preset.settings, 'journalSetting'))) {
            if (!get(preset.settings, 'journalSetting.grouping')) {
              journalSetting = {
                ...preset.settings,
                grouping: initialStateGrouping,
                groupBy: [],

                journalSetting: {
                  ...preset.settings.journalSetting,
                  grouping: initialStateGrouping,
                  groupBy: []
                }
              };
            } else {
              journalSetting = {
                ...preset.settings,
                grouping: initialStateGrouping,
                groupBy: []
              };
            }
          } else {
            journalSetting = { ...preset.settings };
          }
        }

        if (!journalSetting) {
          yield call(api.journals.setLsJournalSettingId, journalConfig.id || '', '');
        }

        if (journalSetting && _journalConfig && journalSetting.columns && _journalConfig.columns) {
          journalSetting.columns.forEach(column => {
            if (column) {
              const columnConfig = _journalConfig.columns?.find(c => c.name === column.name);

              if (columnConfig && columnConfig.width) {
                column.width = columnConfig.width;
              }
            }
          });
        }
      }

      if (!journalSetting && hasInString(window.location.href, JournalUrlParams.JOURNAL_SETTING_ID)) {
        const url = removeUrlSearchParams(window.location.href, JournalUrlParams.JOURNAL_SETTING_ID);
        window.history.replaceState({ path: url }, '', url);

        journalSetting = getDefaultJournalSetting(journalConfig);
      }

      if (isEmpty(journalSettingId) && isEmpty(journalSetting)) {
        journalSetting = getDefaultJournalSetting(journalConfig);
      }
    }

    journalSetting = { ..._journalSetting, ...journalSetting, id: journalSettingId };

    /* It is necessary to synchronize the filter when switching from kanban to log initialization */
    if (journalSetting && initPredicate && _journalSetting.predicate && !isEqual(_journalSetting.predicate, journalSetting.predicate)) {
      journalSetting.predicate = _journalSetting.predicate;
    }

    if (journalSetting) {
      journalSetting.columns = yield JournalsService.resolveColumns(journalSetting.columns);
      journalSetting.columns = JournalsConverter.filterColumnsByConfig(journalSetting.columns, journalConfig.columns);

      if (!isEmpty(journalSetting.predicate) && journalSetting.columns) {
        JournalsConverter.filterPredicatesByConfigColumns(journalSetting.predicate, journalSetting.columns);
      }
    }

    yield put(setJournalSetting(w(journalSetting)));
    if (journalSetting) {
      yield put(initJournalSettingData(w({ journalSetting })));
    }

    return journalSetting;
  } catch (e) {
    console.error('[journals getJournalSetting saga error', e);
  }
}

function* getJournalSharedSettings(api: ApiType, id?: string | null) {
  const config: ({ id: string } & Record<string, string>) | null = id ? yield call(api.userConfig.getConfig, { id }) : null;
  return config;
}

function* sagaInitJournalSettingData(
  { stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof initJournalSettingData>>
) {
  try {
    const { journalSetting, predicate: _predicate } = action.payload;
    const journalConfig: IJournalState['journalConfig'] = yield select(selectJournalConfig, stateId);

    const { predicate: defaultPredicate } = getDefaultJournalSetting(journalConfig);
    const predicate = _predicate || journalSetting.predicate;

    const columns: JournalColumnType[] = yield getColumns({ stateId, force: true });

    const handleVal = (p?: PredicateType | null): PredicateValueType | undefined =>
      p &&
      p.val &&
      isArray(p.val) &&
      p.val.length === 1 &&
      isObject(p.val[0]) &&
      p.val[0].val &&
      isArray(p.val[0].val) &&
      p.val[0].val.length === 1 &&
      isObject(p.val[0].val[0]) &&
      p.val[0].val[0].val;

    const predicateVal = handleVal(predicate);
    const defaultPredicateVal = handleVal(defaultPredicate);

    const isPredicateArray = (x: PredicateValueType | undefined): x is PredicateType[] => {
      return Array.isArray(x) && x.every(item => item && typeof item === 'object');
    };

    if (isArray(predicateVal) && isArray(defaultPredicateVal) && predicateVal.length < defaultPredicateVal.length) {
      defaultPredicateVal
        .filter(
          predicate => isObject(predicate) && get(predicate, 'att') && !predicateVal.find(p => isObject(p) && p.att === predicate.att)
        )
        .forEach(diffPredicate => {
          if (
            isObject(diffPredicate) &&
            predicate &&
            isArray(predicate.val) &&
            isObject(predicate.val[0]) &&
            isArray(predicate.val[0].val) &&
            isObject(predicate.val[0].val[0]) &&
            isPredicateArray(predicate.val[0].val[0].val)
          ) {
            predicate.val[0].val[0].val.push(diffPredicate as PredicateType);
          }
        });
    }

    const columnsSetup: ColumnsSetupType = {
      isExpandedFromGrouped: false,
      columns: JournalsConverter.injectId(columns),
      sortBy: cloneDeep(journalSetting.sortBy || [])
    };
    const grouping: GroupingJournalType = {
      needCount: get(journalSetting, 'grouping.needCount', false),
      columns: cloneDeep(journalSetting.groupBy?.length ? journalSetting.grouping?.columns || [] : []),
      groupBy: cloneDeep(journalSetting.groupBy || [])
    };

    const filteredPredicate = JournalsConverter.filterPredicatesByConfigColumns(cloneDeep(predicate), columns);

    yield put(setJournalExpandableProp(w(false)));
    yield put(setPredicate(w(filteredPredicate)));
    yield put(setColumnsSetup(w(columnsSetup)));
    yield put(setGrouping(w(grouping)));

    yield put(
      setOriginGridSettings(
        w({
          predicate: defaultPredicate,
          columnsSetup,
          grouping
        })
      )
    );
  } catch (e) {
    console.error('[journals sagaInitJournalSettingData saga error', e);
  }
}

export function* getGridData(
  api: ApiType,
  params: Partial<IJournalState['grid']> & Required<Pick<IJournalState['grid'], 'columns'>>,
  stateId: string,
  isOnlyData?: boolean
) {
  const w = wrapArgs(stateId);

  if (!isOnlyData) {
    yield put(setLoadingGrid(w(true)));
  }

  const { recordRef, journalConfig, journalSetting }: IJournalState = yield select(selectJournalData, stateId);

  const config: JournalDashletConfigVersionType = yield select((state: RootState) => selectNewVersionDashletConfig(state, stateId));
  const { customJournalMode } = config || {};
  const journalId = resolveOnlyLinkedJournalId(config, journalConfig) as string;

  const { onlyLinked, attrsToLoad } = getOnlyLinkedConfig(config, journalId) as {
    onlyLinked?: boolean;
    attrsToLoad?: Array<{ value: string; label?: string }>;
  };

  const { pagination: _pagination, predicates: _predicates = [], searchPredicate, fromGroupBy = false, grouping, ...forRequest } = params;
  const predicateRecords: Awaited<ReturnType<IJournalsApi['fetchLinkedRefs']>> = yield call(
    api.journals.fetchLinkedRefs,
    recordRef,
    attrsToLoad
  );

  if (predicateRecords) {
    _predicates.push({
      t: PREDICATE_EQ,
      att: 'id',
      val: predicateRecords
    });
  }

  // The category filter comes from the URL the categories widget writes (`?journalId=...&recordRef=emodel/category@...`).
  // It must not be gated on the journal type carrying the `has-category` aspect: records are put into categories
  // one by one (drag&drop in the tree, or the form on create), so a type without the aspect still has categorized records.
  const categoryPredicates = [];
  const query = getSearchParams();
  const { journalId: qJournalId, recordRef: qRecordRef } = query || {};
  if (qJournalId && isString(qRecordRef) && qRecordRef.startsWith(`${SourcesId.CATEGORY}@`)) {
    categoryPredicates.push({
      att: 'tree-search:path',
      t: PREDICATE_EQ,
      val: qRecordRef
    });
  }

  const predicates = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate(_predicates));
  const pagination = get(forRequest, 'groupBy.length') ? { ..._pagination, maxItems: GROUPED_QUERY_MAX_ITEMS } : _pagination;

  const settings = JournalsConverter.getSettingsForDataLoaderServer({
    ...forRequest,
    recordRef,
    pagination,
    predicates,
    onlyLinked: predicateRecords.length ? false : onlyLinked,
    customJournalMode,
    searchPredicate,
    attrsToLoad,
    journalSetting
  });

  if (grouping && get(grouping, 'groupBy', []).length) {
    settings.columns = grouping.columns;
  }

  if (fromGroupBy) {
    settings.grouping = {};
    settings.groupBy = [];
  }

  if (isArray(get(config, 'aggregateWorkspaces'))) {
    settings.workspaces = JournalsService.getJournalWorkspacesSetting(config);
  }

  const resultData: Partial<IJournalState['grid']> = yield call([JournalsService, JournalsService.getJournalData], journalConfig, {
    ...settings,
    predicates: [...categoryPredicates]
  });
  const journalData: Pick<IJournalState['grid'], 'data' | 'query' | 'total' | 'attributes'> =
    JournalsConverter.getJournalDataWeb(resultData);

  if (!get(grouping, 'groupBy', []).length && !isOnlyData) {
    const gridParams = { ...params, ...journalData };
    delete gridParams.fromGroupBy;

    yield put(setGrid(w(gridParams)));
    yield put(setLoadingGrid(w(false)));
  }

  const recordRefs: string[] = journalData.data.map(d => d.id);
  const resultActions: RecordsActionsRes = yield call([JournalsService, JournalsService.getRecordActions], journalConfig, recordRefs);
  const actions = JournalsConverter.getJournalActions(resultActions);

  let columns: IJournalState['grid']['columns'] = yield getColumns({ stateId });

  if (fromGroupBy) {
    columns = params.columns;
  }

  for (const column of columns) {
    if (isString(column.attribute) && column.attribute.startsWith('_custom_')) {
      const predicate = ParserPredicate.replacePredicatesType(JournalsConverter.cleanUpPredicate([column.customPredicate]));
      const customData: Omit<Partial<IJournalState['grid']>, 'data'> & { records: IJournalState['grid']['data'] } = yield call(
        [JournalsService, JournalsService.getJournalData],
        journalConfig,
        {
          ...settings,
          predicate: getFirst(predicate) || {},
          attributes: [column.originSchema]
        }
      );

      const originColumn = journalConfig.columns?.find(i => column.originAttribute === i.attribute);

      if (originColumn) {
        set(column, 'newFormatter', originColumn.newFormatter);
        set(column, 'newEditor', originColumn.newEditor);
      }

      const _groupBy = get(grouping, 'groupBy[0]', '').split('&');

      get(journalData, 'data', []).map((record, _index) => {
        const originRecord: Omit<DataGridType, 'id'> = {};

        _groupBy.forEach(att => {
          originRecord[att] = record[att];
        });

        const additionalRecord = get(customData, 'records', []).find(customRecord => {
          const originCustomRecord: Omit<DataGridType, 'id'> = {};

          _groupBy.forEach(att => {
            originCustomRecord[att] = customRecord[att];
          });

          return isEqual(originRecord, originCustomRecord);
        });

        if (column.column) {
          record[column.column] = additionalRecord ? additionalRecord['0'] : '0';
        }

        return record;
      });
    }
  }

  return { ...journalData, columns, actions };
}

export function* loadGrid(
  api: ApiType,
  {
    journalSettingId,
    journalConfig,
    userConfigId,
    stateId,
    savePredicate,
    forcePagination,
    paginationOverride,
    searchOverride
  }: {
    journalSettingId?: string;
    journalConfig: Partial<IJournalState['journalConfig']>;
    userConfigId?: string;
    stateId: string;
    savePredicate?: boolean;
    forcePagination?: boolean;
    paginationOverride?: IJournalState['grid']['pagination'];
    searchOverride?: string;
  },
  w: IJournalsExtraArgumentsStore['w']
) {
  const initPredicate = savePredicate || false;
  const isResetPagination = forcePagination || false;
  const sharedSettings: Partial<IJournalState['journalSetting']> = yield getJournalSharedSettings(api, userConfigId) || {};

  if (!isEmpty(sharedSettings) && !isEmpty(sharedSettings.columns)) {
    sharedSettings.columns = yield JournalsService.resolveColumns(sharedSettings.columns);
  }

  const journalSetting: IJournalState['journalSetting'] = yield getJournalSetting(
    api,
    { journalSettingId, journalConfig, sharedSettings, stateId, initPredicate },
    w
  );
  const settings: IJournalState['journalSettings'] = yield select(selectJournalSettings, stateId);
  const preset = settings.find(preset => preset.id === journalSettingId);
  const url: IJournalState['url'] = yield select(selectUrl, stateId);
  const journalData: IJournalState = yield select(selectJournalData, stateId);

  const dataPagination = get(journalData, 'grid.pagination') || DEFAULT_PAGINATION;

  const basePagination = !isResetPagination ? dataPagination : { ...dataPagination, page: 1, skipCount: 0 };
  const pagination = paginationOverride || basePagination;
  const originParams = getGridParams({ journalConfig, journalSetting: get(preset, 'settings', journalSetting), pagination });
  const hasSearchOverride = searchOverride !== undefined;
  const search = hasSearchOverride ? searchOverride : url.search || journalSetting.search;
  const isSearching = get(journalData, 'searching', false);
  const headerSearchEnabled = get(journalConfig, 'searchConfig.headerSearchEnabled', true);
  const params: Pick<
    IJournalState['grid'],
    | 'attributes'
    | 'groupActions'
    | 'journalId'
    | 'journalActions'
    | 'sourceId'
    | 'sortBy'
    | 'columns'
    | 'groupBy'
    | 'isExpandedFromGrouped'
    | 'predicates'
    | 'pagination'
    | 'grouping'
    | 'searchPredicate'
  > &
    Partial<Pick<IJournalState['grid'], 'predicate' | 'createVariants'>> = {
    ...originParams
  };

  yield put(setLoading(w(true)));
  // A search reloads the page, so the unfiltered fetch here would be thrown away: the block
  // below refetches with the search predicate. `isDeferredToSearch` remembers that this grid
  // has no data yet and the search still owes it some.
  const isDeferredToSearch = !!(isSearching && search);
  let gridData: IJournalState['grid'] = isDeferredToSearch ? {} : yield getGridData(api, { ...originParams }, stateId);
  let searchData = {};

  if (headerSearchEnabled && search) {
    yield put(setGrid(w({ search })));
    searchData = { search };
  } else if (headerSearchEnabled && !search) {
    if (get(journalData, 'grid.search')) {
      yield put(setGrid(w({ search: '' })));
    }
    searchData = { search: '' };
  }

  if (!hasSearchOverride && search && !url.search) {
    const w = wrapArgs(stateId);
    yield put(setUrl(w({ ...url, search })));
  }

  const searchGridFallback =
    isEmpty(gridData.columns) && isEmpty(get(journalData, 'grid.columns')) ? { columns: originParams.columns } : {};
  const searchPredicate: PredicateType = yield getSearchPredicate({
    ...w({ stateId }),
    grid: { ...searchGridFallback, ...gridData, ...searchData }
  });

  if (headerSearchEnabled && !isEmpty(searchPredicate)) {
    params.searchPredicate = searchPredicate;
    gridData = yield getGridData(api, params, stateId);
  } else if (isDeferredToSearch) {
    // A search text no column can search for — a padded number in a journal whose searchable
    // columns are all numeric — leaves no predicate at all. Load the grid anyway:
    // `setGrid` merges shallowly, so an empty `gridData` would leave the previous result on
    // screen under a spinner that never stops. `sagaReloadGrid`/`sagaGetNextPage` never skip
    // the fetch in the first place, which is why only this path needed the fallback.
    gridData = yield getGridData(api, { ...originParams }, stateId);
  }

  if (isSearching) {
    yield put(setSearching(w(false)));
  }

  const editingRules: IJournalState['grid']['editingRules'] = yield getGridEditingRules(api, gridData);
  let selectedRecords: string[] = [];

  if (!!userConfigId && !isEmpty(sharedSettings.selectedItems)) {
    selectedRecords = sharedSettings.selectedItems || [];
  }

  if (!isEmpty(gridData.columns)) {
    gridData.columns = JournalsConverter.filterColumnsByConfig(gridData.columns, journalConfig.columns);
  }

  if (!isEmpty(gridData.predicate) && journalConfig.columns) {
    JournalsConverter.filterPredicatesByConfigColumns(gridData.predicates, journalConfig.columns);
  }

  if (!isEmpty(params.predicate) && journalConfig.columns) {
    JournalsConverter.filterPredicatesByConfigColumns(params.predicates, journalConfig.columns);
  }

  yield put(setGrid(w({ ...params, ...gridData, editingRules })));

  if (get(params, 'grouping.groupBy', []).length) {
    yield put(setLoadingGrid(w(false)));
  }

  yield put(setSelectedRecords(w(selectedRecords)));
  yield put(setSelectAllRecordsVisible(w(false)));
}

function* getGridEditingRules(api: ApiType, gridData: Partial<IJournalState['grid']>) {
  const { data = [], columns = [] } = gridData;
  const editingRules: Array<IJournalState['grid']['editingRules']> = yield all(
    data.map(function* (row) {
      const canEditing = yield call(api.journals.checkRowEditRules, row.id);
      let byColumnsResolve;

      if (canEditing) {
        const byColumns: Array<Record<string, boolean>> = yield all(
          columns.map(function* (column) {
            const isProtected: Awaited<ReturnType<IJournalsApi['checkCellProtectedFromEditing']>> = yield call(
              api.journals.checkCellProtectedFromEditing,
              row.id,
              column.dataField
            );

            return {
              [column.dataField]: !isProtected
            };
          })
        );

        byColumnsResolve = byColumns.reduce(
          (current, result) => ({
            ...result,
            ...current
          }),
          {}
        );
      }

      return {
        [row.id]: byColumnsResolve
      };
    })
  );

  return editingRules.reduce(
    (current, result) => ({
      ...result,
      ...current
    }),
    {}
  );
}

function* sagaReloadGrid(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  { payload = {} }: UnwrapArgsType<ReturnType<typeof reloadGrid>>
) {
  try {
    yield put(setLoading(w(true)));
    yield put(setLoadingGrid(w(true)));

    const journalData: IJournalState = yield select(selectJournalData, stateId);

    if (get(payload, 'predicates')) {
      yield put(setGrid(w({ predicates: payload.predicates })));
    }

    const { grid, selectAllRecordsVisible, selectedRecords, excludedRecords, journalConfig, searching: isSearching } = journalData;

    if (!journalConfig?.id) {
      const url: IJournalState['url'] = yield select(selectUrl, stateId);
      if (url?.journalId) {
        yield put(getJournalsData(w({ force: true })));
      } else {
        yield put(setLoading(w(false)));
        yield put(setLoadingGrid(w(false)));
      }
      return;
    }

    const hasSearchOverride = Object.prototype.hasOwnProperty.call(payload, 'search');
    const headerSearchEnabled = get(journalConfig, 'searchConfig.headerSearchEnabled', true);
    const nextSearch = hasSearchOverride ? (headerSearchEnabled ? payload.search || '' : '') : undefined;

    // If a previous initJournal/selectJournal failed after committing journalConfig but before setGrid,
    // grid is missing or still belongs to the old journal — reload the current journal cleanly instead.
    if (grid?.journalId !== journalConfig.id) {
      const url: IJournalState['url'] = yield select(selectUrl, stateId);
      const isMatchingUrlJournal = Boolean(
        url?.journalId && (url.journalId === journalConfig.id || url.journalId.endsWith(`@${journalConfig.id}`))
      );
      const paginationOverride = payload.pagination
        ? { ...(get(grid, 'pagination') || DEFAULT_PAGINATION), ...payload.pagination }
        : undefined;

      yield loadGrid(
        api,
        {
          journalSettingId: isMatchingUrlJournal ? url.journalSettingId || '' : undefined,
          journalConfig,
          userConfigId: isMatchingUrlJournal ? url.userConfigId : undefined,
          stateId,
          paginationOverride,
          ...(hasSearchOverride ? { searchOverride: nextSearch } : {})
        },
        w
      );

      const updatedJournalData: IJournalState = yield select(selectJournalData, stateId);
      const predicates = [];
      if (updatedJournalData?.predicate) {
        predicates.push(updatedJournalData.predicate);
      }
      if (journalConfig.predicate) {
        predicates.push(journalConfig.predicate);
      }

      if (isEmpty(payload.groupBy) && journalConfig.columns && journalConfig.columns.length) {
        yield getColumnsSum(api, w, journalConfig.columns, predicates, {
          gridQuery: get(updatedJournalData, 'grid.query'),
          sourceId: journalConfig.sourceId
        });
      } else {
        yield put(setFooterValue(w(null)));
      }

      yield put(setForceUpdate(w(true)));
      yield put(setLoading(w(false)));
      yield put(setLoadingGrid(w(false)));
      return;
    }

    const { pagination: gridPagination } = grid || {};
    const { pagination: payloadPagination } = payload;
    const pagination = { ...gridPagination, ...payloadPagination };

    if (hasSearchOverride && nextSearch !== get(grid, 'search', '')) {
      yield put(setGrid(w({ search: nextSearch })));
    }

    const searchGridOverride = hasSearchOverride ? { ...grid, ...payload, search: nextSearch } : undefined;
    const searchPredicate = get(payload, 'searchPredicate') || (yield getSearchPredicate({ stateId, grid: searchGridOverride }));
    const params = {
      ...grid,
      ...payload,
      ...(hasSearchOverride ? { search: nextSearch } : {}),
      pagination,
      searchPredicate
    };

    params.attributes = {
      ...params.attributes,
      ...attsForListView,
      ...journalConfig.listViewInfo
    };

    const gridData: IJournalState['grid'] = yield getGridData(api, params, stateId);
    if (isSearching) {
      yield put(setSearching(w(false)));
    }

    const editingRules: IJournalState['grid']['editingRules'] = yield getGridEditingRules(api, gridData);
    const pageRecords = get(gridData, 'data', []).map(item => item.id);

    let columns: IJournalState['grid']['columns'] = get(params, 'columns');
    let _selectedRecords = isArray(selectedRecords) ? selectedRecords : [];
    let _selectAllPageRecords = false;

    if (selectAllRecordsVisible) {
      _selectedRecords = pageRecords.filter(rec => !excludedRecords.includes(rec));
    }

    if (pageRecords.length > 0 && pageRecords.every(rec => _selectedRecords.includes(rec))) {
      _selectAllPageRecords = true;
    }

    // We keep the column order from "params", but the arguments from "gridData".
    if (!columns || (isArray(columns) && columns.length === 0)) {
      columns = get(gridData, 'columns', []);
    } else {
      columns = columns.map(column => {
        const isSameName = (col: JournalColumnType) => col.name === column.name;
        const isGroupingCountAll = (col: JournalColumnType) => column.column === GROUPING_COUNT_ALL && column.column === col.column;

        const findCol = get(gridData, 'columns', []).find(col => isSameName(col) || (column.column && isGroupingCountAll(col)));

        if (findCol) {
          return findCol;
        }

        return column;
      });
    }

    const gridParams = { ...params, ...gridData, editingRules, columns };
    yield put(setSelectAllPageRecords(w(_selectAllPageRecords)));
    yield put(setSelectedRecords(w(_selectedRecords)));
    yield put(setGrid(w(gridParams)));

    const predicates = [];
    if (journalData?.predicate) {
      predicates.push(journalData.predicate);
    }
    if (journalData?.journalConfig.predicate) {
      predicates.push(journalData.journalConfig.predicate);
    }

    if (isEmpty(payload.groupBy) && journalData?.journalConfig?.columns && journalData?.journalConfig?.id) {
      yield getColumnsSum(api, w, journalData.journalConfig.columns, predicates, {
        gridQuery: gridParams.query,
        sourceId: journalData.journalConfig.sourceId
      });
    } else {
      yield put(setFooterValue(w(null)));
    }

    yield put(setForceUpdate(w(true)));
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
  } catch (e) {
    yield put(setSearching(w(false)));
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
    console.error('[journals sagaReloadGrid saga error', e);
  }
}

function* sagaSaveDashlet({ api, w }: IJournalsExtraArgumentsStore, action: UnwrapArgsType<ReturnType<typeof saveDashlet>>) {
  try {
    const { id, config } = action.payload;

    yield call(api.journals.saveDashletConfig, config, id);
    yield put(getDashletConfig(w(id)));
  } catch (e) {
    console.error('[journals sagaSaveDashlet saga error', e);
  }
}

function* sagaInitJournal({ api, stateId, w }: IJournalsExtraArgumentsStore, { payload }: UnwrapArgsType<ReturnType<typeof initJournal>>) {
  try {
    yield put(setJournalExpandableProp(w(false)));
    yield put(setLoading(w(true)));
    yield put(setLoadingGrid(w(true)));

    const { journalId, userConfigId, customJournal, customJournalMode, force, forcePagination } = payload;
    const hasSearchOverride = Object.prototype.hasOwnProperty.call(payload, 'search');
    const id = !customJournalMode || !customJournal ? journalId : customJournal;
    const { savePredicate = true } = payload;
    let { journalSettingId } = payload;
    let { journalConfig }: IJournalState = yield select(selectJournalData, stateId);

    const isEmptyConfig = isEqual(journalConfig, emptyJournalConfig);
    const isNotExistsJournal: boolean = yield call([JournalsService, JournalsService.isNotExistsJournal], id);

    yield put(setJournalExistStatus(w(!isNotExistsJournal)));

    if (isEmpty(journalConfig) || isEmptyConfig || force) {
      journalConfig = yield getJournalConfig(
        { api, w, force, stateId, skipDispatch: true },
        {
          payload: {
            journalId: id
          }
        }
      );

      if (journalConfig.id) {
        yield getJournalSettings(api, journalConfig.id, w, stateId, journalConfig);
      }

      yield put(setJournalConfig(w(journalConfig)));

      const settings: IJournalState['journalSettings'] = yield select(selectJournalSettings, stateId);
      const selectedPreset = settings.find(setting => setting.id === journalSettingId);

      if (isEmpty(selectedPreset)) {
        journalSettingId = get(settings, '0.id', '');
      }
    }

    if (!isEmpty(journalConfig.listViewInfo)) {
      yield put(setIsEnabledPreviewList(w(true)));
      yield put(setLoadingPreviewList(w(false)));
      yield put(setPreviewListConfig(w(journalConfig.listViewInfo)));
    }

    yield loadGrid(
      api,
      {
        journalSettingId,
        journalConfig,
        userConfigId,
        stateId,
        savePredicate,
        forcePagination,
        ...(hasSearchOverride ? { searchOverride: payload.search || '' } : {})
      },
      (...data) => ({ ...w(...data) })
    );

    const { predicate, grid } = yield select(selectJournalData, stateId);
    const predicates = [predicate, journalConfig.predicate];

    if (journalConfig?.columns) {
      yield getColumnsSum(api, w, journalConfig.columns, predicates, { gridQuery: grid.query, sourceId: journalConfig.sourceId });
    }
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
  } catch (e) {
    yield put(setSearching(w(false)));
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
    console.error('[journals sagaInitJournal saga error', e);
  }
}

function* sagaOpenSelectedPreset(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof openSelectedPreset>>
) {
  try {
    const selectedId = action.payload;
    const query = getSearchParams();
    const viewMode: IJournalState['viewMode'] = yield select(selectViewMode, stateId);

    if (query[JournalUrlParams.JOURNAL_SETTING_ID] === undefined && selectedId === undefined) {
      return;
    }

    const { journalSetting, journalConfig } = yield select(selectJournalData, stateId);

    if (journalSetting.id === selectedId) {
      return;
    }

    query[JournalUrlParams.JOURNAL_SETTING_ID] = selectedId || undefined;
    query[JournalUrlParams.USER_CONFIG_ID] = undefined;

    const settings: IJournalState['journalSettings'] = yield select(selectJournalSettings, stateId);
    const preset = settings.find(preset => preset.id === selectedId);
    const url = queryString.stringifyUrl(<ParsedUrl>{ url: getUrlWithoutOrigin(), query });
    yield call([PageService, PageService.changeUrlLink], url, { updateUrl: true });

    yield put(selectPreset(w(selectedId)));
    yield put(setLoading(w(true)));

    yield put(selectTemplateId(w(selectedId)));
    yield put(setPredicate(w(get(preset, 'settings.predicate', {}))));

    const { originKanbanSettings } = yield select(selectKanban, stateId);
    const kanbanSettings = get(preset, 'settings.kanban', { columns: originKanbanSettings.statuses });

    let predicates: PredicateType[];
    switch (true) {
      case !!journalConfig?.predicate && !!preset?.settings?.predicate:
        predicates = [journalConfig.predicate, preset.settings.predicate];
        break;
      case !!journalConfig?.predicate:
        predicates = [journalConfig.predicate];
        break;
      case !!preset?.settings?.predicate:
        predicates = [preset.settings.predicate];
        break;
      default:
        predicates = [];
    }
    const settingsKanban = { predicate: predicates, kanban: kanbanSettings };

    // No `gridQuery` on purpose — and `grid` is not even read here for that reason: the store still
    // holds the PREVIOUS preset's query at this point, so reusing it would sum the filter the user
    // has just left. The fallback source is used instead; the sum shown here is transient anyway,
    // because applying the preset reloads the grid and `sagaReloadGrid` recomputes it from the query
    // it has actually run.
    yield getColumnsSum(api, w, journalConfig.columns, predicates, { sourceId: journalConfig.sourceId });

    yield put(applyPreset({ stateId, settings: settingsKanban }));

    if (isKanban(viewMode) && !!selectedId) {
      yield put(clearFiltered(w()));
    }
  } catch (e) {
    console.error('[journals sagaOpenSelectedPreset saga error', e);
  }
}

function* sagaSelectPreset({ api, stateId, w }: IJournalsExtraArgumentsStore, action: UnwrapArgsType<ReturnType<typeof selectPreset>>) {
  try {
    const journalSettingId = action.payload;
    const { journalConfig } = yield select(selectJournalData, stateId);

    yield put(setLoading(w(true)));
    yield put(setLoadingGrid(w(true)));

    yield call(api.journals.setLsJournalSettingId, journalConfig.id, journalSettingId);
    yield loadGrid(api, { journalSettingId, journalConfig, stateId, forcePagination: true }, w);
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
  } catch (e) {
    yield put(setSearching(w(false)));
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
    console.error('[journals sagaSelectPreset saga error', e);
  }
}

function* sagaSelectJournal({ api, stateId, w }: IJournalsExtraArgumentsStore, action: UnwrapArgsType<ReturnType<typeof selectJournal>>) {
  try {
    const journalId = action.payload;

    yield put(setLoading(w(true)));
    yield put(setLoadingGrid(w(true)));

    const journalConfig: IJournalState['journalConfig'] = yield getJournalConfig(
      { api, w, stateId, skipDispatch: true },
      { payload: { journalId } }
    );

    if (journalConfig) {
      if (journalConfig.id) {
        yield getJournalSettings(api, journalConfig.id, w, stateId, journalConfig);
      }
      yield put(setJournalConfig(w(journalConfig)));
      yield loadGrid(api, { journalConfig, stateId }, w);
    }
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
  } catch (e) {
    yield put(setSearching(w(false)));
    yield put(setLoading(w(false)));
    yield put(setLoadingGrid(w(false)));
    console.error('[journals sagaSelectJournal saga error', e);
  }
}

function* sagaExecRecordsAction({ api, w }: IJournalsExtraArgumentsStore, action: UnwrapArgsType<ReturnType<typeof execRecordsAction>>) {
  try {
    const actionResult: boolean | boolean[] = yield call(api.recordActions.executeAction, action.payload);
    const check = isArray(actionResult) ? actionResult.some(res => res) : actionResult;

    if (check) {
      if (get(action, 'payload.action.type', '') !== ActionTypes.BACKGROUND_VIEW) {
        yield put(reloadGrid(w()));
      }

      const executeCallback = get(action, 'payload.action.executeCallback');
      isFunction(executeCallback) && executeCallback();
    }
  } catch (e) {
    console.error('[journals sagaExecRecordsAction saga error', e);
  }
}

export function* sagaSaveRecords(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof saveRecords>>
) {
  const { id, attributes } = action.payload;
  const attribute = getFirst(Object.keys(attributes));
  // The row as the grid showed it before the optimistic put, and whether the server accepted the
  // value: a failed save puts the old row back, a failed re-read after a successful save must not.
  let rowBeforeEdit: IJournalState['grid']['data'][number] | undefined;
  let editingRules: IJournalState['grid']['editingRules'] | undefined;
  let saved = false;

  try {
    const { grid }: IJournalState = yield select(selectJournalData, stateId);
    editingRules = yield getGridEditingRules(api, grid);
    if (!isString(attribute)) {
      return;
    }

    const value = attributes[attribute];
    const tempAttributes: Record<string, string> = {};

    const currentColumn = grid.columns.find(item => item.attribute === attribute);
    const valueToSave = EditorService.getValueToSave(value, currentColumn?.multiple);

    if (!isValidAttValueForType(valueToSave, currentColumn?.type)) {
      const dataWithError = grid.data.map(record => (record.id === id ? { ...record, error: attribute } : record));
      yield put(setGrid(w({ ...grid, data: dataWithError, editingRules })));
      return;
    }

    rowBeforeEdit = grid.data.find(record => record.id === id);

    const optimisticData = grid.data.map(record => {
      if (record.id === id) {
        return { ...record, [attribute]: value };
      }
      return record;
    });
    yield put(setGrid(w({ ...grid, data: optimisticData, editingRules })));

    if (isNodeRef(id)) {
      yield call(api.journals.saveRecords, {
        id,
        attributes: {
          [attribute]: valueToSave
        }
      });
    } else {
      const record: RecordImpl = yield Records.get(id);
      record.att(buildSaveAttKey(attribute, currentColumn?.type), valueToSave);
      yield record.save();
    }

    saved = true;

    grid.columns.forEach(c => {
      tempAttributes[c.attribute] = c.attSchema;
    });

    const savedRecord: Record<string, string> = yield call(api.journals.getRecord, { id, attributes: tempAttributes, noCache: true });

    const { grid: currentGrid }: IJournalState = yield select(selectJournalData, stateId);

    const updatedData = currentGrid.data.map(record => {
      if (record.id === id) {
        const savedValue = EditorService.getValueToSave(savedRecord[attribute], currentColumn?.multiple);

        if (!isSavedAttValueEqual(savedValue, valueToSave, currentColumn?.type)) {
          savedRecord.error = attribute;
        }

        return { ...savedRecord, id };
      }

      return record;
    });

    yield put(setGrid(w({ ...currentGrid, data: updatedData, editingRules })));
  } catch (e) {
    console.error('[journals sagaSaveRecords saga error', e);

    // The server's refusal used to end in the console only, with the optimistic value left in the
    // cell as if it had been saved (COREDEV-466). Records' `checkRespMessages` already turns the
    // response message into `Error.message`; show it, and put the old row back with the cell marked.
    // A modal, like a failed task completion: a toast faded before a long server text could be read.
    DialogManager.showInfoDialog({ title: t('journal.inline-edit.save-error'), text: get(e, 'message') || '' });

    if (rowBeforeEdit && !saved && isString(attribute)) {
      const { grid: currentGrid }: IJournalState = yield select(selectJournalData, stateId);
      const restoredRow = { ...rowBeforeEdit, error: attribute };
      const data = currentGrid.data.map(record => (record.id === id ? restoredRow : record));

      yield put(setGrid(w({ ...currentGrid, data, editingRules: editingRules || currentGrid.editingRules })));
    }
  }
}

function* sagaSaveJournalSetting(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof saveJournalSetting>>
) {
  try {
    const { callback, settings } = action.payload;

    const { id }: IJournalState['journalSetting'] = yield select(selectJournalSetting, stateId);
    const { journalConfig }: IJournalState = yield select(selectJournalData, stateId);

    if (settings.kanban) {
      yield put(setJournalSetting(w({ kanban: settings.kanban })));
      yield put(setKanbanSettings({ stateId, kanbanSettings: settings.kanban }));
    }
    yield call([PresetsServiceApi, PresetsServiceApi.saveSettings], { id, settings });

    if (journalConfig.id) {
      yield getJournalSettings(api, journalConfig.id, w, stateId);
    }
    isFunction(callback) && callback();
  } catch (e) {
    const { callback } = action.payload;
    isFunction(callback) && callback(true);

    NotificationManager.error(t('journal.presets.modal.save-error.title'), t('journal.presets.modal.save-error'));
    console.error('[journals sagaSaveJournalSetting saga error', e);
  }
}

function* sagaCreateJournalSetting(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof createJournalSetting>>
) {
  try {
    const { callback, ...data } = action.payload;
    const { journalConfig } = yield select(selectJournalData, stateId);

    const executor = ActionsRegistry.getHandler(ActionTypes.EDIT_JOURNAL_PRESET);
    const actionResult: { id: string } | boolean = yield call([executor, executor.execForRecord], `${SourcesId.PRESETS}@`, {
      config: { data }
    });

    yield getJournalSettings(api, journalConfig.id, w, stateId);
    if (isObject(actionResult) && actionResult.id) {
      yield put(openSelectedPreset(w(actionResult.id)));
    }

    isFunction(callback) && callback(actionResult);
  } catch (e) {
    console.error('[journals sagaCreateJournalSetting saga error', e);
  }
}

function* sagaDeleteJournalSetting(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof deleteJournalSetting>>
) {
  try {
    const { journalConfig } = yield select(selectJournalData, stateId);
    const executor = ActionsRegistry.getHandler(ActionTypes.DELETE);
    const actionResult: { id: string } | boolean = yield call([executor, executor.execForRecord], payload, {
      config: { withoutConfirm: true }
    });

    if (actionResult) {
      NotificationManager.success(t('record-action.edit-journal-preset.msg.deleted-success'));
    }

    const settings: IJournalState['journalSettings'] = yield select(selectJournalSettings, stateId);
    const selectedPreset = settings.find(setting => setting.id === stateId);
    let presetId = stateId;

    if (isEmpty(selectedPreset)) {
      presetId = get(settings, '0.id', '');
    }

    yield getJournalSettings(api, journalConfig.id, w, payload || stateId);
    yield put(openSelectedPreset(w(presetId)));
  } catch (e) {
    console.error('[journals sagaDeleteJournalSetting saga error', e);
  }
}

function* sagaEditJournalSetting(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof editJournalSetting>>
) {
  try {
    const recordId = action.payload;
    const { journalConfig } = yield select(selectJournalData, stateId);
    const data: JournalSettingsItemType[] = yield call([PresetsServiceApi, PresetsServiceApi.getPreset], { id: recordId });

    if (!data) {
      throw Error(data);
    }

    const executor = ActionsRegistry.getHandler(ActionTypes.EDIT_JOURNAL_PRESET);

    yield call([executor, executor.execForRecord], recordId, { config: { data } });
    yield getJournalSettings(api, journalConfig.id, w, stateId);
  } catch (e) {
    NotificationManager.error(t('journal.presets.error.get-one'));
    console.error('[journals sagaEditJournalSetting saga error', e);
  }
}

function* sagaApplyJournalSetting(
  { stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof applyJournalSetting>>
) {
  try {
    const { settings } = action.payload;
    const { columns, groupBy = [], sortBy, predicate, grouping } = settings;
    const predicates = beArray(predicate);
    const maxItems: number = yield select(selectGridPaginationMaxItems, stateId);
    const pagination = { ...DEFAULT_PAGINATION, maxItems };
    const url: IJournalState['url'] = yield select(selectUrl, stateId);
    if (!isEmpty(groupBy)) {
      settings.sortBy = settings.sortBy?.filter(predicate => groupBy.includes(predicate.attribute));
    }
    yield put(setJournalSetting(w(settings)));
    if (settings.kanban) {
      yield put(setKanbanSettings({ stateId, kanbanSettings: settings.kanban }));
    }
    yield put(setPredicate(w(predicate)));

    yield put(setColumnsSetup(w({ columns, sortBy })));
    yield put(setGrouping(w(grouping)));
    const newCols = grouping.groupBy.length ? grouping.columns : columns;
    yield put(setGrid(w({ columns: newCols })));

    yield put(
      setUrl(
        w({
          ...omit(url, 'search')
        })
      )
    );

    yield put(
      reloadGrid(
        w({
          columns: newCols,
          groupBy,
          sortBy,
          predicates,
          pagination,
          grouping,
          search: ''
        })
      )
    );
  } catch (e) {
    NotificationManager.error(t('journal.presets.modal.apply-error.title'), t('journal.presets.modal.apply-error'));
    console.error('[journals sagaApplyJournalSetting saga error', e);
  }
}

function* sagaGoToJournalsPage(
  { api, stateId, w }: IJournalsExtraArgumentsStore,
  action: UnwrapArgsType<ReturnType<typeof goToJournalsPage>>
) {
  try {
    yield put(setLoading(w(true)));
    yield put(setLoadingGrid(w(true)));

    const journalData: IJournalState = yield select(selectJournalData, stateId);
    const { journalConfig, grid } = journalData || {};
    const { columns, groupBy = [] } = grid;
    const { criteria = [], predicate = {} } = journalConfig.meta || {};

    const settingColumns = get(journalData, 'journalSetting.columns', columns);
    let row = cloneDeep(action.payload);
    let id = journalConfig.id || '';
    let filter: PredicateType | null = null;

    if (id === 'event-lines-stat') {
      //todo: move to journal config
      let eventTypeId = row['groupBy__type'];

      if (eventTypeId && isString(eventTypeId)) {
        eventTypeId = eventTypeId.replace(`${SourcesId.TYPE}@line-`, '');
        id = 'event-lines-' + eventTypeId;
        NotificationManager.info('', t('notification.journal-will-be-opened-soon'), 1000);
        PageService.changeUrlLink('/v2/journals?journalId=' + id, { updateUrl: true });

        return;
      } else {
        console.error("[journals sagaGoToJournalsPage] Target journal can't be resolved", row);
      }
    } else {
      const journalType = (getFirst(criteria) || {}).value || (predicate.val as string);

      if (journalType && journalConfig.groupBy && journalConfig.groupBy.length) {
        const config: ApiJournalConfigJsonType = yield call(JournalsService.getJournalConfig, `alf_${encodeURI(journalType)}`);
        id = config.id;
      }

      if (groupBy.length) {
        for (const key in row) {
          if (!row.hasOwnProperty(key)) {
            continue;
          }

          const value = row[key];

          if (value && !isString(value) && value.str) {
            //row[key] = value.str;
          }
        }
      } else {
        const attributes: Record<string, string> = {};

        columns.forEach(c => (attributes[c.attribute] = `${c.attribute}?str`));
        row = yield call(api.journals.getRecord, { id: row.id, attributes: attributes }) || row;
      }

      filter = ParserPredicate.getGroupedRowPredicate({ row, columns, groupBy, predicate: journalData.predicate });
    }

    if (filter) {
      yield call(api.journals.setLsJournalSettingId, get(journalData, 'journalSetting.id', id), '');
    }

    if (isArray(journalConfig.columns) && isArray(settingColumns) && settingColumns.length < journalConfig.columns.length) {
      const settingColumnsIds = settingColumns.map(item => JournalsConverter.getColumnId(item));
      journalConfig.columns.forEach(
        column => !settingColumnsIds.includes(JournalsConverter.getColumnId(column)) && settingColumns.push(column)
      );
    }

    const gridColumns = JournalsConverter.filterColumnsByConfig(settingColumns, journalConfig.columns);
    const pagination = get(journalData, 'grid.pagination', DEFAULT_PAGINATION);

    const params = getGridParams({
      journalConfig,
      journalSetting: {
        ...journalData.journalSetting,
        groupBy: [],
        grouping: {
          columns: [],
          groupBy: [],
          needCount: false
        }
      },
      pagination
    });
    const predicateValue = filter || get(params, 'predicates[0]') || [];
    set(params, 'predicates', [predicateValue]);
    set(params, 'columns', gridColumns);
    const gridData: Partial<IJournalState['grid']> = yield getGridData(api, { ...params, fromGroupBy: true }, stateId);
    const editingRules: IJournalState['grid']['editingRules'] = yield getGridEditingRules(api, gridData);
    yield put(setPredicate(w(predicateValue)));
    yield put(setJournalSetting(w({ ...journalData.journalSetting, predicate: predicateValue })));
    yield put(setSelectedRecords(w([])));
    yield put(setSelectAllRecordsVisible(w(false)));
    yield put(
      setGrid(
        w({
          ...params,
          ...gridData,
          columns: gridColumns,
          editingRules,
          isExpandedFromGrouped: true
        })
      )
    );

    const predicates = [journalData.predicate, journalData.journalConfig.predicate, ...params.predicates];

    if (journalConfig.columns && journalData.journalConfig?.id) {
      const { grid }: IJournalState = yield select(selectJournalData, stateId);
      yield getColumnsSum(api, w, journalConfig.columns, predicates, { gridQuery: grid.query, sourceId: journalConfig.sourceId });
    }
  } catch (e) {
    console.error('[journals sagaGoToJournalsPage saga error]', e);
  } finally {
    const isCancelled: boolean = yield cancelled();
    if (!isCancelled) {
      yield put(setLoading(w(false)));
      yield put(setLoadingGrid(w(false)));
    }
  }
}

function* getSearchPredicate({ stateId, grid }: { stateId: string; grid?: Partial<IJournalState['grid']> }) {
  try {
    const journalData: IJournalState = yield select(selectJournalData, stateId);
    const { journalConfig } = journalData;
    let { grid: gridData } = journalData;
    const fullSearch = get(journalConfig, ['params', 'full-search-predicate']);
    let predicate;

    if (!isEmpty(grid)) {
      gridData = { ...gridData, ...grid };
    }

    const { groupBy = [], search } = gridData;
    let { columns = [] } = gridData;

    columns = ParserPredicate.getAvailableSearchColumns(columns);

    if (fullSearch) {
      predicate = JSON.parse(fullSearch);
      predicate.val = search;
    } else {
      predicate = ParserPredicate.getSearchPredicates({ text: search, columns, groupBy });
    }

    if (predicate) {
      predicate = [predicate];
    }

    if (isEmpty(search)) {
      predicate = [];
    }

    return predicate;
  } catch (e) {
    console.error('[journals getSearchPredicate saga error', e);
  }
}

function* sagaSearch({ w }: IJournalsExtraArgumentsStore, { payload }: UnwrapArgsType<ReturnType<typeof runSearch>>) {
  try {
    const urlData = queryString.parseUrl(getUrlWithoutOrigin());
    const searchText = get(payload, 'text') || undefined;

    if (get(urlData, ['query', JournalUrlParams.SEARCH]) !== searchText) {
      set(urlData, ['query', JournalUrlParams.SEARCH], searchText);
    }

    if (!isEqual(getSearchParams(), urlData.query)) {
      yield put(setSearching(w(true)));
      yield put(setLoading(w(true)));
      yield call(PageService.changeUrlLink, decodeLink(queryString.stringifyUrl(urlData)), { updateUrl: true });
    }
  } catch (e) {
    console.error('[journals sagaSearch saga error', e);
  }
}

function* sagaCheckConfig({ w }: IJournalsExtraArgumentsStore, { payload }: UnwrapArgsType<ReturnType<typeof checkConfig>>) {
  try {
    yield put(setCheckLoading(w(true)));

    const config = get(payload, get(payload, 'version', JOURNAL_DASHLET_CONFIG_VERSION));
    const customJournalMode = get(config, 'customJournalMode');
    const id = get(config, customJournalMode ? 'customJournal' : 'journalId', '');
    const isNotExistsJournal: boolean = !!id && (yield call([JournalsService, JournalsService.isNotExistsJournal], id));

    yield put(setJournalExistStatus(w(!isNotExistsJournal)));
    yield put(setCheckLoading(w(false)));
    yield put(setEditorMode(w(isEmpty(id))));
  } catch (e) {
    console.error('[journals sagaCheckConfig saga error', e);
  }
}

function* sagaExecJournalAction(
  { api, w }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof execJournalAction>>
) {
  try {
    const actionResult: boolean = yield call(api.recordActions.executeAction, payload);

    if (actionResult) {
      yield put(getJournalsData(w({ force: true })));
      yield put(execRecordsActionComplete(w({ ...payload })));
    }
  } catch (e) {
    console.error('[journals sagaExecJournalAction saga error', e);
  }
}

function* sagaResetFiltering({ w, stateId }: IJournalsExtraArgumentsStore) {
  try {
    const url: IJournalState['url'] = yield select(selectUrl, stateId);
    const journalData: IJournalState = yield select(selectJournalData, stateId);
    const { grid } = journalData || {};
    const { pagination = {} } = grid;
    const { journalId, journalSettingId = '' } = url;

    yield put(setJournalExpandableProp(w(false)));

    yield put(setGrid(w({ pagination: { ...pagination, skipCount: 0, page: 1 } })));

    yield put(initJournal(w({ journalId, journalSettingId, force: true, savePredicate: false })));
  } catch (e) {
    console.error('[journals sagaResetFiltering saga error', e);
  }
}

export function* sagaToggleViewMode({ w }: IJournalsExtraArgumentsStore, { payload }: UnwrapArgsType<ReturnType<typeof toggleViewMode>>) {
  try {
    const { stateId } = payload;
    const journalData: IJournalState = yield select(selectJournalData, stateId);

    if (isKanban(journalData.viewMode)) {
      // Fires both on a real table→kanban switch and on every return to the journal's page tab
      // (Journals re-runs componentDidMount when the restored URL brings the view mode back).
      // Refresh silently: a board that already has cards keeps them and its scroll position, while an
      // empty one falls back to the full load inside the saga. See COREDEV-426.
      yield put(reloadBoardData({ stateId, silent: true }));
      yield put(setForceUpdate(w(false)));
    }
  } catch (e) {
    console.error('[journals sagaToggleViewMode saga error', e);
  }
}

export function* sagaGetJournalWidgetsConfig(
  { w, api }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof getJournalWidgetsConfig>>
) {
  try {
    const widgetsConfig: Awaited<ReturnType<IJournalsApi['getConfigWidgets']>> = yield call(api.journals.getConfigWidgets, payload);
    if (widgetsConfig) {
      yield put(setJournalWidgetsConfig(w<WidgetsConfigType>(widgetsConfig)));
    }
  } catch (e) {
    console.error('[journals sagaGetJournalWidgetsConfig saga error', e);
  }
}

type WidgetsConfigState = IJournalState['widgetsConfig'];

/** Unfinished saves of the panels by journal: how many and what the server is known to hold. */
const widgetsSaves = new Map<string, { count: number; confirmed: WidgetsConfigState }>();

export function* sagaUpdateJournalWidgetsConfig(
  { w, api, stateId }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof updateJournalWidgetsConfig>>
) {
  let applied: WidgetsConfigState | undefined;

  try {
    const { id: journalId } = yield select(selectJournalConfig, stateId);
    const widgetsConfig: WidgetsConfigState = yield select(selectWidgetsConfig, stateId);

    // Without a config the panel shows the default set, but it looks the same while the config is still
    // loading or has failed to load: saving the default set then would wipe the real panel.
    if (payload?.widgets && !widgetsConfig?.widgets) {
      const stored: WidgetsConfigState | null = yield call(api.journals.getConfigWidgets, journalId);

      if (stored?.widgets) {
        yield put(setJournalWidgetsConfig(w(stored)));
        NotificationManager.error(t('journals.widgets-preview.save-error'));
        return;
      }
    }

    const config = { ...widgetsConfig, ...payload };
    const saves = widgetsSaves.get(stateId) || { count: 0, confirmed: widgetsConfig };

    saves.count++;
    widgetsSaves.set(stateId, saves);

    try {
      // The whole panel is saved at once, so the store is updated first: a second change made before the
      // response arrives has to be built on top of this one and not on top of the previous state.
      yield put(setJournalWidgetsConfig(w(config)));
      applied = yield select(selectWidgetsConfig, stateId);
      yield call(JournalsApi.saveConfigWidgets, { config, journalId });
      saves.confirmed = config;
    } catch (e) {
      const current: WidgetsConfigState = yield select(selectWidgetsConfig, stateId);

      // Not when a later change is already on screen: its own save decides what stays there.
      if (current === applied) {
        yield put(setJournalWidgetsConfig(w(saves.confirmed)));
      }

      throw e;
    } finally {
      saves.count--;

      if (!saves.count) {
        widgetsSaves.delete(stateId);
      }
    }
  } catch (e) {
    NotificationManager.error(t('journals.widgets-preview.save-error'));
    console.error('[journals sagaUpdateJournalWidgetsConfig saga error', e);
  }
}

export function* sagaGetNextPage(
  { w, api, stateId }: IJournalsExtraArgumentsStore,
  { payload }: UnwrapArgsType<ReturnType<typeof getNextPage>>
) {
  try {
    yield put(setLoadingGrid(w(true)));

    const journalData: IJournalState = yield select(selectJournalData, stateId);
    const { grid, journalConfig } = journalData;

    const searchPredicate = get(payload, 'searchPredicate') || (yield getSearchPredicate({ stateId }));
    const params = { ...grid, ...payload, searchPredicate };
    params.attributes = {
      ...params.attributes,
      ...attsForListView,
      ...journalConfig.listViewInfo
    };

    const pagination: PaginationType = yield select(selectJournalPagination, stateId);
    const totalCount: number = yield select(selectJournalTotalCount, stateId);

    const nextSkipCount = pagination.page * pagination.maxItems;

    if (totalCount > nextSkipCount) {
      const nextPagination: PaginationType = {
        ...pagination,
        skipCount: nextSkipCount,
        page: pagination.page + 1
      };
      params.pagination = nextPagination;

      const newGridData: IJournalState['grid'] = yield getGridData(api, params, stateId, true);
      yield put(
        setGrid(
          w({
            ...newGridData,
            pagination: nextPagination,
            data: [...grid.data, ...newGridData.data]
          })
        )
      );
    }
  } catch (e) {
    console.error('[journals sagaGetNextPage saga error', e);
  } finally {
    const isCancelled: boolean = yield cancelled();
    if (!isCancelled) {
      yield put(setLoadingGrid(w(false)));
      yield put(setLoading(w(false)));
    }
  }
}

export function* sagaFetchBreadcrumbs({ w, api }: IJournalsExtraArgumentsStore) {
  try {
    const breadcrumbs: Awaited<ReturnType<IJournalsApi['fetchBreadcrumbs']>> = yield call(api.journals.fetchBreadcrumbs);
    yield put(setBreadcrumbs(w(breadcrumbs)));
  } catch (e) {
    console.error('[journals sagaFetchBreadcrumbs saga error', e);
  }
}

function* sagaCheckHierarchyEnabled({ stateId, w }: IJournalsExtraArgumentsStore, action: any) {
  try {
    const { journalId } = action.payload;
    const typeRef: string = yield Records.get(`uiserv/journal@${journalId}`).load('typeRef?id');

    if (!typeRef) {
      yield put(setIsHierarchyEnabled(w(false)));
      return;
    }

    const attrs: Array<{ id: string; type: string; configTypeRef: string; configChild: boolean }> = yield Records.get(typeRef).load(
      'model.attributes[]{id,type,configTypeRef:config.typeRef,configChild:config.child?bool}'
    );

    const hasSelfAssoc =
      Array.isArray(attrs) && attrs.some(a => a.type === 'ASSOC' && a.configTypeRef === typeRef && a.configChild === true);

    yield put(setIsHierarchyEnabled(w(!!hasSelfAssoc)));
  } catch (e) {
    console.error('[journals sagaCheckHierarchyEnabled saga error', e);
    yield put(setIsHierarchyEnabled(w(false)));
  }
}

const GRID_LOAD_WORKERS: Record<string, (ea: IJournalsExtraArgumentsStore, action: any) => any> = {
  [initJournal.toString()]: sagaInitJournal,
  [reloadGrid.toString()]: sagaReloadGrid,
  [selectPreset.toString()]: sagaSelectPreset,
  [selectJournal.toString()]: sagaSelectJournal,
  [goToJournalsPage.toString()]: sagaGoToJournalsPage,
  [getNextPage.toString()]: sagaGetNextPage
};

const SETTINGS_CANCELING_GRID_LOAD_ACTIONS = [initJournal.toString(), selectPreset.toString(), selectJournal.toString()];

const STALE_DURING_JOURNAL_SWITCH_ACTIONS = [
  reloadGrid.toString(),
  getNextPage.toString(),
  goToJournalsPage.toString(),
  selectPreset.toString()
];

const CANCEL_GRID_LOAD_ACTIONS = [
  cancelInitJournal.toString(),
  cancelLoadGrid.toString(),
  cancelReloadGrid.toString(),
  cancelGoToPageJournal.toString()
];

type TrackedTask = {
  task?: Task;
  actionType: string;
  hasUserConfig?: boolean;
};

function* clearLoadingFooterIfNeeded(stateId: string, w: IJournalsExtraArgumentsStore['w']) {
  const journalData: IJournalState = yield select(selectJournalData, stateId);
  const footerValue = get(journalData, 'footerValue');

  if (footerValue && typeof footerValue === 'object' && Object.values(footerValue).includes('loading')) {
    yield put(setFooterValue(w(null)));
  }
}

function* cancelTrackedTask(tasks: Map<string, TrackedTask>, stateId: string) {
  const prevEntry = tasks.get(stateId);

  if (prevEntry) {
    tasks.delete(stateId);

    if (prevEntry.task && prevEntry.task.isRunning()) {
      yield cancel(prevEntry.task);
      return true;
    }
  }

  return false;
}

function* forkExclusiveByStateId(
  tasks: Map<string, TrackedTask>,
  stateId: string,
  ea: IJournalsExtraArgumentsStore,
  worker: (ea: IJournalsExtraArgumentsStore, action: any) => any,
  action: { type: string; payload?: any },
  clearFooterOnFinish = false
) {
  yield call(cancelTrackedTask, tasks, stateId);

  const hasUserConfig = Boolean(get(action, 'payload._args.userConfigId') || get(action, 'payload.userConfigId'));
  const entry: TrackedTask = { actionType: action.type, hasUserConfig };
  const task: Task = yield fork(function* () {
    try {
      yield call(wrapSaga, { ...ea, saga: worker }, action);
    } finally {
      const isCancelled: boolean = yield cancelled();
      if (tasks.get(stateId) === entry) {
        tasks.delete(stateId);
      }
      if (!isCancelled && clearFooterOnFinish) {
        yield call(clearLoadingFooterIfNeeded, stateId, wrapArgs(stateId));
      }
    }
  });

  entry.task = task;
  if (task.isRunning()) {
    tasks.set(stateId, entry);
  }
}

function* watchGridLoadTasks(
  ea: IJournalsExtraArgumentsStore,
  gridLoadTasks: Map<string, TrackedTask>,
  settingDataTasks: Map<string, TrackedTask>
) {
  const pattern = [...Object.keys(GRID_LOAD_WORKERS), ...CANCEL_GRID_LOAD_ACTIONS, resetState.toString()];

  while (true) {
    const action: { type: string; payload?: any } = yield take(pattern);

    if (action.type === resetState.toString()) {
      const stateId = isString(action.payload) ? action.payload : get(action, 'payload.stateId', '');
      yield call(cancelTrackedTask, gridLoadTasks, stateId);
      yield call(cancelTrackedTask, settingDataTasks, stateId);
      continue;
    }

    if (CANCEL_GRID_LOAD_ACTIONS.includes(action.type)) {
      const stateId = get(action, 'payload.stateId');

      if (stateId !== undefined) {
        const wasCancelled: boolean = yield call(cancelTrackedTask, gridLoadTasks, stateId);
        yield call(cancelTrackedTask, settingDataTasks, stateId);
        if (wasCancelled) {
          const w = wrapArgs(stateId);
          yield put(setLoading(w(false)));
          yield put(setLoadingGrid(w(false)));
          yield put(setSearching(w(false)));
          yield call(clearLoadingFooterIfNeeded, stateId, w);
        }
      } else {
        // Legacy unscoped cancel*(): cancels all active grid-load and settings tasks across every stateId.
        for (const [id] of Array.from(gridLoadTasks.entries())) {
          const wasCancelled: boolean = yield call(cancelTrackedTask, gridLoadTasks, id);
          if (wasCancelled) {
            const w = wrapArgs(id);
            yield put(setLoading(w(false)));
            yield put(setLoadingGrid(w(false)));
            yield put(setSearching(w(false)));
            yield call(clearLoadingFooterIfNeeded, id, w);
          }
        }
        for (const [id] of Array.from(settingDataTasks.entries())) {
          yield call(cancelTrackedTask, settingDataTasks, id);
        }
      }
      continue;
    }

    const worker = GRID_LOAD_WORKERS[action.type];
    if (worker) {
      const stateId = get(action, 'payload.stateId', '');
      const active = gridLoadTasks.get(stateId);

      if (active?.task?.isRunning()) {
        // Switching journals already fetches the new journal from scratch; ignore stale reload/paging/drill-down from the previous grid.
        if (active.actionType === selectJournal.toString() && STALE_DURING_JOURNAL_SWITCH_ACTIONS.includes(action.type)) {
          continue;
        }
        // Do not let Refresh abort initial journal loading before journalConfig is available
        // or while applying a shared userConfigId (reloadGrid would reuse the previous grid's filters/page).
        if (active.actionType === initJournal.toString() && action.type === reloadGrid.toString()) {
          if (active.hasUserConfig) {
            const payloadArgs = get(action, 'payload._args', get(action, 'payload', {}));
            const hasSearchOverride = Boolean(payloadArgs && Object.prototype.hasOwnProperty.call(payloadArgs, 'search'));

            if (hasSearchOverride) {
              yield put(
                getJournalsData(
                  wrapArgs(stateId)({
                    force: true,
                    savePredicate: false,
                    forcePagination: true,
                    search: payloadArgs.search || ''
                  })
                )
              );
            }
            continue;
          }
          const journalConfig: IJournalState['journalConfig'] = yield select(selectJournalConfig, stateId);
          if (!journalConfig?.id) {
            continue;
          }
        }
        // Do not let infinite-scroll paging abort an active reloadGrid (would append new rows to stale data).
        if (active.actionType === reloadGrid.toString() && action.type === getNextPage.toString()) {
          continue;
        }
      }

      if (SETTINGS_CANCELING_GRID_LOAD_ACTIONS.includes(action.type)) {
        yield call(cancelTrackedTask, settingDataTasks, stateId);
      }
      yield* forkExclusiveByStateId(gridLoadTasks, stateId, ea, worker, action, true);
    }
  }
}

function* watchInitJournalSettingData(ea: IJournalsExtraArgumentsStore, settingDataTasks: Map<string, TrackedTask>) {
  const pattern = [initJournalSettingData.toString(), applyJournalSetting.toString()];

  while (true) {
    const action: { type: string; payload?: any } = yield take(pattern);
    const stateId = get(action, 'payload.stateId', '');

    if (action.type === applyJournalSetting.toString()) {
      yield call(cancelTrackedTask, settingDataTasks, stateId);
      continue;
    }

    yield* forkExclusiveByStateId(settingDataTasks, stateId, ea, sagaInitJournalSettingData, action);
  }
}

function* saga(ea: IJournalsExtraArgumentsStore) {
  const gridLoadTasks = new Map<string, TrackedTask>();
  const settingDataTasks = new Map<string, TrackedTask>();

  yield fork(watchGridLoadTasks, ea, gridLoadTasks, settingDataTasks);
  yield fork(watchInitJournalSettingData, ea, settingDataTasks);

  yield takeEvery(getDashletConfig.toString(), wrapSaga, { ...ea, saga: sagaGetDashletConfig });
  yield takeEvery(setDashletConfigByParams.toString(), wrapSaga, { ...ea, saga: sagaSetDashletConfigFromParams });
  yield takeEvery(getDashletEditorData.toString(), wrapSaga, { ...ea, saga: sagaGetDashletEditorData });
  yield takeEvery(getJournalsData.toString(), wrapSaga, { ...ea, saga: sagaGetJournalsData });
  yield takeEvery(saveDashlet.toString(), wrapSaga, { ...ea, saga: sagaSaveDashlet });

  yield takeEvery(execRecordsAction.toString(), wrapSaga, { ...ea, saga: sagaExecRecordsAction });
  yield takeEvery(saveRecords.toString(), wrapSaga, { ...ea, saga: sagaSaveRecords });

  yield takeEvery(reloadJournalConfig.toString(), wrapSaga, { ...ea, saga: getJournalConfig });

  yield takeEvery(saveJournalSetting.toString(), wrapSaga, { ...ea, saga: sagaSaveJournalSetting });
  yield takeEvery(createJournalSetting.toString(), wrapSaga, { ...ea, saga: sagaCreateJournalSetting });
  yield takeEvery(deleteJournalSetting.toString(), wrapSaga, { ...ea, saga: sagaDeleteJournalSetting });
  yield takeEvery(editJournalSetting.toString(), wrapSaga, { ...ea, saga: sagaEditJournalSetting });
  yield takeEvery(applyJournalSetting.toString(), wrapSaga, { ...ea, saga: sagaApplyJournalSetting });
  yield takeEvery(resetFiltering.toString(), wrapSaga, { ...ea, saga: sagaResetFiltering });
  yield takeEvery(execJournalAction.toString(), wrapSaga, { ...ea, saga: sagaExecJournalAction });

  yield takeEvery(openSelectedPreset.toString(), wrapSaga, { ...ea, saga: sagaOpenSelectedPreset });

  yield takeEvery(getJournalWidgetsConfig.toString(), wrapSaga, { ...ea, saga: sagaGetJournalWidgetsConfig });
  yield takeEvery(updateJournalWidgetsConfig.toString(), wrapSaga, { ...ea, saga: sagaUpdateJournalWidgetsConfig });
  yield takeEvery(runSearch.toString(), wrapSaga, { ...ea, saga: sagaSearch });
  yield takeEvery(checkConfig.toString(), wrapSaga, { ...ea, saga: sagaCheckConfig });

  yield takeEvery(toggleViewMode.toString(), wrapSaga, { ...ea, saga: sagaToggleViewMode });
  yield takeEvery(fetchBreadcrumbs.toString(), wrapSaga, { ...ea, saga: sagaFetchBreadcrumbs });
  yield takeLatest(checkHierarchyEnabled.toString(), wrapSaga, { ...ea, saga: sagaCheckHierarchyEnabled });
}

export default saga;
