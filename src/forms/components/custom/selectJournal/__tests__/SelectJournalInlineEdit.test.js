import Records from '@citeck/records-core';

import { TestForm } from '../../../../test/forms2/TestForm';
import comp1 from '../fixtures/comp1';

const DISPLAY_NAMES = {
  'city@initial': 'Воронеж - 100',
  'city@kaluga': 'КАЛУГА - 921',
  'city@moscow': 'МОСКВА - 777',
  'city@after-redraw': 'ТУЛА - 071',
  'city@inflight-redraw': 'ТВЕРЬ - 069',
  'city@unsaved': 'САМАРА - 063',
  'city@silent': 'РЯЗАНЬ - 062',
  'city@validated': 'ОРЁЛ - 057',
  'city@destroyed': 'ПЕРМЬ - 059'
};

async function waitForCondition(predicate, timeoutMs = 3000, intervalMs = 20) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

describe('SelectJournal inline editing lifecycle (COREDEV-821)', () => {
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  beforeEach(() => {
    jest.spyOn(Records, 'get').mockImplementation(id => {
      const disp = DISPLAY_NAMES[id] || String(id || '');

      return {
        id,
        load: jest.fn(attr => {
          if (typeof attr === 'string') {
            return Promise.resolve(disp);
          }

          return Promise.resolve({
            disp,
            canWrite: true,
            workspace: ''
          });
        })
      };
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  async function createViewModeForm(componentOverrides = {}, formOptions = {}) {
    const onInlineEditSave = jest.fn();
    const softReload = jest.fn().mockResolvedValue({ changed: false, rebuilt: false });
    const definition = {
      components: [
        {
          ...comp1,
          key: 'cityOp',
          label: 'Город ОП',
          journalId: 'cities-journal',
          ...componentOverrides
        }
      ]
    };

    const wrapper = await TestForm.create(
      definition,
      {
        readOnly: true,
        viewAsHtml: true,
        canWrite: true,
        formMode: 'VIEW',
        onInlineEditSave,
        ...formOptions
      },
      { cityOp: 'city@initial' }
    );
    const form = wrapper.getForm();
    form.ecos = { ...(form.ecos || {}), form: { softReload } };

    const component = form.getComponent('cityOp');
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@initial']));

    return { wrapper, form, component, onInlineEditSave, softReload };
  }

  it('saves inline edit across repeated cycles without null removeEventListener errors, updates view label, and runs post-save hooks', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    const submitSpy = jest.spyOn(form, 'submit').mockResolvedValue({});
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@initial']);

    let prevDisplayName = DISPLAY_NAMES['city@initial'];

    for (const nextValue of ['city@kaluga', 'city@moscow']) {
      const nextDisplayName = DISPLAY_NAMES[nextValue];
      const editBtn = component.element.querySelector('.ecos-form__inline-edit-button');
      expect(editBtn).not.toBeNull();

      editBtn.click();
      await flush();

      expect(component._isInlineEditingMode).toBe(true);
      const saveBtn = component.element.querySelector('.inline-editing__save-button');
      expect(saveBtn).not.toBeNull();
      expect(component._inlineEditSaveButton).toBe(saveBtn);

      component.onChangeValue(nextValue);
      saveBtn.click();
      await flush();
      await flush();

      expect(component._isInlineEditingMode).toBe(false);
      expect(component.viewOnly).toBe(true);
      expect(component.getValue()).toBe(nextValue);
      expect(component._inlineEditSaveButton).toBeNull();
      expect(component._removeEventListeners).toBeNull();
      expect(component._valueBeforeEdit).toBeUndefined();
      expect(component.element.querySelector('.inline-editing__buttons')).toBeNull();
      expect(component.element.querySelector('.ecos-form__inline-edit-button')).not.toBeNull();

      await waitForCondition(() => component.element.textContent.includes(nextDisplayName));
      expect(component.element.textContent).toContain(nextDisplayName);
      expect(component.element.textContent).not.toContain(prevDisplayName);
      prevDisplayName = nextDisplayName;
    }

    expect(submitSpy).toHaveBeenCalledTimes(2);
    expect(onInlineEditSave).toHaveBeenCalledTimes(2);
    expect(softReload).toHaveBeenCalledTimes(2);
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);

    form.destroy();
  });

  it('detaches old listeners on redraw while in inline editing mode and still saves cleanly', async () => {
    const { form, component, softReload } = await createViewModeForm();
    const submitSpy = jest.spyOn(form, 'submit').mockResolvedValue({});
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    const firstSaveBtn = component.element.querySelector('.inline-editing__save-button');
    const firstCancelBtn = component.element.querySelector('.inline-editing__cancel-button');
    const firstSaveRemoveSpy = jest.spyOn(firstSaveBtn, 'removeEventListener');
    const firstCancelRemoveSpy = jest.spyOn(firstCancelBtn, 'removeEventListener');

    component.redraw();

    expect(firstSaveRemoveSpy).toHaveBeenCalledWith('click', expect.any(Function));
    expect(firstCancelRemoveSpy).toHaveBeenCalledWith('click', expect.any(Function));

    const secondSaveBtn = component.element.querySelector('.inline-editing__save-button');
    expect(secondSaveBtn).not.toBeNull();
    expect(secondSaveBtn).not.toBe(firstSaveBtn);
    expect(component._inlineEditSaveButton).toBe(secondSaveBtn);

    // Clicking the detached old save button must be a no-op
    firstSaveBtn.click();
    await flush();
    expect(submitSpy).not.toHaveBeenCalled();

    component.onChangeValue('city@after-redraw');
    secondSaveBtn.click();
    await flush();
    await flush();

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(softReload).toHaveBeenCalledTimes(1);
    expect(component.viewOnly).toBe(true);
    expect(component.getValue()).toBe('city@after-redraw');
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@after-redraw']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@after-redraw']);
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);

    form.destroy();
  });

  it('completes an in-flight inline save normally when a live component redraws before submit resolves', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    let resolveSubmit;
    jest.spyOn(form, 'submit').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSubmit = resolve;
        })
    );
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@inflight-redraw');
    component.element.querySelector('.inline-editing__save-button').click();
    expect(component._isInlineSaving).toBe(true);

    // Live redraw while submit is still pending must not mark the component permanently destroyed
    component.redraw();
    expect(component._isDestroyed).toBeFalsy();

    resolveSubmit({});
    await flush();
    await flush();

    expect(component._isInlineSaving).toBe(false);
    expect(component._isInlineEditingMode).toBe(false);
    expect(component.viewOnly).toBe(true);
    expect(component.getValue()).toBe('city@inflight-redraw');
    expect(onInlineEditSave).toHaveBeenCalledTimes(1);
    expect(softReload).toHaveBeenCalledTimes(1);
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@inflight-redraw']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@inflight-redraw']);

    form.destroy();
  });

  it('does not rebuild a destroyed SelectJournal or trigger softReload when submit resolves after form.destroy()', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    let resolveSubmit;
    jest.spyOn(form, 'submit').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSubmit = resolve;
        })
    );
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@destroyed');
    component.element.querySelector('.inline-editing__save-button').click();
    expect(component._isInlineSaving).toBe(true);

    const buildSpy = jest.spyOn(component, 'build');
    const switchSpy = jest.spyOn(component, 'switchToViewOnlyMode');

    form.destroy();
    expect(form.components).toHaveLength(0);
    expect(component._isDestroyed).toBe(true);
    expect(component._inlineEditSaveButton).toBeNull();
    expect(component._removeEventListeners).toBeNull();

    resolveSubmit({});
    await flush();
    await flush();

    expect(buildSpy).not.toHaveBeenCalled();
    expect(switchSpy).not.toHaveBeenCalled();
    expect(onInlineEditSave).not.toHaveBeenCalled();
    expect(softReload).not.toHaveBeenCalled();
    expect(showErrorsSpy).not.toHaveBeenCalled();
    expect(component._isInlineSaving).toBe(false);
    expect(component.element.querySelector('.inline-editing__saving-indicator')).toBeNull();
  });

  it('cancels pending triggerRedraw on removeComponent during in-flight submit so destroyed field is never rebuilt or reloaded', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    let resolveSubmit;
    jest.spyOn(form, 'submit').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSubmit = resolve;
        })
    );
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@destroyed');
    component.element.querySelector('.inline-editing__save-button').click();
    expect(component._isInlineSaving).toBe(true);

    const buildSpy = jest.spyOn(component, 'build');
    const switchSpy = jest.spyOn(component, 'switchToViewOnlyMode');

    // Queue Formio's 100ms debounced triggerRedraw, then remove the component before the timer fires
    component.refresh('new-dependent-value');
    form.removeComponent(component);
    expect(form.components).toHaveLength(0);
    expect(component._isDestroyed).toBe(true);

    // Wait past the 100ms debounce window to ensure the cancelled triggerRedraw does not revive the instance
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(component._isDestroyed).toBe(true);
    expect(buildSpy).not.toHaveBeenCalled();

    resolveSubmit({});
    await flush();
    await flush();

    expect(buildSpy).not.toHaveBeenCalled();
    expect(switchSpy).not.toHaveBeenCalled();
    expect(onInlineEditSave).not.toHaveBeenCalled();
    expect(softReload).not.toHaveBeenCalled();
    expect(showErrorsSpy).not.toHaveBeenCalled();
    expect(component._isInlineSaving).toBe(false);
    expect(component.element.querySelector('.inline-editing__saving-indicator')).toBeNull();

    form.destroy();
  });

  it('still completes in-flight submit normally when a live component fires debounced refresh() before submit resolves', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    let resolveSubmit;
    jest.spyOn(form, 'submit').mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSubmit = resolve;
        })
    );
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@inflight-redraw');
    component.element.querySelector('.inline-editing__save-button').click();
    expect(component._isInlineSaving).toBe(true);

    // Live debounced refresh() fires while submit is pending
    component.refresh('new-dependent-value');
    await new Promise(resolve => setTimeout(resolve, 160));
    expect(component._isDestroyed).toBeFalsy();

    resolveSubmit({});
    await flush();
    await flush();

    expect(component._isInlineSaving).toBe(false);
    expect(component._isInlineEditingMode).toBe(false);
    expect(component.viewOnly).toBe(true);
    expect(component.getValue()).toBe('city@inflight-redraw');
    expect(onInlineEditSave).toHaveBeenCalledTimes(1);
    expect(softReload).toHaveBeenCalledTimes(1);
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@inflight-redraw']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@inflight-redraw']);

    form.destroy();
  });

  it('ignores submit rejection after form.destroy() for both checkmark save and silentSaveForm', async () => {
    // Path 1: checkmark save rejected after form.destroy()
    {
      const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
      let rejectSubmit;
      jest.spyOn(form, 'submit').mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectSubmit = reject;
          })
      );
      const showErrorsSpy = jest.spyOn(form, 'showErrors');

      component.element.querySelector('.ecos-form__inline-edit-button').click();
      await flush();

      component.element.querySelector('.inline-editing__save-button').click();
      const buildSpy = jest.spyOn(component, 'build');

      form.destroy();
      rejectSubmit(new Error('network error after unmount'));
      await flush();
      await flush();

      expect(buildSpy).not.toHaveBeenCalled();
      expect(showErrorsSpy).not.toHaveBeenCalled();
      expect(onInlineEditSave).not.toHaveBeenCalled();
      expect(softReload).not.toHaveBeenCalled();
      expect(component._isInlineSaving).toBe(false);
    }

    // Path 2: silentSaveForm resolved or rejected after form.destroy()
    for (const shouldReject of [false, true]) {
      const { form, component } = await createViewModeForm();
      let settleSubmit;
      jest.spyOn(form, 'submit').mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            settleSubmit = shouldReject ? () => reject(new Error('silent error after unmount')) : () => resolve({});
          })
      );
      const showErrorsSpy = jest.spyOn(form, 'showErrors');

      component.element.querySelector('.ecos-form__inline-edit-button').click();
      await flush();

      const buildSpy = jest.spyOn(component, 'build');
      const rollbackSpy = jest.spyOn(component, 'inlineEditRollback');
      const savePromise = component.silentSaveForm();

      form.destroy();
      settleSubmit();
      await savePromise;

      expect(buildSpy).not.toHaveBeenCalled();
      expect(rollbackSpy).not.toHaveBeenCalled();
      expect(showErrorsSpy).not.toHaveBeenCalled();
    }
  });

  it('cancels inline edit cleanly and restores the previous value without throwing', async () => {
    const { form, component } = await createViewModeForm();

    const editBtn = component.element.querySelector('.ecos-form__inline-edit-button');
    expect(editBtn).not.toBeNull();
    editBtn.click();
    await flush();

    component.onChangeValue('city@unsaved');
    const cancelBtn = component.element.querySelector('.inline-editing__cancel-button');
    expect(cancelBtn).not.toBeNull();

    expect(() => cancelBtn.click()).not.toThrow();
    await flush();

    expect(component._isInlineEditingMode).toBe(false);
    expect(component.viewOnly).toBe(true);
    expect(component.getValue()).toBe('city@initial');
    expect(component._inlineEditSaveButton).toBeNull();
    expect(component._removeEventListeners).toBeNull();
    expect(component._valueBeforeEdit).toBeUndefined();
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@initial']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@initial']);

    form.destroy();
  });

  it('completes silentSaveForm cleanly without error banner or rollback', async () => {
    const { form, component } = await createViewModeForm();
    const submitSpy = jest.spyOn(form, 'submit').mockResolvedValue({});
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@silent');
    await component.silentSaveForm();

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(component._isInlineEditingMode).toBe(false);
    expect(component.viewOnly).toBe(true);
    expect(component.getValue()).toBe('city@silent');
    expect(component._inlineEditSaveButton).toBeNull();
    expect(component._removeEventListeners).toBeNull();
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@silent']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@silent']);

    form.destroy();
  });

  it('still surfaces real form.submit errors and stays in inline editing mode', async () => {
    const { form, component, onInlineEditSave, softReload } = await createViewModeForm();
    const submitError = new Error('server validation failed');
    jest.spyOn(form, 'submit').mockRejectedValue(submitError);
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    const saveBtn = component.element.querySelector('.inline-editing__save-button');
    saveBtn.click();
    await flush();
    await flush();

    expect(showErrorsSpy).toHaveBeenCalledWith(submitError, true);
    expect(component._isInlineEditingMode).toBe(true);
    expect(component._inlineEditSaveButton).toBe(saveBtn);
    expect(onInlineEditSave).not.toHaveBeenCalled();
    expect(softReload).not.toHaveBeenCalled();

    form.destroy();
  });

  it('saves inline edit cleanly when showValidationInViewMode is enabled', async () => {
    const { form, component, softReload } = await createViewModeForm({ validate: { required: true } }, { showValidationInViewMode: true });
    const submitSpy = jest.spyOn(form, 'submit').mockResolvedValue({});
    const showErrorsSpy = jest.spyOn(form, 'showErrors');

    component.element.querySelector('.ecos-form__inline-edit-button').click();
    await flush();

    component.onChangeValue('city@validated');
    component.element.querySelector('.inline-editing__save-button').click();
    await flush();
    await flush();

    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(softReload).toHaveBeenCalledTimes(1);
    expect(component.viewOnly).toBe(true);
    expect(component._inlineEditSaveButton).toBeNull();
    expect(component._removeEventListeners).toBeNull();
    expect(showErrorsSpy.mock.calls.filter(([err]) => Boolean(err))).toEqual([]);
    await waitForCondition(() => component.element.textContent.includes(DISPLAY_NAMES['city@validated']));
    expect(component.element.textContent).toContain(DISPLAY_NAMES['city@validated']);

    form.destroy();
  });
});
