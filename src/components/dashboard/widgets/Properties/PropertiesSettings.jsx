import get from 'lodash/get';
import isEqual from 'lodash/isEqual';
import PropTypes from 'prop-types';
import React from 'react';
import { connect } from 'react-redux';

import { getFormList } from '@/actions/properties';
import { t } from '@/helpers/util';
import { Btn } from '@/components/common/btns';
import { Caption } from '@/components/common/form';

import FormSettings from './FormSettings';

import './style.scss';

const Labels = {
  SETTINGS_TITLE: 'properties-widget.settings.title',
  SETTINGS_BTN_CANCEL: 'properties-widget.settings.btn.cancel',
  SETTINGS_BTN_SAVE: 'properties-widget.settings.btn.save'
};

class PropertiesSettings extends React.Component {
  static propTypes = {
    record: PropTypes.string,
    stateId: PropTypes.string,
    config: PropTypes.object,
    onSave: PropTypes.func,
    onCancel: PropTypes.func
  };

  static defaultProps = {
    config: {}
  };

  constructor(props) {
    super(props);

    this.state = this.getSettings(props);
  }

  componentDidMount() {
    const { stateId, record } = this.props;

    this.props.getFormList({ stateId, record });
  }

  componentDidUpdate(prevProps) {
    const settings = this.getSettings(this.props);

    // The same settings can be changed from outside, in the dialog of the panel.
    if (!isEqual(this.getSettings(prevProps), settings)) {
      this.setState(settings);
    }
  }

  getSettings({ config }) {
    return {
      formId: get(config, 'formId') || null,
      titleAsFormName: Boolean(get(config, 'titleAsFormName')),
      showValidationInViewMode: Boolean(get(config, 'showValidationInViewMode'))
    };
  }

  onChange = changes => {
    this.setState(changes);
  };

  onCancel = () => {
    this.props.onCancel();
  };

  onSave = () => {
    const { formId, titleAsFormName, showValidationInViewMode } = this.state;

    this.props.onSave({ ...this.props.config, formId, titleAsFormName, showValidationInViewMode });
  };

  render() {
    const { forms, isLoading } = this.props;

    return (
      <div className="ecos-properties-settings">
        <Caption middle className="ecos-properties-settings__title">
          {t(Labels.SETTINGS_TITLE)}
        </Caption>
        <div className="ecos-properties-settings__block">
          <FormSettings forms={forms} isLoading={isLoading} value={this.state} onChange={this.onChange} />
        </div>
        <div className="ecos-properties-settings__buttons">
          <Btn className="ecos-btn_hover_light-blue" onClick={this.onCancel}>
            {t(Labels.SETTINGS_BTN_CANCEL)}
          </Btn>
          <Btn className="ecos-btn_blue ecos-btn_hover_light-blue" onClick={this.onSave}>
            {t(Labels.SETTINGS_BTN_SAVE)}
          </Btn>
        </div>
      </div>
    );
  }
}

const mapStateToProps = (state, context) => {
  const stateCurrent = get(state, ['properties', context.stateId], {});

  return {
    forms: get(stateCurrent, 'forms.list', []),
    isLoading: get(stateCurrent, 'forms.isLoading', false)
  };
};

const mapDispatchToProps = dispatch => ({
  getFormList: payload => dispatch(getFormList(payload))
});

export default connect(mapStateToProps, mapDispatchToProps)(PropertiesSettings);
