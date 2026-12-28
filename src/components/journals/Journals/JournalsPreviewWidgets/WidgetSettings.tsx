import { WidgetsKeys } from '@citeck/constants/widgets';
import { Layouts, LayoutType, LayoutTypes } from '@citeck/constants/layout';
import classNames from 'classnames';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import isFunction from 'lodash/isFunction';
import React, { Component } from 'react';
import { v4 as uuidV4 } from 'uuid';
import { connect } from 'react-redux';
import { Container } from 'reactstrap';

import { ALLOW_WIDGETS_PREVIEW, DEFAULT_TABLE_WIDGETS } from '@/components/journals/Journals/constants';

import { WidgetsConfigType } from './JournalsPreviewWidgets';
import LeftPositionWidgetsIcon from './icons/LeftPositionWidgetsIcon';
import RightPositionWidgetsIcon from './icons/RightPositionWidgetsIcon';

import { getJournalWidgetsConfig } from '@/actions/journals';
import { DashboardApi } from '@/api/dashboard';
import { JournalsApi } from '@/api/journals';
import SetWidgets from '@/components/dashboard/DashboardSettings/parts/SetWidgets';
import { DndUtils } from '@/components/common/DragAndDrop';
import { Loader, Tooltip } from '@/components/common';
import { Btn } from '@/components/common/btns';
import Components from '@/components/dashboard/widgets/Components';
import { t } from '@/helpers/export/util';
import { wrapArgs } from '@/helpers/redux';
import { getWorkspaceId } from '@/helpers/urls';
import { getEnabledWorkspaces } from '@/helpers/util';
import PageTabList from '@/services/pageTabs/PageTabList';
import { Dispatch, RootState } from '@/types/store';

import './style.scss';

interface WidgetSettingsProps {
  isLoading: boolean;
  modalRef?: React.RefObject<{ _dialog?: HTMLDivElement }>;
  onClose?: () => void;
  config: WidgetsConfigType | null;
  getJournalWidgetsConfig: (stateId: string, journalId: string) => void;
  stateId: string;
  typeRef?: string;
}

interface WidgetSettingsState {
  journalId?: string | null;
  selectedLayout?: LayoutType;
  selectedWidgets: WidgetsConfigType['widgets'];
  isLeftPositionWidgets: boolean;
  isLoading: boolean;
  modelAttributes: Array<{ id: string; name: string; type: string }>;
  isLoadingAttributes: boolean;
}

const Labels = {
  BTN_CANCEL: 'dashboard-settings.button.cancel',
  BTN_SAVE: 'dashboard-settings.button.save',
  WIDGETS_VIEW: 'widgets-settings.view.title',
  WIDGETS_PLACEMENT_PLACEHOLDER: 'widgets-settings.view.placement.placeholder',
  TOOLTIP: {
    LEFT_POSITION: 'widgets-settings.view.placement.tooltip.left-position',
    RIGHT_POSITION: 'widgets-settings.view.placement.tooltip.right-position'
  }
};

function getStateId(state: RootState) {
  const urlParams = new URLSearchParams(window.location.search);
  const journalId = urlParams.get('journalId');

  const journals = get(state, 'journals', {});
  const activeTabId = PageTabList.activeTabId;

  const keys = Object.keys(journals).filter(
    key =>
      key.includes(activeTabId) &&
      (journalId ? key.includes(journalId) : true) &&
      (getEnabledWorkspaces() ? key.includes(getWorkspaceId()) : true)
  );

  return keys.find(key => get(journals, [key, 'journalConfig', 'id']) === journalId) || '';
}

class WidgetSettings<P extends WidgetSettingsProps, S extends WidgetSettingsState> extends Component<P, S> {
  selectedLayout = Layouts.find(layout => layout.type === LayoutTypes.ONE_COLUMN);

  constructor(props: P) {
    super(props);

    const { widgets, isLeftPositionWidgets } = props.config || {};

    const urlParams = new URLSearchParams(window.location.search);
    const journalId = urlParams.get('journalId');

    const selectedWidgets = widgets
      ? widgets.map(column => DndUtils.setDndId(column))
      : [
          DndUtils.setDndId(
            DEFAULT_TABLE_WIDGETS.map(name => {
              const widget = Components.components[name];
              return {
                name,
                label: widget.label
              };
            })
          )
        ];

    this.state = {
      journalId,
      selectedWidgets,
      isLeftPositionWidgets: isLeftPositionWidgets || false,
      isLoading: false,
      modelAttributes: [],
      isLoadingAttributes: true
    } as unknown as S;
  }

  componentDidMount() {
    this.loadModelAttributes();
  }

  componentDidUpdate(prevProps: P) {
    if (prevProps.typeRef !== this.props.typeRef) {
      this.loadModelAttributes();
    }
  }

  /** The display condition of a widget is built from the attributes of the journal's type. */
  loadModelAttributes = async () => {
    const { typeRef } = this.props;

    this.setState({ isLoadingAttributes: true });

    const modelAttributes = await new DashboardApi().getModelAttributes(typeRef);

    if (typeRef === this.props.typeRef) {
      this.setState({ modelAttributes: modelAttributes || [], isLoadingAttributes: false });
    }
  };

  get availableWidgets() {
    const { selectedWidgets } = this.state;
    const activeIds = ((selectedWidgets && selectedWidgets[0]) || []).map(widget => widget.id);
    const widgets = ALLOW_WIDGETS_PREVIEW.map(name => {
      const widget = Components.components[name];
      return {
        name,
        // Several `properties` widgets make sense on one panel (each shows its own form). `SetWidgets` hides
        // what is already added by `id`, so the next one is offered under a new id.
        id: name === WidgetsKeys.PROPERTIES && activeIds.includes(name) ? uuidV4() : name,
        label: widget.label
      };
    });

    return DndUtils.setDndId(widgets);
  }

