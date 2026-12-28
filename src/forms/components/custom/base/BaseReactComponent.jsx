import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isEqual from 'lodash/isEqual';
import isFunction from 'lodash/isFunction';
import pick from 'lodash/pick';
import React from 'react';
import { createRoot } from 'react-dom/client';

import UnreadableLabel from '../../UnreadableLabel';

import BaseComponent from './BaseComponent';

import RawHtmlWrapper from '@/components/common/RawHtmlWrapper';

export default class BaseReactComponent extends BaseComponent {
  static schema(...extend) {
    return BaseComponent.schema(
      {
        defaultValue: ''
      },
      ...extend
    );
  }

  react = {};
  _viewOnlyPrev = {};
  _refreshOnValuePrev = {};
  _listenersAttached = false;

  get isShowElement() {
    if (this.options.builder) {
      return true;
    }
    const data = this.data;

    return !Boolean(this.component.hidden) && this.fieldLogic(data);
  }

  get htmlAttributes() {
    return {
      ...pick(get(this, 'info.attr', {}), ['id', 'name', 'type']),
      disabled: this.disabled
    };
  }

  get emptyValue() {
    return this.component.multiple ? [] : '';
  }

  get reactComponent() {
    return this.react;
  }

  build() {
    this._isDestroyed = false;

    if (
      !isEqual(this._viewOnlyPrev, this.viewOnly) ||
      (!isEmpty(this.refreshOnValue) && !isEqual(this._refreshOnValuePrev, this.refreshOnValue))
    ) {
      super.clear();
      this.react = {};
      this._listenersAttached = false;
      this._viewOnlyPrev = this.viewOnly;
      this._refreshOnValuePrev = this.refreshOnValue;
    }

    const firstBuild = isEmpty(this.react);

    this.react.wrapper = new Promise(resolveComponent => (this.react.resolve = resolveComponent)).then(component => {
      this.react.wrapper = component;
      this.react.resolve = null;

      return component;
    });

    this.react.innerPromise = new Promise(innerResolve => (this.react.innerResolve = innerResolve)).then(component => {
      this.react.innerResolve = null;

      return component;
    });

    if (this.viewOnly) {
      return this.viewOnlyBuild();
    }

    this.restoreValue();
    this.createElement();

    const labelAtTheBottom = this.component.labelPosition === 'bottom';
    if (!labelAtTheBottom && firstBuild) {
      this.createLabel(this.element);
    }

    if (this.shouldDisable) {
      this.disabled = true;
    }

    this.embedReactContainer(this.element, 'div');
    this.setContainerStyles();
    this.renderReactComponent(firstBuild);

    if (firstBuild) {
      this.errorContainer = this.element;
      this.createErrorElement();

      if (labelAtTheBottom) {
        this.createLabel(this.element);
      }

      this.createDescription(this.element);
      this.createInlineEditSaveAndCancelButtons();
      if (!this._listenersAttached) {
        this.attachRefreshOn();
        this.attachLogic();
        this._listenersAttached = true;
      }
    } else {
      this.updateDescription();
    }

    // Cause: form.io logic action property/hidden — обёртка Base.prototype.build
    // не отрабатывает, т.к. этот build() не вызывает super.build().
    // Зеркалим её поведение из src/forms/components/override/base/Base.js:737-739.
    if (!this.options.builder) {
      this.showElement(this.visible && !this.component.hidden);
    }
  }

  // Cause: https://citeck.atlassian.net/browse/ECOSUI-1506
  updateDescription() {
    if (!this.description) {
      this.createDescription(this.element);
      return;
    }

    // Cause: https://citeck.atlassian.net/browse/ECOSUI-1558
    this.description.innerHTML = this.t(this.component.description);
  }

  embedReactContainer(container, tag) {
    if (!this.react.container) {
      this.react.container = this.ce(tag);
      container.appendChild(this.react.container);
    }
  }

  setContainerStyles() {
    const input = this.react.container;

    if (this.labelOnTheLeftOrRight(this.component.labelPosition)) {
      const totalLabelWidth = this.getLabelWidth() + this.getLabelMargin();

      input.style.width = ''.concat(100 - totalLabelWidth, '%');
      input.style.display = 'inline-block';

      if (this._isInlineEditingMode) {
        input.style.marginLeft = totalLabelWidth + '%';
      }
    }
  }

  createViewOnlyValue(container) {
    this.embedReactContainer(container, 'dd');
    this.createInlineEditButton(container);
    this.renderReactComponent();
  }

  updateReactComponent(updateFunc) {
    this.react.innerPromise.then(comp => isFunction(updateFunc) && updateFunc(comp));
  }

  replaceReactComponent(component) {
    this.react.wrapper.setComponent(component);
  }

