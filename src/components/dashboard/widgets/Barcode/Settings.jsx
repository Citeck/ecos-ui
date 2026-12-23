import { SourcesId } from '@citeck/constants';
import { ParserPredicate } from '@citeck/records-predicates';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isEqualWith from 'lodash/isEqualWith';
import uniqueId from 'lodash/uniqueId';
import PropTypes from 'prop-types';
import React, { Component } from 'react';
import { Col, Row } from 'reactstrap';

import { InfoText } from '@/components/common';
import { Btn } from '@/components/common/btns';
import { Caption, Input, Label, Select } from '@/components/common/form';
import Filters from '@/components/journals/Filters/Filters';
import { normalizePrintSettings, parsePrintNumber, validatePrintSettings } from '@/dto/barcodePrint';
import { objectCompare, t } from '@/helpers/util';
import DisplayElementService from '@/services/DisplayElementService';

const Labels = {
  TITLE: 'barcode-widget.settings.title',
  DONE_BUTTON: 'btn.done.label',
  CANCEL_BUTTON: 'btn.cancel.label',
  BTN_GENERATE_NEW: 'barcode-widget.btn.generate-new',
  DISPLAY_CONDITION_TITLE: 'widget-settings.display-condition.element-title',
  DISPLAY_CONDITION_NO_ATTR: 'widget-settings.dc-no-attributes',
  DISPLAY_CONDITION_NOT_EDITABLE: 'widget-settings.dc-not-editable',
  DISPLAY_CONDITION_NO_RULES: 'widget-settings.dc-no-rules',
  CODE_TYPE: 'barcode-widget.settings.code-type.label',
  PRINT_SET: 'barcode-widget.settings.print-settings.label',
  SCALE: 'barcode-widget.settings.scale.label',
  MARGINS: 'barcode-widget.settings.margins.label',
  LEFT: 'barcode-widget.settings.margin-left.label',
  RIGHT: 'barcode-widget.settings.margin-right.label',
  TOP: 'barcode-widget.settings.margin-top.label',
  BOTTOM: 'barcode-widget.settings.margin-bottom.label',
  MM: 'barcode-widget.settings.mm.label'
};

class Settings extends Component {
  static propTypes = {
    settings: PropTypes.object,
    printSettings: PropTypes.object,
    isLegacy: PropTypes.bool,
    displayCondition: PropTypes.object,
    allowedTypes: PropTypes.array,
    onSave: PropTypes.func,
    onCancel: PropTypes.func
  };

  static defaultProps = {
    settings: {},
    isLegacy: true,
    allowedTypes: [],
    onSave: () => null,
    onCancel: () => null
  };

  constructor(props) {
    super(props);

    this.printFieldId = uniqueId('barcode-print-');
    this.state = {
      printSettings: normalizePrintSettings(props.printSettings),
      type: props.allowedTypes.find(type => type.value === props.settings.type) || {},
      scale: get(props, 'settings.scale', 100),
      top: get(props, 'settings.top', 0),
      right: get(props, 'settings.right', 0),
      bottom: get(props, 'settings.bottom', 0),
      left: get(props, 'settings.left', 0),
      dcGenerateNew: this.getPredicate(get(props, 'displayCondition.btnGenerateNew'))
    };
  }

  componentDidUpdate(prevProps, prevState, snapshot) {
    const { allowedTypes, settings, printSettings, displayCondition } = this.props;

    if (!isEqual(printSettings, prevProps.printSettings)) {
      this.setState({ printSettings: normalizePrintSettings(printSettings) });
    }

    if (!isEqualWith(allowedTypes, prevProps.allowedTypes, isEqual)) {
      this.setType();
    }

    if (!objectCompare(settings, prevProps.settings)) {
      this.setSettings();
    }

    if (!isEqual(displayCondition, prevProps.displayCondition)) {
      this.setState({ dcGenerateNew: this.getPredicate(get(displayCondition, 'btnGenerateNew')) });
    }
  }

  setType(props = this.props) {
    this.setState({
      type: props.allowedTypes.find(type => type.value === props.settings.type) || {}
    });
  }

  setSettings(props = this.props) {
    this.setState({
      scale: get(props, 'settings.scale', 100),
      top: get(props, 'settings.top', 0),
      right: get(props, 'settings.right', 0),
      bottom: get(props, 'settings.bottom', 0),
      left: get(props, 'settings.left', 0)
    });
  }

  get columns() {
    return DisplayElementService.getModelAttributesLikeColumns(this.props.modelAttributes);
  }

  getNumber(value = '') {
    if (typeof value !== 'string') {
      return 0;
    }

    return parseInt(value.replace(/\D/g, ''), 10);
  }