  getPositionOffset = () => {
    const { modalRef } = this.props;
    const defaultOffset = { left: 0, top: 0 };
    const modal = modalRef?.current?._dialog;

    if (!modal) {
      return defaultOffset;
    }

    const content = modal.querySelector('.modal-content');

    if (!content) {
      return defaultOffset;
    }

    const positions = content.getBoundingClientRect();

    return {
      left: -positions.left,
      top: -positions.top
    };
  };

  handleCloseSettings = () => {
    const { onClose } = this.props;

    if (isFunction(onClose)) {
      onClose();
    }
  };

  handleCheckChanges = () => {
    this.saveSettings();
  };

  handleChangePositionWidgets = (checked: boolean) => {
    this.setState({ isLeftPositionWidgets: checked });
  };

  renderLoader() {
    const { isLoading, isLoadingAttributes } = this.state;

    if (isLoading || isLoadingAttributes) {
      return <Loader height={100} width={100} className="ecos-dashboard-settings__loader-wrapper" blur />;
    }

    return null;
  }

  saveSettings = () => {
    const { stateId } = this.props;
    const { journalId, selectedWidgets, isLeftPositionWidgets } = this.state;

    this.setState({ isLoading: true });

    JournalsApi.saveConfigWidgets({
      journalId: journalId || '',
      config: {
        widgets: selectedWidgets,
        isLeftPositionWidgets
      }
    })
      .then(() => {
        this.handleCloseSettings();
        if (journalId && stateId) {
          this.props.getJournalWidgetsConfig(stateId, journalId);
          this.setState({ isLoading: false });
        }
      })
      .catch(() => this.setState({ isLoading: false }));
  };

  renderWidgetsBlock = () => {
    let selectedWidgets = cloneDeep(this.state.selectedWidgets);

    const setData = (data: WidgetsConfigType['widgets']) => {
      selectedWidgets = data;
      this.setState({ selectedWidgets });
    };

    return (
      <div className="ecos-dashboard-settings__container">
        <SetWidgets
          availableWidgets={this.availableWidgets}
          activeWidgets={selectedWidgets}
          activeLayout={this.selectedLayout || {}}
          columns={this.selectedLayout?.columns || []}
          setData={setData}
          typeRef={this.props.typeRef}
          modelAttributes={this.state.modelAttributes}
          positionAdjustment={this.getPositionOffset}
          isMobile
        />
      </div>
    );
  };

  renderButtons() {
    return (
      <div className="ecos-dashboard-settings__actions">
        <Btn className="ecos-btn_x-step_10" onClick={this.handleCloseSettings}>
          {t(Labels.BTN_CANCEL)}
        </Btn>
        <Btn className="ecos-btn_blue ecos-btn_hover_light-blue" onClick={this.handleCheckChanges}>
          {t(Labels.BTN_SAVE)}
        </Btn>
      </div>
    );
  }

  renderViews() {
    const { isLeftPositionWidgets } = this.state;
    const tooltipTargetId = (position: 'left' | 'right') => `ecos-journals-preview--${position}`;

    return (
      <div>
        <h5 className="ecos-dashboard-settings__container-title">{t(Labels.WIDGETS_VIEW)}</h5>
        <div className="ecos-journals-preview__settings-modal-view">
          <Tooltip target={tooltipTargetId('left')} text={t(Labels.TOOLTIP.LEFT_POSITION)} uncontrolled>
            <div
              id={tooltipTargetId('left')}
              onClick={() => this.handleChangePositionWidgets(true)}
              className={classNames('ecos-journals-preview__settings-modal-view_icon', {
                selected: isLeftPositionWidgets
              })}
            >
              <LeftPositionWidgetsIcon />
            </div>
          </Tooltip>
          <Tooltip target={tooltipTargetId('right')} text={t(Labels.TOOLTIP.RIGHT_POSITION)} uncontrolled>
            <div
              id={tooltipTargetId('right')}
              onClick={() => this.handleChangePositionWidgets(false)}
              className={classNames('ecos-journals-preview__settings-modal-view_icon', {
                selected: !isLeftPositionWidgets
              })}
            >
              <RightPositionWidgetsIcon />
            </div>
          </Tooltip>
        </div>
      </div>
    );
  }

  render() {
    return (
      <Container className="ecos-dashboard-settings ecos-dashboard-settings_modal ecos-journals-preview__modal">
        {this.renderLoader()}
        {this.renderViews()}
        {/* The items of the list do not rerender when the attributes arrive, so the list waits for them. */}
        {!this.state.isLoadingAttributes && this.renderWidgetsBlock()}
        {this.renderButtons()}
      </Container>
    );
  }
}

export const mapStateToProps = (state: RootState): Pick<WidgetSettingsProps, 'config' | 'stateId' | 'typeRef'> => {
  const stateId = getStateId(state);
  const journalState = get(state, ['journals', stateId], {});

  return {
    config: get(journalState, 'widgetsConfig', null),
    typeRef: get(journalState, 'journalConfig.typeRef'),
    stateId
  };
};

export const mapDispatchToProps = (dispatch: Dispatch): Pick<WidgetSettingsProps, 'getJournalWidgetsConfig'> => {
  return {
    getJournalWidgetsConfig: (stateId, journalId) => {
      const w = wrapArgs(stateId);
      dispatch(getJournalWidgetsConfig(w(journalId)));
    }
  };
};

export default connect(mapStateToProps, mapDispatchToProps)(WidgetSettings);
