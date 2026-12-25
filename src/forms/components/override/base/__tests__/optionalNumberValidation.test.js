import Records from '@citeck/records-core';

import { TestForm } from '../../../../test/forms2/TestForm';

const DISABLED_SAVE_BUTTON_CLASSNAME = 'inline-editing__save-button_disabled';

const createdForms = [];

async function createTrackedForm(definition, options = {}, data = null) {
  const wrapper = await TestForm.create(definition, options, data);
  const form = wrapper.getForm();
  form.nosubmit = true;
  createdForms.push(form);
  return { wrapper, form };
}

function submitWithoutThrottle(form, state = 'submitted') {
  form.previSubmitTime = 0;
  return form.submit(false, { state });
}

function mockRecordsSafely() {
  const createRecordStub = id => {
    const stub = {
      id,
      getBaseRecord: () => stub,
      loadEditorKey: jest.fn().mockResolvedValue('test-journal'),
      watch: jest.fn(() => ({ unwatch: jest.fn(), getWatchedAttributes: () => ({}) })),
      load: jest.fn(attr => {
        if (Array.isArray(attr)) {
          return Promise.resolve({});
        }
        if (typeof attr === 'string') {
          return Promise.resolve(String(id || ''));
        }
        return Promise.resolve({
          disp: String(id || ''),
          canWrite: true,
          workspace: ''
        });
      })
    };
    return stub;
  };

  return jest.spyOn(Records, 'get').mockImplementation(id => {
    if (Array.isArray(id)) {
      return {
        load: jest.fn().mockResolvedValue(id.map(item => ({ id: item, disp: String(item || ''), canWrite: true })))
      };
    }
    return createRecordStub(id);
  });
}

