import PropTypes from 'prop-types';
import React from 'react';

import { InfoText } from '@/components/common';
import { IcoBtn } from '@/components/common/btns';
import { Checkbox, Dropdown } from '@/components/common/form';
import { t } from '@/helpers/util';

import './style.scss';

const Labels = {
  DISPLAYED_PROPERTIES: 'properties-widget.settings.displayed-properties',
  DEFAULT_FORM: 'properties-widget.settings.default-form',
  FORM_NOT_EXISTED: 'properties-widget.settings.form-not-existed-in-list',
  FORMS_NOT_LOADED: 'properties-widget.settings.forms-not-loaded',
  TITLE_AS_FORM_NAME: 'properties-widget.settings.title-as-form-name',
  SHOW_VALIDATION_IN_VIEW_MODE: 'properties-widget.settings.show-validation-in-view-mode'
};

/** Which form the widget shows and how. Shared by the widget's own settings and by the settings of its container. */
const FormSettings = ({ forms = [], isLoading = false, isFailed = false, value, onChange }) => {
  const { formId = null, titleAsFormName = false, showValidationInViewMode = false } = value || {};
  const options = [{ id: null, title: t(Labels.DEFAULT_FORM) }, ...forms];
  const isExist = options.some(form => form.id === (formId || null));

  return (
    <>
      <div className="ecos-properties-settings__subtitle">{t(Labels.DISPLAYED_PROPERTIES)}</div>
      <div className="ecos-properties-settings__form-list">
        <Dropdown
          source={options}
          value={formId || null}
          valueField={'id'}
          titleField={'title'}
          onChange={form => onChange({ formId: form.id || null })}
          hideSelected
          hasEmpty
          className="ecos-properties-settings__form-list-dropdown"
          toggleClassName="ecos-properties-settings__form-list-toggle"
          full
        >
          <IcoBtn invert icon="icon-small-down" className="ecos-properties-settings__form-list-btn" loading={isLoading} />
        </Dropdown>
      </div>
      {isFailed && <InfoText text={t(Labels.FORMS_NOT_LOADED)} type="warn" noIndents className="ecos-properties-settings__msg" />}
      {!isLoading && !isFailed && !isExist && (
        <InfoText text={t(Labels.FORM_NOT_EXISTED)} type="warn" noIndents className="ecos-properties-settings__msg" />
      )}

      <div className="ecos-properties-settings__checkbox-block">
        <Checkbox
          checked={Boolean(titleAsFormName)}
          onChange={({ checked }) => onChange({ titleAsFormName: checked })}
          className="ecos-checkbox_flex"
        >
          {t(Labels.TITLE_AS_FORM_NAME)}
        </Checkbox>
      </div>
      <div className="ecos-properties-settings__checkbox-block">
        <Checkbox
          checked={Boolean(showValidationInViewMode)}
          onChange={({ checked }) => onChange({ showValidationInViewMode: checked })}
          className="ecos-checkbox_flex"
        >
          {t(Labels.SHOW_VALIDATION_IN_VIEW_MODE)}
        </Checkbox>
      </div>
    </>
  );
};

FormSettings.propTypes = {
  forms: PropTypes.arrayOf(PropTypes.shape({ id: PropTypes.string, title: PropTypes.string })),
  isLoading: PropTypes.bool,
  isFailed: PropTypes.bool,
  value: PropTypes.shape({
    formId: PropTypes.string,
    titleAsFormName: PropTypes.bool,
    showValidationInViewMode: PropTypes.bool
  }),
  onChange: PropTypes.func.isRequired
};

export default FormSettings;