  getPredicate(predicate) {
    return predicate || ParserPredicate.getDefaultPredicates(this.columns);
  }

  handleChangeScale = event => {
    const scale = get(event, 'target.value', '');

    this.setState({ scale: this.getNumber(scale) || 0 });
  };

  handleChangePosition = (event, position) => {
    const value = get(event, 'target.value', '');

    this.setState({ [position]: this.getNumber(value) || 0 });
  };

  onChangeCondition = dcGenerateNew => {
    this.setState({ dcGenerateNew });
  };

  handleCancel = () => {
    const { onCancel } = this.props;

    if (typeof onCancel === 'function') {
      onCancel();
    }
  };

  /** A condition the editor cannot show is not touched. */
  getConditionToSave() {
    const { dcGenerateNew } = this.state;
    const { columns } = this;

    return DisplayElementService.getConditionGroups(dcGenerateNew, columns)
      ? DisplayElementService.getCleanCondition(dcGenerateNew, columns)
      : dcGenerateNew;
  }

  handleSave = () => {
    const btnGenerateNew = this.getConditionToSave();
    const { onSave, isLegacy } = this.props;

    if (!isLegacy) {
      const settings = { ...this.state.printSettings, version: 1, pageFormat: 'A4' };
      if (Object.keys(validatePrintSettings(settings)).length) {
        return;
      }
      for (const key of ['scalePercent', 'offsetLeftMm', 'offsetTopMm']) {
        settings[key] = parsePrintNumber(settings[key]);
      }
      onSave(settings, { btnGenerateNew });
      return;
    }

    if (typeof onSave === 'function') {
      const { type, scale, top, left, right, bottom } = this.state;

      onSave(
        {
          scale,
          top,
          left,
          right,
          bottom,
          type: get(type, 'value', '')
        },
        {
          btnGenerateNew
        }
      );
    }
  };

