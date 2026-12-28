/* eslint-disable array-callback-return */

import DOMPurify from 'dompurify';
import FormIOSelectComponent from 'formiojs/components/select/Select';
import _ from 'lodash';

import { getMLValue, t } from '../../../../helpers/util';
import Choices from '../../../choices';
import Base from '../../override/base/Base';

const baseAddInput = Base.prototype.addInput;
const SERVER_DATA_SOURCES = ['url', 'resource'];

export default class SelectComponent extends FormIOSelectComponent {
  static schema(...extend) {
    return FormIOSelectComponent.schema(
      {
        unavailableItems: {
          isActive: false,
          code: ''
        },
        refreshOnEvent: false,
        selectThreshold: 0.3
      },
      ...extend
    );
  }

  static optimizeSchema(comp) {
    return {
      ...comp,
      data: _.omitBy(comp.data, (value, key) => key !== comp.dataSrc)
    };
  }

  get defaultSchema() {
    return SelectComponent.schema();
  }

  get unavailableItems() {
    const { code: items, isActive } = _.get(this.component, 'unavailableItems', {});

    if (!isActive) {
      return [];
    }

    return this.evaluate(items, {}, 'value', true);
  }

  hideDropdown() {
    if (!_.get(this, 'choices.dropdown.isActive')) {
      return false;
    }

    this.choices.hideDropdown();
  }

  // The html5 widget has no Choices: it stays focused
  openInlineEditor() {
    this.choices && this.choices.showDropdown();
  }

  /**
   * The label as markup: the choices.js templates, the html5 `<option>`s and the view-mode value
   * (`setupValueElement`) all render it as HTML. A data label is escaped here, once, so it shows as
   * text everywhere; server-loaded options (`url` / `resource`) skip form `this.t(...)`, and the
   * author's `component.template` stays markup, gets the label escaped and its output sanitized
   * without a second `this.t(...)` pass, like in EcosSelect.
   * Cause: COREDEV-546
   */
  itemTemplate(data) {
    if (!data) {
      return '';
    }

    // If they wish to show the value in read only mode, then just return the itemValue here.
    if (this.options.readOnly && this.component.readOnlyValue) {
      const value = this.itemValue(data);

      return typeof value === 'string' ? _.escape(value) : value;
    }

    const isServerDataSrc = SERVER_DATA_SOURCES.includes(this.component.dataSrc);
    const hasLabel = _.isObject(data) && !_.isNil(data.label) && data.label !== '';
    const rawLabel = hasLabel ? data.label : data;
    let label;

    if (_.isObject(rawLabel)) {
      label = getMLValue(rawLabel);
    } else if (isServerDataSrc) {
      label = rawLabel;
    } else {
      label = this.t(rawLabel);
    }

    // Perform a fast interpretation if we should not use the template.
    if (!this.component.template || typeof data === 'string') {
      return typeof label === 'string' ? _.escape(label) : label;
    }

    // The label is data and shows as text inside the author's markup; the rest of the item is sanitized.
    const item = hasLabel ? { ...data, label: _.escape(label) } : data;
    const template = this.interpolate(this.component.template, { item });

    if (template) {
      return DOMPurify.sanitize(template);
    }

    return _.escape(JSON.stringify(data));
  }

  /**
   * formio's own, except that a bare string value is data and is escaped: the result is markup, like
   * that of `itemTemplate`. COREDEV-546
   */
  asString(value) {
    value = value || this.getValue();

    if (['values', 'custom'].includes(this.component.dataSrc)) {
      const { items, valueProperty } =
        this.component.dataSrc === 'values'
          ? { items: this.component.data.values, valueProperty: 'value' }
          : { items: this.getCustomItems(), valueProperty: this.component.valueProperty };

      value =
        this.component.multiple && Array.isArray(value)
          ? _.filter(items, item => value.includes(item.value))
          : valueProperty
            ? _.find(items, [valueProperty, value])
            : value;
    }

    if (_.isString(value)) {
      return _.escape(value);
    }

    if (Array.isArray(value)) {
      const items = value.map(item => this.itemTemplate(item));

      return items.length > 0 ? items.join('<br />') : '-';
    }

    return !_.isNil(value) ? this.itemTemplate(value) : '-';
  }

