import DOMPurify from 'dompurify';
import Formio from 'formiojs/Formio';
import _ from 'lodash';

import Choices, { getMarkupText } from '../../../choices';
import { requestAnimationFrame } from '../../override/misc';
import BaseComponent from '../base/BaseComponent';

import { createDocumentUrl } from '@/helpers/urls';
import { getMLValue, isNodeRef, isRecordRef, t } from '@/helpers/util';

const SERVER_DATA_SOURCES = ['url', 'resource'];

export default class SelectComponent extends BaseComponent {
  static schema(...extend) {
    return BaseComponent.schema(
      {
        type: 'ecosSelect',
        label: 'Select',
        key: 'ecosSelect',
        data: {
          values: [],
          json: '',
          url: '',
          resource: '',
          custom: ''
        },
        limit: 100,
        dataSrc: 'url',
        valueProperty: 'value',
        filter: '',
        searchEnabled: true,
        searchField: '',
        minSearch: 0,
        readOnlyValue: false,
        authenticate: false,
        template: '<span>{{ item.label }}</span>',
        selectFields: '',
        searchThreshold: 0.3,
        fuseOptions: {},
        customOptions: {},
        refreshEventName: '',
        dataPreProcessingCode: '',
        unavailableItems: {
          isActive: false,
          code: ''
        },
        lazyLoad: false,
        selectValues: '',
        disableLimit: false,
        sort: '',
        refreshOnEvent: false,
        selectThreshold: 0.3,
        refreshOn: [],
        isSelectedValueAsText: false
      },
      ...extend
    );
  }

  static get builderInfo() {
    return {
      title: 'ECOS Select',
      group: 'basic',
      icon: 'fa fa-th-list',
      weight: 70,
      documentation: 'http://help.form.io/userguide/#select',
      schema: SelectComponent.schema()
    };
  }

  _hasItemsBeenAlreadyLoadedOnce = false;

  // Check if there is data of such nesting
  checkEnclosureData(data, path = '', splitter = '.') {
    let flag = false;

    if (!!path) {
      const roads = path.split(splitter);
      let currentData = data;

      roads.forEach(road => {
        if (Array.isArray(currentData)) {
          if (currentData.length === 0) {
            return false;
          }
          currentData = currentData[0];
        }

        if (currentData[road] === undefined) {
          flag = false;
          return;
        }

        currentData = currentData[road];
      });

      if (currentData !== undefined) {
        flag = true;
      }
    }

    return flag;
  }

  checkConditions(data) {
    let result = super.checkConditions(data);
    const refreshOn = this.component.refreshOn;

    switch (true) {
      case result && !this._hasItemsBeenAlreadyLoadedOnce: {
        this.triggerUpdate();
        break;
      }
      case result && _.isArray(refreshOn) && refreshOn.length > 0 && !_.isUndefined(this.component.forceReload): {
        const find = refreshOn.filter(item => this.checkEnclosureData(data, item));

        if (find && find.length) {
          this.triggerUpdate();
        }

        break;
      }
      default:
        return result;
    }

    return result;
  }

  build() {
    super.build();

    if (this.component.refreshEventName) {
      this.on(
        this.component.refreshEventName,
        () => {
          this.triggerUpdate();
        },
        true
      );
    }
  }

  createViewOnlyValue(container) {
    if (this.component.dataSrc === 'url') {
      this.updateItems('', !this.active, () => {
        super.updateViewOnlyValue();
      });
    }

    super.createViewOnlyValue(container);
  }

  constructor(component, options, data) {
    super(component, options, data);

    // Trigger an update.
    this.triggerUpdate = _.debounce(this.updateItems.bind(this), 100, {
      leading: true,
      trailing: true
    });

    // Keep track of the select options.
    this.selectOptions = [];

    // Keep track of the last batch of items loaded.
    this.currentItems = [];
    this.loadedItems = 0;
    this.isScrollLoading = false;
    this.scrollTop = 0;

    // If this component has been activated.
    this.activated = false;

    // Determine when the items have been loaded.
    this.itemsLoaded = new Promise(resolve => {
      this.itemsLoadedResolve = resolve;
    });
  }

  get dataReady() {
    return this.itemsLoaded;
  }

  get defaultSchema() {
    return SelectComponent.schema();
  }

  get emptyValue() {
    return this.component.multiple ? [] : '';
  }

  get unavailableItems() {
    const { code: items, isActive } = _.get(this.component, 'unavailableItems', {});

    if (!isActive) {
      return [];
    }

    return this.evaluate(items, {}, 'value', true);
  }

