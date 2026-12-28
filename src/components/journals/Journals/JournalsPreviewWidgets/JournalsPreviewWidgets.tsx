import classNames from 'classnames';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import isEqual from 'lodash/isEqual';
import isFunction from 'lodash/isFunction';
import React, { Component, Suspense } from 'react';
import { connect } from 'react-redux';

import { DEFAULT_TABLE_WIDGETS } from '@/components/journals/Journals/constants';

import EmptyWidgetsIcon from './icons/EmptyWidgetsIcon';
import WidgetsNotSettingsIcon from './icons/WidgetsNotSettingsIcon';

import { getJournalWidgetsConfig, updateJournalWidgetsConfig } from '@/actions/journals';
import { DashboardApi } from '@/api/dashboard';
import { WidgetErrorBoundary } from '@/components/dashboard/WidgetErrorBoundary';
import { Loader } from '@/components/common';
import { Btn } from '@/components/common/btns';
import Components from '@/components/dashboard/widgets/Components';
import { t } from '@/helpers/export/util';
import { wrapArgs } from '@/helpers/redux';
import WidgetService from '@/services/WidgetService';
import PageTabList from '@/services/pageTabs/PageTabList';
import { MLTextType } from '@/types/components';
import { Dispatch, RootState } from '@/types/store';

import './style.scss';

interface ComponentProps {
  stateId: string;
  recordId?: string;
  className?: string;
  isDraggingRow: boolean;
}

interface SagaProps {
  journalId: string;
  config: WidgetsConfigType;
  isAdmin: boolean;
  getJournalWidgetsConfig: (journalId: string) => void;
  updateJournalWidgetsConfig: (config: Partial<WidgetsConfigType>) => void;
}

interface JournalsPreviewWidgetsState {
  /** Results of the display conditions, by the serialized condition, and the record they were checked for. */
  checkedRecordId?: string;
  conditionResults: Record<string, boolean>;
}

type JournalsPreviewWidgetsProps = ComponentProps & SagaProps;
type WidgetsLoadType = {
  [key: string]: any;
};

type WidgetOfConfigType = {
  dndId?: string;
  name: string;
  label?: MLTextType | string;
  id?: string;
  /** Widget settings, stored the way every other dashboard stores them. */
  props?: { id?: string; config?: Record<string, unknown>; [key: string]: unknown };
};

export type WidgetsConfigType = {
  widgets: Array<WidgetOfConfigType[]> | null;
  isLeftPositionWidgets?: boolean;
};

/** A panel nobody has configured shows the default set. */
const getPanelWidgets = (config?: WidgetsConfigType | null): WidgetOfConfigType[] =>
  config?.widgets?.[0] || DEFAULT_TABLE_WIDGETS.map(name => ({ name, label: get(Components.components, [name, 'label']) }));

const getDisplayCondition = (widget: WidgetOfConfigType): unknown => get(widget, 'props.config.widgetDisplayCondition');

/** Different display conditions of the panel, by their serialized form. */
const getDisplayConditions = (config?: WidgetsConfigType | null): Record<string, unknown> =>
  getPanelWidgets(config).reduce((conditions: Record<string, unknown>, widget) => {
    const condition = getDisplayCondition(widget);

    return condition ? { ...conditions, [JSON.stringify(condition)]: condition } : conditions;
  }, {});

/** Whether two configs show the same widgets in the same places, whatever the settings of each widget are. */
export const isSameWidgetsComposition = (a?: WidgetsConfigType | null, b?: WidgetsConfigType | null): boolean => {
  const getComposition = (config?: WidgetsConfigType | null) => ({
    isLeft: Boolean(config?.isLeftPositionWidgets),
    widgets: getPanelWidgets(config).map(({ name, id, dndId }) => [name, id, dndId])
  });

  return isEqual(getComposition(a), getComposition(b));
};

const Labels = {
  WIDGET_ERROR_TITLE: 'page-error-widget-loading.title',
  WIDGET_ERROR_MSG: 'page.error-loading.message',
  WIDGETS_NO_DATA: 'journals.widgets-preview.nodata',
  WIDGETS_HIDDEN: 'journals.widgets-preview.hidden-by-condition',
  EMPTY_WIDGETS: 'dashboard-settings.layout.empty-layout',
  SETTING: 'web-page-widget.btn.settings'
};