describe('Base.checkValidity optional & disabled-optional numeric validation (COREDEV-819)', () => {
  afterEach(async () => {
    while (createdForms.length > 0) {
      const form = createdForms.pop();
      if (form && !form._isDestroyed) {
        form.destroy();
      }
    }
    // Drain React unmount (setTimeout(..., 0)) and records-core 10ms attribute-batch timers before restoring mocks.
    await new Promise(resolve => setTimeout(resolve, 30));
    jest.restoreAllMocks();
  });

  describe('optional number field (validate.required = false)', () => {
    const createNumberForm = (componentOverrides = {}, initialData = null) =>
      createTrackedForm(
        {
          components: [
            {
              type: 'number',
              key: 'amount',
              label: 'Amount',
              input: true,
              decimalValue: '.',
              validate: {
                required: false,
                min: 1,
                max: 100
              },
              ...componentOverrides
            }
          ]
        },
        {},
        initialData
      );

    it.each([
      ['empty string', ''],
      ['null', null],
      ['undefined', undefined]
    ])('allows %s on optional number with min/max/custom and permits submit', async (_label, emptyValue) => {
      const { form } = await createNumberForm({
        validate: {
          required: false,
          min: 1,
          max: 100,
          custom: 'valid = input >= 10 || "Must be at least 10";'
        }
      });
      const comp = form.getComponent('amount');

      comp.setValue(emptyValue);

      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });

    it('treats NaN (e.g. unparsed partial "-" input) as empty on optional number', async () => {
      const { form } = await createNumberForm({
        validate: { required: false, min: 1, max: 100 }
      });
      const comp = form.getComponent('amount');

      comp.dataValue = NaN;

      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
    });

    it('rejects 0 when min is 1 and blocks ordinary submit', async () => {
      const { form } = await createNumberForm({
        validate: { required: false, min: 1, max: 100 }
      });
      const comp = form.getComponent('amount');

      comp.setValue(0);

      expect(comp.dataValue).toBe(0);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();
    });

    it('accepts 0 when min is 0 and allows submit', async () => {
      const { form } = await createNumberForm({
        validate: { required: false, min: 0, max: 100 }
      });
      const comp = form.getComponent('amount');

      comp.setValue(0);

      expect(comp.dataValue).toBe(0);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });

    it('validates exact boundary, negative, decimal, out-of-range, and Infinity values', async () => {
      const { form } = await createNumberForm({
        decimalLimit: 2,
        validate: { required: false, min: -10.5, max: 10.5 }
      });
      const comp = form.getComponent('amount');

      for (const validVal of [-10.5, -1, 0, 3.25, 10.5]) {
        comp.setValue(validVal);
        expect(comp.checkValidity(form.data, true)).toBe(true);
        expect(comp.error).toBeFalsy();
      }

      for (const invalidVal of [-10.51, -100, 10.51, 999]) {
        comp.setValue(invalidVal);
        expect(comp.checkValidity(form.data, true)).toBe(false);
        expect(comp.error).toBeTruthy();
      }

      comp.dataValue = Infinity;
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();

      comp.dataValue = -Infinity;
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
    });

    it('enforces validate.custom and validate.json on populated optional number and blocks submit', async () => {
      const { form } = await createNumberForm({
        validate: {
          required: false,
          custom: 'valid = input % 2 === 0 || "Must be even";',
          json: {
            if: [{ '<=': [{ var: 'input' }, 50] }, true, 'Must be <= 50']
          }
        }
      });
      const comp = form.getComponent('amount');

      comp.setValue(3);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Must be even');
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      comp.setValue(60);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Must be <= 50');
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      comp.setValue(24);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });

    it('clears previous error and allows submit when invalid optional number is corrected', async () => {
      const { form } = await createNumberForm({
        validate: { required: false, min: 5, max: 10 }
      });
      const comp = form.getComponent('amount');

      comp.setValue(2);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();
      expect(comp.error).toBeTruthy();

      comp.setValue(7);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });

    it('clears previous error and re-enables inline save button when invalid optional number is cleared', async () => {
      const { form } = await createNumberForm({
        validate: { required: false, min: 5, max: 10 }
      });
      const comp = form.getComponent('amount');
      const saveBtn = document.createElement('button');
      comp._inlineEditSaveButton = saveBtn;

      comp.setValue(2);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      expect(saveBtn.classList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)).toBe(true);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      comp.setValue('');
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      expect(saveBtn.classList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('required toggled off and back on via logic', () => {
    it('validates populated optional number after logic disables required and re-enforces required when toggled back on', async () => {
      const { form } = await createTrackedForm(
        {
          components: [
            {
              type: 'textfield',
              key: 'mode',
              label: 'Mode',
              input: true
            },
            {
              type: 'number',
              key: 'quantity',
              label: 'Quantity',
              input: true,
              validate: {
                required: true,
                min: 1,
                max: 50
              },
              logic: [
                {
                  name: 'makeOptional',
                  trigger: {
                    type: 'javascript',
                    javascript: 'result = data.mode === "optional";'
                  },
                  actions: [
                    {
                      name: 'setOptional',
                      type: 'property',
                      property: { label: 'Required', value: 'validate.required', type: 'boolean' },
                      state: false
                    }
                  ]
                }
              ]
            }
          ]
        },
        {},
        { mode: 'optional' }
      );

      const modeComp = form.getComponent('mode');
      const qtyComp = form.getComponent('quantity');

      // Logic turned required off
      expect(qtyComp.component.validate.required).toBe(false);

      // Empty passes when optional
      qtyComp.setValue('');
      expect(qtyComp.checkValidity(form.data, true)).toBe(true);

      // Populated invalid (0 < min: 1 and 99 > max: 50) must still fail & block submit
      qtyComp.setValue(0);
      expect(qtyComp.checkValidity(form.data, true)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      qtyComp.setValue(99);
      expect(qtyComp.checkValidity(form.data, true)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      // Populated valid passes
      qtyComp.setValue(10);
      expect(qtyComp.checkValidity(form.data, true)).toBe(true);

      // Toggle required back on via logic
      modeComp.setValue('strict');
      form.checkConditions(form.data);
      expect(qtyComp.component.validate.required).toBe(true);

      // Now empty must fail required
      qtyComp.setValue('');
      expect(qtyComp.checkValidity(form.data, true)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      // Populated invalid still fails
      qtyComp.setValue(0);
      expect(qtyComp.checkValidity(form.data, true)).toBe(false);

      // Valid value passes & submits
      qtyComp.setValue(25);
      expect(qtyComp.checkValidity(form.data, true)).toBe(true);
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('disabled required number with optionalWhenDisabled', () => {
    const createDisabledNumberForm = (validate = { required: true, min: 1, max: 10 }) =>
      createTrackedForm({
        components: [
          {
            type: 'number',
            key: 'lockedAmount',
            label: 'Locked Amount',
            input: true,
            disabled: true,
            optionalWhenDisabled: true,
            validate
          }
        ]
      });

    it('passes when empty, fails when populated with 0 or out-of-range, and passes when valid', async () => {
      const { form } = await createDisabledNumberForm({
        required: true,
        min: 1,
        max: 10,
        custom: 'valid = input !== 5 || "Five is forbidden";'
      });
      const comp = form.getComponent('lockedAmount');

      // Empty disabled required field with optionalWhenDisabled passes
      comp.setValue('');
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();

      // Populated with 0 (< min: 1) must fail & block submit
      comp.setValue(0);
      expect(comp.dataValue).toBe(0);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      // Populated with > max must fail
      comp.setValue(20);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();

      // Populated failing custom validator must fail
      comp.setValue(5);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Five is forbidden');

      // Clearing invalid value clears error via clearSkippedValidityState
      comp.setValue('');
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();

      // Valid populated value passes & submits
      comp.setValue(7);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('Currency component', () => {
    it('validates populated optional and disabled-optional currency including 0 and out-of-range', async () => {
      const { form } = await createTrackedForm(
        {
          components: [
            {
              type: 'currency',
              key: 'price',
              label: 'Price',
              input: true,
              currency: 'USD',
              validate: { required: false, min: 1, max: 100 }
            },
            {
              type: 'currency',
              key: 'lockedPrice',
              label: 'Locked Price',
              input: true,
              currency: 'USD',
              disabled: true,
              optionalWhenDisabled: true,
              validate: { required: true, min: 1, max: 100 }
            }
          ]
        },
        { language: 'en-US' }
      );

      const priceComp = form.getComponent('price');
      const lockedComp = form.getComponent('lockedPrice');

      // Empty passes
      priceComp.setValue(null);
      lockedComp.setValue(null);
      expect(priceComp.checkValidity(form.data, true)).toBe(true);
      expect(lockedComp.checkValidity(form.data, true)).toBe(true);

      // 0 fails min: 1 on both optional and optionalWhenDisabled
      priceComp.setValue(0);
      expect(priceComp.dataValue).toBe(0);
      expect(priceComp.checkValidity(form.data, true)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      priceComp.setValue(25.5);
      expect(priceComp.checkValidity(form.data, true)).toBe(true);

      lockedComp.setValue(0);
      expect(lockedComp.dataValue).toBe(0);
      expect(lockedComp.checkValidity(form.data, true)).toBe(false);
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      lockedComp.setValue(150);
      expect(lockedComp.checkValidity(form.data, true)).toBe(false);

      lockedComp.setValue(50);
      expect(lockedComp.checkValidity(form.data, true)).toBe(true);
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('Big number string mode (isBigNumber: true)', () => {
    it('passes when empty and runs validation on populated string values without losing precision', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'number',
            key: 'bigAmount',
            label: 'Big Amount',
            input: true,
            isBigNumber: true,
            validate: {
              required: false,
              custom: 'valid = String(input).length >= 5 || "Must have at least 5 digits";'
            }
          }
        ]
      });

      const comp = form.getComponent('bigAmount');

      comp.setValue('');
      expect(comp.checkValidity(form.data, true)).toBe(true);

      comp.setValue('123');
      expect(comp.getValue()).toBe('123');
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Must have at least 5 digits');
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      comp.setValue('91111111111111111111111111111');
      expect(comp.getValue()).toBe('91111111111111111111111111111');
      expect(comp.checkValidity(form.data, true)).toBe(true);
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('Multiple number fields (multiple: true)', () => {
    const DISCRIMINATING_MULTIPLE_CUSTOM =
      'valid = (typeof input === "number" && !Number.isNaN(input) && input !== 4) || "Must be a valid number other than 4";';

    const EMPTY_MULTIPLE_ARRAYS = [
      ['[""]', ['']],
      ['[null]', [null]],
      ['[undefined]', [undefined]],
      ['[NaN]', [NaN]],
      ['[]', []]
    ];

    const createOptionalMultipleNumberForm = () =>
      createTrackedForm({
        components: [
          {
            type: 'number',
            key: 'scores',
            label: 'Scores',
            input: true,
            multiple: true,
            validate: {
              required: false,
              min: 1,
              max: 10,
              custom: DISCRIMINATING_MULTIPLE_CUSTOM
            }
          }
        ]
      });

    const createDisabledMultipleNumberForm = () =>
      createTrackedForm({
        components: [
          {
            type: 'number',
            key: 'lockedScores',
            label: 'Locked Scores',
            input: true,
            multiple: true,
            disabled: true,
            optionalWhenDisabled: true,
            validate: {
              required: true,
              min: 1,
              max: 10,
              custom: DISCRIMINATING_MULTIPLE_CUSTOM
            }
          }
        ]
      });

    it('validates optional multiple number and clears stale error on DOM clear to [""] despite strict custom validator', async () => {
      const { form } = await createOptionalMultipleNumberForm();
      const comp = form.getComponent('scores');

      // Initial empty array passes & submits
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      // [0] fails min: 1 and blocks submit
      comp.setValue([0]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();

      // [5, 0] fails min: 1
      comp.setValue([5, 0]);
      expect(comp.checkValidity(form.data, true)).toBe(false);

      // [5, 4] fails discriminating custom validator
      comp.setValue([5, 4]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Must be a valid number other than 4');
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();

      // Clearing a single-row invalid multiple input via DOM produces [''], which must clear stale errors & permit submit
      comp.setValue([0]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      comp.inputs[0].value = '';
      comp.inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      expect(comp.dataValue).toEqual(['']);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      // Valid populated array passes & submits
      comp.setValue([1, 10]);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();
    });

    it.each(EMPTY_MULTIPLE_ARRAYS)(
      'clears stale error and permits submit for optional multiple number when cleared to %s',
      async (_label, emptyArr) => {
        const { form } = await createOptionalMultipleNumberForm();
        const comp = form.getComponent('scores');

        comp.setValue([0]);
        expect(comp.checkValidity(form.data, true)).toBe(false);
        expect(comp.error).toBeTruthy();

        if (comp.inputs && comp.inputs[0]) {
          comp.inputs[0].value = '';
        }
        comp.dataValue = [...emptyArr];
        expect(comp.error).toBeTruthy();
        expect(comp.checkValidity(form.data, true)).toBe(true);
        expect(comp.error).toBeFalsy();
        await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
      }
    );

    it('validates disabled required multiple number with optionalWhenDisabled and clears stale error on DOM clear to [""]', async () => {
      const { form } = await createDisabledMultipleNumberForm();
      const comp = form.getComponent('lockedScores');

      // Initial empty array passes & submits
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      // [0] fails min: 1 and blocks submit
      comp.setValue([0]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();

      // [5, 4] fails discriminating custom validator and blocks submit
      comp.setValue([5, 4]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Must be a valid number other than 4');
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();

      // Clearing a single-row invalid input via DOM produces [''], which clears stale error & permits submit
      comp.setValue([0]);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error).toBeTruthy();
      comp.inputs[0].value = '';
      comp.inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      expect(comp.dataValue).toEqual(['']);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      // Valid populated array passes & submits
      comp.setValue([1, 10]);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();
    });

    it.each(EMPTY_MULTIPLE_ARRAYS)(
      'clears stale error and permits submit for disabled required multiple number with optionalWhenDisabled when cleared to %s',
      async (_label, emptyArr) => {
        const { form } = await createDisabledMultipleNumberForm();
        const comp = form.getComponent('lockedScores');

        comp.setValue([0]);
        expect(comp.checkValidity(form.data, true)).toBe(false);
        expect(comp.error).toBeTruthy();

        if (comp.inputs && comp.inputs[0]) {
          comp.inputs[0].value = '';
        }
        comp.dataValue = [...emptyArr];
        expect(comp.error).toBeTruthy();
        expect(comp.checkValidity(form.data, true)).toBe(true);
        expect(comp.error).toBeFalsy();
        await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
      }
    );
  });

  describe('draft mode and unreadable handling', () => {
    it('allows draft submit with out-of-range optional number while blocking ordinary submit', async () => {
      const { form } = await createTrackedForm(
        {
          components: [
            {
              type: 'number',
              key: 'amount',
              label: 'Amount',
              input: true,
              validate: { required: false, min: 10 }
            }
          ]
        },
        { saveDraft: true }
      );

      const comp = form.getComponent('amount');
      const saveBtn = document.createElement('button');
      comp._inlineEditSaveButton = saveBtn;

      comp.setValue(0);

      // Draft option keeps inline save button enabled even when checkValidity returns false
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(saveBtn.classList.contains(DISABLED_SAVE_BUTTON_CLASSNAME)).toBe(false);

      // Ordinary submit still rejects
      await expect(form.submit(false, { state: 'submitted' })).rejects.toBeTruthy();

      // Draft submit succeeds
      await expect(form.submit(false, { state: 'draft' })).resolves.toBeTruthy();
    });

    it('skips validation and clears stale error for unreadable number fields', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'number',
            key: 'secretAmount',
            label: 'Secret Amount',
            input: true,
            unreadable: true,
            validate: { required: false, min: 100 }
          }
        ]
      });

      const comp = form.getComponent('secretAmount');
      comp.dataValue = 0;
      comp.setCustomValidity('stale error');

      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(form.submit(false, { state: 'submitted' })).resolves.toBeTruthy();
    });
  });

  describe('non-number component regression checks', () => {
    it('preserves Checkbox semantics (optional false, tri-state null/false/true, disabled optionalWhenDisabled boolean)', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'checkbox',
            key: 'optCheck',
            label: 'Optional Checkbox',
            input: true,
            validate: {
              required: false,
              custom: 'valid = input === true || "Must be checked";'
            }
          },
          {
            type: 'checkbox',
            key: 'triCheck',
            label: 'Tri-state Checkbox',
            input: true,
            hasThreeStates: true,
            validate: {
              required: false,
              custom: 'valid = input === true || "Tri must be true";'
            }
          },
          {
            type: 'checkbox',
            key: 'disabledOptCheck',
            label: 'Disabled Required Checkbox',
            input: true,
            disabled: true,
            optionalWhenDisabled: true,
            validate: {
              required: true,
              custom: 'valid = input === true || "Disabled must be true";'
            }
          }
        ]
      });

      const optCheck = form.getComponent('optCheck');
      const triCheck = form.getComponent('triCheck');
      const disabledOptCheck = form.getComponent('disabledOptCheck');

      // Optional boolean false still runs custom validator (ECOSUI-3420 !isBoolean preserved)
      optCheck.setValue(false);
      expect(optCheck.checkValidity(form.data, true)).toBe(false);
      optCheck.setValue(true);
      expect(optCheck.checkValidity(form.data, true)).toBe(true);

      // Tri-state: null is empty (skips custom), false runs custom & fails, true passes
      triCheck.setValue(null);
      expect(triCheck.dataValue).toBeNull();
      expect(triCheck.checkValidity(form.data, true)).toBe(true);
      triCheck.setValue(false);
      expect(triCheck.checkValidity(form.data, true)).toBe(false);
      triCheck.setValue(true);
      expect(triCheck.checkValidity(form.data, true)).toBe(true);

      // Disabled required checkbox with optionalWhenDisabled keeps lodash/isEmpty(false) === true early-return semantics
      disabledOptCheck.setValue(false);
      expect(disabledOptCheck.checkValidity(form.data, true)).toBe(true);
    });

    it('preserves DateTime (date-only null vs populated), MLText, Select, and DataGrid semantics', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'datetime',
            key: 'birthDate',
            label: 'Birth Date',
            input: true,
            enableTime: false,
            format: 'yyyy-MM-dd',
            validate: {
              required: false,
              custom: 'valid = String(data.birthDate || "").startsWith("2026-") || "Must be 2026";'
            }
          },
          {
            type: 'mlText',
            key: 'title',
            label: 'Title',
            input: true,
            validate: {
              required: false,
              custom: 'valid = !input || !input.en || input.en.length >= 3 || "Too short";'
            }
          },
          {
            type: 'mlTextarea',
            key: 'description',
            label: 'Description',
            input: true,
            validate: {
              required: false,
              custom: 'valid = !input || !input.en || input.en.length >= 3 || "Description too short";'
            }
          },
          {
            type: 'select',
            key: 'category',
            label: 'Category',
            input: true,
            dataSrc: 'values',
            data: {
              values: [
                { label: 'Alpha', value: 'alpha' },
                { label: 'Beta', value: 'beta' }
              ]
            },
            validate: {
              required: false,
              custom: 'valid = input === "alpha" || "Must pick alpha";'
            }
          },
          {
            type: 'datagrid',
            key: 'items',
            label: 'Items',
            input: true,
            components: [
              {
                type: 'number',
                key: 'rowAmount',
                label: 'Row Amount',
                input: true,
                validate: { required: false, min: 1 }
              }
            ]
          }
        ]
      });

      const dateComp = form.getComponent('birthDate');
      const mlComp = form.getComponent('title');
      const mlTextareaComp = form.getComponent('description');
      const selectComp = form.getComponent('category');
      const gridComp = form.getComponent('items');

      // DateTime date-only: null skips optional custom; populated runs custom
      dateComp.setValue(null);
      expect(dateComp.checkValidity(form.data, true)).toBe(true);
      dateComp.setValue('2025-05-01');
      expect(dateComp.checkValidity(form.data, true)).toBe(false);
      dateComp.setValue('2026-05-01');
      expect(dateComp.checkValidity(form.data, true)).toBe(true);

      // MLText & MLTextarea: empty object value passes, invalid populated fails, valid populated passes
      mlComp.setValue({ ru: '', en: '' });
      expect(mlComp.checkValidity(form.data, true)).toBe(true);
      mlComp.setValue({ ru: '', en: 'a' });
      expect(mlComp.checkValidity(form.data, true)).toBe(false);
      mlComp.setValue({ ru: '', en: 'abc' });
      expect(mlComp.checkValidity(form.data, true)).toBe(true);

      mlTextareaComp.setValue({ ru: '', en: '' });
      expect(mlTextareaComp.checkValidity(form.data, true)).toBe(true);
      mlTextareaComp.setValue({ ru: '', en: 'a' });
      expect(mlTextareaComp.checkValidity(form.data, true)).toBe(false);
      mlTextareaComp.setValue({ ru: '', en: 'abc' });
      expect(mlTextareaComp.checkValidity(form.data, true)).toBe(true);

      // Select: empty skips custom, populated runs custom
      selectComp.setValue('');
      expect(selectComp.checkValidity(form.data, true)).toBe(true);
      selectComp.setValue('beta');
      expect(selectComp.checkValidity(form.data, true)).toBe(false);
      selectComp.setValue('alpha');
      expect(selectComp.checkValidity(form.data, true)).toBe(true);

      // DataGrid: untouched blank row passes; row with optional number 0 (< min: 1) fails; valid passes
      expect(gridComp.checkValidity(form.data, true)).toBe(true);
      gridComp.setValue([{ rowAmount: 0 }]);
      expect(gridComp.checkValidity(form.data, true)).toBe(false);
      gridComp.setValue([{ rowAmount: 5 }]);
      expect(gridComp.checkValidity(form.data, true)).toBe(true);
    });

    it('preserves SelectJournal and TableForm optional validation semantics without async leaks', async () => {
      mockRecordsSafely();

      const { form } = await createTrackedForm({
        components: [
          {
            type: 'selectJournal',
            key: 'journalRef',
            label: 'Journal Ref',
            input: true,
            journalId: 'test-journal',
            validate: {
              required: false,
              custom: 'valid = input === "emodel/item@ok" || "Invalid journal ref";'
            }
          },
          {
            type: 'tableForm',
            key: 'rows',
            label: 'Rows',
            input: true,
            validate: {
              required: false,
              custom: 'valid = Array.isArray(input) && input.length <= 1 || "Max 1 row";'
            }
          }
        ]
      });

      const sjComp = form.getComponent('journalRef');
      const tfComp = form.getComponent('rows');

      // SelectJournal: empty skips custom, invalid populated fails, valid passes
      sjComp.setValue('');
      expect(sjComp.checkValidity(form.data, true)).toBe(true);
      sjComp.setValue('emodel/item@bad');
      expect(sjComp.checkValidity(form.data, true)).toBe(false);
      sjComp.setValue('emodel/item@ok');
      expect(sjComp.checkValidity(form.data, true)).toBe(true);

      // TableForm: empty [] skips custom, invalid populated fails, valid passes
      tfComp.setValue([]);
      expect(tfComp.checkValidity(form.data, true)).toBe(true);
      tfComp.setValue(['emodel/row@1', 'emodel/row@2']);
      expect(tfComp.checkValidity(form.data, true)).toBe(false);
      tfComp.setValue(['emodel/row@1']);
      expect(tfComp.checkValidity(form.data, true)).toBe(true);
    });

    it('preserves baseline behavior for optional multiple TextField cleared to [""] with custom validator', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'textfield',
            key: 'names',
            label: 'Names',
            input: true,
            multiple: true,
            validate: {
              required: false,
              custom: 'valid = input !== "" || "Empty name";'
            }
          }
        ]
      });

      const comp = form.getComponent('names');

      // Populate then clear single DOM input -> produces [''], which must still fail custom validation & block submit
      comp.setValue(['Alice']);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      comp.inputs[0].value = '';
      comp.inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      expect(comp.dataValue).toEqual(['']);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Empty name');
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();

      // Truly empty array [] still passes as empty (lodash/isEmpty([]) === true)
      comp.dataValue = [];
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();
    });

    it('validates optional Select with numeric option codes via custom validator while allowing empty values', async () => {
      const { form } = await createTrackedForm({
        components: [
          {
            type: 'select',
            key: 'statusCode',
            label: 'Status Code',
            input: true,
            dataSrc: 'values',
            data: {
              values: [
                { label: 'Active', value: 1 },
                { label: 'Blocked', value: 2 }
              ]
            },
            validate: {
              required: false,
              custom: 'valid = input !== 2 || "Invalid code";'
            }
          }
        ]
      });

      const comp = form.getComponent('statusCode');

      // Empty values ('', null, undefined) skip custom validator and permit submit
      for (const emptyVal of ['', null, undefined]) {
        comp.setValue(emptyVal);
        expect(comp.checkValidity(form.data, true)).toBe(true);
        expect(comp.error).toBeFalsy();
        await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();
      }

      // Valid numeric option code 1 passes and permits submit
      comp.setValue(1);
      expect(comp.dataValue).toBe(1);
      expect(comp.checkValidity(form.data, true)).toBe(true);
      expect(comp.error).toBeFalsy();
      await expect(submitWithoutThrottle(form)).resolves.toBeTruthy();

      // Disallowed numeric option code 2 triggers custom validator and blocks submit
      comp.setValue(2);
      expect(comp.dataValue).toBe(2);
      expect(comp.checkValidity(form.data, true)).toBe(false);
      expect(comp.error.message).toContain('Invalid code');
      await expect(submitWithoutThrottle(form)).rejects.toBeTruthy();
    });
  });
});