  elementInfo() {
    const info = super.elementInfo();
    info.type = 'select';
    info.changeEvent = 'change';
    return info;
  }

  createWrapper() {
    return false;
  }

  /**
   * `label` is either the item's own label or value — data, i.e. text — or, with `component.template`,
   * the output of that template, which the form's author writes as markup on purpose. `isHtml` tells
   * them apart for `itemTemplate`. Server-loaded options (`url` / `resource`) are already localized
   * on the server and must not be re-translated through form `this.t(...)`. The template interpolates
   * item data raw, so its output is sanitized without a second `this.t(...)` pass.
   * @param {*} data
   * @return {{label: *, isHtml: boolean}}
   */
  resolveLabel(data) {
    if (!data) {
      return { label: '', isHtml: false };
    }

    // If they wish to show the value in read only mode, then just return the itemValue here.
    if (this.options.readOnly && this.component.readOnlyValue) {
      return { label: this.itemValue(data), isHtml: false };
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
      return { label, isHtml: false };
    }

    // The label is data and shows as text inside the author's markup; the rest of the item is sanitized.
    const item = hasLabel ? { ...data, label: _.escape(label) } : data;
    const template = this.interpolate(this.component.template, { item });

    if (template) {
      return { label: DOMPurify.sanitize(template), isHtml: true };
    } else {
      return { label: JSON.stringify(data), isHtml: false };
    }
  }

  /**
   * The label as markup, for every consumer: the Choices widget (its templates render labels as HTML),
   * the `<option>`s of the html5 widget and the view-mode value (`setupValueElement`) all take it as
   * HTML, while the helpers that need its text strip the tags. A data label is escaped here, once, and
   * so renders as the literal text everywhere; the author template output is kept as (sanitized) markup.
   * Cause: COREDEV-546 - a record name like `<img onerror>` ran on the record card and in the edit form
   */
  itemTemplate(data) {
    const { label, isHtml } = this.resolveLabel(data);
    const html = isHtml ? label : _.escape(label);

    if (this.viewOnly && !this.component.isSelectedValueAsText && (data.recordRef || isNodeRef(data.value) || isRecordRef(data.value))) {
      return `<a href='${_.escape(createDocumentUrl(data.recordRef || data.value))}'>${html}</a>`;
    }

    return html;
  }

  /**
   * @param {*} data
   * @param {Boolean} forceUseValue default false; if true, return 'value' property of the data
   * @return {*}
   */
  itemValue(data, forceUseValue = false) {
    if (_.isObject(data)) {
      if (this.component.valueProperty) {
        return _.get(data, this.component.valueProperty);
      }

      if (forceUseValue) {
        return data.value;
      }
    }

    return data;
  }

  createInput(container) {
    this.selectContainer = container;
    this.selectInput = super.createInput(container);
  }

  /**
   * Adds an option to the select dropdown
   * @param value
   * @param label
   * @param attr
   */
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

