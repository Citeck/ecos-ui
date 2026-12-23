import { SourcesId, SYSTEM_LIST, SystemJournals } from '@citeck/constants';
import { CONFIG_VERSION } from '@citeck/constants/dashboard';
import { ParserPredicate } from '@citeck/records-predicates';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import merge from 'lodash/merge';
import set from 'lodash/set';
import unset from 'lodash/unset';
import React, { Suspense, useState, useEffect, useMemo } from 'react';

import Filters from '@/components/journals/Filters/Filters';
import { InfoText, Loader } from '@/components/common';
import { Btn, IcoBtn } from '@/components/common/btns';
import { DialogManager } from '@/components/common/dialogs';
import { Checkbox, Select } from '@/components/common/form';
import { t } from '@/helpers/export/util';
import { goToJournalsPage } from '@/helpers/urls';
import DisplayElementService from '@/services/DisplayElementService';
import Components from '@/components/dashboard/widgets/Components';

const Labels = {
  MODAL_TITLE: 'widget-settings.title',
  MODAL_CANCEL: 'btn.cancel.label',
  MODAL_APPLY: 'btn.apply.label',
  JOURNAL_TYPE_GOTO: 'widget-settings.go-journal-types',
  DISPLAY_CONDITION_TITLE: 'widget-settings.display-condition',
  DISPLAY_CONDITION_NO_ATTR: 'widget-settings.dc-no-attributes',
  DISPLAY_CONDITION_NOT_EDITABLE: 'widget-settings.dc-not-editable',
  DISPLAY_CONDITION_NO_RULES: 'widget-settings.dc-no-rules',
  COLLAPSED_BY_DEFAULT_LABEL: 'widget-settings.collapsed-by-default',
  COLLAPSED_BY_DEFAULT_INFO: 'widget-settings.collapsed-by-default-info',
  FORM_MODE_DEFAULT_LABEL: 'widget-settings.collapsed-by-default',
  FORM_MODE_DEFAULT_INFO: 'widget-settings.collapsed-by-default-info',
  FORM_MODE_SELECT_LABEL: 'widget-settings.form-condition.label'
};

export const openWidgetSettings = props => {
  const { widget } = props;
  const hide = () => modalSettings.hide();
  const modalSettings = DialogManager.showCustomDialog({
    instance: 'widget-settings',
    title: t(Labels.MODAL_TITLE, { title: t(widget.label) }),
    body: <SettingsBody {...props} hideModal={hide} />
  });

  return modalSettings;
};

let loadedWidgetSettings = {};

