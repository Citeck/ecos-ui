import Formio from 'formiojs/Formio';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import split from 'lodash/split';
import React from 'react';
import { createRoot } from 'react-dom/client';

import UnreadableLabel from '../../UnreadableLabel';
import BaseComponent from '../base/BaseComponent';

import { OrgStructApi } from '@/api/orgStruct';
import SelectOrgstruct from '@/components/common/form/SelectOrgstruct';
import {
  AUTHORITY_TYPE_GROUP,
  AUTHORITY_TYPE_USER,
  DataTypes,
  GroupTypes,
  ROOT_GROUP_NAME,
  TabTypes,
  ViewModes
} from '@/components/common/form/SelectOrgstruct/constants';
import { FORM_MODE_CREATE } from '@/components/forms/EcosForm';

const _array = (str, checkForEmpty) => {
  if (checkForEmpty && !str) {
    return [];
  }

  return split(str, ',').map(item => item.trim());
};

export default class SelectOrgstructComponent extends BaseComponent {
  _root = null;
  _lastRootGroup = undefined;
  // The React root whose window opens together with the field
  _autoOpenRoot = null;
  _isWindowAutoOpened = false;

  static schema(...extend) {
    return BaseComponent.schema(
      {
        label: 'SelectOrgstruct',
        key: 'selectOrgstruct',
        type: 'selectOrgstruct',
        allowedAuthorityType: [AUTHORITY_TYPE_USER, AUTHORITY_TYPE_GROUP].join(', '),
        allowedGroupType: [GroupTypes.ROLE, GroupTypes.BRANCH].join(', '),
        rootGroupName: ROOT_GROUP_NAME,
        customRootGroupName: '',
        allowedGroupSubType: '',
        currentUserByDefault: false,
        excludeAuthoritiesByName: '',
        excludeAuthoritiesByType: '',
        modalTitle: '',
        isSelectedValueAsText: false,
        isSkipSearchInWorkspace: false,
        hideTabSwitcher: false,
        defaultTab: TabTypes.LEVELS,
        dataType: DataTypes.NODE_REF,
        userSearchExtraFields: '',
        isIncludedAdminGroup: false,
        isSearchInAllGroups: false,
        viewModeType: ViewModes.DEFAULT
      },
      ...extend
    );
  }

  static get builderInfo() {
    return {
      title: 'Select Orgstruct',
      icon: 'fa fa-th-list',
      group: 'advanced',
      weight: 0,
      schema: SelectOrgstructComponent.schema()
    };
  }

  get defaultSchema() {
    return SelectOrgstructComponent.schema();
  }

  get emptyValue() {
    return this.component.multiple ? [] : '';
  }

  /**
   * Check if a component is eligible for multiple validation (Cause: https://citeck.atlassian.net/browse/ECOSCOM-2489)
   *
   * @return {boolean}
   */
  validateMultiple() {
    return false;
  }

  createViewOnlyValue(container) {
    this.reactContainer = this.ce('dd');
    container.appendChild(this.reactContainer);
    this.createInlineEditButton(container);
    this.renderReactComponent();
  }

  build() {
    if (this.viewOnly) {
      return this.viewOnlyBuild();
    }

    this.restoreValue();

    this.createElement();

    const labelAtTheBottom = this.component.labelPosition === 'bottom';
    if (!labelAtTheBottom) {
      this.createLabel(this.element);
    }

    this.reactContainer = this.ce('div');
    this.element.appendChild(this.reactContainer);

    if (this.shouldDisable) {
      this.disabled = true;
    }

    this.errorContainer = this.element;
    this.createErrorElement();

    this.renderReactComponent();

    // this.setInputStyles(this.inputsContainer);

    if (labelAtTheBottom) {
      this.createLabel(this.element);
    }

    this.createDescription(this.element);

    this.createInlineEditSaveAndCancelButtons();

    this.attachRefreshOn();
    // this.autofocus();
    this.attachLogic();

    // Cause: form.io logic action property/hidden — обёртка Base.prototype.build
    // не отрабатывает, т.к. этот build() не вызывает super.build().
    // Зеркалим её поведение из src/forms/components/override/base/Base.js:737-739.
    if (!this.options.builder) {
      this.showElement(this.visible && !this.component.hidden);
    }
  }

