import EventEmitter from '../../../EventEmitter';
import Formio from '../../../Formio';
import Webform from '../../../Webform';
import Harness from '../../../test/harness';

import Checkbox from './Checkbox';
import comp1 from './fixtures/comp1';

import EcosFormUtils from '@/components/forms/EcosForm/EcosFormUtils/EcosFormUtils';
import { FORM_MODE_CREATE, FORM_MODE_EDIT } from '@/components/forms/EcosForm/constants';

const waitForFormChange = (form, action) =>
  new Promise(resolve => {
    const onChange = () => {
      if (form.changing) {
        return;
      }

      form.off('change', onChange);
      resolve();
    };

    form.on('change', onChange);
    action();
  });

const createFormOptions = (formMode, extra = {}) => ({
  language: 'en',
  formMode,
  events: new EventEmitter({ wildcard: false, maxListeners: 0, loadLimit: 200 }),
  ...extra
});

describe('checkbox boolean values beside required validation', () => {
  test.each([
    [false, false, true, false],
    [false, false, false, true],
    [true, false, true, false],
    [true, false, false, true],
    [true, null, true, true]
  ])('three-state=%s value=%s with calculation override=%s becomes %s', async (hasThreeStates, value, allowCalculateOverride, expected) => {
    const component = await Harness.testCreate(Checkbox, { ...comp1, hasThreeStates });
    try {
      component.setValue(value);
      component.component.calculateValue = 'value = true;';
      component.component.allowCalculateOverride = allowCalculateOverride;
      component.calculatedValue = undefined;
      component.calculateValue(component.data, {});
      component.calculateValue(component.data, {});
      expect(component.getValue()).toBe(expected);
    } finally {
      component.destroy();
    }
  });

  test('an explicit false survives a true default', async () => {
    const component = await Harness.testCreate(Checkbox, { ...comp1, defaultValue: true });
    try {
      expect(component.getValue()).toBe(true);
      component.setValue(false);
      expect(component.getValue()).toBe(false);
      expect(component.hasSetValue).toBe(true);
    } finally {
      component.destroy();
    }
  });
});

