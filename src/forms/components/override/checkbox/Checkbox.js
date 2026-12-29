import { DEFAULT_LABEL_POSITION } from '@citeck/constants/forms';
import FormIOCheckBoxComponent from 'formiojs/components/checkbox/Checkbox';
import get from 'lodash/get';
import has from 'lodash/has';
import isEmpty from 'lodash/isEmpty';
import isString from 'lodash/isString';
import set from 'lodash/set';
import unset from 'lodash/unset';

import Base from '../base/Base';

import { getBool, getMLValue, t } from '@/helpers/util';

const autoInitializedKeys = new WeakMap();

const isAutoInitializedKey = (data, key) => {
  if (!data || typeof data !== 'object' || !key) {
    return false;
  }

  const keys = autoInitializedKeys.get(data);

  return Boolean(keys && keys.has(key));
};

const setAutoInitializedKey = (data, key, isAuto) => {
  if (!data || typeof data !== 'object' || !key) {
    return;
  }

  if (isAuto) {
    let keys = autoInitializedKeys.get(data);

    if (!keys) {
      keys = new Set();
      autoInitializedKeys.set(data, keys);
    }

    keys.add(key);
    return;
  }

  const keys = autoInitializedKeys.get(data);

  if (keys) {
    keys.delete(key);

    if (keys.size === 0) {
      autoInitializedKeys.delete(data);
    }
  }
};

export default class CheckBoxComponent extends FormIOCheckBoxComponent {
  static schema(...extend) {
    return FormIOCheckBoxComponent.schema(
      {
        hasThreeStates: false,
        defaultValue: false,
        labelPosition: 'left-left'
      },
      ...extend
    );
  }

  _beforeState;

  constructor(component, options, data) {
    super(component, options, data);

    this._isRestoringValue = false;
    this._setExplicitValueState(this._hasExplicitInitialData(this.data), this.data);
  }

  get isTwoStateCheckbox() {
    return !this.hasThreeStates && !this.isRadioCheckbox;
  }

  _setExplicitValueState(isExplicit, data = this.data) {
    const hasExplicitValue = Boolean(isExplicit);

    this._hasExplicitValue = hasExplicitValue;

    if (this.isTwoStateCheckbox) {
      setAutoInitializedKey(data, this.key, !hasExplicitValue);
    }
  }

  _hasExplicitInitialData(data) {
    if (!this.isTwoStateCheckbox || !data || !this.key || !has(data, this.key) || isAutoInitializedKey(data, this.key)) {
      return false;
    }

    const value = get(data, this.key);

    return value !== null && value !== undefined;
  }

  get defaultValue() {
    if (this.isRadioCheckbox) {
      return '';
    }

    let defaultValue = this.emptyValue;

    if (this.hasThreeStates) {
      defaultValue = this.getValueByString(get(this.component, 'defaultValue', null));

      if (this.component.customDefaultValue) {
        const customDefaultValue = this.evaluate(this.component.customDefaultValue, {}, 'value');

        defaultValue = this.getValueByString(customDefaultValue !== undefined ? customDefaultValue : null);
      }

      return defaultValue;
    }

    if (this.component.defaultValue) {
      defaultValue = (this.component.defaultValue || false).toString() === 'true';
    }

    if (this.component.customDefaultValue) {
      const customDefaultValue = this.evaluate(this.component.customDefaultValue, {}, 'value');

      defaultValue = (customDefaultValue || false).toString() === 'true';
    }

    return defaultValue;
  }

  get dataValue() {
    if (!this.key) {
      return this.emptyValue;
    }

    if (!this.hasValue()) {
      if (this.isTwoStateCheckbox) {
        this._setExplicitValueState(false);
      }

      this.dataValue = this.component.multiple ? [] : this.emptyValue;
    }

    const value = get(this.data, this.key);

    if (this.isRadioCheckbox) {
      set(this.data, this.component.key, value === this.component.value);
    }

    return value;
  }

  set dataValue(value) {
    if (!this.key) {
      return value;
    }

    if (this.hasThreeStates) {
      if (value === undefined) {
        unset(this.data, this.key);
      } else {
        set(this.data, this.key, value);
      }

      this.checkState(value);

      return value;
    }

    if (value === null || value === undefined) {
      unset(this.data, this.key);
    } else {
      set(this.data, this.key, value);
    }

    if (this.isRadioCheckbox) {
      set(this.data, this.component.key, value === this.component.value);

      this.setCheckedState(value);
    }

    return value;
  }

  get defaultSchema() {
    return CheckBoxComponent.schema();
  }

  get hasThreeStates() {
    return this.component.hasThreeStates;
  }

