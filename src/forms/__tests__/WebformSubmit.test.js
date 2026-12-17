import Records from '@citeck/records-core';

import '@/forms/test/harness';
import '@/forms/Webform';

import EcosForm from '@/components/forms/EcosForm/EcosForm';
import { createFormSubmitHandler } from '@/components/forms/EcosForm/submitUtils';
import Formio from '@/forms/Formio';

// The default test adapter omits submit-time helpers; exercise the production implementation here.
jest.mock('@/components/forms/EcosForm/EcosFormUtils', () => ({
  __esModule: true,
  get default() {
    return jest.requireActual('@/components/forms/EcosForm/EcosFormUtils/EcosFormUtils').default;
  }
}));

const requiredTextField = key => ({
  key,
  label: key,
  type: 'textfield',
  input: true,
  validate: { required: true }
});

const setFieldAndFlush = async (form, key, value) => {
  form.getComponent(key).setValue(value);
  // overrideTriggerChange uses 500ms debounce + Webform.triggerChange uses 100ms debounce.
  await jest.advanceTimersByTimeAsync(650);
};

const createTwoFieldForm = async () => {
  const form = await Formio.createForm(document.createElement('div'), {
    type: 'form',
    components: [
      requiredTextField('startDate'),
      requiredTextField('endDate'),
      {
        key: 'submit',
        label: 'Submit',
        type: 'button',
        input: true,
        action: 'submit',
        state: 'submitted'
      },
      {
        key: 'saveDraft',
        label: 'Save draft',
        type: 'button',
        input: true,
        action: 'saveState',
        state: 'draft'
      }
    ]
  });

  // Let initial Formio build/onChange timers settle before switching to fake timers.
  await new Promise(resolve => setTimeout(resolve, 650));

  form.nosubmit = true;
  return form;
};