describe('COREDEV-905: calculated checkbox with allowCalculateOverride in CREATE and EDIT modes', () => {
  const createdForms = [];
  const createdComponents = [];

  const trackForm = form => {
    createdForms.push(form);
    return form;
  };

  const trackComponent = component => {
    createdComponents.push(component);
    return component;
  };

  afterEach(() => {
    while (createdForms.length) {
      const form = createdForms.pop();
      form.destroy();
    }

    while (createdComponents.length) {
      const component = createdComponents.pop();
      component.destroy();
    }
  });

  const buildWebform = async (definition, formMode, initialData) => {
    const element = document.createElement('div');
    const form = trackForm(new Webform(element, createFormOptions(formMode)));

    await form.setForm(definition);

    if (initialData !== undefined) {
      await waitForFormChange(form, () => {
        form.setValue({ data: initialData });
      });
    } else {
      await waitForFormChange(form, () => {
        form.triggerChange();
      });
    }

    return form;
  };

  test('auto-initialized false receives calculated true on standalone checkbox in FORM_MODE_CREATE', async () => {
    const component = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          defaultValue: false,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    expect(component.getValue()).toBe(false);
    component.calculateValue(component.data, {});
    expect(component.getValue()).toBe(true);
    expect(component.valueChangedByUser).toBe(false);
  });

  test('direct component.setValue(false) before calculation preserves false in FORM_MODE_CREATE', async () => {
    const component = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          defaultValue: false,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    component.setValue(false);
    component.calculateValue(component.data, {});
    component.calculateValue(component.data, {});
    expect(component.getValue()).toBe(false);
  });

  test('defaultValue=true with allowCalculateOverride=true is preserved when key is absent, and explicit false overrides it', async () => {
    const keepDefaultComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          defaultValue: true,
          calculateValue: 'value = false;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    keepDefaultComp.calculateValue(keepDefaultComp.data, {});
    keepDefaultComp.calculateValue(keepDefaultComp.data, {});
    expect(keepDefaultComp.getValue()).toBe(true);

    const explicitFalseComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          defaultValue: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    explicitFalseComp.setValue(false);
    explicitFalseComp.calculateValue(explicitFalseComp.data, {});
    explicitFalseComp.calculateValue(explicitFalseComp.data, {});
    expect(explicitFalseComp.getValue()).toBe(false);
    expect(explicitFalseComp.hasSetValue).toBe(true);
  });

  test('FORM_MODE_CREATE: missing input field becomes calculated true, while explicit false in form data stays false', async () => {
    const definition = {
      components: [
        {
          type: 'checkbox',
          key: 'generateNumber',
          label: 'Generate number',
          input: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        }
      ]
    };

    const formWithMissing = await buildWebform(definition, FORM_MODE_CREATE, {});
    expect(formWithMissing.getComponent('generateNumber').getValue()).toBe(true);
    expect(formWithMissing.getValue().data.generateNumber).toBe(true);

    const formWithoutSetValue = await buildWebform(definition, FORM_MODE_CREATE);
    expect(formWithoutSetValue.getComponent('generateNumber').getValue()).toBe(true);

    const formWithExplicitFalse = await buildWebform(definition, FORM_MODE_CREATE, { generateNumber: false });
    expect(formWithExplicitFalse.getComponent('generateNumber').getValue()).toBe(false);
    expect(formWithExplicitFalse.getValue().data.generateNumber).toBe(false);
  });

  test('FORM_MODE_CREATE: nested container checkbox resolves missing field to true and preserves explicit false', async () => {
    const definition = {
      components: [
        {
          type: 'container',
          key: 'details',
          label: 'Details',
          input: true,
          components: [
            {
              type: 'checkbox',
              key: 'autoFlag',
              label: 'Auto flag',
              input: true,
              calculateValue: 'value = true;',
              allowCalculateOverride: true
            }
          ]
        }
      ]
    };

    const formWithEmptyRoot = await buildWebform(definition, FORM_MODE_CREATE, {});
    expect(formWithEmptyRoot.getValue().data.details.autoFlag).toBe(true);

    const formWithEmptyContainer = await buildWebform(definition, FORM_MODE_CREATE, { details: {} });
    expect(formWithEmptyContainer.getValue().data.details.autoFlag).toBe(true);

    const formWithExplicitFalse = await buildWebform(definition, FORM_MODE_CREATE, { details: { autoFlag: false } });
    expect(formWithExplicitFalse.getValue().data.details.autoFlag).toBe(false);
  });

  test('FORM_MODE_CREATE: manual uncheck (true -> false) survives subsequent recalculations', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'trigger',
          label: 'Trigger',
          input: true
        },
        {
          type: 'checkbox',
          key: 'autoFlag',
          label: 'Auto flag',
          input: true,
          calculateValue: 'value = Boolean(data.trigger);',
          allowCalculateOverride: true
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, { trigger: 'initial' });
    const checkbox = form.getComponent('autoFlag');

    expect(checkbox.getValue()).toBe(true);

    await waitForFormChange(form, () => {
      Harness.clickElement(checkbox, 'input[type="checkbox"]');
    });
    expect(checkbox.getValue()).toBe(false);
    expect(checkbox.valueChangedByUser).toBe(true);

    await waitForFormChange(form, () => {
      form.getComponent('trigger').setValue('updated');
    });
    expect(checkbox.getValue()).toBe(false);
    expect(form.getValue().data.autoFlag).toBe(false);
  });

  test('FORM_MODE_CREATE: late appearance of dependent field (ediDoc:systemDocumentLink) flips auto false to true, unless user or caller explicitly set false', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'ediDoc:systemDocumentLink',
          label: 'EDI document link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'ediWorkflow',
          label: 'EDI workflow',
          input: true,
          calculateValue: "value = Boolean(data['ediDoc:systemDocumentLink']);",
          allowCalculateOverride: true
        }
      ]
    };

    const autoForm = await buildWebform(definition, FORM_MODE_CREATE, {});
    expect(autoForm.getComponent('ediWorkflow').getValue()).toBe(false);

    await waitForFormChange(autoForm, () => {
      autoForm.getComponent('ediDoc:systemDocumentLink').setValue('emodel/edi-doc@1');
    });
    expect(autoForm.getComponent('ediWorkflow').getValue()).toBe(true);

    const explicitForm = await buildWebform(definition, FORM_MODE_CREATE, { ediWorkflow: false });
    expect(explicitForm.getComponent('ediWorkflow').getValue()).toBe(false);

    await waitForFormChange(explicitForm, () => {
      explicitForm.getComponent('ediDoc:systemDocumentLink').setValue('emodel/edi-doc@2');
    });
    expect(explicitForm.getComponent('ediWorkflow').getValue()).toBe(false);
  });

  test('FORM_MODE_CREATE: Formio.createForm -> late form.setValue after initial onChange handles both missing key and explicit false', async () => {
    const attorneyDef = {
      components: [
        {
          type: 'checkbox',
          key: 'generateNumber',
          label: 'Generate number',
          input: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        }
      ]
    };

    const attorneyEl = document.createElement('div');
    const attorneyForm = trackForm(await Formio.createForm(attorneyEl, attorneyDef, createFormOptions(FORM_MODE_CREATE)));
    await waitForFormChange(attorneyForm, () => {
      attorneyForm.triggerChange();
    });
    expect(attorneyForm.getComponent('generateNumber').getValue()).toBe(true);

    await waitForFormChange(attorneyForm, () => {
      attorneyForm.setValue({ data: {} });
    });
    expect(attorneyForm.getComponent('generateNumber').getValue()).toBe(true);

    const ediDef = {
      components: [
        {
          type: 'textfield',
          key: 'ediDoc:systemDocumentLink',
          label: 'EDI document link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'ediWorkflow',
          label: 'EDI workflow',
          input: true,
          calculateValue: "value = Boolean(data['ediDoc:systemDocumentLink']);",
          allowCalculateOverride: true
        }
      ]
    };

    const ediEl = document.createElement('div');
    const ediForm = trackForm(await Formio.createForm(ediEl, ediDef, createFormOptions(FORM_MODE_CREATE)));
    await waitForFormChange(ediForm, () => {
      ediForm.triggerChange();
    });
    expect(ediForm.getComponent('ediWorkflow').getValue()).toBe(false);

    await waitForFormChange(ediForm, () => {
      ediForm.setValue({ data: { 'ediDoc:systemDocumentLink': 'emodel/edi-doc@1', ediWorkflow: false } });
    });
    expect(ediForm.getComponent('ediWorkflow').getValue()).toBe(false);
  });

  test('full EcosFormUtils.postProcessingAttrsData -> Formio.createForm -> form.setValue lifecycle for fin-request-form and attorney-form', async () => {
    const formDefinition = {
      components: [
        {
          type: 'textfield',
          key: 'ediDoc:systemDocumentLink',
          label: 'EDI document link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'ediWorkflow',
          label: 'EDI workflow',
          input: true,
          calculateValue: "value = Boolean(data['ediDoc:systemDocumentLink']);",
          allowCalculateOverride: true
        },
        {
          type: 'checkbox',
          key: 'generateNumber',
          label: 'Generate number',
          input: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        }
      ]
    };

    const inputs = EcosFormUtils.getFormInputs(formDefinition);
    const { inputByKey } = EcosFormUtils.preProcessingAttrs(inputs);

    // Server returns null for unset checkboxes on record creation
    const createSubmission = EcosFormUtils.postProcessingAttrsData({
      recordData: {
        'ediDoc:systemDocumentLink': 'emodel/edi-doc@42',
        ediWorkflow: null,
        generateNumber: null
      },
      inputByKey
    });

    expect(createSubmission).toEqual({ 'ediDoc:systemDocumentLink': 'emodel/edi-doc@42' });

    const createEl = document.createElement('div');
    const createForm = trackForm(await Formio.createForm(createEl, formDefinition, createFormOptions(FORM_MODE_CREATE)));
    await waitForFormChange(createForm, () => {
      createForm.setValue({ data: createSubmission });
    });

    expect(createForm.getComponent('ediWorkflow').getValue()).toBe(true);
    expect(createForm.getComponent('generateNumber').getValue()).toBe(true);

    // Server/caller returns explicit false for checkboxes
    const explicitFalseSubmission = EcosFormUtils.postProcessingAttrsData({
      recordData: {
        'ediDoc:systemDocumentLink': 'emodel/edi-doc@42',
        ediWorkflow: false,
        generateNumber: false
      },
      inputByKey
    });

    expect(explicitFalseSubmission).toEqual({
      'ediDoc:systemDocumentLink': 'emodel/edi-doc@42',
      ediWorkflow: false,
      generateNumber: false
    });

    const explicitEl = document.createElement('div');
    const explicitForm = trackForm(await Formio.createForm(explicitEl, formDefinition, createFormOptions(FORM_MODE_CREATE)));
    await waitForFormChange(explicitForm, () => {
      explicitForm.setValue({ data: explicitFalseSubmission });
    });

    expect(explicitForm.getComponent('ediWorkflow').getValue()).toBe(false);
    expect(explicitForm.getComponent('generateNumber').getValue()).toBe(false);
  });

  test('FORM_MODE_EDIT preserves saved false, and allowCalculateOverride=false always applies formula', async () => {
    const definition = {
      components: [
        {
          type: 'checkbox',
          key: 'overrideAllowed',
          label: 'Override allowed',
          input: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        {
          type: 'checkbox',
          key: 'overrideDisallowed',
          label: 'Override disallowed',
          input: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: false
        }
      ]
    };

    const editForm = await buildWebform(definition, FORM_MODE_EDIT, {
      overrideAllowed: false,
      overrideDisallowed: false
    });
    expect(editForm.getComponent('overrideAllowed').getValue()).toBe(false);
    expect(editForm.getComponent('overrideDisallowed').getValue()).toBe(true);

    const createForm = await buildWebform(definition, FORM_MODE_CREATE, {
      overrideAllowed: false,
      overrideDisallowed: false
    });
    expect(createForm.getComponent('overrideAllowed').getValue()).toBe(false);
    expect(createForm.getComponent('overrideDisallowed').getValue()).toBe(true);
  });

  test('three-state and radio checkboxes retain expected calculation semantics in FORM_MODE_CREATE', async () => {
    const threeStateDef = {
      components: [
        {
          type: 'checkbox',
          key: 'triNull',
          label: 'Tri null',
          input: true,
          hasThreeStates: true,
          defaultValue: null,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        {
          type: 'checkbox',
          key: 'triFalse',
          label: 'Tri false',
          input: true,
          hasThreeStates: true,
          defaultValue: null,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        }
      ]
    };

    const triForm = await buildWebform(threeStateDef, FORM_MODE_CREATE, { triFalse: false });
    expect(triForm.getComponent('triNull').getValue()).toBe(true);
    expect(triForm.getComponent('triFalse').getValue()).toBe(false);

    const radioComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          inputType: 'radio',
          value: 'selected',
          calculateValue: 'value = "selected";',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    expect(radioComp.isRadioCheckbox).toBe(true);
    expect(radioComp.isEmpty(false)).toBe(true);
    radioComp.calculateValue(radioComp.data, {});
    expect(radioComp.getValue()).toBe('selected');
  });

  test('FORM_MODE_CREATE: user toggling false -> true -> false before dependent field appears keeps explicit false', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'ediDoc:systemDocumentLink',
          label: 'EDI document link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'ediWorkflow',
          label: 'EDI workflow',
          input: true,
          calculateValue: "value = Boolean(data['ediDoc:systemDocumentLink']);",
          allowCalculateOverride: true
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, {});
    const checkbox = form.getComponent('ediWorkflow');

    expect(checkbox.getValue()).toBe(false);

    await waitForFormChange(form, () => {
      Harness.clickElement(checkbox, 'input[type="checkbox"]');
    });
    expect(checkbox.getValue()).toBe(true);

    await waitForFormChange(form, () => {
      Harness.clickElement(checkbox, 'input[type="checkbox"]');
    });
    expect(checkbox.getValue()).toBe(false);
    expect(checkbox.valueChangedByUser).toBe(true);

    await waitForFormChange(form, () => {
      form.getComponent('ediDoc:systemDocumentLink').setValue('emodel/edi-doc@99');
    });
    expect(checkbox.getValue()).toBe(false);
  });

  test('FORM_MODE_CREATE: explicit false followed by manual check (false -> true) keeps true when formula evaluates to false', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'trigger',
          label: 'Trigger',
          input: true
        },
        {
          type: 'checkbox',
          key: 'flag',
          label: 'Flag',
          input: true,
          calculateValue: "value = data.trigger === 'on';",
          allowCalculateOverride: true
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, { flag: false });
    const checkbox = form.getComponent('flag');

    expect(checkbox.getValue()).toBe(false);

    await waitForFormChange(form, () => {
      Harness.clickElement(checkbox, 'input[type="checkbox"]');
    });
    expect(checkbox.getValue()).toBe(true);

    await waitForFormChange(form, () => {
      form.getComponent('trigger').setValue('off');
    });
    expect(checkbox.getValue()).toBe(true);
  });

  test('FORM_MODE_CREATE: DataGrid checkbox resolves missing field to true and preserves explicit false', async () => {
    const definition = {
      components: [
        {
          type: 'datagrid',
          key: 'rows',
          label: 'Rows',
          input: true,
          components: [
            {
              type: 'textfield',
              key: 'name',
              label: 'Name',
              input: true
            },
            {
              type: 'checkbox',
              key: 'active',
              label: 'Active',
              input: true,
              calculateValue: 'value = true;',
              allowCalculateOverride: true
            }
          ]
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, {
      rows: [{ name: 'auto' }, { name: 'explicit', active: false }]
    });

    expect(form.getValue().data.rows[0].active).toBe(true);
    expect(form.getValue().data.rows[1].active).toBe(false);
  });

  test('FORM_MODE_CREATE: redraw preserves distinction between auto-initialized false and explicit false', async () => {
    const autoComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    autoComp.redraw();
    autoComp.calculateValue(autoComp.data, {});
    expect(autoComp.getValue()).toBe(true);

    const explicitComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    explicitComp.setValue(false);
    explicitComp.redraw();
    explicitComp.calculateValue(explicitComp.data, {});
    explicitComp.calculateValue(explicitComp.data, {});
    expect(explicitComp.getValue()).toBe(false);
  });

  test('FORM_MODE_CREATE: resetValue and clearOnHide(false) clear explicit false so calculation applies again', async () => {
    const resetComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    resetComp.setValue(false);
    resetComp.calculateValue(resetComp.data, {});
    expect(resetComp.getValue()).toBe(false);

    resetComp.resetValue();
    resetComp.calculateValue(resetComp.data, {});
    expect(resetComp.getValue()).toBe(true);

    const hideComp = trackComponent(
      await Harness.testCreate(
        Checkbox,
        {
          ...comp1,
          clearOnHide: true,
          calculateValue: 'value = true;',
          allowCalculateOverride: true
        },
        { formMode: FORM_MODE_CREATE }
      )
    );

    hideComp.setValue(false);
    hideComp.calculateValue(hideComp.data, {});
    expect(hideComp.getValue()).toBe(false);

    hideComp.clearOnHide(false);
    hideComp.clearOnHide(true);
    hideComp.calculateValue(hideComp.data, {});
    expect(hideComp.getValue()).toBe(true);
  });

  test.each(['explicit', 'manual', 'auto', 'default'])(
    'R1: link "ref" -> "" -> "ref" cycle updates calculated checkbox for %s origin while explicit false stays protected',
    async mode => {
      const linkField = {
        type: 'textfield',
        key: 'link',
        label: 'Link',
        input: true
      };
      const flagField = {
        type: 'checkbox',
        key: 'flag',
        label: 'Flag',
        input: true,
        calculateValue: 'value = Boolean(data.link);',
        allowCalculateOverride: true,
        ...(mode === 'default' ? { defaultValue: true } : {})
      };
      const definition = { components: [linkField, flagField] };
      const initialData = mode === 'explicit' ? { flag: true, link: 'ref' } : { link: 'ref' };

      const form = await buildWebform(definition, FORM_MODE_CREATE, initialData);
      const checkbox = form.getComponent('flag');

      if (mode === 'manual') {
        await waitForFormChange(form, () => {
          Harness.clickElement(checkbox, 'input[type="checkbox"]');
        });
        expect(checkbox.getValue()).toBe(false);

        await waitForFormChange(form, () => {
          Harness.clickElement(checkbox, 'input[type="checkbox"]');
        });
      }

      expect(checkbox.getValue()).toBe(true);

      await waitForFormChange(form, () => {
        form.getComponent('link').setValue('');
      });
      expect(checkbox.getValue()).toBe(false);

      await waitForFormChange(form, () => {
        form.getComponent('link').setValue('ref');
      });
      expect(checkbox.getValue()).toBe(true);
      expect(checkbox._hasExplicitValue).toBe(false);
      expect(checkbox.calculatedValue).toBe(true);

      const explicitFalseForm = await buildWebform(definition, FORM_MODE_CREATE, { flag: false, link: '' });
      await waitForFormChange(explicitFalseForm, () => {
        explicitFalseForm.getComponent('link').setValue('ref');
      });
      expect(explicitFalseForm.getComponent('flag').getValue()).toBe(false);
    }
  );

  test('R1/R2: real user input events on dependent field ("one" -> "" -> "two") repeatedly recalculate auto-initialized checkbox', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'flag',
          label: 'Flag',
          input: true,
          calculateValue: 'value = Boolean(data.link);',
          allowCalculateOverride: true
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, {});
    const checkbox = form.getComponent('flag');
    const linkInput = form.getComponent('link').inputs[0];

    for (const value of ['one', '', 'two']) {
      await waitForFormChange(form, () => {
        linkInput.value = value;
        linkInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(checkbox.getValue()).toBe(Boolean(value));
      expect(checkbox._hasExplicitValue).toBe(false);
    }
  });

  test.each(['root', 'panel', 'container', 'datagrid'])(
    'R2: form.redraw() preserves auto-initialized vs explicit false for %s',
    async type => {
      const linkField = {
        type: 'textfield',
        key: 'link',
        label: 'Link',
        input: true
      };
      const flagField = {
        type: 'checkbox',
        key: 'flag',
        label: 'Flag',
        input: true,
        calculateValue: 'value = Boolean(data.link);',
        allowCalculateOverride: true
      };
      const definition =
        type === 'root'
          ? { components: [linkField, flagField] }
          : {
              components: [
                linkField,
                {
                  type,
                  key: 'details',
                  label: 'Details',
                  input: true,
                  components: [flagField]
                }
              ]
            };

      const makeInit = explicit => {
        const leaf = explicit ? { flag: false } : {};

        if (type === 'datagrid') {
          return { details: [leaf] };
        }

        if (type === 'container') {
          return { details: leaf };
        }

        return leaf;
      };

      const readFlag = form => {
        if (type === 'datagrid') {
          return form.data.details[0].flag;
        }

        if (type === 'container') {
          return form.data.details.flag;
        }

        return form.data.flag;
      };

      const autoForm = await buildWebform(definition, FORM_MODE_CREATE, makeInit(false));
      expect(readFlag(autoForm)).toBe(false);
      await autoForm.redraw();
      await waitForFormChange(autoForm, () => {
        autoForm.getComponent('link').setValue('ref');
      });
      expect(readFlag(autoForm)).toBe(true);

      const explicitForm = await buildWebform(definition, FORM_MODE_CREATE, makeInit(true));
      expect(readFlag(explicitForm)).toBe(false);
      await explicitForm.redraw();
      await waitForFormChange(explicitForm, () => {
        explicitForm.getComponent('link').setValue('ref');
      });
      expect(readFlag(explicitForm)).toBe(false);
    }
  );

  test.each(['panel', 'container', 'datagrid'])('R2: parent %s.redraw() preserves auto-initialized vs explicit false', async type => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type,
          key: 'details',
          label: 'Details',
          input: true,
          components: [
            {
              type: 'checkbox',
              key: 'flag',
              label: 'Flag',
              input: true,
              calculateValue: 'value = Boolean(data.link);',
              allowCalculateOverride: true
            }
          ]
        }
      ]
    };

    const results = [];

    for (const mode of ['auto', 'explicit', 'auto-redraw']) {
      const leaf = mode === 'explicit' ? { flag: false } : {};
      const initialData = type === 'datagrid' ? { details: [leaf] } : type === 'container' ? { details: leaf } : leaf;
      const form = await buildWebform(definition, FORM_MODE_CREATE, initialData);
      const readFlag = () =>
        type === 'datagrid' ? form.data.details[0].flag : type === 'container' ? form.data.details.flag : form.data.flag;

      expect(readFlag()).toBe(false);

      if (mode !== 'auto') {
        form.getComponent('details').redraw();
      }

      await waitForFormChange(form, () => {
        form.getComponent('link').setValue('ref');
      });
      results.push(readFlag());
    }

    expect(results).toEqual([true, false, true]);
  });

  test('R2: EditGrid opening rows sequentially preserves auto-initialized vs explicit false', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type: 'editgrid',
          key: 'rows',
          label: 'Rows',
          input: true,
          components: [
            {
              type: 'checkbox',
              key: 'flag',
              label: 'Flag',
              input: true,
              calculateValue: 'value = Boolean(data.link);',
              allowCalculateOverride: true
            }
          ]
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, { rows: [{}, { flag: false }] });
    const grid = form.getComponent('rows');

    grid.editRow(0);
    grid.editRow(1);

    await waitForFormChange(form, () => {
      form.getComponent('link').setValue('ref');
    });

    expect(grid.editRows.map(row => row.components[0].getValue())).toEqual([true, false]);
  });

  test.each([
    ['forward', [0, 1, 2], undefined],
    ['forward', [0, 1, 2], 'field-id'],
    ['reverse', [2, 1, 0], undefined],
    ['reverse', [2, 1, 0], 'field-id']
  ])(
    'R4: EditGrid 3 rows opened in %s order (schema id=%s) keeps every live component in grid.components without stale duplicates',
    async (_orderName, openOrder, schemaId) => {
      const flagComponent = {
        type: 'checkbox',
        key: 'flag',
        label: 'Flag',
        input: true,
        calculateValue: 'value = Boolean(data.link);',
        allowCalculateOverride: true,
        ...(schemaId ? { id: schemaId } : {})
      };
      const definition = {
        components: [
          {
            type: 'textfield',
            key: 'link',
            label: 'Link',
            input: true
          },
          {
            type: 'editgrid',
            key: 'rows',
            label: 'Rows',
            input: true,
            components: [flagComponent]
          }
        ]
      };

      const form = await buildWebform(definition, FORM_MODE_CREATE, { rows: [{}, {}, { flag: false }] });
      const grid = form.getComponent('rows');

      openOrder.forEach(index => {
        grid.editRow(index);
      });

      await waitForFormChange(form, () => {
        form.getComponent('link').setValue('ref');
      });

      expect(grid.editRows.map(row => row.components[0].getValue())).toEqual([true, true, false]);
      expect(grid.components).toHaveLength(3);
      grid.editRows.forEach(row => {
        expect(grid.components).toContain(row.components[0]);
      });
    }
  );

  test('R2: Tabs switching and redraw preserve auto-initialized vs explicit false', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type: 'tabs',
          key: 'tabs',
          label: 'Tabs',
          input: false,
          components: [
            {
              key: 'tab1',
              label: 'Tab 1',
              components: [
                {
                  type: 'checkbox',
                  key: 'autoFlag',
                  label: 'Auto flag',
                  input: true,
                  calculateValue: 'value = Boolean(data.link);',
                  allowCalculateOverride: true
                },
                {
                  type: 'checkbox',
                  key: 'explicitFlag',
                  label: 'Explicit flag',
                  input: true,
                  calculateValue: 'value = Boolean(data.link);',
                  allowCalculateOverride: true
                }
              ]
            },
            {
              key: 'tab2',
              label: 'Tab 2',
              components: [
                {
                  type: 'textfield',
                  key: 'other',
                  label: 'Other',
                  input: true
                }
              ]
            }
          ]
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, { explicitFlag: false });
    const tabs = form.getComponent('tabs');

    expect(form.getComponent('autoFlag').getValue()).toBe(false);
    expect(form.getComponent('explicitFlag').getValue()).toBe(false);

    tabs.setTab(1);
    tabs.setTab(0);
    tabs.redraw();

    await waitForFormChange(form, () => {
      form.getComponent('link').setValue('ref');
    });

    expect(form.getComponent('autoFlag').getValue()).toBe(true);
    expect(form.getComponent('explicitFlag').getValue()).toBe(false);
  });

  test('R2: explicit form.setValue({ data: { flag: false } }) after auto-initialization clears auto marker and survives redraw', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type: 'checkbox',
          key: 'flag',
          label: 'Flag',
          input: true,
          calculateValue: 'value = Boolean(data.link);',
          allowCalculateOverride: true
        }
      ]
    };

    const form = await buildWebform(definition, FORM_MODE_CREATE, {});
    expect(form.getComponent('flag').getValue()).toBe(false);
    expect(form.getComponent('flag')._hasExplicitValue).toBe(false);

    // Value stays `false`, so Formio does not emit a `change` event, yet explicit flag must be recorded
    form.setValue({ data: { flag: false } });
    expect(form.getComponent('flag')._hasExplicitValue).toBe(true);

    await form.redraw();
    expect(form.getComponent('flag')._hasExplicitValue).toBe(true);

    await waitForFormChange(form, () => {
      form.getComponent('link').setValue('ref');
    });
    expect(form.getComponent('flag').getValue()).toBe(false);
  });

  test('R3: DataGrid with mixed auto and explicit rows updates only auto row on late link change with and without redraw', async () => {
    const definition = {
      components: [
        {
          type: 'textfield',
          key: 'link',
          label: 'Link',
          input: true
        },
        {
          type: 'datagrid',
          key: 'details',
          label: 'Details',
          input: true,
          components: [
            {
              type: 'textfield',
              key: 'name',
              label: 'Name',
              input: true
            },
            {
              type: 'checkbox',
              key: 'flag',
              label: 'Flag',
              input: true,
              calculateValue: 'value = Boolean(data.link);',
              allowCalculateOverride: true
            }
          ]
        }
      ]
    };

    const formWithoutRedraw = await buildWebform(definition, FORM_MODE_CREATE, {
      details: [{ name: 'auto' }, { name: 'explicit', flag: false }]
    });
    expect(formWithoutRedraw.data.details.map(row => row.flag)).toEqual([false, false]);

    await waitForFormChange(formWithoutRedraw, () => {
      formWithoutRedraw.getComponent('link').setValue('ref');
    });
    expect(formWithoutRedraw.data.details.map(row => row.flag)).toEqual([true, false]);

    const formWithRedraw = await buildWebform(definition, FORM_MODE_CREATE, {
      details: [{ name: 'auto' }, { name: 'explicit', flag: false }]
    });
    expect(formWithRedraw.data.details.map(row => row.flag)).toEqual([false, false]);

    formWithRedraw.getComponent('details').redraw();
    await waitForFormChange(formWithRedraw, () => {
      formWithRedraw.getComponent('link').setValue('ref');
    });
    expect(formWithRedraw.data.details.map(row => row.flag)).toEqual([true, false]);

    // Matching single-row DataGrid cases (including shouldBuildRows === false for explicit [{ flag: false }])
    const singleAutoForm = await buildWebform(definition, FORM_MODE_CREATE, { details: [{}] });
    expect(singleAutoForm.data.details[0].flag).toBe(false);
    await waitForFormChange(singleAutoForm, () => {
      singleAutoForm.getComponent('link').setValue('ref');
    });
    expect(singleAutoForm.data.details[0].flag).toBe(true);

    const singleExplicitForm = await buildWebform(definition, FORM_MODE_CREATE, { details: [{ flag: false }] });
    expect(singleExplicitForm.data.details[0].flag).toBe(false);
    await waitForFormChange(singleExplicitForm, () => {
      singleExplicitForm.getComponent('link').setValue('ref');
    });
    expect(singleExplicitForm.data.details[0].flag).toBe(false);
  });
});