  errorMessage(type) {
    if (type === 'required') {
      return t('ecos.forms.checkbox.required', { field: getMLValue(this.component.label) });
    }

    return super.errorMessage(type);
  }

  isEmpty(value) {
    if (this.isRadioCheckbox) {
      return super.isEmpty(value);
    }

    if (this.hasThreeStates) {
      return value === null || value === undefined;
    }

    // Both boolean values are answers; only a radio uses false for an unselected choice.
    return value === false ? false : super.isEmpty(value);
  }

  setInputLabelStyle(label) {
    const span = this.labelSpan;

    span.className = `form-check-label__span form-check-label__span_position-${this.component.labelPosition}`;

    return super.setInputLabelStyle(label);
  }

  createElement() {
    const className = ['form-check', this.className];

    if (!this.labelIsHidden()) {
      className.push(this.component.inputType || 'checkbox');
    }

    if (['left-right', 'right-right'].includes(this.component.labelPosition)) {
      className.push('formio-component-checkbox_right');
    }

    // If the element is already created, don't recreate.
    if (this.element) {
      //update class for case when Logic changed container class (customClass)
      this.element.className = className.join(' ');
      return this.element;
    }

    this.element = this.ce('div', {
      id: this.id,
      class: className.join(' ')
    });
    this.element.component = this;
  }

  getValueByString = data => {
    let value;

    switch (`${data === undefined ? null : data}`) {
      case 'true':
      case '1':
      case 'on':
        value = true;
        break;
      case 'false':
        value = false;
        break;
      case 'null':
        value = null;
        break;
      default:
        value = '';
    }

    return value;
  };

  build() {
    super.build();

    this.createInlineEditSaveAndCancelButtons();
    this.checkState(this.defaultValue, true);
  }

  restoreValue() {
    this._isRestoringValue = true;
    try {
      return super.restoreValue();
    } finally {
      this._isRestoringValue = false;
    }
  }

  clearOnHide(show) {
    this._isRestoringValue = true;
    try {
      return super.clearOnHide(show);
    } finally {
      this._isRestoringValue = false;
      if (!show && this.component.clearOnHide !== false && !this.options.readOnly) {
        this._setExplicitValueState(false);
        this.calculatedValue = undefined;
      }
    }
  }

  resetValue() {
    this._isRestoringValue = true;
    try {
      return super.resetValue();
    } finally {
      this._isRestoringValue = false;
      this._setExplicitValueState(false);
      this.calculatedValue = undefined;
    }
  }

  setValue(value, flags) {
    const resolvedFlags = this.getFlags.apply(this, arguments);

    if (this.isTwoStateCheckbox && !this._isRestoringValue) {
      if (resolvedFlags.fromCalculateValue) {
        this._setExplicitValueState(false);
      } else if (!resolvedFlags.noExplicitValue) {
        if (resolvedFlags.fromDefault) {
          this._setExplicitValueState(false);
          this.calculatedValue = undefined;
        } else {
          const hasExplicitValue = value !== null && value !== undefined;

          this._setExplicitValueState(hasExplicitValue);

          if (!hasExplicitValue) {
            this.calculatedValue = undefined;
          }
        }
      }
    }

    return super.setValue(value, resolvedFlags);
  }

  checkState(state, needUpdate) {
    if (!this.hasThreeStates) {
      return;
    }

    const value = this.setElementState(state);

    if (needUpdate && this._beforeState === undefined && this._beforeState !== state) {
      this.dataValue = state;
    }

    this._beforeState = value;

    if (this.input) {
      this.input.checked = value;
      this.input.value = value;
    }

    if (this.labelSpan && isString(value)) {
      this.labelSpan.setAttribute('title', value);
    }
  }

  setupValueElement(element) {
    if (this.component.unreadable) {
      this.setUnreadableLabel(element);
      return;
    }

    const value = this.getValue();
    element.innerHTML = value ? t('boolean.yes') : t('boolean.no');
  }

  getValueAt(index) {
    if (this.hasThreeStates) {
      return this.dataValue;
    }

    return super.getValueAt(index);
  }

  setCheckedState(value) {
    // Cause: https://citeck.atlassian.net/browse/ECOSUI-1854
    value = getBool(value);

    if (this.hasThreeStates) {
      const newValue = this.getValueByString(value);

      if (this.input) {
        this.input.checked = newValue;
        this.input.value = newValue;
      }

      return newValue;
    }

    return super.setCheckedState(value);
  }

  updateVisible = () => {
    applyCheckboxVisibility(this);
  };

