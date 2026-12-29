import Base from 'formiojs/components/base/Base';
import Evaluator from 'formiojs/utils/Evaluator';
import { flattenComponents, getInputMask } from 'formiojs/utils/utils';
import clone from 'lodash/clone';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import has from 'lodash/has';
import isBoolean from 'lodash/isBoolean';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isFunction from 'lodash/isFunction';
import isNil from 'lodash/isNil';
import isObject from 'lodash/isObject';
import isPlainObject from 'lodash/isPlainObject';
import isString from 'lodash/isString';
import isUndefined from 'lodash/isUndefined';
import partition from 'lodash/partition';
import set from 'lodash/set';
import uniq from 'lodash/uniq';
import unset from 'lodash/unset';
import React from 'react';
import { createRoot } from 'react-dom/client';
import Tooltip from 'tooltip.js';

import { refreshEmptyRequired, syncEmptyRequiredMessage } from '../../../emptyRequired';
import { checkIsEmptyMlField, clearFormFromCache } from '../../../utils';
import Widgets from '../../../widgets';

import Loader from '@/components/common/Loader/Loader';
import { FORM_MODE_CREATE, isNewRecordFormMode } from '@/components/forms/EcosForm/constants';
import { t } from '@/helpers/export/util';
import { getFormDataWorkspaceId } from '@/helpers/recordWorkspace';
import { getCurrentLocale, getMLValue, getTextByLocale, IS_TEST_ENV, isEqualLexicalValue } from '@/helpers/util';

// >>> Methods
const originalCreateViewOnlyValue = Base.prototype.createViewOnlyValue;
const originalBuild = Base.prototype.build;
const originalCreateViewOnlyElement = Base.prototype.createViewOnlyElement;
const originalCheckValidity = Base.prototype.checkValidity;
const originalCheckConditions = Base.prototype.checkConditions;
const originalSetValue = Base.prototype.setValue;
const originalT = Base.prototype.t;
const originalApplyActions = Base.prototype.applyActions;
const originalSetInputMask = Base.prototype.setInputMask;
const originalCreateLabel = Base.prototype.createLabel;
const originalElementInfo = Base.prototype.elementInfo;
const originalCreateDescription = Base.prototype.createDescription;
const originalAddShortcutToLabel = Base.prototype.addShortcutToLabel;
const originalEvalContext = Base.prototype.evalContext;
const originalEvaluate = Base.prototype.evaluate;
const originalOnChange = Base.prototype.onChange;
const originalClear = Base.prototype.clear;
const originalDestroy = Base.prototype.destroy;
const originalRedraw = Base.prototype.redraw;
const originalSetCustomValidity = Base.prototype.setCustomValidity;
const setPristine = Base.prototype.setPristine;
// Methods <<<

// >>> PropertyDescriptors
// Cause: https://citeck.atlassian.net/browse/ECOSUI-166
const originalGetClassName = Object.getOwnPropertyDescriptor(Base.prototype, 'className');
const originalPropertyViewOnly = Object.getOwnPropertyDescriptor(Base.prototype, 'viewOnly');
const originalPropertyPlaceholder = Object.getOwnPropertyDescriptor(Base.prototype, 'placeholder');
// PropertyDescriptors <<<

const INLINE_EDITING_CLASSNAME = 'inline-editing';
const DISABLED_SAVE_BUTTON_CLASSNAME = 'inline-editing__save-button_disabled';
const TABLE_COMPONENT_TYPES = ['datagrid', 'editgrid'];

// A native `title`, not a CSS tooltip: the field in edit mode clips its overflow (view-mode.scss),
// and `title` alone is not a reliable accessible name for an icon-only button.
function getIconButtonHint(key) {
  const hint = t(key);

  return { title: hint, 'aria-label': hint };
}

/**
 * The form data to roll back to. `Webform.setValue` merges, so a key that appeared after the
 * snapshot was taken (a dependent field that had no value) has to be reset explicitly.
 */
function buildInlineEditRollbackData(form, snapshot) {
  const data = cloneDeep(snapshot);
  const resetAppearedKeys = (components, target, current) =>
    (components || []).forEach(component => {
      // A path, not a name: formio keeps the value of the key `a.b` as `{ a: { b } }`
      const key = component.key;

      if (component.type === 'container') {
        isObject(get(target, key)) && resetAppearedKeys(component.components, get(target, key), get(current, key, {}));
        return;
      }

      if (component.type !== 'button' && has(current, key) && !has(target, key)) {
        set(target, key, null);
      }

      Array.isArray(component.components) &&
        !TABLE_COMPONENT_TYPES.includes(component.type) &&
        resetAppearedKeys(component.components, target, current);
    });

  resetAppearedKeys(form.components, data, form.data);

  return data;
}

/**
 * Where the data of the form holds the value of a field, or null for a cell of a table.
 */
function getInlineEditPath(component) {
  const path = [component.key];

  for (let parent = component.parent; parent && parent !== component.root; parent = parent.parent) {
    if (TABLE_COMPONENT_TYPES.includes(parent.type)) {
      return null;
    }

    parent.type === 'container' && path.unshift(parent.key);
  }

  return path.join('.');
}

function getInlineEditors(form) {
  return Object.values(flattenComponents(form.components)).filter(component => component._isInlineEditingMode);
}

// Tells which of the fields being edited was opened later
let lastInlineEditOrder = 0;

/**
 * Two fields are edited at once when the second one was opened while the first was being saved. The
 * snapshot of the second one was then taken together with the draft of the first and with everything
 * calculated from it: once that draft is cancelled, the second field has to be rolled back to the
 * state before both. The snapshot of a field opened earlier knows nothing about the cancelled draft.
 */
function forgetCancelledDraft(component, editors, rollbackData) {
  const path = getInlineEditPath(component);
  const isBlank = value => isNil(value) || value === '' || (Array.isArray(value) && !value.length);

  editors.forEach(editor => {
    const editorPath = getInlineEditPath(editor);

    if (!path || !editorPath || !editor._cachedData || editor._inlineEditOrder < component._inlineEditOrder) {
      return;
    }

    if (isEqual(get(editor._cachedData, path), get(rollbackData, path))) {
      return;
    }

    const previousValue = get(editor._cachedData, editorPath);
    const initialValue = get(rollbackData, editorPath);

    editor._cachedData = cloneDeep(rollbackData);

    if (!isEqual(previousValue, initialValue) && !(isBlank(previousValue) && isBlank(initialValue))) {
      editor._valueBeforeEdit = cloneDeep(initialValue);
    }
  });
}

/**
 * The paths of the values that differ. The parts of a container are compared one by one: saving one of
 * its fields says nothing about the others. An object that is the value of one field is not taken apart.
 */
function getChangedPaths(before, after, fieldPaths, parentPath = []) {
  return uniq([...Object.keys(before || {}), ...Object.keys(after || {})]).flatMap(key => {
    const [previous, current] = [get(before, [key]), get(after, [key])];
    const path = [...parentPath, key];

    const isGroup = fieldPaths.some(fieldPath => fieldPath.startsWith(`${path.join('.')}.`));

    if (isGroup && isPlainObject(previous) && isPlainObject(current)) {
      return getChangedPaths(previous, current, fieldPaths, path);
    }

    return isEqual(previous, current) ? [] : [path];
  });
}