describe('Webform.submit stale timer and validation throttling (COREDEV-840)', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not overwrite draft save with submitted after two quick failed validations', async () => {
    const form = await createTwoFieldForm();
    const ecosForm = new EcosForm({});
    const persistedRecord = {};
    const record = {
      att: jest.fn(),
      removeAtt: jest.fn(),
      save: jest.fn().mockResolvedValue(persistedRecord)
    };
    jest.spyOn(Records, 'get').mockReturnValue(record);

    form.ecos = { form: ecosForm };
    form.on('submit', createFormSubmitHandler(form, ecosForm.submitForm));

    jest.useFakeTimers();

    try {
      // 1. t = 0: invalid form (both required fields empty) -> Submit ("submitted").
      // Client validation rejects; no request is sent.
      const firstSubmit = form.submit(false, { state: 'submitted' }).catch(err => err);
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;
      expect(record.save).not.toHaveBeenCalled();

      // 2. t = 1800ms: fix startDate, leave endDate empty (still invalid) -> Submit again.
      await jest.advanceTimersByTimeAsync(950);
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await jest.advanceTimersByTimeAsync(150);

      const secondSubmit = form.submit(false, { state: 'submitted' }).catch(err => err);
      // Let any immediate (0ms) timer run while keeping a throttled (2000ms) timer pending.
      await jest.advanceTimersByTimeAsync(50);

      // 3. t = 2600ms: fix endDate (form is now valid) and click Save draft ("draft").
      await setFieldAndFlush(form, 'endDate', '2026-06-10');
      await jest.advanceTimersByTimeAsync(100);

      const draftButton = form.getComponent('saveDraft');
      draftButton.buttonElement.click();

      // Advance past both any delayed Webform.submit timers and EcosForm.submitForm's 1000ms debounce.
      await jest.advanceTimersByTimeAsync(6000);
      await secondSubmit;

      expect(record.save).toHaveBeenCalledTimes(1);
      expect(record.att).toHaveBeenCalledWith('_state', 'draft');
      expect(record.att).not.toHaveBeenCalledWith('_state', 'submitted');
    } finally {
      ecosForm.submitForm.cancel();
      form.destroy();
    }
  });

  it('does not throttle a subsequent submit after a client-side validation failure', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      // First attempt fails client validation.
      const failedSubmit = form.submit(false, { state: 'submitted' }).catch(err => err);
      await jest.advanceTimersByTimeAsync(50);
      await failedSubmit;
      expect(submittedStates).toEqual([]);

      // Fix both fields shortly after (well within SUBMIT_FORM_TIMEOUT = 3000ms) and submit again.
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      let validSubmitSettled = false;
      const validSubmit = form.submit(false, { state: 'submitted' }).then(() => {
        validSubmitSettled = true;
      });
      // Must execute immediately, not wait ~2000-3000ms because of the rejected validation.
      await jest.advanceTimersByTimeAsync(50);

      expect(validSubmitSettled).toBe(true);
      expect(submittedStates).toEqual(['submitted']);
      await validSubmit;
    } finally {
      form.destroy();
    }
  });

  it('cancels a pending delayed submit timer when a new submit is triggered', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      // Legitimate submit #1 at t = 0.
      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;
      expect(submittedStates).toEqual(['submitted']);

      // Throttled submit #2 at t = 1800ms (would be delayed ~2000ms).
      await jest.advanceTimersByTimeAsync(1750);
      const supersededSubmit = form.submit(false, { state: 'submitted' }).catch(() => 'cancelled');

      // New submit #3 at t = 2400ms with state: 'draft' must cancel #2's pending timer.
      await jest.advanceTimersByTimeAsync(600);
      const draftSubmit = form.submit(false, { state: 'draft' });

      await jest.advanceTimersByTimeAsync(5000);
      await Promise.all([supersededSubmit, draftSubmit]);

      expect(submittedStates).toEqual(['submitted', 'draft']);
    } finally {
      form.destroy();
    }
  });

  it('cancels a pending delayed submit timer when form data changes', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      // Legitimate submit #1 at t = 0.
      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;
      expect(submittedStates).toEqual(['submitted']);

      // Throttled submit #2 at t = 1200ms (pending timer scheduled).
      await jest.advanceTimersByTimeAsync(1150);
      const staleSubmit = form.submit(false, { state: 'submitted' }).catch(() => 'cancelled');

      // User edits a field before the timer fires and does not press submit again.
      await jest.advanceTimersByTimeAsync(400);
      await setFieldAndFlush(form, 'endDate', '2026-06-20');

      await jest.advanceTimersByTimeAsync(5000);
      await staleSubmit;

      // The cancelled delayed submit must not auto-fire after the user edited the form.
      expect(submittedStates).toEqual(['submitted']);
    } finally {
      form.destroy();
    }
  });

  it('cancels a pending delayed submit timer even when an edit starts shortly before the timer fires (before onChange flushes)', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;
      expect(submittedStates).toEqual(['submitted']);

      // Schedule throttled submit #2 at t = 1200ms (2000ms timeout -> fires at t = 3200ms).
      await jest.advanceTimersByTimeAsync(1150);
      const staleRejection = form.submit(false, { state: 'submitted' }).catch(err => err);

      // Start editing at t = 2900ms — only 300ms before the timer fires, so the 500ms
      // debounced onChange has not fired yet when the throttle timer wakes up at t = 3200ms.
      await jest.advanceTimersByTimeAsync(1700);
      form.getComponent('endDate').setValue('2026-06-25');

      await jest.advanceTimersByTimeAsync(5000);
      await expect(staleRejection).resolves.toBe(false);
      expect(submittedStates).toEqual(['submitted']);
    } finally {
      form.destroy();
    }
  });

  it('does not cancel a submit that is waiting for an in-flight pre-submit change to settle', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');

      // User fills endDate and immediately clicks Submit before the 500ms change debounce flushes.
      form.getComponent('endDate').setValue('2026-06-10');
      expect(form.changing).toBe(true);

      const submitPromise = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(1500);
      await submitPromise;

      expect(submittedStates).toEqual(['submitted']);
    } finally {
      form.destroy();
    }
  });

  it('does not cancel a throttled ecosButtonSubmit when the pre-submit change finishes', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;

      // At t = 1200ms, user edits a field and immediately triggers ecosButtonSubmit (forceChanging = true).
      await jest.advanceTimersByTimeAsync(1150);
      form.getComponent('endDate').setValue('2026-06-20');
      expect(form.changing).toBe(true);

      const forcedSubmit = form.ecosButtonSubmit();
      await jest.advanceTimersByTimeAsync(4000);
      await forcedSubmit;

      expect(submittedStates).toEqual(['submitted', 'submitted']);
    } finally {
      form.destroy();
    }
  });

  it('cancels a pending delayed submit timer on form.destroy() and rejects silently with false', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;

      await jest.advanceTimersByTimeAsync(1150);
      const pendingSubmit = form.submit(false, { state: 'submitted' }).catch(err => err);

      await jest.advanceTimersByTimeAsync(300);
      form.destroy();

      await expect(pendingSubmit).resolves.toBe(false);
      await jest.advanceTimersByTimeAsync(5000);
      expect(submittedStates).toEqual(['submitted']);
    } finally {
      form.destroy();
    }
  });

  it('still throttles a duplicate submit immediately following a valid submission (ECOSUI-2320)', async () => {
    const form = await createTwoFieldForm();
    const submittedStates = [];
    form.on('submit', submission => submittedStates.push(submission.state));

    jest.useFakeTimers();

    try {
      await setFieldAndFlush(form, 'startDate', '2026-06-01');
      await setFieldAndFlush(form, 'endDate', '2026-06-10');

      const firstSubmit = form.submit(false, { state: 'submitted' });
      await jest.advanceTimersByTimeAsync(50);
      await firstSubmit;
      expect(submittedStates).toEqual(['submitted']);

      await jest.advanceTimersByTimeAsync(500);
      let secondSettled = false;
      const secondSubmit = form.submit(false, { state: 'submitted' }).then(() => {
        secondSettled = true;
      });

      // Still throttled after 100ms
      await jest.advanceTimersByTimeAsync(100);
      expect(secondSettled).toBe(false);

      // Executes once the throttle delay expires
      await jest.advanceTimersByTimeAsync(3500);
      await secondSubmit;
      expect(secondSettled).toBe(true);
      expect(submittedStates).toEqual(['submitted', 'submitted']);
    } finally {
      form.destroy();
    }
  });
});