const mapStateToProps = (
  state: RootState,
  props: ComponentProps
): Omit<SagaProps, 'getJournalWidgetsConfig' | 'updateJournalWidgetsConfig'> => {
  const newState = get(state, ['journals', props.stateId], {});

  return {
    journalId: get(newState, 'journalConfig.id', ''),
    config: get(newState, 'widgetsConfig') as WidgetsConfigType,
    isAdmin: get(state, 'user.isAdmin', false)
  };
};

const mapDispatchToProps = (
  dispatch: Dispatch,
  props: ComponentProps
): Pick<SagaProps, 'getJournalWidgetsConfig' | 'updateJournalWidgetsConfig'> => {
  const w = wrapArgs(props.stateId);

  return {
    getJournalWidgetsConfig: journalId => dispatch(getJournalWidgetsConfig(w(journalId))),
    updateJournalWidgetsConfig: config => dispatch(updateJournalWidgetsConfig(w(config)))
  };
};

class JournalsPreviewWidgets<P extends JournalsPreviewWidgetsProps, S extends JournalsPreviewWidgetsState> extends Component<P, S> {
  private loadedWidgets: WidgetsLoadType = {};

  private dashboardApi = new DashboardApi();

  state = { conditionResults: {} } as unknown as S;

  componentDidMount() {
    const urlParams = new URLSearchParams(window.location.search);
    const journalId = urlParams.get('journalId');

    if (journalId && get(this.props, 'stateId', '').includes(journalId)) {
      this.props.getJournalWidgetsConfig(journalId);
    }

    this.checkDisplayConditions();
  }

  componentDidUpdate(prevProps: P) {
    const { recordId, config } = this.props;

    if (prevProps.recordId !== recordId) {
      // The record may have changed by the time its row is selected again, so its old results are of no use.
      this.setState({ checkedRecordId: undefined });
    }

    if (
      prevProps.recordId !== recordId ||
      (prevProps.config !== config && !isEqual(getDisplayConditions(prevProps.config), getDisplayConditions(config)))
    ) {
      this.checkDisplayConditions();
    }
  }

  lastCheckId = 0;

  checkDisplayConditions = async () => {
    const { recordId, config } = this.props;
    const checkId = ++this.lastCheckId;
    const conditions = getDisplayConditions(config);

    if (!recordId || !Object.keys(conditions).length) {
      return;
    }

    const results = (await this.dashboardApi.getDisplayElementsByCondition(conditions, { recordRef: recordId })) as Record<string, boolean>;

    // Another row, or the same one again, may have been selected while the request was running.
    if (checkId !== this.lastCheckId) {
      return;
    }

    this.setState(({ checkedRecordId, conditionResults }) => ({
      checkedRecordId: recordId,
      conditionResults: checkedRecordId === recordId ? { ...conditionResults, ...results } : results
    }));
  };

  /** `undefined` - the condition has not been checked for the selected record yet. */
  getIsVisible = (widget: WidgetOfConfigType, isStaticPreviewWidget?: boolean): boolean | undefined => {
    const { recordId } = this.props;
    const { checkedRecordId, conditionResults } = this.state;
    const condition = getDisplayCondition(widget);

    if (!condition) {
      return true;
    }

    const result = conditionResults[JSON.stringify(condition)];

    // Such a widget is shown without a record and outlives a change of the row, so it keeps its place until the answer comes.
    if (isStaticPreviewWidget) {
      return !recordId || result !== false;
    }

    return checkedRecordId === recordId ? result : undefined;
  };

  // Addressed by position: `id` is optional and may repeat, so it cannot tell which widget is being saved.
  handleSaveWidget = (index: number, data: WidgetOfConfigType['props'], callback?: () => void) => {
    const widgets = cloneDeep(getPanelWidgets(this.props.config));

    if (!widgets[index]) {
      return;
    }

    const { props } = widgets[index];

    // A widget may send only the settings it knows about; the ones made in the settings dialog must survive.
    widgets[index].props = { ...props, ...data, config: { ...props?.config, ...data?.config } };
    this.props.updateJournalWidgetsConfig({ widgets: [widgets] });
    isFunction(callback) && callback();
  };

