import Records from '@citeck/records-core';

import { EMPTY_REQUIRED_CLASS, EMPTY_REQUIRED_FIELDS, EMPTY_REQUIRED_TABS, showEmptyRequired } from '../../../../emptyRequired';
import { TestForm } from '../../../../test/forms2/TestForm';
import { Components } from '../../../index';
import { TAB_ERROR_ICON_CLASS, TAB_ERRORS_CLASS, TAB_INVALID_CLASS } from '../../../override/tabs/tabErrors';
import BaseReactComponent from '../BaseReactComponent';

class DummyJournalFieldComponent extends BaseReactComponent {
  static schema(...extend) {
    return BaseReactComponent.schema(
      {
        type: 'dummyJournalField',
        label: 'Hierarchy Field',
        key: 'dummyJournalField',
        input: true
      },
      ...extend
    );
  }

  get defaultSchema() {
    return DummyJournalFieldComponent.schema();
  }

  getComponentToRender() {
    return function DummyInput() {
      return null;
    };
  }
}

beforeAll(() => {
  Components.addComponent('dummyJournalField', DummyJournalFieldComponent);
});

async function waitForCondition(predicate, timeoutMs = 5000, intervalMs = 50) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

describe('EMTC-365 Case 6: BaseReactComponent redraw + optionalWhenDisabled validation', () => {
  it('does not stack duplicate .formio-errors above <label>, preserves tooltip/description, and clears tab errors when disabled', async () => {
    const definition = {
      components: [
        {
          type: 'tabs',
          key: 'tabs',
          input: false,
          persistent: false,
          components: [
            {
              label: 'Main',
              key: 'mainTab',
              components: [
                {
                  type: 'textfield',
                  key: 'businessUnit',
                  label: 'Business Unit',
                  input: true
                }
              ]
            },
            {
              label: 'Hierarchies',
              key: 'hierTab',
              components: [
                {
                  type: 'dummyJournalField',
                  key: 'crqConsumptionOccasionHierarchy',
                  label: 'Consumption occasion hierarchy',
                  tooltip: 'Select hierarchy node',
                  description: 'Hierarchy helper text',
                  input: true,
                  disabled: true,
                  optionalWhenDisabled: true,
                  validate: {
                    required: true
                  },
                  logic: [
                    {
                      name: 'enableForFood',
                      trigger: {
                        type: 'javascript',
                        javascript: 'result = data.businessUnit === "FOOD";'
                      },
                      actions: [
                        {
                          name: 'enableAction',
                          type: 'property',
                          property: { label: 'Disabled', value: 'disabled', type: 'boolean' },
                          state: false
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };

    const wrapper = await TestForm.create(definition, { formMode: 'CREATE' }, { businessUnit: 'FOOD' });
    const form = wrapper.getForm();
    const tabs = form.getComponent('tabs');
    const hierComp = form.getComponent('crqConsumptionOccasionHierarchy');

    await expect(form.submit()).rejects.toBeTruthy();

    expect(hierComp.error).toBeTruthy();
    expect(hierComp.element.querySelectorAll('.formio-errors').length).toBe(1);
    expect(tabs.tabLinks[1].classList.contains(TAB_INVALID_CLASS)).toBe(true);
    expect(tabs.tabLinks[1].querySelector(`.${TAB_ERROR_ICON_CLASS}`)).not.toBeNull();
    expect(tabs.tabs[1].querySelector(`.${TAB_ERRORS_CLASS}`)).not.toBeNull();

    const units = ['HPC', 'FOOD', 'IC', 'FOOD', 'RUB', 'FOOD', 'HPC'];
    for (const unit of units) {
      await wrapper.setInputValue('businessUnit', unit);

      const errorNodes = hierComp.element.querySelectorAll('.formio-errors');
      const labelEl = hierComp.element.querySelector('label');
      expect(labelEl).not.toBeNull();

      expect(hierComp.tooltip).toBeTruthy();
      expect(labelEl.querySelector('i')).not.toBeNull();

      const descNodes = Array.from(hierComp.element.children).filter(
        node => node.classList.contains('help-block') && !node.classList.contains('formio-errors')
      );
      expect(descNodes.length).toBe(1);

      if (unit !== 'FOOD') {
        expect(hierComp.component.disabled).toBe(true);
        expect(hierComp.error).toBeFalsy();
        expect(errorNodes.length).toBe(0);
        expect(tabs.tabLinks[1].classList.contains(TAB_INVALID_CLASS)).toBe(false);
        expect(tabs.tabLinks[1].querySelector(`.${TAB_ERROR_ICON_CLASS}`)).toBeNull();
        expect(tabs.tabs[1].querySelector(`.${TAB_ERRORS_CLASS}`)).toBeNull();
      } else {
        expect(hierComp.component.disabled).toBe(false);
        expect(hierComp.error).toBeTruthy();
        expect(errorNodes.length).toBe(1);
        expect(Boolean(labelEl.compareDocumentPosition(errorNodes[0]) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
        expect(tabs.tabLinks[1].classList.contains(TAB_INVALID_CLASS)).toBe(true);
      }
    }
  }, 20000);
});

describe('EMTC-652: AsyncData record watcher refreshes viewOnly tabs when status advances from draft', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('updates documentStatus and unhides MSO planing / Custom data / Capgemini tabs in viewOnly mode on watcher callback', async () => {
    let currentStatus = { status: 'uni-draft', disp: 'Draft' };
    let watcherCallback = null;

    const fakeBaseRecord = {
      id: 'emodel/uni-mdm-fg@fgc-17',
      getBaseRecord() {
        return this;
      },
      watch: jest.fn((atts, cb) => {
        watcherCallback = cb;
        return {
          getWatchedAttributes: () => ({ ...atts }),
          unwatch: jest.fn()
        };
      }),
      load: jest.fn(() => Promise.resolve({ ...currentStatus }))
    };

    const fakeAliasRecord = {
      id: 'emodel/uni-mdm-fg@fgc-17-alias-1',
      getBaseRecord: () => fakeBaseRecord,
      load: jest.fn(() => Promise.resolve({ ...currentStatus }))
    };

    jest.spyOn(Records, 'get').mockImplementation(id => {
      if (id === fakeAliasRecord.id) {
        return fakeAliasRecord;
      }
      return fakeBaseRecord;
    });

    const tabCond =
      'var status = (data.documentStatus || {}).status; show = status !== "uni-draft" && instance.options.formMode !== "CREATE";';
    const definition = {
      components: [
        {
          type: 'asyncData',
          key: 'documentStatus',
          input: true,
          update: { type: 'once', rate: 10 },
          executionCondition: 'const {root} = instance || {}; const {loading} = root || {}; value = loading === false;',
          source: {
            type: 'record',
            forceLoad: false,
            record: {
              id: '{{recordId}}',
              attributes: {
                status: '_status?str',
                disp: '_status?disp'
              }
            }
          }
        },
        {
          type: 'tabs',
          key: 'tabs0',
          input: false,
          persistent: false,
          components: [
            {
              label: 'Main Information',
              key: 'tabMain',
              components: [{ type: 'textfield', key: 'fgraProjectName', label: 'Project Name', input: true }]
            },
            {
              label: 'MSO planing',
              key: 'tabMso',
              components: [
                {
                  type: 'panel',
                  key: 'msoPlaningTab',
                  input: false,
                  customConditional: tabCond,
                  components: [{ type: 'textfield', key: 'fgraPlantGroupText', label: 'Plant Group', input: true }]
                }
              ]
            },
            {
              label: 'Custom data',
              key: 'tabCustom',
              components: [
                {
                  type: 'panel',
                  key: 'customDataTab',
                  input: false,
                  customConditional: tabCond,
                  components: [{ type: 'textfield', key: 'fgraOKPD2', label: 'OKPD2', input: true }]
                }
              ]
            },
            {
              label: 'Capgemini',
              key: 'tabCapgemini',
              components: [
                {
                  type: 'panel',
                  key: 'capgeminiTab',
                  input: false,
                  customConditional: tabCond,
                  components: [{ type: 'textfield', key: 'fgraCapField', label: 'Capgemini Field', input: true }]
                }
              ]
            }
          ]
        }
      ]
    };

    const wrapper = await TestForm.create(
      definition,
      {
        readOnly: true,
        viewAsHtml: true,
        formMode: 'VIEW',
        recordId: fakeAliasRecord.id,
        baseRecordId: fakeBaseRecord.id
      },
      { fgraProjectName: '6' }
    );
    const form = wrapper.getForm();
    const tabs = form.getComponent('tabs0');

    await waitForCondition(
      () =>
        typeof watcherCallback === 'function' &&
        form.data.documentStatus?.status === 'uni-draft' &&
        [1, 2, 3].every(idx => tabs.tabLinks[idx].classList.contains('hidden'))
    );

    expect(watcherCallback).toEqual(expect.any(Function));
    expect(form.data.documentStatus).toEqual({ status: 'uni-draft', disp: 'Draft' });
    expect(tabs.tabLinks[1].classList.contains('hidden')).toBe(true);
    expect(tabs.tabLinks[2].classList.contains('hidden')).toBe(true);
    expect(tabs.tabLinks[3].classList.contains('hidden')).toBe(true);

    // Simulate Record._innerUpdate notifying RecordWatcher once BPMN advances status to Data filling
    currentStatus = { status: 'uni-only-data-filling', disp: 'Data filling' };
    watcherCallback(currentStatus);

    await waitForCondition(
      () =>
        form.data.documentStatus?.status === 'uni-only-data-filling' &&
        [1, 2, 3].every(idx => !tabs.tabLinks[idx].classList.contains('hidden'))
    );

    expect(form.data.documentStatus).toEqual({ status: 'uni-only-data-filling', disp: 'Data filling' });
    expect(tabs.tabLinks[1].classList.contains('hidden')).toBe(false);
    expect(tabs.tabLinks[2].classList.contains('hidden')).toBe(false);
    expect(tabs.tabLinks[3].classList.contains('hidden')).toBe(false);
  }, 20000);
});

describe('EMTC-653: Base.prototype.evaluate avoids cloning full form on formMode substrings and caches compiled scripts', () => {
  it('preserves isolated clones when form/component identifiers are used while keeping multi-hundred-component checkConditions fast', async () => {
    const manyFields = Array.from({ length: 120 }, (_, i) => ({
      type: 'textfield',
      key: `field_${i}`,
      label: `Field ${i}`,
      input: true,
      customConditional: 'show = instance.options.formMode !== "CREATE" || data.projectName !== "hide_all";',
      logic: [
        {
          name: `req_${i}`,
          trigger: {
            type: 'javascript',
            javascript: 'result = instance.options.formMode !== "EDIT" && data.scenario === "LOCAL";'
          },
          actions: [
            {
              name: `act_${i}`,
              type: 'property',
              property: { label: 'Required', value: 'validate.required', type: 'boolean' },
              state: true
            }
          ]
        }
      ]
    }));

    const definition = {
      display: 'form',
      components: [
        { type: 'textfield', key: 'projectName', label: 'Project Name', input: true },
        { type: 'textfield', key: 'scenario', label: 'Scenario', input: true },
        ...manyFields
      ]
    };

    const wrapper = await TestForm.create(definition, { formMode: 'CREATE' }, { projectName: 'init', scenario: 'LOCAL' });
    const form = wrapper.getForm();
    const projectComp = form.getComponent('projectName');

    // Track full-form deep clones via an enumerable getter probe on form._form (cloneDeep reads enumerable props)
    let formCloneReads = 0;
    Object.defineProperty(form._form, '__emtc653CloneProbe', {
      enumerable: true,
      configurable: true,
      get() {
        formCloneReads += 1;
        return 'probe';
      }
    });

    try {
      // Mutation isolation when script explicitly references `form` or `component`
      const resForm = projectComp.evaluate('form.display = "mutated"; value = form.display;', {}, 'value');
      expect(resForm).toBe('mutated');
      expect(form._form.display).toBe('form');
      expect(formCloneReads).toBeGreaterThan(0);

      const resComp = projectComp.evaluate('component.label = "Mutated Label"; value = component.label;', {}, 'value');
      expect(resComp).toBe('Mutated Label');
      expect(projectComp.component.label).toBe('Project Name');

      // 6 consecutive checkConditions passes across 120 logic+conditional components referencing
      // `instance.options.formMode` must NOT deep-clone `form._form` (deterministic EMTC-653 invariant)
      formCloneReads = 0;
      form.checkConditions(form.data);
      for (let k = 0; k < 5; k++) {
        form.data.projectName = `typed_${k}`;
        form.checkConditions(form.data);
      }
      expect(formCloneReads).toBe(0);
      expect(form.getComponent('field_0').visible).toBe(true);
      expect(form.getComponent('field_0').component.validate.required).toBe(true);
      expect(form.getComponent('field_119').visible).toBe(true);
      expect(form.getComponent('field_119').component.validate.required).toBe(true);

      // Deterministic compiled-script cache check: evaluating a unique script twice with different
      // data must compile via `new Function` once and reuse the cached function on the second call
      const cacheSentinel = `emtc653_cache_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const uniqueScript = `/* ${cacheSentinel} */ value = data.projectName + ':' + instance.options.formMode;`;
      const OriginalFunction = global.Function;
      let compiledForSentinel = 0;
      const TrackingFunction = function (...args) {
        const body = args[args.length - 1];
        if (typeof body === 'string' && body.includes(cacheSentinel)) {
          compiledForSentinel += 1;
        }
        return OriginalFunction.apply(this, args);
      };
      TrackingFunction.prototype = OriginalFunction.prototype;
      global.Function = TrackingFunction;
      try {
        const first = projectComp.evaluate(uniqueScript, { data: { projectName: 'alpha' } }, 'value');
        const second = projectComp.evaluate(uniqueScript, { data: { projectName: 'beta' } }, 'value');
        expect(first).toBe('alpha:CREATE');
        expect(second).toBe('beta:CREATE');
        expect(compiledForSentinel).toBe(1);
      } finally {
        global.Function = OriginalFunction;
      }
    } finally {
      delete form._form.__emtc653CloneProbe;
    }
  }, 20000);
});

describe('Disabled required fields with Form Builder default optionalWhenDisabled=false', () => {
  const createdForms = [];

  const trackForm = async (definition, options = {}, data = null) => {
    const wrapper = await TestForm.create(definition, options, data);
    const form = wrapper.getForm();
    form.nosubmit = true;
    createdForms.push(form);
    return { wrapper, form };
  };

  const submitNow = (form, state = 'submitted') => {
    form.previSubmitTime = 0;
    return form.submit(false, { state });
  };

  afterEach(() => {
    while (createdForms.length > 0) {
      const form = createdForms.pop();
      if (form && !form._isDestroyed) {
        form.destroy();
      }
    }
  });

  it('does not block empty disabled required fields when optionalWhenDisabled is false or true (backward-compatible 2.31.2 behavior)', async () => {
    const definition = {
      display: 'form',
      components: [
        {
          type: 'textfield',
          key: 'disabledDefaultFalseField',
          label: 'Disabled field with optionalWhenDisabled=false',
          input: true,
          disabled: true,
          optionalWhenDisabled: false,
          validate: { required: true }
        },
        {
          type: 'textfield',
          key: 'optionalDisabledField',
          label: 'Optional when disabled',
          input: true,
          disabled: true,
          optionalWhenDisabled: true,
          validate: { required: true }
        }
      ]
    };

    const { form } = await trackForm(definition, { formMode: 'CREATE' }, {});
    const defaultFalseComp = form.getComponent('disabledDefaultFalseField');
    const optionalComp = form.getComponent('optionalDisabledField');

    expect(optionalComp.checkValidity(form.data, true)).toBe(true);
    expect(defaultFalseComp.checkValidity(form.data, true)).toBe(true);
    expect(defaultFalseComp.error).toBeFalsy();
    expect(form.checkValidity(form.submission.data, true)).toBe(true);
    await expect(submitNow(form)).resolves.toBeTruthy();
  });

  it('allows contract / supplementary agreement create submit with logic-disabled number, enforces required when generate=false, and clears stale error when generate=true again', async () => {
    const definition = {
      display: 'form',
      components: [
        {
          type: 'tabs',
          key: 'tabs',
          input: false,
          persistent: false,
          components: [
            {
              label: 'Main',
              key: 'mainTab',
              components: [
                {
                  type: 'checkbox',
                  key: 'generate',
                  label: 'Generate',
                  input: true,
                  defaultValue: true,
                  optionalWhenDisabled: false,
                  customConditional: "show = instance.options.formMode === 'CREATE'"
                },
                {
                  type: 'textfield',
                  key: 'number',
                  label: 'Contract number',
                  input: true,
                  optionalWhenDisabled: false,
                  defaultValue: '',
                  validate: {
                    required: true
                  },
                  logic: [
                    {
                      name: 'generate_event',
                      trigger: {
                        type: 'javascript',
                        javascript:
                          'const formMode = _.get(instance, "options.formMode");\nresult = data.generate === true && formMode === "CREATE";'
                      },
                      actions: [
                        {
                          name: 'set_disabled_on',
                          type: 'property',
                          property: {
                            label: 'Disabled',
                            value: 'disabled',
                            type: 'boolean'
                          },
                          state: 'true'
                        },
                        {
                          name: 'clear_value',
                          type: 'value',
                          value: 'value = null'
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };

    const { wrapper, form } = await trackForm(definition, { formMode: 'CREATE' }, { generate: true });
    showEmptyRequired(form, EMPTY_REQUIRED_TABS);

    const tabs = form.getComponent('tabs');
    const numberComp = form.getComponent('number');

    // Initial CREATE state: generate=true disables number and clears value; submit succeeds and tab is not marked
    expect(numberComp.component.disabled).toBe(true);
    expect(numberComp.checkValidity(form.submission.data, true)).toBe(true);
    expect(numberComp.error).toBeFalsy();
    expect(tabs.tabLinks[0].tabLink.querySelector(`.${TAB_ERROR_ICON_CLASS}`)).toBeNull();
    await expect(submitNow(form)).resolves.toBeTruthy();

    // Unchecking generate enables number and enforces required on empty value
    await wrapper.setInputValue('generate', false);
    expect(numberComp.component.disabled).toBe(false);
    expect(tabs.tabLinks[0].tabLink.querySelector(`.${TAB_ERROR_ICON_CLASS}`)).not.toBeNull();

    await expect(submitNow(form)).rejects.toBeTruthy();
    expect(numberComp.error).toBeTruthy();
    expect(numberComp.element.querySelectorAll('.formio-errors').length).toBe(1);
    expect(tabs.tabLinks[0].classList.contains(TAB_INVALID_CLASS)).toBe(true);
    expect(tabs.tabs[0].querySelector(`.${TAB_ERRORS_CLASS}`)).not.toBeNull();

    // Re-checking generate disables number again, clears stale error/tab marks immediately, and allows submit
    await wrapper.setInputValue('generate', true);
    expect(numberComp.component.disabled).toBe(true);
    expect(numberComp.error).toBeFalsy();
    expect(numberComp.element.querySelectorAll('.formio-errors').length).toBe(0);
    expect(numberComp.element.classList.contains('has-error')).toBe(false);
    expect(tabs.tabLinks[0].classList.contains(TAB_INVALID_CLASS)).toBe(false);
    expect(tabs.tabLinks[0].tabLink.querySelector(`.${TAB_ERROR_ICON_CLASS}`)).toBeNull();
    expect(tabs.tabs[0].querySelector(`.${TAB_ERRORS_CLASS}`)).toBeNull();
    await expect(submitNow(form)).resolves.toBeTruthy();
  });

  it('allows incoming correspondence static disabled required field with optionalWhenDisabled=false and does not mark field or tab in emptyRequired', async () => {
    const definition = {
      display: 'form',
      components: [
        {
          type: 'tabs',
          key: 'tabs',
          input: false,
          persistent: false,
          components: [
            {
              label: 'Main',
              key: 'mainTab',
              components: [
                {
                  type: 'textfield',
                  key: 'registrationNumber',
                  label: 'Registration number',
                  input: true,
                  disabled: true,
                  optionalWhenDisabled: false,
                  defaultValue: '',
                  validate: {
                    required: true,
                    integer: false
                  }
                }
              ]
            }
          ]
        }
      ]
    };

    const { form } = await trackForm(definition, { formMode: 'CREATE' }, {});
    showEmptyRequired(form, EMPTY_REQUIRED_FIELDS);

    const tabs = form.getComponent('tabs');
    const regNumComp = form.getComponent('registrationNumber');

    expect(regNumComp.checkValidity(form.submission.data, true)).toBe(true);
    expect(regNumComp.error).toBeFalsy();
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    expect(tabs.tabLinks[0].tabLink.querySelector(`.${TAB_ERROR_ICON_CLASS}`)).toBeNull();
    await expect(submitNow(form)).resolves.toBeTruthy();
  });

  it('clears stale error and tab markers on BaseReactComponent when logic disables a required field with optionalWhenDisabled=false', async () => {
    const definition = {
      components: [
        {
          type: 'tabs',
          key: 'tabs',
          input: false,
          persistent: false,
          components: [
            {
              label: 'Main',
              key: 'mainTab',
              components: [{ type: 'textfield', key: 'mode', label: 'Mode', input: true }]
            },
            {
              label: 'Details',
              key: 'detailsTab',
              components: [
                {
                  type: 'dummyJournalField',
                  key: 'linkedRecord',
                  label: 'Linked record',
                  input: true,
                  disabled: true,
                  optionalWhenDisabled: false,
                  validate: { required: true },
                  logic: [
                    {
                      name: 'enableForManual',
                      trigger: { type: 'javascript', javascript: 'result = data.mode === "MANUAL";' },
                      actions: [
                        {
                          name: 'enableAction',
                          type: 'property',
                          property: { label: 'Disabled', value: 'disabled', type: 'boolean' },
                          state: false
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };

    const { wrapper, form } = await trackForm(definition, { formMode: 'CREATE' }, { mode: 'MANUAL' });
    const tabs = form.getComponent('tabs');
    const linkedComp = form.getComponent('linkedRecord');

    await expect(submitNow(form)).rejects.toBeTruthy();
    expect(linkedComp.error).toBeTruthy();
    expect(tabs.tabLinks[1].classList.contains(TAB_INVALID_CLASS)).toBe(true);

    await wrapper.setInputValue('mode', 'AUTO');
    expect(linkedComp.component.disabled).toBe(true);
    expect(linkedComp.error).toBeFalsy();
    expect(linkedComp.element.querySelectorAll('.formio-errors').length).toBe(0);
    expect(tabs.tabLinks[1].classList.contains(TAB_INVALID_CLASS)).toBe(false);
    expect(tabs.tabLinks[1].querySelector(`.${TAB_ERROR_ICON_CLASS}`)).toBeNull();
    expect(tabs.tabs[1].querySelector(`.${TAB_ERRORS_CLASS}`)).toBeNull();
    await expect(submitNow(form)).resolves.toBeTruthy();
  });

  it('preserves COREDEV-819 populated-disabled validation and EMTC-616 normalizeWhitespace with optionalWhenDisabled=false', async () => {
    const definition = {
      components: [
        {
          type: 'number',
          key: 'disabledNumber',
          label: 'Disabled Number',
          input: true,
          disabled: true,
          optionalWhenDisabled: false,
          validate: { required: true, min: 1, max: 10 }
        },
        {
          type: 'textfield',
          key: 'normalizedDisabledText',
          label: 'Normalized Disabled Text',
          input: true,
          disabled: true,
          optionalWhenDisabled: false,
          normalizeWhitespace: true,
          validate: { required: true }
        },
        {
          type: 'textfield',
          key: 'normalizedEnabledText',
          label: 'Normalized Enabled Text',
          input: true,
          disabled: false,
          optionalWhenDisabled: false,
          normalizeWhitespace: true,
          validate: { required: true }
        }
      ]
    };

    const { form } = await trackForm(definition, { formMode: 'CREATE' }, { normalizedEnabledText: 'valid' });
    showEmptyRequired(form, EMPTY_REQUIRED_FIELDS);

    const numComp = form.getComponent('disabledNumber');
    const normDisabledComp = form.getComponent('normalizedDisabledText');
    const normEnabledComp = form.getComponent('normalizedEnabledText');

    // Empty disabled required fields pass and are not marked by emptyRequired
    expect(numComp.checkValidity(form.data, true)).toBe(true);
    expect(normDisabledComp.checkValidity(form.data, true)).toBe(true);
    expect(normEnabledComp.checkValidity(form.data, true)).toBe(true);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    await expect(submitNow(form)).resolves.toBeTruthy();

    // Whitespace-only normalized textfield passes when disabled, fails when enabled
    normDisabledComp.dataValue = '   \u00A0  ';
    expect(normDisabledComp.validationValue).toBe('');
    expect(normDisabledComp.checkValidity(form.data, true)).toBe(true);

    normEnabledComp.dataValue = '   \u00A0  ';
    expect(normEnabledComp.validationValue).toBe('');
    expect(normEnabledComp.checkValidity(form.data, true)).toBe(false);
    normEnabledComp.setValue('valid');
    expect(normEnabledComp.checkValidity(form.data, true)).toBe(true);

    // Populated disabled number with 0 (< min: 1) still fails validation and blocks submit (COREDEV-819)
    numComp.setValue(0);
    expect(numComp.checkValidity(form.data, true)).toBe(false);
    expect(numComp.error).toBeTruthy();
    await expect(submitNow(form)).rejects.toBeTruthy();

    // Populated disabled number with 20 (> max: 10) fails validation
    numComp.setValue(20);
    expect(numComp.checkValidity(form.data, true)).toBe(false);
    expect(numComp.error).toBeTruthy();

    // Clearing disabled number clears stale error and permits submit
    numComp.setValue('');
    expect(numComp.checkValidity(form.data, true)).toBe(true);
    expect(numComp.error).toBeFalsy();
    await expect(submitNow(form)).resolves.toBeTruthy();

    // Valid populated disabled number passes
    numComp.setValue(5);
    expect(numComp.checkValidity(form.data, true)).toBe(true);
    await expect(submitNow(form)).resolves.toBeTruthy();
  });
});
