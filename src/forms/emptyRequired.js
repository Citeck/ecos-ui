import get from 'lodash/get';
import isFunction from 'lodash/isFunction';

import Validator from './components/Validator';
import { getTabsComponents } from './components/override/tabs/tabErrors';

import { FORM_MODE_EDIT, isNewRecordFormMode } from '@/components/forms/EcosForm/constants';

/**
 * COREDEV-603: marks of the required fields that are still empty, shown before the form is submitted.
 *
 * The marks are deliberately NOT formio errors. An error (`component.error`) is part of the form state: it gets into
 * `form.errors`, the lists `showErrors` builds, `componentError` events and the validity the form reports on a change —
 * and formio drops it on the next change of any other field, because an untouched field is always valid for it. A mark
 * only says "still to be filled": it lives beside the error, changes neither data nor validity, and is recomputed from
 * the current values after every change.
 */

/** The tabs holding empty required fields are marked, the fields themselves are not. */
export const EMPTY_REQUIRED_TABS = 'tabs';
/** The tabs are marked and every empty required field says so under itself. */
export const EMPTY_REQUIRED_FIELDS = 'fields';

/** Class of the message under a field. */
export const EMPTY_REQUIRED_CLASS = 'formio-empty-required';

/**
 * What a form shows about its empty required fields when it opens. Forms with no mode of their own (tasks) show nothing.
 *
 * @param {Object} [options] form options
 * @returns {string|null}
 */
export function getEmptyRequiredMode({ formMode, readOnly, viewAsHtml, showValidationInViewMode } = {}) {
  if (readOnly) {
    return viewAsHtml && showValidationInViewMode ? EMPTY_REQUIRED_TABS : null;
  }

  if (formMode === FORM_MODE_EDIT) {
    return EMPTY_REQUIRED_FIELDS;
  }

  return isNewRecordFormMode(formMode) ? EMPTY_REQUIRED_TABS : null;
}

/**
 * Message of the `required` validator for the current value, an empty string when it passes. Only this validator is run:
 * custom ones are scripts of the form and may do anything, and a form that has just been opened must not run them.
 */
function getEmptyRequiredMessage(component) {
  const setting = get(component, 'component.validate.required');

  if (!setting || !component.hasInput || component.component.unreadable || component.type === 'asyncData') {
    return '';
  }

  // Reading `dataValue` of a radio checkbox writes to the form data
  const value = component.isRadioCheckbox ? get(component.data, component.key) : component.validationValue;
  // Formio lets an empty list through without a check; here it is a field nobody has filled
  const values = component.validateMultiple(value) && value.length ? value : [value];
  let message = '';

  values.some(item => {
    message = Validator.checkValidator(component, Validator.validators.required, setting, item, component.data);
    return !!message;
  });

  const customMessage = message && get(component, 'component.validate.customMessage');

  return customMessage ? component.t(customMessage, { field: component.errorLabel, data: component.data }) : message;
}

function getChildren(component) {
  if (Array.isArray(component.editRows)) {
    // an edit grid keeps the components of a row on the row; a closed row has nothing on screen
    return component.editRows.filter(row => row.isOpen || row.editing).flatMap(row => row.components || []);
  }

  return isFunction(component.getComponents) ? component.getComponents() : [];
}

/**
 * Renders the message of a marked field, or takes it away: in the tabs mode, once the field is filled and while the
 * field shows an error of its own.
 */
export function syncEmptyRequiredMessage(component) {
  const { errorContainer: container, errorElement } = component;
  const isMessageMode = get(component, 'root.emptyRequiredMode') === EMPTY_REQUIRED_FIELDS;
  // a rebuild leaves the error element of the old markup behind
  const isErrorShown = !!errorElement && !!errorElement.innerHTML && errorElement.parentNode === container;
  const message = isMessageMode && !isErrorShown ? component.emptyRequired : '';
  let node = component._emptyRequiredNode;

  if (node && (!message || node.parentNode !== container)) {
    node.remove();
    node = component._emptyRequiredNode = null;
  }

  if (!message || !container) {
    return;
  }

  if (!node) {
    node = component._emptyRequiredNode = component.ce('div', { class: EMPTY_REQUIRED_CLASS });
    container.appendChild(node);
  }

  if (node.textContent !== message) {
    node.textContent = message;
  }
}

/** Whether a submit would look at the component, as far as it depends on the component itself. */
function isChecked(component) {
  if (component.visible === false || get(component, 'component.hidden')) {
    return false;
  }

  // A data grid the user has not touched is let through on submit, with everything inside it
  return !(isFunction(component.hasOnlyBlankRows) && component.hasOnlyBlankRows());
}

function isInsideChecked(component, form) {
  for (let parent = component.parent; parent && parent !== form; parent = parent.parent) {
    if (!isChecked(parent)) {
      return false;
    }
  }

  return true;
}

/**
 * Recomputes the marks of a subtree.
 *
 * @returns {{ holds: boolean, changed: boolean }} whether the subtree holds a mark, and whether that is news for any
 * component in it. The answer is remembered per container, because a marked field may be gone with its row.
 */
function markSubtree(component, isParentChecked) {
  const areChildrenChecked = isParentChecked && isChecked(component);

  component.emptyRequired = areChildrenChecked ? getEmptyRequiredMessage(component) : '';
  syncEmptyRequiredMessage(component);

  let holds = !!component.emptyRequired;
  let changed = false;

  getChildren(component).forEach(child => {
    const result = markSubtree(child, areChildrenChecked);

    holds = holds || result.holds;
    changed = changed || result.changed;
  });

  changed = changed || holds !== !!component._heldEmptyRequired;
  component._heldEmptyRequired = holds;

  return { holds, changed };
}

/**
 * Does the component, or anything inside it, hold an empty required field?
 *
 * @param {Object} component
 * @returns {boolean}
 */
export function hasEmptyRequired(component) {
  return !!component.emptyRequired || getChildren(component).some(hasEmptyRequired);
}

/**
 * Brings the marks in line with the current values. Does nothing until {@link showEmptyRequired} has been called.
 *
 * @param {Object} form
 * @param {Object} [scope] the component to look at, when only its subtree has been rebuilt
 */
export function refreshEmptyRequired(form, scope = form) {
  if (!form || !form.emptyRequiredMode || form._isDestroyed) {
    return;
  }

  if (markSubtree(scope, isInsideChecked(scope, form)).changed) {
    getTabsComponents(form).forEach(tabs => tabs.refreshTabErrors());
  }
}

/**
 * Turns the marks on for a form that has been built and filled with the record data.
 *
 * @param {Object} form
 * @param {string|null} mode see {@link getEmptyRequiredMode}
 */
export function showEmptyRequired(form, mode) {
  form.emptyRequiredMode = mode;
  refreshEmptyRequired(form);
}