  renderReactComponent = (config = {}) => {
    const comp = this.component;
    const allowedAuthorityType = comp.allowedAuthorityType || '';
    const allowedGroupType = comp.allowedGroupType || '';
    const allowedGroupSubType = (comp.allowedGroupSubType || '').trim();
    const userSearchExtraFieldsStr = comp.userSearchExtraFields || '';

    const allowedAuthorityTypes = _array(allowedAuthorityType);
    const allowedGroupTypes = _array(allowedGroupType);
    const allowedGroupSubTypes = _array(allowedGroupSubType, true);
    const userSearchExtraFields = _array(userSearchExtraFieldsStr, true);
    const excludeAuthoritiesByType = _array(comp.excludeAuthoritiesByType, true);

    if (!this._root) {
      this._root = createRoot(this.reactContainer);
    }

    if (comp.unreadable) {
      this._root.render(<UnreadableLabel />);
      return;
    }

    if (this.takeOpenOnEdit()) {
      this._autoOpenRoot = this._root;
      this._isWindowAutoOpened = true;
    } else if (this._autoOpenRoot !== this._root) {
      this._isWindowAutoOpened = false;
    }

    const rootGroupName = config.rootGroupName !== undefined ? config.rootGroupName : this._getRootGroup();
    this._lastRootGroup = rootGroupName;

    this._root.render(
      <SelectOrgstruct
        defaultValue={this.dataValue}
        isCompact={comp.isCompact}
        multiple={comp.multiple}
        placeholder={comp.placeholder}
        disabled={comp.disabled}
        allowedAuthorityTypes={allowedAuthorityTypes}
        allowedGroupTypes={allowedGroupTypes}
        rootGroupName={rootGroupName}
        allowedGroupSubTypes={allowedGroupSubTypes}
        excludeAuthoritiesByName={comp.excludeAuthoritiesByName}
        excludeAuthoritiesByType={excludeAuthoritiesByType}
        userSearchExtraFields={userSearchExtraFields}
        viewOnly={this.viewOnly}
        hideTabSwitcher={comp.hideTabSwitcher}
        defaultTab={comp.defaultTab}
        dataType={comp.dataType}
        modalTitle={comp.modalTitle ? this.t(comp.modalTitle) : null}
        isSelectedValueAsText={comp.isSelectedValueAsText}
        isIncludedAdminGroup={comp.isIncludedAdminGroup}
        isSearchInAllGroups={comp.isSearchInAllGroups}
        isSkipSearchInWorkspace={comp.isSkipSearchInWorkspace}
        openByDefault={this._autoOpenRoot === this._root}
        onChange={this.onValueChange}
        onCancelSelect={this.onCancelSelection}
        onError={console.error}
        viewModeType={comp.viewModeType}
      />
    );
  };

  refreshDOM = (config = {}) => {
    this.reactContainer && this.renderReactComponent(config);
  };

  checkConditions(data) {
    const result = super.checkConditions(data);

    if (this.reactContainer && !this.options.builder) {
      const nextRootGroup = this._getRootGroup(data);
      if (nextRootGroup !== this._lastRootGroup) {
        this.refreshDOM({ rootGroupName: nextRootGroup });
      }
    }

    return result;
  }

  destroy() {
    if (this._root) {
      const root = this._root;
      this._root = null;
      this.reactContainer = null;
      setTimeout(() => root.unmount(), 0);
    }
    return super.destroy();
  }

  // Any dismissal of the select window. The one opened together with an empty field takes the edit
  // mode with it; a window opened by the user only closes.
  onCancelSelection = () => {
    if (this._isWindowAutoOpened) {
      this._isWindowAutoOpened = false;
      this.cancelInlineEdit();
    }
  };

  onValueChange = value => {
    this._isWindowAutoOpened = false;
    this.updateValue({ modified: true, changeByUser: true }, value === null ? this.emptyValue : value);
    this.refreshDOM();
  };

  updateValue(flags, value) {
    return super.updateValue(flags, value);
  }

  _getAuthorityRef = (authority, callback) => {
    this._requestedAuthority = authority;

    if (!authority) {
      callback(authority);
      return;
    }

    OrgStructApi.prepareRecordRef(authority).then(({ recordRef }) => {
      callback(recordRef);
    });
  };

  getValue() {
    return this.dataValue;
  }

  _getRootGroup(data) {
    const { customRootGroupName, rootGroupName } = this.component;

    if (customRootGroupName) {
      return this.evaluate(customRootGroupName, data ? { data } : {}, 'value', '');
    }

    return rootGroupName || ROOT_GROUP_NAME;
  }

  setValue(value, flags) {
    if (isEqual(value, this.dataValue) && !isEmpty(value)) {
      return;
    }

    this.dataValue = value;

    if (
      this.pristine && // Cause: https://citeck.atlassian.net/browse/ECOSCOM-3241
      isEqual(value, this.emptyValue) &&
      this.component.currentUserByDefault &&
      !this.viewOnly &&
      this.options.formMode === FORM_MODE_CREATE
    ) {
      const currentUser = (Formio.getUser() || '').toLowerCase();

      value = Array.isArray(value) ? [currentUser] : currentUser;
    }

    const setValueImpl = v => {
      const val = v || this.component.defaultValue || this.emptyValue;
      this.updateValue(flags, val);
      this.refreshDOM();
    };

    if (Array.isArray(value)) {
      const promises = value.map(auth => new Promise(resolve => this._getAuthorityRef(auth, resolve)));
      Promise.all(promises).then(setValueImpl);
    } else {
      this._getAuthorityRef(value, setValueImpl);
    }
  }
}