/**
 * What a save sends to the server and how it differs from the data the fields were opened with.
 */
function captureSentData(form, editors) {
  const data = cloneDeep(form.data);
  const fieldPaths = Object.values(flattenComponents(form.components)).map(getInlineEditPath).filter(Boolean);

  return editors
    .filter(editor => editor._cachedData)
    .map(editor => {
      const snapshot = cloneDeep(editor._cachedData);

      const ownPath = getInlineEditPath(editor);
      const paths = getChangedPaths(snapshot, data, fieldPaths);

      // Its own value counts as saved even when it is the initial one: another field may have been
      // opened while this one had a draft
      return { editor, data, snapshot, paths: ownPath ? [...paths, ownPath] : paths };
    });
}

/**
 * A field that stays open must not roll back what has just been saved: neither the saved fields, nor
 * the ones filled in or calculated from them. The drafts of the open fields do not count as saved, and
 * a value the server has changed during the save (`updateCachedData`) is newer than the sent one.
 */
function keepSavedData(form, sent) {
  const saved = sent.map(({ editor }) => editor);
  const remaining = getInlineEditors(form).filter(component => component._cachedData && !saved.includes(component));
  const openPaths = remaining.map(getInlineEditPath).filter(Boolean);
  const values = sent.flatMap(({ editor, data, snapshot, paths }) =>
    paths.filter(path => isEqual(get(editor._cachedData, path), get(snapshot, path))).map(path => [path, get(data, path, null)])
  );

  remaining.forEach(editor => {
    const previous = editor._cachedData;
    const next = cloneDeep(previous);

    values.forEach(([path, value]) => set(next, path, cloneDeep(value)));
    openPaths.forEach(path => {
      has(previous, path) ? set(next, path, cloneDeep(get(previous, path))) : unset(next, path);
    });

    editor._cachedData = next;
  });
}

/**
 * Saves the fields being edited, all by one request: a submit sends the data of the whole form, and a
 * second one started right after the first cancels it.
 *
 * Resolves when nothing prevents going on to another field, rejects when a field has to stay open.
 */
function saveInlineEditors(form, components) {
  // A save started from the [v] button is still in flight — submitting again for the same
  // component would produce a second, real record mutation.
  // Cause: https://citeck.atlassian.net/browse/COREDEV-427
  const editors = components.filter(component => component._isInlineEditingMode && !component._isInlineSaving);

  if (!editors.length) {
    return Promise.resolve();
  }

  const isDraft = !!editors[0].options.saveDraft;
  const options = { withoutLoader: true, ...(isDraft && { state: 'draft' }) };

  // Flush any pending widget value before saving
  editors.forEach(editor => editor.updateValue({ changeByUser: true }));

  // Every field is checked, not only up to the first invalid one: each shows its own error
  if (!isDraft && editors.filter(editor => !editor.checkValidity(editor.dataValue)).length) {
    return Promise.reject();
  }

  // The user may go on typing until the answer arrives: only these values are known to be saved
  const sent = captureSentData(form, editors);
  const formGeneration = form ? form._destroyGeneration || 0 : 0;
  const generations = editors.map(editor => editor._destroyGeneration || 0);
  const getAliveEditors = () => editors.filter((editor, i) => !isInlineEditTargetDestroyed(editor, form, generations[i], formGeneration));

  return form
    .submit(isDraft ? false : undefined, options)
    .then(() => {
      const saved = getAliveEditors();

      if (!saved.length) {
        return;
      }

      keepSavedData(
        form,
        sent.filter(({ editor }) => saved.includes(editor))
      );
      saved.forEach(editor => {
        editor.switchToViewOnlyMode();
        editor.removeClass(editor.element, 'has-error');
      });

      if (!isDraft) {
        form.showErrors('', true);
      }
    })
    .catch(e => {
      const failed = getAliveEditors();

      if (!failed.length) {
        return;
      }

      form.showErrors(e, true);

      // Nothing to keep when the value is the same: the failure is about another field, maybe the very
      // one the user is going to. And an editor that keeps its DOM on redraw (Monaco, Quill) gets no
      // [v] and [x] buttons: kept open, it could be neither saved nor cancelled
      const [abandoned, kept] = partition(
        failed,
        editor => !editor._inlineEditSaveButton || isEqual(editor.getValue(), editor._valueBeforeEdit)
      );

      abandoned.forEach(editor => editor.inlineEditRollback());

      // The fields stay open with the typed values, as after a failed save by the [v] button, and
      // the caller must not go on to another field
      return kept.length ? Promise.reject() : undefined;
    });
}

function isInlineEditTargetDestroyed(component, form, componentGeneration, formGeneration) {
  if (component._isDestroyed || (form && form._isDestroyed)) {
    return true;
  }

  if (componentGeneration !== undefined && (component._destroyGeneration || 0) !== componentGeneration) {
    return true;
  }

  if (form && formGeneration !== undefined && (form._destroyGeneration || 0) !== formGeneration) {
    return true;
  }

  return false;
}

const originalBaseSchema = Base.schema;
Base.schema = (...extend) => {
  return originalBaseSchema(
    {
      alwaysEnabled: false,
      attributes: {},
      conditional: {
        json: '',
        show: '',
        when: '',
        eq: ''
      },
      customConditional: '',
      disableInlineEdit: false,
      encrypted: false,
      logic: [],
      mask: false,
      properties: {},
      shortcut: '',
      tags: [],
      triggerChangeWhenCalculate: false,
      validate: {
        customMessage: '',
        json: '',
        required: false,
        custom: '',
        customPrivate: false
      },
      addAnother: t('ecos.forms.btn.add-another')
    },
    ...extend
  );
};

Base.prototype.callFunction = function (functionName, ...args) {
  if (isFunction(this[functionName])) {
    this[functionName].call(this, ...args);
  }
};

Object.defineProperty(Base.prototype, 'valueChangedByUser', {
  enumerable: true,
  configurable: true,
  writable: true,
  value: false
});

Object.defineProperty(Base.prototype, 'calculatedValueWasCalculated', {
  enumerable: true,
  configurable: true,
  writable: true,
  value: false
});

Base.prototype.onChange = function (flags, fromRoot) {
  const isCreateMode = get(this.options, 'formMode') === FORM_MODE_CREATE;

  if (get(flags, 'modified') || get(flags, 'skipReactWrapperUpdating')) {
    const isEqualValues = this.isLexicalEditor
      ? isEqualLexicalValue(this.dataValue, this.calculatedValue)
      : this.customIsEqual(this.dataValue, this.calculatedValue);

    this.valueChangedByUser = (!isCreateMode && !isEqualValues) || (isCreateMode && !this.isEmptyValue(this.dataValue));
  }

  if (get(flags, 'changeByUser')) {
    this.valueChangedByUser = true;
  }

  return originalOnChange.call(this, flags, fromRoot);
};