const SettingsBody = props => {
  const { widget, executors, modelAttributes, hideModal, typeRef } = props;

  const propertiesOptions = get(widget, 'props.view.options', []);
  const _columns = DisplayElementService.getModelAttributesLikeColumns(modelAttributes);
  const defaultPredicate = ParserPredicate.getDefaultPredicates(_columns);

  const predicate = get(widget, 'props.config.widgetDisplayCondition');
  const [_predicate, setPredicate] = useState(predicate || defaultPredicate);
  const groups = useMemo(() => DisplayElementService.getConditionGroups(_predicate, _columns), [_predicate, modelAttributes]);
  const [individualSettings, setIndividualSettings] = useState(get(widget, ['props', 'config', CONFIG_VERSION], {}));
  const [collapsed, setCollapsed] = useState(get(widget, 'props.config.collapsed'));
  const [formMode, setFormMode] = useState(get(widget, 'props.config.formMode', get(widget, 'props.view.default')));

  // Settings that live in the root of `config` and not under CONFIG_VERSION, e.g. the form of `properties`.
  const [rootSettings, setRootSettings] = useState({});

  const onGoJournal = () => {
    DialogManager.hideAllDialogs();
    goToJournalsPage({
      journalId: SystemJournals.TYPES,
      journalsListId: SYSTEM_LIST
    });
  };
  const onApply = () => {
    const updWidget = cloneDeep(widget);

    if (!isEqual(predicate, _predicate) && !isEqual(_predicate, defaultPredicate)) {
      const condition = DisplayElementService.getCleanCondition(_predicate, _columns);

      if (condition) {
        set(updWidget, 'props.config.widgetDisplayCondition', condition);
      } else {
        unset(updWidget, 'props.config.widgetDisplayCondition');
      }
    }

    set(updWidget, ['props', 'config', CONFIG_VERSION], merge(get(updWidget, ['props', 'config', CONFIG_VERSION]), individualSettings));
    set(updWidget, 'props.config.version', CONFIG_VERSION);
    set(updWidget, 'props.config.collapsed', collapsed);
    set(updWidget, 'props.config.formMode', formMode);
    Object.assign(updWidget.props.config, rootSettings);

    executors.edit(updWidget);
    hideModal();
  };

  let IndividualWidgetSettings = loadedWidgetSettings[widget.name];

  if (!IndividualWidgetSettings) {
    IndividualWidgetSettings = Components.settings(widget.name);
    loadedWidgetSettings[widget.name] = IndividualWidgetSettings;
  }

  useEffect(() => {
    return () => {
      loadedWidgetSettings = {};
    };
  }, []);

  return (
    <>
      <Checkbox
        className="w-100"
        checked={collapsed}
        onChange={({ checked }) => setCollapsed(checked)}
        title={t(Labels.COLLAPSED_BY_DEFAULT_INFO)}
      >
        {t(Labels.COLLAPSED_BY_DEFAULT_LABEL)}
      </Checkbox>
      <InfoText className="justify-content-start pl-0 pt-0" text={t(Labels.COLLAPSED_BY_DEFAULT_INFO)} />

      {widget.props && widget.props.view && (
        <div className="ecos-ds-widget-settings mb-3">
          <label className="ecos-dashboard-settings__container-subtitle w-100">
            {t(Labels.FORM_MODE_SELECT_LABEL)}
            <Select
              value={propertiesOptions.find(i => i.value === formMode)}
              options={propertiesOptions}
              getOptionLabel={option => t(option.label)}
              onChange={({ value }) => setFormMode(value)}
            />
          </label>
        </div>
      )}

      <div className="ecos-ds-widget-settings__title">
        {t(Labels.DISPLAY_CONDITION_TITLE)}
        <IcoBtn invert icon="icon-arrow" className="ecos-btn_narrow" onClick={onGoJournal}>
          {t(Labels.JOURNAL_TYPE_GOTO)}
        </IcoBtn>
      </div>
      {isEmpty(props.modelAttributes) && <InfoText noIndents text={t(Labels.DISPLAY_CONDITION_NO_ATTR)} />}
      {!isEmpty(props.modelAttributes) && !groups && <InfoText noIndents text={t(Labels.DISPLAY_CONDITION_NOT_EDITABLE)} />}
      {!isEmpty(props.modelAttributes) && groups && (
        <Filters
          groups={groups}
          columns={_columns}
          sourceId={SourcesId.TYPE}
          className="ecos-ds-widget-settings__filter"
          textEmpty={t(Labels.DISPLAY_CONDITION_NO_RULES)}
          onChange={setPredicate}
        />
      )}

      <Suspense fallback={<Loader type="points" />}>
        <div className="mt-3">
          <IndividualWidgetSettings
            widget={individualSettings}
            onChange={setIndividualSettings}
            typeRef={typeRef}
            config={{ ...get(widget, 'props.config'), ...rootSettings }}
            onChangeConfig={changes => setRootSettings(prev => ({ ...prev, ...changes }))}
          />
        </div>
      </Suspense>

      <div className="ecos-ds-widget-settings__buttons">
        <Btn onClick={hideModal}>{t(Labels.MODAL_CANCEL)}</Btn>
        <Btn className="ecos-btn_blue" onClick={onApply}>
          {t(Labels.MODAL_APPLY)}
        </Btn>
      </div>
    </>
  );
};