  renderModernPrintSettings() {
    const { printSettings } = this.state;
    const errors = validatePrintSettings({ ...printSettings, version: 1, pageFormat: 'A4' });
    const unsupported = validatePrintSettings(printSettings).schema;
    return (
      <div>
        <div className="ecos-barcode-settings__section-name ecos-barcode-settings__section-name_s">{t('barcode-widget.print.page-a4')}</div>
        <p>{t('barcode-widget.print.explanation')}</p>
        {unsupported && <p role="alert">{t('barcode-widget.print.schema-repair')}</p>}
        {['scalePercent', 'offsetLeftMm', 'offsetTopMm'].map(key => {
          const id = `${this.printFieldId}-${key}`;
          return (
            <div className="ecos-barcode-settings__group" key={key}>
              <Label htmlFor={id} className="ecos-barcode-settings__label">
                {t(`barcode-widget.print.field.${key}`)}
              </Label>
              <Input
                id={id}
                align="right"
                inputMode="decimal"
                value={printSettings[key] ?? ''}
                needValidCheck
                isValid={!errors[key]}
                aria-invalid={!!errors[key]}
                aria-describedby={errors[key] ? `${id}-error` : undefined}
                onChange={event => {
                  const value = event.target.value;
                  this.setState(state => ({ printSettings: { ...state.printSettings, [key]: value } }));
                }}
              />
              {errors[key] && (
                <div id={`${id}-error`} className="ecos-barcode__error" role="alert">
                  {t(errors[key])}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  renderLegacyPrintSettings() {
    const { scale, top, left, right, bottom } = this.state;
    return (
      <>
        <div className="ecos-barcode-settings__group ecos-barcode-settings__group_parts">
          <div className="ecos-barcode-settings__group-part ecos-barcode-settings__group-part_greedy">
            <Label htmlFor="scale" className="ecos-barcode-settings__label">
              {t(Labels.SCALE)}
            </Label>
            <Input id="scale" align="right" value={scale} onChange={this.handleChangeScale} />
          </div>
          <div className="ecos-barcode-settings__group-part">
            <span className="ecos-barcode-settings__percent">%</span>
          </div>
        </div>

        <div className="ecos-barcode-settings__section-name ecos-barcode-settings__section-name_s">{t(Labels.MARGINS)}</div>
        <div className="ecos-barcode-settings__group">
          <Row>
            <Col>
              <div className="ecos-barcode-settings__group ecos-barcode-settings__group_parts">
                <div className="ecos-barcode-settings__group-part ecos-barcode-settings__group-part_greedy">
                  <Label htmlFor="left" className="ecos-barcode-settings__label">
                    {t(Labels.LEFT)}
                  </Label>
                  <Input id="left" align="right" value={left} onChange={e => this.handleChangePosition(e, 'left')} />
                </div>
                <div className="ecos-barcode-settings__group-part">
                  <span className="ecos-barcode-settings__percent">{t(Labels.MM)}</span>
                </div>
              </div>
            </Col>

            <Col>
              <div className="ecos-barcode-settings__group ecos-barcode-settings__group_parts">
                <div className="ecos-barcode-settings__group-part ecos-barcode-settings__group-part_greedy">
                  <Label htmlFor="right" className="ecos-barcode-settings__label">
                    {t(Labels.RIGHT)}
                  </Label>
                  <Input id="right" align="right" value={right} onChange={e => this.handleChangePosition(e, 'right')} />
                </div>
                <div className="ecos-barcode-settings__group-part">
                  <span className="ecos-barcode-settings__percent">{t(Labels.MM)}</span>
                </div>
              </div>
            </Col>
          </Row>

          <Row>
            <Col>
              <div className="ecos-barcode-settings__group ecos-barcode-settings__group_parts">
                <div className="ecos-barcode-settings__group-part ecos-barcode-settings__group-part_greedy">
                  <Label htmlFor="top" className="ecos-barcode-settings__label">
                    {t(Labels.TOP)}
                  </Label>
                  <Input id="top" align="right" value={top} onChange={e => this.handleChangePosition(e, 'top')} />
                </div>
                <div className="ecos-barcode-settings__group-part">
                  <span className="ecos-barcode-settings__percent">{t(Labels.MM)}</span>
                </div>
              </div>
            </Col>

            <Col>
              <div className="ecos-barcode-settings__group ecos-barcode-settings__group_parts">
                <div className="ecos-barcode-settings__group-part ecos-barcode-settings__group-part_greedy">
                  <Label htmlFor="bottom" className="ecos-barcode-settings__label">
                    {t(Labels.BOTTOM)}
                  </Label>
                  <Input id="bottom" align="right" value={bottom} onChange={e => this.handleChangePosition(e, 'bottom')} />
                </div>
                <div className="ecos-barcode-settings__group-part">
                  <span className="ecos-barcode-settings__percent">{t(Labels.MM)}</span>
                </div>
              </div>
            </Col>
          </Row>
        </div>
      </>
    );
  }

  render() {
    const { allowedTypes, modelAttributes } = this.props;
    const { type, dcGenerateNew } = this.state;
    const conditionGroups = DisplayElementService.getConditionGroups(dcGenerateNew, this.columns);

    return (
      <div className="ecos-barcode-settings">
        <Caption middle className="ecos-doc-constructor-settings__title">
          {t(Labels.TITLE)}
        </Caption>
        {this.props.isLegacy && (
          <div className="ecos-barcode-settings__group">
            <Label htmlFor="codeType" className="ecos-barcode-settings__label">
              {t(Labels.CODE_TYPE)}
            </Label>
            <Select options={allowedTypes} value={type} />
          </div>
        )}
        <div className="ecos-barcode-settings__group">
          <Label htmlFor="displayCondition1" className="ecos-barcode-settings__label">
            {t(Labels.DISPLAY_CONDITION_TITLE, { title: t(Labels.BTN_GENERATE_NEW) })}
          </Label>
          {isEmpty(modelAttributes) && <InfoText noIndents text={t(Labels.DISPLAY_CONDITION_NO_ATTR)} />}
          {!isEmpty(modelAttributes) && !conditionGroups && <InfoText noIndents text={t(Labels.DISPLAY_CONDITION_NOT_EDITABLE)} />}
          {!isEmpty(modelAttributes) && conditionGroups && (
            <Filters
              groups={conditionGroups}
              columns={this.columns}
              sourceId={SourcesId.TYPE}
              textEmpty={t(Labels.DISPLAY_CONDITION_NO_RULES)}
              onChange={this.onChangeCondition}
              className="ecos-barcode-settings__filters"
            />
          )}
        </div>
        <div className="ecos-barcode-settings__section-name">{t(Labels.PRINT_SET)}</div>
        {this.props.isLegacy ? this.renderLegacyPrintSettings() : this.renderModernPrintSettings()}

        <div className="ecos-barcode-settings__footer">
          <Btn onClick={this.handleCancel} className="">
            {t(Labels.CANCEL_BUTTON)}
          </Btn>
          <Btn
            onClick={this.handleSave}
            className="ecos-btn_blue"
            disabled={
              !this.props.isLegacy &&
              Object.keys(validatePrintSettings({ ...this.state.printSettings, version: 1, pageFormat: 'A4' })).length > 0
            }
          >
            {t(Labels.DONE_BUTTON)}
          </Btn>
        </div>
      </div>
    );
  }
}

export default Settings;