  // TODO delete when will fixed in new formiojs version
  updateValue(flags, value) {
    this.updateVisible();

    if (this.hasThreeStates) {
      if (!flags.modified && value === undefined) {
        return;
      }

      let newValue;

      if (value !== undefined) {
        newValue = this.getValueByString(value);
      } else {
        /**
         * value change logic:
         * true => false => null => etc by circle
         */
        switch (this._beforeState) {
          case null:
            newValue = true;
            break;
          case true:
            newValue = false;
            break;
          case false:
          default:
            newValue = null;
        }
      }

      this.setElementState(newValue);

      const changed = newValue !== undefined ? this.hasChanged(newValue, this.dataValue) : false;

      this._beforeState = newValue;
      this.dataValue = newValue;
      this.updateOnChange(flags, changed);

      if (this.viewOnly) {
        this.updateViewOnlyValue();
      }

      if (this.input) {
        this.input.checked = newValue;
        this.input.value = newValue;
      }

      if (this.labelSpan && isString(newValue)) {
        this.labelSpan.setAttribute('title', newValue);
      }

      return changed;
    }

    if (this.isRadioCheckbox) {
      if (value === undefined && get(this.input, 'checked')) {
        // Force all siblings elements in radio group to unchecked
        this.getRadioGroupItems()
          .filter(c => c !== this && c.input.checked)
          .forEach(c => (c.input.checked = false));

        value = this.component.value;
      } else {
        value = this.getRadioGroupValue();
      }
    } else if (flags && flags.modified && get(this.input, 'checked') && value === undefined) {
      value = true;
    }

    if (this.isTwoStateCheckbox && (get(flags, 'modified') || get(flags, 'changeByUser'))) {
      this._setExplicitValueState(true);
    }

    const changed = Base.prototype.updateValue.call(this, flags, value);

    // it's fix
    if (!this.input) {
      return changed;
    }

    if (get(this.input, 'checked')) {
      this.input.setAttribute('checked', true);
      this.addClass(this.element, 'checkbox-checked');
    } else {
      this.input.removeAttribute('checked');
      this.removeClass(this.element, 'checkbox-checked');
    }

    return changed;
  }

  setElementState(state) {
    switch (`${state}`) {
      case 'null':
        this.removeClass(this.element, 'checkbox-checked');
        this.removeClass(this.element, 'checkbox-checked_cross');
        return null;
      case 'true':
        this.addClass(this.element, 'checkbox-checked');
        this.removeClass(this.element, 'checkbox-checked_cross');
        return true;
      case 'false':
        this.addClass(this.element, 'checkbox-checked');
        this.addClass(this.element, 'checkbox-checked_cross');
        return false;
      default:
        return this.setElementState(this.hasThreeStates ? null : false);
    }
  }

  createLabel(...params) {
    if (['right', 'left'].some(p => p === this.component.labelPosition)) {
      this.component.labelPosition = this.defaultSchema.labelPosition;
    }

    super.createLabel(...params);

    this.addClass(this.labelElement, 'form-check-label_' + (this.component.labelPosition || DEFAULT_LABEL_POSITION));

    if (this.component.tooltip) {
      this.addClass(this.labelElement, 'form-check-label_has-tip');
    }

    if (this.labelSpan) {
      this.addClass(this.labelSpan, 'form-check-text');
    }

    if (this.labelOnTheTopOrLeft() && this.labelSpan) {
      const child = this.labelElement.removeChild(this.labelSpan);
      this.labelElement.appendChild(child);
    }

    if (this.labelSpan && this.labelSpan.innerText) {
      this.labelSpan.innerHTML = this.labelSpan.innerText;
    }
  }
}

export function applyCheckboxVisibility(ctx) {
  if (ctx.options.builder || isEmpty(get(ctx.component, 'logic'))) {
    return;
  }

  const shouldBeHidden = !!ctx.component.hidden || ctx._visible === false;
  const isCurrentlyHidden = !!get(ctx.element, 'hidden');

  if (shouldBeHidden !== isCurrentlyHidden && ctx.element) {
    if (shouldBeHidden) {
      ctx.element.setAttribute('hidden', true);
      ctx.element.style.visibility = 'hidden';
      ctx.element.style.position = 'absolute';
    } else if (
      ctx.parent &&
      ctx.parent.parent &&
      ctx.parent.parent.component.type === 'columns' &&
      ctx.parent.parent.component.autoAdjust
    ) {
      ctx.element.style.visibility = 'hidden';
      ctx.element.style.position = 'relative';
    } else {
      ctx.element.removeAttribute('hidden');
      ctx.element.style.visibility = 'visible';
      ctx.element.style.position = 'relative';
    }
  }
}