    if (this.selectInput) {
      this.selectInput.appendChild(option.element);
    }
  }

  addValueOptions(items) {
    items = items || [];
    if (!this.selectOptions.length) {
      if (this.choices) {
        // Add the currently selected choices if they don't already exist.
        const currentChoices = Array.isArray(this.dataValue) ? this.dataValue : [this.dataValue];
        return this.addCurrentChoices(currentChoices, items);
      } else if (!this.component.multiple) {
        this.addPlaceholder(this.selectInput);
      }
    }
    return false;
  }

  /**
   * Return if the list is loading from scroll. or not.
   *
   * @return {boolean|*}
   */
  get scrollLoading() {
    return this.isScrollLoading;
  }

  /**
   * Sets the scroll loading state.
   *
   * @param isScrolling
   * @return {undefined|boolean}
   */
  set scrollLoading(isScrolling) {
    // Only continue if they are different.
    if (this.isScrollLoading === isScrolling) {
      return;
    }
    if (isScrolling) {
      this.choices.setChoices(
        [
          ...this.selectOptions,
          {
            value: '',
            label: 'Loading...',
            disabled: true
          }
        ],
        'value',
        'label',
        true
      );
    } else {
      const loadingItem = this.scrollList.querySelector('.choices__item--disabled');
      if (loadingItem) {
        // Remove the loading text.
        this.scrollList.removeChild(loadingItem);
      }
    }

    requestAnimationFrame(() => {
      if (this.scrollList && typeof this.scrollList.scrollTo === 'function') {
        this.scrollList.scrollTo(0, this.scrollTop);
      }
    });

    this.isScrollLoading = isScrolling;
    return isScrolling;
  }

  stopInfiniteScroll() {
    // Remove the infinite scroll listener.
    this.scrollLoading = false;
    if (this.scrollList) {
      this.scrollList.removeEventListener('scroll', this.onScroll);
    }
  }

  /* eslint-disable max-statements */
  setItems(items, fromSearch) {
    // If the items is a string, then parse as JSON.
    if (typeof items == 'string') {
      try {
        items = JSON.parse(items);
      } catch (err) {
        console.warn(err.message);
        items = [];
      }
    }

    function isItemsContainElement(items, element) {
      return _.find(items, item => {
        if (_.isEmpty(item)) {
          return false;
        }

        if (_.isString(item)) {
          return item === element;
        }

        if (_.isArray(element) && !_.isEmpty(element)) {
          return element.includes(_.get(item, 'value'));
        }

        return _.get(item, 'value') === element;
      });
    }

    if (
      this.options.editInFormBuilder &&
      this.dataValue &&
      this.component.key === 'defaultValue' &&
      !isItemsContainElement(items, this.dataValue)
    ) {
      items = [...items];
      items.push({ label: this.dataValue, value: this.dataValue });
    }

    // Helps to remove unnecessary updates, get rid of looping
    if (_.isEmpty(items) && _.isEmpty(this.currentItems)) {
      // If the component has no refresh attributes but has some dataValue and the select is empty,
      // it needs to be set to the value of the select.
      if (_.get(this.choices, 'input.element') && this.dataValue !== this.choices.input.element.value) {
        const refreshOn = this.component.refreshOn;
        if (refreshOn && _.isArray(refreshOn) && refreshOn.length === 0) {
          this.triggerUpdate(this.dataValue);
        }
      }

      return;
    }

    const isFound = isItemsContainElement(items, this.dataValue);

    // Reset the selected value if it is not in the list
    if (this.dataValue && !isFound) {
      this.setValue('');
    }

    // Allow js processing (needed for form builder)
    if (this.component.onSetItems && typeof this.component.onSetItems === 'function') {
      const newItems = this.component.onSetItems(this, items);
      if (newItems) {
        items = newItems;
      }
    }

    if (!this.choices && this.selectInput) {
      if (this.loading) {
        this.removeChildFrom(this.selectInput, this.selectContainer);
      }

      this.selectInput.innerHTML = '';
    }

    // If they provided select values, then we need to get them instead.
    if (this.component.selectValues) {
      items = _.get(items, this.component.selectValues);
    }

    if (this.scrollLoading) {
      // Check if the first two items are equal, and if so, then we can assume that this is the same list
      // and we should skip over the loading.
      if (
        this.currentItems.length &&
        items.length &&
        _.isEqual(this.currentItems[0], items[0]) &&
        _.isEqual(this.currentItems[1], items[1])
      ) {
        this.stopInfiniteScroll();
        this.loading = false;
        return;
      }

      // If we have gone beyond our limit, then stop.
      if (items.limit && items.length < items.limit) {
        this.stopInfiniteScroll();
      }

      // Increment the loadedItems.
      this.loadedItems += items.length;
    } else {
      this.selectOptions = [];
      this.loadedItems = items.length;
    }

    this.currentItems = items;

    // Add the value options.
    if (!fromSearch) {
      this.addValueOptions(items);
    }

    if (this.component.widget === 'html5' && !this.component.placeholder) {
      this.addOption(null, '');
    }

    // Iterate through each of the items.
    _.each(items, item => {
      this.addOption(this.itemValue(item), this.itemTemplate(item));
    });

    if (this.choices) {
      this.choices.setChoices(this.selectOptions, 'value', 'label', true);
    } else if (this.loading) {
      // Re-attach select input.
      this.appendTo(this.selectInput, this.selectContainer);
    }

    // We are no longer loading.
    this.scrollLoading = false;
    this.loading = false;

    // If a value is provided, then select it.
    if (this.dataValue) {
      this.setValue(this.dataValue, true);
    } else {
      // If a default value is provided then select it.
      const defaultValue = this.defaultValue;
      if (defaultValue) {
        this.setValue(defaultValue);
      } else if (this._pendingClear) {
        this.setValue(this.dataValue, true);
      }
    }

    // Say we are done loading the items.
    this.itemsLoadedResolve();
  }
  /* eslint-enable max-statements */

  loadItems(url, search, headers, options, method, body, callback) {
    options = options || {};

    // See if they have not met the minimum search requirements.
    const minSearch = parseInt(this.component.minSearch, 10);
    if (this.component.searchField && minSearch > 0 && (!search || search.length < minSearch)) {
      // Set empty items.
      typeof callback === 'function' && callback();

      return this.setItems([]);
    }

    // Ensure we have a method and remove any body if method is get
    method = method || 'GET';
    if (method.toUpperCase() === 'GET') {
      body = null;
    }

    const limit = this.component.limit || 100;
    const skip = this.loadedItems || 0;
    const query =
      this.component.dataSrc === 'url'
        ? {}
        : {
            limit: limit,
            skip: skip
          };

    // Allow for url interpolation.
    url = this.interpolate(url, {
      formioBase: Formio.getBaseUrl(),
      search,
      limit,
      skip,
      page: Math.abs(Math.floor(skip / limit))
    });

    // Add search capability.
    if (this.component.searchField && search) {
      if (Array.isArray(search)) {
        query[`${this.component.searchField}__in`] = search.join(',');
      } else {
        query[`${this.component.searchField}__regex`] = search;
      }
    }

    // If they wish to return only some fields.
    if (this.component.selectFields) {
      query.select = this.component.selectFields;
    }

    // Add sort capability
    if (this.component.sort) {
      query.sort = this.component.sort;
    }

    if (!_.isEmpty(query)) {
      // Add the query string.
      url += (!url.includes('?') ? '?' : '&') + Formio.serialize(query, item => this.interpolate(item));
    }

    this.loading = true;

    const processItems = items => {
      if (this.component.dataPreProcessingCode) {
        return this.evaluate(this.component.dataPreProcessingCode, { queryResult: items }, 'values', true);
      }

      return items;
    };

    let resolveItems = items => {
      this.loading = false;
      const scrollTop = !this.scrollLoading && this.currentItems.length === 0;
      this.setItems(items, !!search);

      typeof callback === 'function' && callback();

      if (scrollTop && this.choices) {
        this.choices.choiceList.scrollToTop();
      }
    };

    let rejectItems = err => {
      this.stopInfiniteScroll();
      this.loading = false;
      this.itemsLoadedResolve();

      typeof callback === 'function' && callback();

      this.emit('componentError', {
        component: this.component,
        message: err.toString()
      });
      console.warn(`Unable to load resources for ${this.key}`);
    };

    let filter = this.component.filter;
    let dataUrl = this.component.data.url;
    // When no URL is configured or the legacy records-query URL is used,
    // load options directly from the current record's attribute via Records API.
    if (this.component.dataSrc === 'url' && (!dataUrl || dataUrl === '/citeck/ecos/records/query') && !filter) {
      this.getRecord()
        .load('#' + this.getAttributeToEdit() + '?options')
        .then(processItems)
        .then(resolveItems)
        .catch(rejectItems);
      return;
    }

    // Add filter capability
    if (filter) {
      //customization: add filter encoding

      let filterValue = this.interpolate(filter);
      let encodedFilter = '';
      let args = filterValue.split('&');

      for (let i = 0; i < args.length; i++) {
        let argument = args[i];
        let j = i;
        while (++j < args.length && argument[argument.length - 1] === '\\') {
          argument += args[j];
          i = j;
        }
        if (encodedFilter.length > 0) {
          encodedFilter += '&';
        }
        let keyValue = argument.split('=');
        encodedFilter += keyValue[0] + '=' + encodeURIComponent(keyValue[1]);
      }

      url += (!url.includes('?') ? '?' : '&') + encodedFilter;
    }

    // Make the request.
    options.header = headers;
    Formio.makeRequest(this.options.formio, 'select', url, method, body, options).then(processItems).then(resolveItems).catch(rejectItems);
  }

  /**
   * Get the request headers for this select dropdown.
   */
  get requestHeaders() {
    // Create the headers object.
    const headers = new Formio.Headers();

    // Add custom headers to the url.
    if (this.component.data && this.component.data.headers) {
      try {
        _.each(this.component.data.headers, header => {
          if (header.key) {
            headers.set(header.key, this.interpolate(header.value));
          }
        });
      } catch (err) {
        console.warn(err.message);
      }
    }

    return headers;
  }

  getCustomItemsSync() {
    return this.evaluate(
      this.component.data.custom,
      {
        values: []
      },
      'values'
    );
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

  /* eslint-disable max-statements */
  updateItems(searchInput, forceUpdate, callback) {
    if (!this.component.data) {
      console.warn(`Select component ${this.key} does not have data configuration.`);
      this.itemsLoadedResolve();
      return;
    }

    // Only load the data if it is visible.
    if (!this.visible) {
      this.itemsLoadedResolve();
      return;
    }

    this._hasItemsBeenAlreadyLoadedOnce = true;

    switch (this.component.dataSrc) {
      case 'values':
        this.component.valueProperty = 'value';
        this.setItems(this.component.data.values);
        break;
      case 'json':
        this.setItems(this.component.data.json);
        break;
      case 'custom':
        this.updateCustomItems();
        break;
      case 'resource': {
        // If there is no resource, or we are lazyLoading, wait until active.
        if (!this.component.data.resource || (!forceUpdate && !this.active)) {
          return;
        }
        let resourceUrl = this.options.formio ? this.options.formio.formsUrl : `${Formio.getProjectUrl()}/form`;
        resourceUrl += `/${this.component.data.resource}/submission`;

        try {
          this.loadItems(resourceUrl, searchInput, this.requestHeaders);
        } catch (err) {
          console.warn(`Unable to load resources for ${this.key}`);
        }
        break;
      }
      case 'url': {
        if (!forceUpdate && !this.active) {
          // If we are lazyLoading, wait until activated.
          return;
        }
        let url = this.component.data.url;
        let method;
        let body;

        if (url.substr(0, 1) === '/') {
          let baseUrl = Formio.getProjectUrl();
          if (!baseUrl) {
            baseUrl = Formio.getBaseUrl();
          }
          url = baseUrl + this.component.data.url;
        }

        if (!this.component.data.method) {
          method = 'GET';
        } else {
          method = this.component.data.method;
          if (method.toUpperCase() === 'POST') {
            body = this.component.data.body;
          } else {
            body = null;
          }
        }
        const options = this.component.authenticate ? {} : { noToken: true };
        this.loadItems(url, searchInput, this.requestHeaders, options, method, body, callback);
        break;
      }
      default:
        console.warn('unknown src', this.component.dataSrc);
    }
  }
  /* eslint-enable max-statements */

  addPlaceholder(input) {
    if (!this.component.placeholder || !input) {
      return;
    }
    const placeholder = document.createElement('option');
    placeholder.setAttribute('placeholder', true);
    placeholder.appendChild(this.text(this.component.placeholder));
    input.appendChild(placeholder);
  }

  calculateValue(data, flag) {
    const changed = super.calculateValue(data, flag);

    // cause: https://citeck.atlassian.net/browse/ECOSUI-1584
    if (changed && !_.isEqual(this.calculatedValue, this.dataValue)) {
      if (_.isNil(this.calculatedValue)) {
        this.setValue('');
      }
    }

    return changed;
  }

  /**
   * Activate this select control.
   */
  activate() {
    if (this.active) {
      return;
    }
    this.activated = true;
    if (this.choices) {
      this.choices.setChoices(
        [
          {
            value: '',
            label: `<i class="${this.iconClass('refresh')}" style="font-size:1.3em;"></i>`
          }
        ],
        'value',
        'label',
        true
      );
    } else {
      this.addOption('', this.t('loading...'));
    }
    this.triggerUpdate();
  }

  get active() {
    return !this.component.lazyLoad || this.activated;
  }

  /* eslint-disable max-statements */
  addInput(input, container) {
    super.addInput(input, container);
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

    const choicesOptions = {
      removeItemButton: this.component.disabled ? false : _.get(this.component, 'removeItemButton', true),
      itemSelectText: '',
      classNames: {
        containerOuter: 'choices form-group formio-choices',
        containerInner: 'form-control ecos-select'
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
      searchChoices: !this.component.searchField,
      fuseOptions: Object.assign(
        {
          include: 'score',
          threshold: _.get(this, 'component.searchThreshold', 0.3)
        },
        _.get(this, 'component.fuseOptions', {})
      ),
      itemComparer: _.isEqual,
      callbackOnCreateTemplates: template => {
        return {
          // The English "Remove item" hardcoded by choices.js is localized once in `src/forms/choices`
          choice: (classNames, data, itemSelectText) => {
            // `data.label` is markup (see `itemTemplate`); the title gets its text, read without
            // rendering it (COREDEV-546). Attribute values are data and are escaped.
            const pureLabel = getMarkupText(typeof data.label === 'string' ? data.label : '');

            return template(`
              <div title="${_.escape(pureLabel)}" class="${classNames.item} ${classNames.itemChoice} ${
                data.disabled ? classNames.itemDisabled : classNames.itemSelectable
              }" data-select-text="${itemSelectText}" data-choice ${
                data.disabled ? 'data-choice-disabled aria-disabled="true"' : 'data-choice-selectable'
              } data-id="${_.escape(data.id)}" data-value="${_.escape(data.value)}" ${data.groupId > 0 ? 'role="treeitem"' : 'role="option"'}>
                ${data.label}
              </div>
            `);
          }
        };
      },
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

    this.scrollList = this.choices.choiceList.element;
    this.onScroll = () => {
      // Static and custom data sources hold the complete option set locally with no server pagination.
      // Entering scrollLoading replaces the Choices list with a trailing "Loading..." row and re-triggers
      // updateItems, which causes the dropdown scroll position to jump back on scroll (EMTC-795).
      if (['values', 'json', 'custom'].includes(this.component.dataSrc)) {
        return;
      }

      // While a client-side search is running the filter owns the list, and there is nothing more to
      // load: the matches are all already in the store. Loading anyway replaces the filtered list with
      // the whole option set plus a "Loading..." row (see the `scrollLoading` setter), so scrolling to
      // the bottom of a short list of matches would show every option there is with the typed text
      // still in the input.
      // Cause: https://citeck.atlassian.net/browse/COREDEV-359
      if (this.choices && this.choices._isSearching && this.choices.config.searchChoices) {
        return;
      }

      if (!this.scrollLoading && this.scrollList.scrollTop + this.scrollList.clientHeight >= this.scrollList.scrollHeight) {
        this.scrollTop = this.scrollList.scrollTop;
        this.scrollLoading = true;
        this.triggerUpdate(this.choices.input.element.value);
      }
    };
    this.scrollList.addEventListener('scroll', this.onScroll);

    this.addFocusBlurEvents(this.focusableElement);
    this.focusableElement.setAttribute('tabIndex', tabIndex);

    this.setInputStyles(this.choices.containerOuter.element);

    // If a search field is provided, then add an event listener to update items on search.
    if (this.component.searchField) {
      // Make sure to clear the search when no value is provided.
      if (this.choices && this.choices.input && this.choices.input.element) {
        this.addEventListener(this.choices.input.element, 'input', event => {
          if (!event.target.value) {
            this.triggerUpdate();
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

    if (this.component.multiple) {
      let selected;
      const inputPlaceholder = this.choices.containerInner.element.querySelector('input[type=text]');
      inputPlaceholder.style.opacity = '0.7';
      inputPlaceholder.style.minWidth = 'fit-content';

      this.choices.passedElement.element.addEventListener(
        'addItem',
        () => {
          selected = this.choices.passedElement.element.selectedOptions.length;
          if (selected) {
            inputPlaceholder.removeAttribute('placeholder');
          }
        },
        false
      );

      this.choices.passedElement.element.addEventListener(
        'removeItem',
        () => {
          selected = this.choices.passedElement.element.selectedOptions.length;
          if (!selected) {
            inputPlaceholder.setAttribute('placeholder', placeholderValue);
          }
        },
        false
      );
    }

    // Add value options.
    if (this.addValueOptions()) {
      this.restoreValue();
    }

    this.addEventListener(input, 'change', () => {
      if (_.get(this.choices, '_store.activeItems', []).length === 0) {
        this.deleteValue();
        this.refresh('');
      }
    });

    // Force the disabled state with getters and setters.
    // eslint-disable-next-line no-self-assign
    this.disabled = this.disabled;
    this.triggerUpdate();
  }

  /* eslint-enable max-statements */

  async update() {
    if (this.component.dataSrc === 'custom') {
      await this.updateCustomItems();
    }

    // Activate the control.
    this.activate();
  }

  set disabled(disabled) {
    super.disabled = disabled;
    if (!this.choices) {
      return;
    }
    if (disabled) {
      this.setDisabled(this.choices.containerInner.element, true);
      this.focusableElement.removeAttribute('tabIndex');
      this.choices.disable();
    } else {
      this.setDisabled(this.choices.containerInner.element, false);
      this.focusableElement.setAttribute('tabIndex', this.component.tabindex || 0);
      this.choices.enable();
    }
  }

  show(show) {
    // If we go from hidden to visible, trigger a refresh.
    const triggerUpdate = show && this._visible !== show;
    show = super.show(show);
    if (triggerUpdate) {
      this.triggerUpdate();
    }
    return show;
  }

  /**
   *
   * @param {Array} values
   * @param {Array} items
   * @param {String} keyValue
   * @returns {Boolean}
   */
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
          return found ? false : true;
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

    return added;
  }

  getView(data) {
    return this.component.multiple && Array.isArray(data) ? data.map(this.asString.bind(this)).join(', ') : this.asString(data);
  }

  /**
   * `true` when the component already holds an option list (`selectOptions`) and the Choices widget does not:
   * its own `_store.choices` carries nothing but the placeholder a freshly built widget is born with.
   *
   * The two lists hold the same options and normally move together, `setItems` filling both. They come apart on
   * every redraw: `redraw()` destroys the widget and `addInput` builds a fresh, empty one, while `selectOptions`,
   * `currentItems` and `dataValue` survive on the component. Nothing puts the list back into the widget until the
   * next `setItems` — and until then the widget knows nothing and cannot be asked what is selected.
   *
   * @returns {Boolean}
   */
  isChoicesMissingSelectOptions() {
    if (!this.choices || !this.selectOptions.length) {
      return false;
    }

    return !_.some(_.get(this.choices, '_store.choices', []), choice => !choice.placeholder);
  }

  getValue() {
    if (this.viewOnly || this.loading || !this.selectOptions.length) {
      return this.dataValue;
    }
    // The widget has been re-created and its list has not come back yet: it would report an empty selection for a
    // value the component is still holding, and the change cycle would then write that emptiness into the data.
    // Same reason as the branch above — only an option list the widget actually holds can answer this question.
    if (this.isChoicesMissingSelectOptions()) {
      return this.dataValue;
    }
    let value = '';
    if (this.choices) {
      value = this.choices.getValue(true);

      // Make sure we don't get the placeholder
      if (!this.component.multiple && this.component.placeholder && value === this.t(this.component.placeholder)) {
        value = '';
      }
    } else {
      const values = [];
      _.each(this.selectOptions, selectOption => {
        if (selectOption.element && selectOption.element.selected) {
          values.push(selectOption.value);
        }
      });
      value = this.component.multiple ? values : values.shift();
    }
    // Choices will return undefined if nothing is selected. We really want '' to be empty.
    if (value === undefined || value === null) {
      value = '';
    }
    return value;
  }

  redraw() {
    super.redraw();
    this.triggerUpdate();
  }

  setValue(value, flags) {
    if (_.isUndefined(value)) {
      return false;
    }

    if (value === null) {
      value = this.emptyValue;
    }

    flags = this.getFlags.apply(this, arguments);
    const previousValue = this.dataValue;
    if (this.component.multiple && !Array.isArray(value)) {
      value = value ? [value] : [];
    }
    const hasPreviousValue = Array.isArray(previousValue) ? previousValue.length : previousValue;
    const hasValue = Array.isArray(value) ? value.length : value;
    const changed = this.hasChanged(value, previousValue);
    this.dataValue = value;

    // Do not set the value if we are loading... that will happen after it is done.
    if (this.loading) {
      // Empty initialization is not a clear of a widget-only preset. Retain real clears until applied.
      if (changed && hasPreviousValue && !hasValue) {
        this._pendingClear = true;
      }
      return changed;
    }

    // Determine if we need to perform an initial lazyLoad api call if searchField is provided.
    if (
      this.component.searchField &&
      this.component.lazyLoad &&
      !this.lazyLoadInit &&
      !this.active &&
      !this.selectOptions.length &&
      hasValue
    ) {
      this.loading = true;
      this.lazyLoadInit = true;
      this.triggerUpdate(this.dataValue, true);
      return changed;
    }

    // Add the value options.
    this.addValueOptions();

    if (this.choices) {
      // Now set the value.
      if (hasValue) {
        this.choices.removeActiveItems();
        // This used to ask `addCurrentChoices` whether the value was missing from the list, and repopulate the
        // widget only then. That question is unanswerable: it returns "added" for every truthy value, adding
        // nothing. So ask the widget instead — after a redraw it holds nothing, `setChoiceByValue` below would
        // then match nothing, and the selection would never be restored.
        if (this.isChoicesMissingSelectOptions()) {
          this.choices.setChoices(this.selectOptions, 'value', 'label', true);
        }
        if (Array.isArray(this.selectOptions) && this.selectOptions.length > 0) {
          // TODO check it
          this.choices.setChoiceByValue(value);
          this._pendingClear = false;
        }
      } else if (hasPreviousValue || this._pendingClear) {
        this.choices.removeActiveItems();
        this._pendingClear = false;
      }
    } else {
      if (hasValue) {
        const values = Array.isArray(value) ? value : [value];
        _.each(this.selectOptions, selectOption => {
          _.each(values, val => {
            if (_.isEqual(val, selectOption.value)) {
              selectOption.element.selected = true;
              selectOption.element.setAttribute('selected', 'selected');
              return false;
            }
          });
        });
      } else {
        _.each(this.selectOptions, selectOption => {
          if (selectOption.element) {
            selectOption.element.selected = false;
            selectOption.element.removeAttribute('selected');
          }
        });
      }
      if (this.selectInput) {
        this._pendingClear = false;
      }
    }

    this.updateOnChange(flags, changed);
    return changed;
  }

  /**
   * Deletes the value of the component.
   */
  deleteValue() {
    this.setValue('', {
      noUpdateEvent: true
    });
    _.unset(this.data, this.key);
  }

  /**
   * Check if a component is eligible for multiple validation
   *
   * @return {boolean}
   */
  validateMultiple() {
    // Select component will contain one input when flagged as multiple.
    return false;
  }

  /**
   * Output this select dropdown as a string value.
   * @return {*}
   */
  asString(value) {
    value = value || this.getValue();

    if (['values', 'custom', 'url'].includes(this.component.dataSrc)) {
      let items;
      let valueProperty;

      switch (this.component.dataSrc) {
        case 'values':
          items = this.component.data.values;
          valueProperty = 'value';
          break;
        case 'custom':
          items = this.getCustomItemsSync();
          valueProperty = this.component.valueProperty;
          break;
        case 'url':
        default:
          items = this.currentItems;
          valueProperty = this.component.valueProperty;
          break;
      }

      value =
        this.component.multiple && Array.isArray(value)
          ? _.filter(items, item => value.includes(item[valueProperty]))
          : valueProperty
            ? _.find(items, [valueProperty, value])
            : value;
    }

    if (_.isString(value)) {
      // a bare value is data, and the result is markup like that of itemTemplate (COREDEV-546)
      return _.escape(value);
    }

    if (Array.isArray(value)) {
      const items = [];
      value.forEach(item => items.push(this.itemTemplate(item)));
      return items.length > 0 ? items.join('<br />') : '-';
    }

    return !_.isNil(value) ? this.itemTemplate(value) : '-';
  }

  setupValueElement(element) {
    if (this.component.unreadable) {
      this.setUnreadableLabel(element);
      return;
    }

    element.innerHTML = this.asString();
  }

  destroy() {
    if (this.choices && !this.choices.destroyed && this.choices.initialised) {
      this.choices.destroyed = true;

      try {
        this.choices.destroy();
      } catch (e) {
        console.error('Error of EcosSelect component:', e);
      }

      this.choices = null;
    }

    return super.destroy();
  }

  // The html5 widget has no Choices: it stays focused
  openInlineEditor() {
    this.choices && this.choices.showDropdown();
  }

  focus() {
    this.focusableElement.focus();
  }

  attachRefreshEvent(refreshData) {
    this.on(
      'change',
      () => {
        if (this.component.allowCalculateOverride && this.calculatedValue !== this.dataValue) {
          return;
        }

        if (!this.hasOwnProperty('refreshOnValue')) {
          return;
        }

        this.refresh(refreshData === 'data' ? this.data : this.data[refreshData], refreshData);
      },
      true
    );

    this.on(
      'componentChange',
      event => {
        if (refreshData !== 'data' && event && event.component && event.component.key === refreshData && this.inContext(event.instance)) {
          this.refresh(event.value, refreshData); // Cause https://citeck.atlassian.net/browse/ECOSCOM-2465
        }
      },
      true
    );
  }

  isElementOrParentsHidden() {
    let current = this;

    while (!!current) {
      if (_.get(current, 'element.hidden') === true) {
        return true;
      }
      current = _.get(current, 'parent', null);
    }

    return false;
  }

  refresh(value, refreshOnKey) {
    // Cause https://citeck.atlassian.net/browse/ECOSCOM-2465
    if (this.hasOwnProperty('refreshOnValue')) {
      this.refreshOnChanged = !_.isEqual(value, this.refreshOnValue[refreshOnKey]);
      this.refreshOnValue[refreshOnKey] = value;
    } else {
      this.refreshOnChanged = true;
      this.refreshOnValue = {
        [refreshOnKey]: value
      };
    }

    if (this.refreshOnChanged && !this.isElementOrParentsHidden()) {
      if (this.component.clearOnRefresh) {
        this.setValue(null);
      }

      this.triggerRedraw();
    }
  }

  static optimizeSchema(comp) {
    return {
      ...comp,
      data: _.omitBy(comp.data, (value, key) => key !== comp.dataSrc && key !== 'headers')
    };
  }
}