  addOption(value, label, attr) {
    const option = {
      value: value,
      label: label,
      disabled: this.unavailableItems.includes(value),
      // TODO: unable to add multiple custom properties
      customProperties: this.unavailableItems.includes(value)
    };

    if (value) {
      this.selectOptions.push(option);
    }
    if (this.choices) {
      return;
    }

    option.element = document.createElement('option');
    if (this.dataValue === option.value) {
      option.element.setAttribute('selected', 'selected');
      option.element.selected = 'selected';
    }
    option.element.innerHTML = label;
    if (attr) {
      _.each(attr, (value, key) => {
        option.element.setAttribute(key, value);
      });
    }
    this.selectInput.appendChild(option.element);
  }

  addCurrentChoices(values, items, keyValue) {
    if (!values) {
      return false;
    }

    const notFoundValuesToAdd = [];
    const added = values.reduce((defaultAdded, value) => {
      if (!value) {
        return defaultAdded;
      }
      let found = false;

      // Make sure that `items` and `this.selectOptions` points
      // to the same reference. Because `this.selectOptions` is
      // internal property and all items are populated by
      // `this.addOption` method, we assume that items has
      // 'label' and 'value' properties. This assumption allows
      // us to read correct value from the item.
      const isSelectOptions = items === this.selectOptions;
      if (items && items.length) {
        _.each(items, choice => {
          if (choice._id && value._id && choice._id === value._id) {
            found = true;

            return false;
          }

          const itemValue = keyValue ? choice.value : this.itemValue(choice, isSelectOptions);
          found |= _.isEqual(itemValue, value);

          return !found;
        });
      }

      // Add the default option if no item is found.
      if (!found) {
        notFoundValuesToAdd.push({
          value: this.itemValue(value),
          label: this.itemTemplate(value)
        });

        return true;
      }

      return found || defaultAdded;
    }, false);

    // Cause: https://citeck.atlassian.net/browse/ECOSUI-169
    // if (notFoundValuesToAdd.length) {
    //   if (this.choices) {
    //     this.choices.setChoices(notFoundValuesToAdd, 'value', 'label');
    //   }
    //   else {
    //     notFoundValuesToAdd.map(notFoundValue => {
    //       this.addOption(notFoundValue.value, notFoundValue.label);
    //     });
    //   }
    // }
    return added;
  }