Base.prototype.isEmptyValue = function (value) {
  const isCreateMode = get(this.options, 'formMode') === FORM_MODE_CREATE;

  if (isCreateMode) {
    return this.isEmpty(value);
  }

  return !isBoolean(value) && this.isEmpty(value);
};

Base.prototype.customIsEqual = function (val1, val2) {
  if (typeof val1 === 'number' || typeof val2 === 'number') {
    return parseFloat(val1) === parseFloat(val2);
  }

  return isEqual(val1, val2);
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-166
Object.defineProperty(Base.prototype, 'className', {
  get: function () {
    let className = originalGetClassName.get.call(this);

    if (this._isInlineEditingMode) {
      className += ` ${INLINE_EDITING_CLASSNAME}`;
    }

    if (this.options.theme) {
      className += ` formio-component-${this.component.type}_theme_${this.options.theme}`;
    }

    return className;
  }
});

Object.defineProperty(Base.prototype, 'hasSetValue', {
  get: function () {
    // Cause: https://citeck.atlassian.net/browse/ECOSUI-664
    if (!this.hasValue()) {
      if (isFunction(this._setExplicitValueState)) {
        this._setExplicitValueState(false);
      }
      this.dataValue = this.component.multiple ? [] : this.emptyValue;
    }
    const formMode = get(this.options, 'formMode');
    if (formMode && formMode !== FORM_MODE_CREATE) {
      return this.hasValue();
    }

    return this.hasValue() && !this.isEmpty(this.dataValue);
  }
});

// Internal value restoration (e.g. during build(), redraw(), DataGrid.checkConditions(), Tabs.setTab())
// must not turn auto-initialized defaults into explicit caller values (COREDEV-905).
Base.prototype.restoreValue = function () {
  if (this.hasSetValue) {
    this.setValue(this.dataValue, {
      noUpdateEvent: true,
      noExplicitValue: true
    });
  } else {
    const defaultValue = this.defaultValue;

    if (!isNil(defaultValue)) {
      this.setValue(defaultValue, {
        noUpdateEvent: true,
        noExplicitValue: true
      });
    }
  }
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-826
Object.defineProperty(Base.prototype, 'viewOnly', {
  get: function () {
    const _viewOnly = originalPropertyViewOnly.get.call(this);
    return this.component.unreadable || _viewOnly;
  }
});

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Object.defineProperty(Base.prototype, 'label', {
  set: function (value) {
    if (typeof value === 'string') {
      value = {
        [getCurrentLocale()]: value
      };
    }

    this.component.label = value;

    if (this.labelElement) {
      this.labelElement.innerHTML = getTextByLocale(value);
    }
  },

  get: function () {
    return getTextByLocale(this.component.label);
  }
});

Object.defineProperty(Base.prototype, 'placeholder', {
  configurable: true,
  get: function () {
    // Check if there was an original placeholder property and if it had a get function
    if (originalPropertyPlaceholder && originalPropertyPlaceholder.get) {
      try {
        // Try to call the original getter first
        const originalValue = originalPropertyPlaceholder.get.call(this);
        // If the original getter returns a value, use it
        if (originalValue !== undefined) {
          return originalValue;
        }
      } catch (e) {
        // If there's an error with the original getter, fall back to our implementation
        console.warn('Error calling original placeholder getter:', e);
      }
    }
    // Our implementation as fallback
    return getTextByLocale(this.component.placeholder);
  }
});

Object.defineProperty(Base.prototype, 'name', {
  get: function () {
    return this.t(this.label || this.placeholder || this.key);
  }
});

const emptyCalculateValue = Symbol('empty calculate value');

const modifiedOriginalCalculateValue = function (data, flags) {
  // clear calculate value from comments and empty lines
  let calculateValue = this.component.calculateValue;

  if (calculateValue && typeof calculateValue === 'string') {
    calculateValue = calculateValue.replace(/\/\/.*(\n|$)/g, '').replace(/^(\n)+/g, '');
  }

  // If no calculated value or
  // hidden and set to clearOnHide (Don't calculate a value for a hidden field set to clear when hidden)
  if (!calculateValue || (this.type !== 'hidden' && (!this.visible || this.component.hidden) && this.component.clearOnHide)) {
    return false;
  }

  // Get the dataValue.
  let firstPass = false;
  let dataValue = null;
  const allowOverride = this.component.allowCalculateOverride;
  if (allowOverride) {
    dataValue = this.dataValue;
  }

  // First pass, the calculatedValue is undefined.
  if (isUndefined(this.calculatedValue)) {
    firstPass = true;
    this.calculatedValue = emptyCalculateValue;
  }

  const isCreateMode = get(this.options, 'formMode') === FORM_MODE_CREATE;
  const isTwoStateCheckbox = this.type === 'checkbox' && !this.hasThreeStates && !this.isRadioCheckbox;
  const isExplicitTwoStateCheckboxFalse = isCreateMode && isTwoStateCheckbox && dataValue === false && Boolean(this._hasExplicitValue);

  // Check to ensure that the calculated value is different than the previously calculated value.
  if (
    allowOverride &&
    ((!firstPass && isExplicitTwoStateCheckboxFalse) ||
      (this.calculatedValue !== emptyCalculateValue && !this.customIsEqual(dataValue, this.calculatedValue)))
  ) {
    return false;
  }

  // Calculate the new value.
  let calculatedValue = this.evaluate(
    this.component.calculateValue,
    {
      value: this.defaultValue,
      data
    },
    'value'
  );

  const isEmptyValue = value => {
    if (isCreateMode) {
      if (isTwoStateCheckbox && value === false) {
        return !this._hasExplicitValue;
      }

      return this.isEmpty(value);
    }

    return !isBoolean(value) && this.isEmpty(value);
  };
  // If this is the firstPass, and the dataValue is different than to the calculatedValue.
  if (allowOverride && firstPass && !isEmptyValue(dataValue) && !this.customIsEqual(dataValue, calculatedValue)) {
    // Cause: https://citeck.atlassian.net/browse/ECOSUI-212
    if (!isCreateMode && isEmptyValue(calculatedValue)) {
      this.calculatedValue = undefined;
      return false;
    }

    // Return that we have a change so it will perform another pass.
    this.calculatedValue = calculatedValue;
    return true;
  }

  if (allowOverride && firstPass && isExplicitTwoStateCheckboxFalse) {
    this.calculatedValue = calculatedValue;
    return false;
  }

  flags = flags || {};
  flags.noCheck = true;

  const changed = this.setValue(calculatedValue, { ...flags, fromCalculateValue: true });

  this.calculatedValue = this.dataValue;

  return changed;
};

Base.prototype.calculateValue = function (data, flags) {
  if (!this.component.calculateValue) {
    return false;
  }

  const hasChanged = this.hasChanged(
    this.evaluate(
      this.component.calculateValue,
      {
        value: this.defaultValue,
        data
      },
      'value'
    )
  );

  const changed = modifiedOriginalCalculateValue.call(this, data, flags);

  if (this.component.triggerChangeWhenCalculate && (changed || hasChanged)) {
    this.triggerChange(flags);
  }

  return changed;
};

Base.prototype.isEmpty = function (value) {
  return value === undefined || value === null || value.length === 0 || isEqual(value, this.emptyValue);
};

Base.prototype.applyActions = function (actions, result, data, newComponent) {
  return actions.reduce((changed, action) => {
    switch (action.type) {
      // Cause: https://citeck.atlassian.net/browse/ECOSCOM-3102
      case 'validation':
        this.setPristine(false);
        this.checkValidity(this.getValue(), false);
        return changed;
      case 'value': {
        const oldValue = this.getValue();
        const newValue = this.evaluate(
          action.value,
          {
            value: clone(oldValue),
            data,
            component: newComponent,
            result
          },
          'value'
        );

        if (!isEqual(oldValue, newValue)) {
          // Guard against value-clear feedback loops (EMTC-794): clearing with `''` on a component whose
          // canonical empty value is typed (`false` for boolean checkbox, `null` for date-only DateTime,
          // `[]` for multiple fields) would otherwise fail `isEqual(oldValue, '')` on every `checkData()`
          // cycle and repeatedly trigger `setValue` + `redraw` until the form hits event overload.
          if (
            newValue === '' &&
            ((this.type === 'checkbox' && !this.hasThreeStates && !this.isRadioCheckbox && oldValue === false) ||
              isEqual(oldValue, this.emptyValue))
          ) {
            return changed;
          }

          this.setValue(newValue);

          if (!isEqual(oldValue, this.getValue())) {
            return true;
          }
        }

        return changed;
      }
      default:
        return originalApplyActions.call(this, [action], result, data, newComponent) || changed;
    }
  }, false);
};

Base.prototype.setValue = function (value, flags) {
  // Cause: https://citeck.atlassian.net/browse/ECOSCOM-2980
  if (this.viewOnly /* && !this.calculatedValueWasCalculated*/) {
    this.dataValue = value;
  }

  return originalSetValue.call(this, value, flags);
};

Base.prototype.createTooltip = function (container, component, classes) {
  // Cause: https://citeck.atlassian.net/browse/ECOSUI-829
  if (this.tooltip) {
    return;
  }

  component = component || this.component;
  classes = classes || `${this.iconClass('question-sign')} text-muted`;

  if (checkIsEmptyMlField(component.tooltip)) {
    return;
  }

  const ttElement = this.ce('i', {
    class: classes
  });

  container.appendChild(this.text(' '));
  container.appendChild(ttElement);

  this.tooltip = new Tooltip(ttElement, {
    trigger: 'hover click',
    placement: 'top',
    html: true,
    // Append to body, otherwise the tooltip node is inserted next to the icon and
    // gets clipped by panels with overflow: hidden (or breaks the form layout)
    container: document.body,
    boundariesElement: 'viewport',
    template:
      '<div class="tooltip formio-field-tooltip" role="tooltip"><div class="tooltip-arrow"></div><div class="tooltip-inner"></div></div>',
    title: this.interpolate(this.t(getTextByLocale(component.tooltip))).replace(/(?:\r\n|\r|\n)/g, '<br />')
  });

  if (this.tooltip) {
    this.tooltip.updateTitleContent(this.t(this.tooltip.options.title));
  }
};

// Cause: https://citeck.atlassian.net/browse/ECOSCOM-2661
Base.prototype.addInputError = function (message, dirty) {
  if (!message) {
    return;
  }

  if (this.viewOnly) {
    return;
  }

  if (this.errorElement) {
    const errorMessage = this.ce('p', {
      class: 'help-block'
    });
    errorMessage.innerHTML = this.t(message);
    this.errorElement.appendChild(errorMessage);
  }

  // Add error classes
  this.addClass(this.element, 'has-error');
  this.inputs.forEach(input => this.addClass(this.performInputMapping(input), 'is-invalid'));
  if (dirty && this.options.highlightErrors) {
    this.addClass(this.element, 'alert alert-danger');
  }
};

// A field shows either its error or the mark of an empty required field, not both (COREDEV-603)
Base.prototype.setCustomValidity = function (...args) {
  originalSetCustomValidity.apply(this, args);
  syncEmptyRequiredMessage(this);
};

// Cause: https://citeck.atlassian.net/browse/ECOSENT-832 - Add inline edit support in view mode to the ECOS forms
Base.prototype.createInlineEditButton = function (container) {
  if (this.component.unreadable) {
    return;
  }

  const isComponentDisabled = this.disabled || this.component.disabled;
  const isInlineEditDisabled = get(this, 'options.disableInlineEdit', false) || this.component.disableInlineEdit;

  if (isInlineEditDisabled) {
    return;
  }

  const canWrite = get(this, 'options.canWrite', false);

  if (!canWrite) {
    return;
  }

  const isMobileDevice = get(this, 'options.isMobileDevice', false);
  const editButtonIcon = this.ce('span', { class: 'icon icon-edit' });
  let editButtonClassesList = ['ecos-btn ecos-btn_i ecos-btn_grey2 ecos-btn_width_auto ecos-form__inline-edit-button'];

  if (isComponentDisabled) {
    editButtonClassesList.push('ecos-form__inline-edit-button_disabled');
  } else {
    editButtonClassesList.push('ecos-btn_hover_t-light-blue');
    if (isMobileDevice) {
      editButtonClassesList.push('ecos-form__inline-edit-button_mobile');
    }
  }

  const editButton = this.ce(
    'button',
    {
      class: editButtonClassesList.join(' '),
      ...getIconButtonHint(isComponentDisabled ? 'ecos.forms.inline-edit.disabled' : 'ecos.forms.inline-edit.edit')
    },
    editButtonIcon
  );

  if (!isComponentDisabled) {
    const onEditClick = async () => {
      const form = this.root;
      const componentGeneration = this._destroyGeneration || 0;
      const formGeneration = form ? form._destroyGeneration || 0 : 0;

      setPristine.call(this, false);

      try {
        await saveInlineEditors(form, getInlineEditors(form));
      } catch (e) {
        // The fields edited before stay open: a value is invalid or could not be saved
        e && console.error(e);
        return;
      }

      // The second of two quick clicks finds the field already open
      if (this._isInlineEditingMode || isInlineEditTargetDestroyed(this, form, componentGeneration, formGeneration)) {
        return;
      }

      // Has to be known before the redraw: the selection windows read it when they are mounted
      this._shouldOpenOnEdit = this.isEmptyValue(this.getValue());
      this._valueBeforeEdit = cloneDeep(this.getValue());
      // Taken anew on every pencil click and from the root: a snapshot left from an earlier edit
      // rolled back the fields saved since then (COREDEV-873), and the data of a field inside a
      // container is only that container's part. Cause: https://citeck.atlassian.net/browse/ECOSUI-1538
      this._cachedData = cloneDeep(form.data);
      this._inlineEditOrder = ++lastInlineEditOrder;

      this.options.readOnly = false;
      this.options.viewAsHtml = false;
      this._isInlineEditingMode = true;

      this.redraw();
      container.classList.add(INLINE_EDITING_CLASSNAME);
      editButton.removeEventListener('click', onEditClick);

      if (isFunction(this.prepareToInlineEditMode)) {
        this.prepareToInlineEditMode();
      }

      this.focus();

      // The fields with a drop-down part (a list, a calendar) define `openInlineEditor`
      if (isFunction(this.openInlineEditor) && this.takeOpenOnEdit()) {
        // The click on the pencil has not reached `document` yet, and there it closes an open
        // calendar or list as a click outside of it
        window.setTimeout(() => {
          this._isInlineEditingMode && !this._isInlineSaving && !this._isDestroyed && this.openInlineEditor();
        }, 0);
      }
    };

    editButton.addEventListener('click', onEditClick);
  }

  container.appendChild(editButton);
};

Base.prototype.createViewOnlyValue = function (container) {
  originalCreateViewOnlyValue.call(this, container);

  const prefix = get(this, 'component.prefix');
  const suffix = get(this, 'component.suffix');

  if ((prefix && isString(prefix)) || (suffix && isString(suffix))) {
    const dd = container.querySelector('dd');
    if (dd) {
      const wrapper = this.ce('div', { class: 'formio-form_view-mode__view-with-affixes' });

      container.insertBefore(wrapper, dd);

      if (prefix) {
        const prefixDiv = this.ce('div', { class: 'formio-form_view-mode__view-prefix' });
        prefixDiv.appendChild(document.createTextNode(prefix));
        wrapper.appendChild(prefixDiv);
      }

      wrapper.appendChild(dd);

      if (suffix) {
        const suffixDiv = this.ce('div', { class: 'formio-form_view-mode__view-suffix' });
        suffixDiv.appendChild(document.createTextNode(suffix));
        wrapper.appendChild(suffixDiv);
      }
    }
  }

  this.createInlineEditButton(container);

  const customClass = get(this, 'component.customClass');

  if (customClass) {
    const list = `${customClass}_view-mode`.split(' ');
    container.classList.add(...list);
  }
};

Base.prototype.createViewOnlyElement = function () {
  if (this.element) {
    return this.element;
  }

  const element = originalCreateViewOnlyElement.call(this);
  this.errorContainer = element;

  return element;
};

/**
 * Brings the rollback snapshot of a field that is being edited up to date with values that came
 * from the server meanwhile. Only the keys updated on the server may be passed: anything else in
 * the form data may be an unsaved result of the current edit.
 *
 * @param {Object} data
 */
Base.prototype.updateCachedData = function (data = {}) {
  if (this._cachedData) {
    this._cachedData = { ...this._cachedData, ...cloneDeep(data) };
  }
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-2231
Base.prototype.silentSaveForm = function () {
  return saveInlineEditors(this.root, [this]);
};

/**
 * The pencil of an empty field opens its selection window, list or calendar at once. The request is
 * good for one opening only: a later redraw of the same field must not open it again.
 *
 * @returns {boolean}
 */
Base.prototype.takeOpenOnEdit = function () {
  // The journal field asks after a request: the card may have been closed meanwhile
  const isDestroyed = isInlineEditTargetDestroyed(this, this.root);
  const shouldOpen = !isDestroyed && !!this._isInlineEditingMode && !!this._shouldOpenOnEdit;

  this._shouldOpenOnEdit = false;

  return shouldOpen;
};

/**
 * Leaves the edit mode without saving; both the [x] button and "Cancel" of a selection window
 * opened together with the field end up here.
 */
Base.prototype.cancelInlineEdit = function () {
  // Cause: https://citeck.atlassian.net/browse/ECOSUI-1538
  if (this._cachedData) {
    const otherEditors = getInlineEditors(this.root).filter(component => component !== this);

    // A calendar reports a change with a delay: without this the rollback would drop it
    otherEditors.forEach(editor => editor.updateValue({ changeByUser: true }));

    const rollbackData = buildInlineEditRollbackData(this.root, this._cachedData);

    forgetCancelledDraft(this, otherEditors, rollbackData);

    if (this.isLexicalEditor) {
      this.editor = null;
      this._lexicalRoot = null;
      this._lexicalInited = false;
    } else {
      const components = flattenComponents(this.root.components);

      // The drafts of the other fields stay
      otherEditors.forEach(editor => {
        const path = getInlineEditPath(editor);

        path && set(rollbackData, path, cloneDeep(get(this.root.data, path, null)));
      });
      this.root.setValue({ data: rollbackData });
      this.root.onChange();

      Object.keys(components).forEach(key => {
        const component = components[key];

        // Another field still being edited keeps its value: its save is either on its way (the form
        // data is read only when the request is sent, a rollback would silently save the old value)
        // or has failed and waits for the user
        if (component !== this && !component._isInlineEditingMode) {
          component.inlineEditRollback();
        }
      });
    }
  }

  this.inlineEditRollback();
  this.setCustomValidity('');
};

Base.prototype.createInlineEditSaveAndCancelButtons = function () {
  if (this._isInlineEditingMode) {
    if (isFunction(this._removeEventListeners)) {
      this._removeEventListeners.call(this);
    }

    const existingButtons = this.element.querySelector('.inline-editing__buttons');

    if (existingButtons) {
      existingButtons.remove();
    }

    const saveButton = this.ce(
      'button',
      {
        class: 'ecos-btn inline-editing__button inline-editing__save-button',
        ...getIconButtonHint('ecos.forms.inline-edit.save')
      },
      this.ce('span', { class: 'icon icon-small-check' })
    );

    this._inlineEditSaveButton = saveButton;

    const cancelButton = this.ce(
      'button',
      {
        class: 'ecos-btn inline-editing__button inline-editing__cancel-button',
        ...getIconButtonHint('ecos.forms.inline-edit.cancel')
      },
      this.ce('span', { class: 'icon icon-small-close' })
    );

    // The per-field saving ring (COREDEV-429): the very Loader the widget's reload shows,
    // mounted into formio's DOM with createRoot — the established way to put React inside a
    // vanilla component (see BaseReactComponent) — over the edited component only.
    let savingIndicator = null;
    let savingIndicatorRoot = null;
    let savingHost = null;

    const hideSavingIndicator = () => {
      savingIndicatorRoot && savingIndicatorRoot.unmount();
      savingIndicator && savingIndicator.remove();
      savingHost && savingHost.classList.remove('inline-editing_saving');
      savingIndicatorRoot = null;
      savingIndicator = null;
      savingHost = null;
    };

    // Re-attachable: `switchToViewOnlyMode` redraws the component, so the indicator is put up
    // again over the fresh view-only render while the follow-up re-read settles.
    const showSavingIndicator = () => {
      hideSavingIndicator();

      if (!this.element) {
        return;
      }

      savingHost = this.element;
      savingHost.classList.add('inline-editing_saving');
      savingIndicator = this.ce('div', { class: 'inline-editing__saving-indicator' });
      savingHost.appendChild(savingIndicator);
      savingIndicatorRoot = createRoot(savingIndicator);
      savingIndicatorRoot.render(React.createElement(Loader, { type: 'circle', height: 24, width: 24 }));
    };

    const onSaveButtonClick = () => {
      // The saving ring's overlay blocks pointer clicks, but not a keyboard re-activation of
      // the still-focused button or a programmatic click — either would start a second, real
      // record mutation. Cause: https://citeck.atlassian.net/browse/COREDEV-427
      if (this._isInlineSaving) {
        return;
      }

      const saveButtonClassList = saveButton.classList;

      if (saveButtonClassList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)) {
        if (!this.checkValidity(this.dataValue)) {
          return;
        }

        saveButtonClassList.remove(DISABLED_SAVE_BUTTON_CLASSNAME);
      }

      const form = get(this, 'root');

      // Flush any pending widget value (e.g. flatpickr debounces time-spinner
      // changes for 300 ms; without this the stale dataValue would be saved).
      this.updateValue({ changeByUser: true });

      // Cause: https://citeck.atlassian.net/browse/ECOSUI-1559
      // `withoutLoader` is the project's own switch for "this submit must not raise the host's
      // form-level loader" (silentSaveForm already uses it): a per-field save keeps the form on
      // screen, and the field's own ring is the indication (COREDEV-429).
      const submitAttributes = [];

      if (this.options.saveDraft) {
        submitAttributes.push(false);
        submitAttributes.push({ state: 'draft', withoutLoader: true });
      } else {
        if (!this.checkValidity(this.dataValue)) {
          return;
        }

        submitAttributes.push(undefined);
        submitAttributes.push({ withoutLoader: true });
      }

      this._isInlineSaving = true;
      showSavingIndicator();

      const sent = captureSentData(form, [this]);
      const componentGeneration = this._destroyGeneration || 0;
      const formGeneration = form ? form._destroyGeneration || 0 : 0;

      return form
        .submit(...submitAttributes)
        .then(() => {
          if (isInlineEditTargetDestroyed(this, form, componentGeneration, formGeneration)) {
            return;
          }

          keepSavedData(form, sent);
          this.switchToViewOnlyMode();

          if (!this.options.saveDraft) {
            form.showErrors('', true);
          }

          this.removeClass(this.element, 'has-error');

          if (isFunction(this.options.onInlineEditSave)) {
            this.options.onInlineEditSave();
          }

          const ecosForm = get(form, 'ecos.form');

          // The re-read is still needed — a save can move computed and dependent attributes —
          // but patching the values in place keeps the rest of the form's DOM alive: rebuilding
          // the whole form after every inline save is the flash COREDEV-429 removes.
          if (ecosForm && isFunction(ecosForm.softReload)) {
            // Over the fresh view-only render, for as long as the re-read runs. A failed re-read
            // is not the save failing — the value is on the server — so it must not surface as an
            // unhandled rejection; the finally below still drops the indicator.
            showSavingIndicator();
            return Promise.resolve(ecosForm.softReload()).catch(console.error);
          } else if (ecosForm && isFunction(ecosForm.onReload)) {
            ecosForm.onReload(true);
          } else {
            form.showErrors('', true);
          }
        })
        .catch(e => {
          if (isInlineEditTargetDestroyed(this, form, componentGeneration, formGeneration)) {
            return;
          }

          // formio has already rendered the error alert (executeSubmit -> onSubmissionError) and
          // the component stays in edit mode with the typed value — this catch keeps the
          // rejection from surfacing as unhandled. Cause: https://citeck.atlassian.net/browse/COREDEV-427
          form.showErrors(e, true);
        })
        .finally(() => {
          if (form && !form._isDestroyed && (form._destroyGeneration || 0) === formGeneration) {
            form.loading = false;
          }
          this._isInlineSaving = false;
          hideSavingIndicator();
        });
    };

    const onCancelButtonClick = () => this.cancelInlineEdit();

    const removeEventListeners = () => {
      saveButton.removeEventListener('click', onSaveButtonClick);
      cancelButton.removeEventListener('click', onCancelButtonClick);

      if (this._removeEventListeners === removeEventListeners || !this._inlineEditSaveButton || this._inlineEditSaveButton === saveButton) {
        this._removeEventListeners = null;
      }

      if (this._inlineEditSaveButton === saveButton) {
        this._inlineEditSaveButton = null;
      }
    };

    this._removeEventListeners = removeEventListeners;

    saveButton.addEventListener('click', onSaveButtonClick);
    cancelButton.addEventListener('click', onCancelButtonClick);

    const buttonsWrapper = this.ce('div', {
      class: 'inline-editing__buttons'
    });

    buttonsWrapper.appendChild(cancelButton);
    buttonsWrapper.appendChild(saveButton);
    this.element.appendChild(buttonsWrapper);
  }
};

Base.prototype.build = function (state) {
  this._isDestroyed = false;

  originalBuild.call(this, state);

  // Cause: https://citeck.atlassian.net/browse/ECOSUI-37
  if (!this.options.builder) {
    this.showElement(this.visible && !this.component.hidden);
  }

  const { options = {} } = this;
  const { isDebugModeOn = false } = options;

  if (isDebugModeOn) {
    this.on('change', change => {
      console.log(`This component is changed ${this.label}`);
    });
  }

  this.createInlineEditSaveAndCancelButtons();
};

function clearSkippedValidityState(instance) {
  if ((instance.error || (instance.errorElement && instance.errorElement.innerHTML)) && isFunction(instance.setCustomValidity)) {
    instance.setCustomValidity('');
  }
  if (instance._inlineEditSaveButton && !instance.options.saveDraft) {
    instance._inlineEditSaveButton.classList.remove(DISABLED_SAVE_BUTTON_CLASSNAME);
  }
}

function isPopulatedNumber(value) {
  return typeof value === 'number' && !Number.isNaN(value);
}

function isNumericComponent(component) {
  const type = get(component, 'type');
  return type === 'number' || type === 'currency';
}

function isEmptyForOptionalValidity(value, component) {
  if (isPopulatedNumber(value)) {
    return false;
  }

  if (Array.isArray(value) && isNumericComponent(component)) {
    return value.every(item => item === null || item === undefined || item === '' || Number.isNaN(item));
  }

  return isEmpty(value);
}

Base.prototype.checkValidity = function (data, dirty, rowData) {
  if (this.component.unreadable) {
    clearSkippedValidityState(this);
    return true;
  }

  const isRequired = Boolean(get(this.component, 'validate.required'));

  if (!isRequired) {
    const dataValue = this.dataValue;

    if (!isBoolean(dataValue) && isEmptyForOptionalValidity(dataValue, this.component)) {
      clearSkippedValidityState(this);
      return true;
    }
  } else if (this.component.optionalWhenDisabled && this.component.disabled && isEmptyForOptionalValidity(this.dataValue, this.component)) {
    clearSkippedValidityState(this);
    return true;
  }

  const validity = originalCheckValidity.call(this, data, dirty, rowData);

  if (this._inlineEditSaveButton && !this.options.saveDraft) {
    const saveButtonClassList = this._inlineEditSaveButton.classList;
    if (validity && saveButtonClassList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)) {
      saveButtonClassList.remove(DISABLED_SAVE_BUTTON_CLASSNAME);
    } else if (!validity && !saveButtonClassList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)) {
      saveButtonClassList.add(DISABLED_SAVE_BUTTON_CLASSNAME);
    }
  }

  return validity;
};