  setReactProps(props) {
    if (!isEmpty(this.react.resolve)) {
      this.react.waitingProps = { ...(this.react.waitingProps || {}), ...props };

      !isEmpty(this.react.wrapper) &&
        this.react.wrapper.then(w => {
          w.setProps(this.react.waitingProps);
          this.react.waitingProps = {};
        });
    } else {
      // is this checking required?
      if (!isEmpty(this.react.wrapper)) {
        this.react.wrapper.setProps(props);
      }
    }
  }

  getComponentToRender() {
    throw new Error('Component to render is not specified!');
  }

  getInitialReactProps() {
    return {};
  }

  renderReactComponent(firstBuild = true) {
    const component = this.component.unreadable ? UnreadableLabel : this.getComponentToRender();

    if (this.react.resolve) {
      const doRender = (props = {}) => {
        const updateLoadingState = () => {
          if (this.react.isMounted && this.react.innerComponent && this.react.innerResolve) {
            this.react.innerResolve(this.react.innerComponent);
          }
        };

        const root = this.react.container?._root?._internalRoot ? this.react.container._root : createRoot(this.react.container);

        root.render(
          <RawHtmlWrapper
            onMounted={() => {
              this.react.isMounted = true;
              updateLoadingState();
            }}
            onComponentLoaded={comp => {
              this.react.innerComponent = comp;
              updateLoadingState();
            }}
            component={component}
            ref={this.react.resolve}
            props={props}
          />
        );

        this.react.container._root = root;

        if (!firstBuild && !isEqual(this.react?.innerComponent?.props, props)) {
          this.setReactProps(props);
        }
      };

      let props = this.getInitialReactProps();

      if (props.then) {
        const destroyGeneration = this._destroyGeneration;

        // The answer may come after the form has been closed: rendered then, it would mount the
        // component again, with nobody left to unmount it
        props.then(resolvedProps => destroyGeneration === this._destroyGeneration && doRender(resolvedProps));
      } else {
        doRender(props);
      }
    }
  }

  destroy() {
    if (this.react.container) {
      const root = this.react.container._root;
      this.react.wrapper = null;

      if (root) {
        setTimeout(() => root.unmount(), 0);
      }
    }

    this._listenersAttached = false;

    return super.destroy();
  }

  clear() {
    if (isFunction(this._removeEventListeners)) {
      this._removeEventListeners.call(this);
    }

    if (this.tooltip) {
      this.tooltip.dispose();
      this.tooltip = null;
    }

    if (this.labelElement) {
      this.labelElement.remove();
      this.labelElement = null;
    }

    if (this.errorElement) {
      this.errorElement.remove();
      this.errorElement = null;
    }

    if (this.description) {
      this.description.remove();
      this.description = null;
    }

    if (this.react.container) {
      const root = this.react.container._root;

      this.react.container.remove();
      this.react = {};

      if (root) {
        setTimeout(() => root.unmount(), 0);
      }
    }

    if (this.element) {
      this.element.querySelectorAll('.ecos-form__inline-edit-button, .inline-editing__buttons, .formio-errors').forEach(el => el.remove());
    }

    this._inlineEditSaveButton = null;
  }

  /**
   * Check if a component is eligible for multiple validation (Cause: https://citeck.atlassian.net/browse/ECOSCOM-2489)
   *
   * @return {boolean}
   */
  validateMultiple() {
    return false;
  }

  getValue() {
    return this.dataValue;
  }

  setReactValue(component, value) {
    if (this.component.unreadable) {
      return;
    }

    if (component.setValue) {
      component.setValue(value);
    } else {
      throw new Error('Your component should has setValue method or custom setReactValue implementation');
    }
  }

  onReactValueChanged = (value, flags = {}) => {
    if (isEqual(value, this.dataValue)) {
      return;
    }

    this.setPristine(false);
    this.updateValue({ skipReactWrapperUpdating: true, ...flags }, value);
  };

  setValue(value, flags) {
    flags = this.getFlags.apply(this, arguments);
    this.updateValue(flags, value);
  }

  updateValue(flags, value) {
    if (!this.hasInput) {
      return false;
    }

    flags = flags || {};
    let newValue = value;

    /*if (!this.visible && this.component.clearOnHide) {
      newValue = this.dataValue;
    } else */
    if (value === undefined) {
      newValue = this.getValue(flags);
    }

    if (value === null) {
      newValue = this.emptyValue;
    }

    let changed = newValue !== undefined ? this.hasChanged(newValue, this.dataValue) : false;
    this.dataValue = newValue;

    if (this.viewOnly) {
      this.updateViewOnlyValue(newValue);
    }

    this.updateOnChange(flags, changed);

    if (!flags.skipReactWrapperUpdating && changed) {
      this.updateReactComponent(component => this.setReactValue(component, this.dataValue));
    }

    return changed;
  }
}