  getWidgets = (): React.ReactNode[] => {
    const { recordId, stateId, journalId, isDraggingRow, isAdmin } = this.props;
    const components: React.ReactNode[] = [];
    const usedKeys: Record<string, number> = {};

    getPanelWidgets(this.props.config).forEach((widget, index) => {
      const { name, props: settings, ...widgetProps } = widget;
      let Widget = this.loadedWidgets[name];

      const props = {
        stateId,
        journalId,
        record: recordId,
        dashboardId: null,
        tabId: PageTabList.activeTabId,
        isSameHeight: false,
        isDraggingRow,
        ...Components.getProps(name),
        ...settings,
        ...widgetProps,
        // The panel is shared by everyone who opens the journal, and the server lets only an admin change it.
        isSettingsHidden: !isAdmin,
        onSave: isAdmin
          ? (_id: string, data: WidgetOfConfigType['props'], callback?: () => void) => this.handleSaveWidget(index, data, callback)
          : undefined
      };

      const isStaticPreviewWidget = get(props, 'isStaticPreviewWidget');
      // The panel may hold several widgets of the same type (e.g. two `properties` with different forms),
      // so the name alone does not identify a widget. `dndId` and `id` are optional and, in a hand-written
      // config, may repeat: the occurrence number keeps such keys unique.
      const baseKey = `${name}-${get(widgetProps, 'dndId') || get(widgetProps, 'id') || ''}`;
      usedKeys[baseKey] = (usedKeys[baseKey] || 0) + 1;
      const widgetKey = `${baseKey}-${usedKeys[baseKey]}`;
      const key = isStaticPreviewWidget ? `${widgetKey}-static-widget` : `${widgetKey}-${recordId}`;

      if (!Widget) {
        Widget = Components.get(name);
        this.loadedWidgets[name] = Widget;
      }

      if ((isStaticPreviewWidget || recordId) && this.getIsVisible(widget, isStaticPreviewWidget)) {
        if (isStaticPreviewWidget) {
          components.unshift(
            <WidgetErrorBoundary key={key} title={t(Labels.WIDGET_ERROR_TITLE)} message={t(Labels.WIDGET_ERROR_MSG)}>
              <Suspense fallback={<Loader type="points" />}>
                <Widget {...props} />
              </Suspense>
            </WidgetErrorBoundary>
          );
        } else {
          components.push(
            <WidgetErrorBoundary key={key} title={t(Labels.WIDGET_ERROR_TITLE)} message={t(Labels.WIDGET_ERROR_MSG)}>
              <Suspense fallback={<Loader type="points" />}>
                <Widget {...props} />
              </Suspense>
            </WidgetErrorBoundary>
          );
        }
      }
    });

    return components;
  };

  render() {
    const { className, recordId, config } = this.props;
    const components = this.getWidgets();
    const widgets = getPanelWidgets(config);
    const isChecking = widgets.some(widget => this.getIsVisible(widget) === undefined);

    return (
      <div className={classNames('ecos-journals-preview', className)}>
        <div className="ecos-journals-preview__container">
          {!components.length && !recordId && (
            <div className="ecos-journals-preview__empty-record">
              <EmptyWidgetsIcon />
              <span className="ecos-journals-preview__empty-record_text">{t(Labels.WIDGETS_NO_DATA)}</span>
            </div>
          )}

          {!components.length && recordId && widgets.length > 0 && !isChecking && (
            <div className="ecos-journals-preview__empty-record">
              <EmptyWidgetsIcon />
              <span className="ecos-journals-preview__empty-record_text">{t(Labels.WIDGETS_HIDDEN)}</span>
            </div>
          )}

          {!components.length && recordId && !widgets.length && (
            <div className="ecos-journals-preview__empty-widgets">
              <div className="ecos-journals-preview__empty-widgets-preview">
                <WidgetsNotSettingsIcon />
                <span className="ecos-journals-preview__empty-widgets_text">{t(Labels.EMPTY_WIDGETS)}</span>
              </div>
              <Btn className="ecos-journals-preview__empty-widgets_btn" onClick={() => WidgetService.openEditJournalWidgets()}>
                {t(Labels.SETTING)}
              </Btn>
            </div>
          )}

          {components.length > 0 && <div className="ecos-journals-preview__widgets">{components}</div>}
        </div>
      </div>
    );
  }
}

export default connect(mapStateToProps, mapDispatchToProps)(JournalsPreviewWidgets);