  addInput(input, container) {
    baseAddInput.call(this, input, container);

    if (this.component.multiple) {
      input.setAttribute('multiple', true);
    }

    if (this.component.widget === 'html5') {
      this.triggerUpdate();
      this.focusableElement = input;
      this.addEventListener(input, 'focus', () => this.update());
      this.addEventListener(input, 'keydown', event => {
        const { keyCode } = event;

        if ([8, 46].includes(keyCode)) {
          this.setValue(null);
        }
      });
      return;
    }

    const useSearch = this.component.hasOwnProperty('searchEnabled') ? this.component.searchEnabled : true;
    const placeholderValue = this.t(this.component.placeholder);
    let customOptions = this.component.customOptions || {};
    if (typeof customOptions == 'string') {
      try {
        customOptions = JSON.parse(customOptions);
      } catch (err) {
        console.warn(err.message);
        customOptions = {};
      }
    }

    const searchField = this.component.searchField;
    const choicesOptions = {
      removeItemButton: this.component.disabled ? false : _.get(this.component, 'removeItemButton', true),
      itemSelectText: '',
      classNames: {
        containerOuter: 'choices form-group formio-choices',
        containerInner: 'form-control'
      },
      addItemText: false,
      placeholder: !!this.component.placeholder,
      placeholderValue: placeholderValue,
      noResultsText: this.t('No results found'),
      noChoicesText: this.t('No choices to choose from'),
      searchPlaceholderValue: this.t('Type to search'),
      shouldSort: false,
      position: this.component.dropdown || 'auto',
      searchEnabled: useSearch,
      searchChoices: !searchField,
      searchFields: this.component.searchFields || (searchField ? [`value.${searchField}`] : ['label']),
      fuseOptions: Object.assign(
        {
          include: 'score',
          threshold: _.get(this, 'component.searchThreshold', 0.3)
        },
        _.get(this, 'component.fuseOptions', {})
      ),
      itemComparer: _.isEqual,
      // The English "Remove item" hardcoded by choices.js is localized once in `src/forms/choices`
      ...customOptions
    };

    const tabIndex = input.tabIndex;
    this.addPlaceholder(input);
    input.setAttribute('dir', this.i18next.dir());
    this.choices = new Choices(input, choicesOptions);

    if (this.component.multiple) {
      this.focusableElement = this.choices.input.element;
    } else {
      this.focusableElement = this.choices.containerInner.element;
      this.choices.containerOuter.element.setAttribute('tabIndex', '-1');
      if (useSearch) {
        this.addEventListener(this.choices.containerOuter.element, 'focus', () => this.focusableElement.focus());
      }
    }

    if (this.isInfiniteScrollProvided) {
      this.scrollList = this.choices.choiceList.element;
      this.onScroll = function () {
        const isLoadingAvailable =
          !this.isScrollLoading &&
          this.additionalResourcesAvailable &&
          this.scrollList.scrollTop + this.scrollList.clientHeight >= this.scrollList.scrollHeight;
        if (isLoadingAvailable) {
          this.isScrollLoading = true;
          this.choices.setChoices(
            [
              {
                value: ''.concat(this.id, '-loading'),
                label: t('ecos-ui.select.loading-message'),
                disabled: true
              }
            ],
            'value',
            'label'
          );
          this.triggerUpdate(this.choices.input.element.value);
        }
      };
      this.scrollList.addEventListener('scroll', this.onScroll);
    }

    this.addFocusBlurEvents(this.focusableElement);
    this.focusableElement.setAttribute('tabIndex', tabIndex);

    this.setInputStyles(this.choices.containerOuter.element);

    // If a search field is provided, then add an event listener to update items on search.
    if (this.component.searchField) {
      // Make sure to clear the search when no value is provided.
      if (this.choices && this.choices.input && this.choices.input.element) {
        this.addEventListener(this.choices.input.element, 'input', event => {
          this.isFromSearch = !!event.target.value;
          if (!event.target.value) {
            this.triggerUpdate();
          } else {
            this.serverCount = null;
            this.downloadedResources = [];
          }
        });
      }
      this.addEventListener(input, 'search', event => this.triggerUpdate(event.detail.value));
      this.addEventListener(input, 'stopSearch', () => this.triggerUpdate());
    }

    this.addEventListener(input, 'showDropdown', () => {
      if (this.dataValue) {
        this.triggerUpdate();
      }
      this.update();
    });
    if (placeholderValue && this.choices._isSelectOneElement) {
      this.addEventListener(input, 'removeItem', () => {
        const items = this.choices._store.activeItems;
        if (!items.length) {
          this.choices._addItem({
            value: placeholderValue,
            label: placeholderValue,
            choiceId: 0,
            groupId: -1,
            customProperties: null,
            placeholder: true,
            keyCode: null
          });
        }
      });
    }

    // Add value options.
    if (this.addValueOptions()) {
      this.restoreValue();
    }

    // Force the disabled state with getters and setters.
    // eslint-disable-next-line no-self-assign
    this.disabled = this.disabled;
    this.triggerUpdate();
  }

  async getCustomItems() {
    const evaluated = this.evaluate(
      this.component.data.custom,
      {
        values: []
      },
      'values'
    );

    if (_.isFunction(_.get(evaluated, 'then'))) {
      return await evaluated;
    }

    return evaluated;
  }

  async updateCustomItems() {
    const items = await this.getCustomItems();

    this.setItems(items || []);
  }

  async update() {
    if (this.component.dataSrc === 'custom') {
      await this.updateCustomItems();
    }

    // Activate the control.
    this.activate();
  }
}