Base.prototype.toggleDisableSaveButton = function (disabled) {
  if (this._inlineEditSaveButton) {
    const saveButtonClassList = this._inlineEditSaveButton.classList;

    if (disabled !== undefined) {
      disabled ? saveButtonClassList.add(DISABLED_SAVE_BUTTON_CLASSNAME) : saveButtonClassList.remove(DISABLED_SAVE_BUTTON_CLASSNAME);
      return;
    }

    saveButtonClassList.toggle(DISABLED_SAVE_BUTTON_CLASSNAME);
  }
};

Base.prototype.isDisabledSaveButton = function () {
  if (this._inlineEditSaveButton) {
    const saveButtonClassList = this._inlineEditSaveButton.classList;

    return saveButtonClassList.contains(DISABLED_SAVE_BUTTON_CLASSNAME);
  }

  return false;
};

Base.prototype.checkConditions = function (data) {
  // Cause: https://citeck.atlassian.net/browse/ECOSCOM-2967
  if (!this.parentVisible) {
    return false;
  }

  return originalCheckConditions.call(this, data);
};

// Cause: https://citeck.atlassian.net/browse/ECOSCOM-3000
Base.prototype.__t = function (content, params) {
  const replacements = content.match(new RegExp(/__t\((.*?)\)/, 'g'));
  if (!replacements) {
    return content;
  }

  let result = content;

  replacements.forEach(item => {
    result = result.replace(item, this.t(item.slice(4, -1), params));
  });

  return result;
};

Base.prototype.t = function (text, params) {
  if (typeof text === 'string' && text.includes('__t(')) {
    return this.__t(text, params) || text;
  }

  return originalT.call(this, getMLValue(text), params) || text;
};

Base.prototype.createWidget = function () {
  if (!this.component.widget) {
    return null;
  }

  const settings =
    typeof this.component.widget === 'string'
      ? {
          type: this.component.widget
        }
      : this.component.widget;

  if (!Widgets.hasOwnProperty(settings.type)) {
    return null;
  }

  settings.icons = this.options.icons;
  settings.i18n = this.options.i18n;
  settings.language = this.options.language;

  const widget = new Widgets[settings.type](settings, this.component);
  widget.on('update', () => this.updateValue({ changeByUser: true }), true);
  widget.on('redraw', () => this.redraw(), true);
  this._widget = widget;
  return widget;
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.createLabel = function (container) {
  originalCreateLabel.call(this, container);

  if (!this.labelIsHidden()) {
    this.labelElement.replaceChild(this.text(this.label), this.labelElement.childNodes[0]);
    this.createTooltip(this.labelElement);
  }
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.createViewOnlyLabel = function (container) {
  if (this.labelIsHidden()) {
    return;
  }

  const labelElement = this.ce('dt', { title: t(this.label) });

  labelElement.appendChild(this.text(this.label));
  this.createTooltip(labelElement);

  if (this.labelElement && container.firstChild) {
    container.replaceChild(labelElement, container.firstChild);
  } else {
    container.appendChild(labelElement);
  }

  this.labelElement = labelElement;
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Object.defineProperty(Base.prototype, 'errorLabel', {
  get: function () {
    return this.t(this.component.errorLabel || getTextByLocale(this.component.label) || this.component.placeholder || this.key);
  }
});

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.elementInfo = function () {
  const info = originalElementInfo.call(this);

  if (this.component.placeholder) {
    set(info, 'attr.placeholder', this.t(this.placeholder));
  }

  return info;
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.createDescription = function (container) {
  originalCreateDescription.call(this, container);

  if (!this.component.description) {
    return;
  }

  this.description.innerHTML = this.t(getTextByLocale(this.component.description));
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.setInputMask = function (input, inputMask) {
  const result = originalSetInputMask.call(this, input, inputMask, !isEmpty(this.placeholder));

  if (isEmpty(this.placeholder) && input && inputMask) {
    input.setAttribute('placeholder', this.maskPlaceholder(getInputMask(inputMask)));
  }

  return result;
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-829
Base.prototype.addShortcutToLabel = function (label, shortcut) {
  if (!label) {
    label = this.label;
  }

  return originalAddShortcutToLabel.call(this, label, shortcut);
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-826
Base.prototype.setUnreadableLabel = function (element) {
  if (!element) {
    return;
  }

  if (this.component.unreadable) {
    element.innerHTML = t('ecos-form.value-unreadable');
    element.className = 'ecos-form__value_unreadable';
  }
};

// Cause: https://citeck.atlassian.net/browse/ECOSUI-826
Base.prototype.setupValueElement = function (element) {
  if (!element) {
    return;
  }

  if (this.component.unreadable) {
    this.setUnreadableLabel(element);
    return;
  }

  let value = this.getValue();

  value = this.isEmpty(value) ? this.defaultViewOnlyValue : this.getView(value);

  element.textContent = value;
};

const extendedComponentChildrenCache = new WeakMap();

// Cause: https://citeck.atlassian.net/browse/ECOSUI-963
function extendingOfComponent(component) {
  if (isEmpty(component)) {
    return component;
  }

  const fields = ['label', 'placeholder', 'description', 'tooltip'];
  let allDefined = true;

  fields.forEach(key => {
    if (component.hasOwnProperty(`${key}ByLocale`)) {
      return;
    }

    allDefined = false;
    Object.defineProperty(component, `${key}ByLocale`, {
      get: function () {
        return getTextByLocale(this[key]);
      },
      mutable: true,
      configurable: true
    });
  });

  if (!isEmpty(component.components) && Array.isArray(component.components)) {
    const cached = extendedComponentChildrenCache.get(component);
    if (allDefined && cached && cached.ref === component.components && cached.len === component.components.length) {
      return component;
    }
    component.components = component.components.map(item => extendingOfComponent(item));
    extendedComponentChildrenCache.set(component, { ref: component.components, len: component.components.length });
  }

  return component;
}

const _componentDescriptor = Object.getOwnPropertyDescriptor(Base.prototype, 'component');
if (!_componentDescriptor || _componentDescriptor.configurable) {
  Object.defineProperty(Base.prototype, 'component', {
    configurable: true,
    get: function () {
      return extendingOfComponent(this._component);
    },

    set: function (component) {
      if (component.addAnother) {
        component.addAnother = t(component.addAnother);
      }

      this._component = extendingOfComponent(component);
    }
  });
}

let WidgetService = {};

if (!IS_TEST_ENV) {
  import('@/services/WidgetService').then(({ default: WidgetServiceDefault }) => {
    WidgetService = WidgetServiceDefault;
  });
}

/**
 * Workspace to work in: the workspace of the record being edited, pre-resolved into form options
 * by EcosForm.
 *
 * On create/clone forms the record does not exist yet, so a `_workspace` computed on the form
 * wins — that is how the user picks a project, and project maps one to one to a workspace.
 * On an edit form the form value is ignored: the same computation falls back to the first project
 * of the current workspace when the record has no project link, which would shadow the real
 * workspace of the record.
 *
 * @returns {string}
 */
Base.prototype.getRecordWorkspaceId = function () {
  const fromForm = isNewRecordFormMode(get(this, 'root.options.formMode')) ? getFormDataWorkspaceId(get(this, 'root.data')) : '';

  return fromForm || get(this, 'root.options.recordWorkspaceId') || '';
};

/**
 * Ref of the record the form edits. `@` means the record does not exist yet.
 * @returns {string}
 */
Base.prototype.getRecordId = function () {
  return get(this, 'root.options.recordId') || '@';
};

Base.prototype.evalContext = function (additional) {
  const context = originalEvalContext.call(this, additional);
  const utils = {
    ...context.utils,
    getTextByLocale,
    getCurrentLocale,
    openSettingsWidgets: IS_TEST_ENV ? () => null : WidgetService.openEditJournalWidgets
  };

  return {
    ...context,
    utils,
    util: utils,
    recordId: this.getRecordId(),
    recordWorkspaceId: this.getRecordWorkspaceId()
  };
};

const WORD_FORM_REGEX = /\bform\b/;
const WORD_COMPONENT_REGEX = /\bcomponent\b/;
const WORD_EVAL_REGEX = /\beval\b/;
const MAX_COMPILED_EVALUATORS = 2000;
const compiledEvaluators = new Map();

Base.prototype.evaluate = function (func, args, ret, tokenize) {
  if (typeof func !== 'string' || Evaluator.noeval || WORD_EVAL_REGEX.test(func) || (tokenize && func.includes('{{'))) {
    return originalEvaluate.call(this, func, args, ret, tokenize);
  }

  const context = this.evalContext(args);
  const rawComponent = context.component;
  const componentKey = (rawComponent && rawComponent.key) || 'unknown';

  context.component = rawComponent
    ? WORD_COMPONENT_REGEX.test(func)
      ? cloneDeep(rawComponent)
      : { key: componentKey }
    : { key: 'unknown' };

  if (!context.form && context.instance) {
    context.form = get(context.instance, 'root._form', {});
  }

  // `FormioUtils.evaluate` checks `func.toString().includes('form')`, which matches substrings like
  // `instance.options.formMode` or `format` and deep-clones the entire multi-hundred-component form
  // schema ~150 times per keystroke (EMTC-653). Check the actual identifier boundary instead.
  if (WORD_FORM_REGEX.test(func)) {
    context.form = cloneDeep(context.form);
  } else {
    delete context.form;
  }

  const scriptBody = ret ? `${func};return ${ret}` : func;
  const params = Object.keys(context);
  const cacheKey = `${params.join(',')}\0${scriptBody}`;
  let compiled = compiledEvaluators.get(cacheKey);

  if (!compiled) {
    try {
      // eslint-disable-next-line no-new-func
      compiled = new Function(...params, scriptBody);
      if (compiledEvaluators.size >= MAX_COMPILED_EVALUATORS) {
        compiledEvaluators.clear();
      }
      compiledEvaluators.set(cacheKey, compiled);
    } catch (err) {
      console.warn(`An error occured within the custom function for ${componentKey}`, err);
      return null;
    }
  }

  try {
    return compiled(...Object.values(context));
  } catch (err) {
    console.warn(`An error occured within custom function for ${componentKey}`, err);
    return null;
  }
};

Object.defineProperty(Base.prototype, 'originalComponent', {
  configurable: true,
  get: function () {
    return extendingOfComponent(this._originalComponent);
  },

  set: function (value) {
    this._originalComponent = extendingOfComponent(value);
  }
});

Base.prototype.createModal = function (...params) {
  const modalBody = this.ce('div');
  const modalOverlay = this.ce('div', {
    class: 'formio-dialog-overlay'
  });
  const closeDialog = this.ce('button', {
    class: 'formio-dialog-close pull-right btn btn-default btn-xs',
    'aria-label': 'close'
  });
  const modalBodyContainer = this.ce(
    'div',
    {
      class: 'formio-dialog-content'
    },
    [modalBody, closeDialog]
  );
  const dialog = this.ce(
    'div',
    {
      class: 'formio-dialog formio-dialog-theme-default component-settings'
    },
    [modalOverlay, modalBodyContainer]
  );
  this.addEventListener(modalOverlay, 'click', function (event) {
    event.preventDefault();
    dialog.close();
  });
  this.addEventListener(closeDialog, 'click', function (event) {
    event.preventDefault();
    dialog.close();
  });
  this.addEventListener(dialog, 'close', () => {
    this.removeChildFrom(dialog, document.body);
  });
  document.body.appendChild(dialog);
  dialog.body = modalBody;
  dialog.bodyContainer = modalBodyContainer;

  dialog.close = () => {
    clearFormFromCache(this.editForm.id);
    dialog.dispatchEvent(new CustomEvent('close'));
    this.removeChildFrom(dialog, document.body);
  };

  return dialog;
};

Base.prototype.inlineEditRollback = function () {
  if (this.hasOwnProperty('_valueBeforeEdit')) {
    if (!isEqual(this.getValue(), this._valueBeforeEdit)) {
      this.setValue(this._valueBeforeEdit);
    }
  }

  this.switchToViewOnlyMode();
};

Base.prototype.clear = function (...args) {
  this._isClearing = true;

  try {
    return originalClear.apply(this, args);
  } finally {
    this._isClearing = false;
  }
};

// A rebuild drops the mark of an empty required field together with the old markup (COREDEV-603)
Base.prototype.redraw = function (...args) {
  const result = originalRedraw.apply(this, args);

  refreshEmptyRequired(this.root, this);

  return result;
};

Base.prototype.destroy = function (...args) {
  if (!this._isClearing) {
    this._isDestroyed = true;
    this._destroyGeneration = (this._destroyGeneration || 0) + 1;

    if (this.triggerRedraw && isFunction(this.triggerRedraw.cancel)) {
      this.triggerRedraw.cancel();
    }
  }

  if (isFunction(this._removeEventListeners)) {
    this._removeEventListeners.call(this);
  }

  return originalDestroy.apply(this, args);
};

Base.prototype.switchToViewOnlyMode = function () {
  if (isFunction(this.cleanAfterInlineEditMode)) {
    this.cleanAfterInlineEditMode();
  }

  this.options.readOnly = true;
  this.options.viewAsHtml = true;
  this._isInlineEditingMode = false;
  // Backstop: every exit from edit mode passes through here, so a save whose promise was
  // dropped (trailing-debounce coalescing) can never leave the component permanently
  // unsavable. Cause: https://citeck.atlassian.net/browse/COREDEV-427
  this._isInlineSaving = false;
  this.element && this.element.classList.remove(INLINE_EDITING_CLASSNAME);

  if (isFunction(this._removeEventListeners)) {
    this._removeEventListeners.call(this);
  }

  this.redraw();

  delete this._valueBeforeEdit;
  delete this._cachedData;
  this._shouldOpenOnEdit = false;
};

export default Base;
