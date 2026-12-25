import get from 'lodash/get';
import unset from 'lodash/unset';

import { TestForm } from '../../../../test/forms2/TestForm';

/**
 * Inline editing of a field in view mode over a real Webform: what the cancel brings back and what
 * goes to the server (COREDEV-873).
 */
describe('Inline edit: rollback and submitted data', () => {
  const flush = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

  const textfield = (key, extra = {}) => ({ type: 'textfield', key, label: key, input: true, ...extra });

  let form;

  afterEach(() => {
    form && form.destroy();
    form = null;
  });

  async function createForm(components, data) {
    const wrapper = await TestForm.create(
      { components },
      { readOnly: true, viewAsHtml: true, viewAsHtmlConfig: {}, canWrite: true, formMode: 'VIEW' },
      data
    );

    form = wrapper.getForm();

    return form;
  }

  const component = key => form.getComponent(key);
  const pencil = key => component(key).element.querySelector('.ecos-form__inline-edit-button');
  const save = key => component(key).element.querySelector('.inline-editing__save-button').click();
  const cancel = key => component(key).element.querySelector('.inline-editing__cancel-button').click();

  async function edit(key, value) {
    pencil(key).click();
    await flush();
    expect(component(key)._isInlineEditingMode).toBe(true);

    if (value !== undefined) {
      component(key).setValue(value, { changeByUser: true });
    }
  }

  it('does not roll back the fields saved since the first edit', async () => {
    await createForm([textfield('a'), textfield('b')], { a: 'a1', b: 'b1' });
    jest.spyOn(form, 'submit').mockResolvedValue({});

    await edit('a', 'a2');
    save('a');
    await flush();
    await edit('b', 'b2');
    save('b');
    await flush();

    await edit('a', 'a3');
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a2', b: 'b2' });
    expect(component('b').element.textContent).toContain('b2');
    expect(component('a')._isInlineEditingMode).toBe(false);
  });

  it('rolls back the recalculated fields, including the ones that had no value', async () => {
    await createForm(
      [
        textfield('a'),
        textfield('sum', { calculateValue: "value = data.a + '!'" }),
        textfield('late', { calculateValue: "value = data.a === 'a2' ? 'appeared' : (data.late || '')" })
      ],
      { a: 'a1', sum: 'a1!' }
    );
    delete form.data.late;

    await edit('a', 'a2');
    form.checkData(form.data, {});
    expect(form.data).toMatchObject({ sum: 'a2!', late: 'appeared' });

    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', sum: 'a1!' });
    expect(form.data.late || '').toBe('');
  });

  it('rolls back a field inside a container without touching the rest of the form', async () => {
    await createForm([textfield('a'), { type: 'container', key: 'box', input: true, tree: true, components: [textfield('inner')] }], {
      a: 'a1',
      box: { inner: 'i1' }
    });

    await edit('inner', 'i2');
    expect(form.data.box.inner).toBe('i2');
    cancel('inner');

    expect(form.data.box).toEqual({ inner: 'i1' });
    expect(form.data.a).toBe('a1');
    expect(form.data).not.toHaveProperty('inner');
  });

  it('keeps a background update of another field on cancel', async () => {
    await createForm([textfield('a'), textfield('b'), textfield('c')], { a: 'a1', b: 'b1', c: 'c1' });

    await edit('a', 'a2');
    form.setValue({ data: { ...form.data, b: 'server', c: 'recalculated' } });
    component('a').updateCachedData({ b: 'server' });
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', b: 'server', c: 'c1' });
  });

  describe('leaving a changed field by the pencil of another one', () => {
    const leave = async () => {
      let settle;

      await createForm([textfield('a'), textfield('b')], { a: 'a1', b: 'b1' });
      jest.spyOn(form, 'submit').mockImplementation(() => new Promise((resolve, reject) => (settle = { resolve, reject })));
      await edit('a', 'a2');
      pencil('b').click();
      await flush();
      expect(form.submit).toHaveBeenCalledTimes(1);

      return settle;
    };

    it('keeps it open with the typed value when the save fails, and lets it be saved again', async () => {
      const { reject } = await leave();

      reject(new Error('500'));
      await flush();

      expect(component('a')._isInlineEditingMode).toBe(true);
      expect(component('a').getValue()).toBe('a2');
      expect(component('b')._isInlineEditingMode).toBeFalsy();

      form.submit.mockResolvedValue({});
      save('a');
      await flush();

      expect(form.submit).toHaveBeenCalledTimes(2);
      expect(component('a')._isInlineEditingMode).toBe(false);
      expect(form.data.a).toBe('a2');
    });

    it('goes on when the value is the same: the failure is not about this field', async () => {
      let fail;

      await createForm([textfield('a'), textfield('b')], { a: 'a1', b: 'b1' });
      jest.spyOn(form, 'submit').mockImplementation(() => new Promise((_, reject) => (fail = reject)));
      await edit('a');
      pencil('b').click();
      await flush();
      fail(new Error('"b" is required'));
      await flush();

      expect(component('a')._isInlineEditingMode).toBe(false);
      expect(component('b')._isInlineEditingMode).toBe(true);
    });

    it('saves it and opens the other one', async () => {
      const { resolve } = await leave();

      resolve({});
      await flush();

      expect(form.data.a).toBe('a2');
      expect(component('a')._isInlineEditingMode).toBe(false);
      expect(component('b')._isInlineEditingMode).toBe(true);
    });

    it('can still be cancelled, and the other one opened, when the save never settles', async () => {
      await leave();

      cancel('a');
      expect(component('a')._isInlineEditingMode).toBe(false);
      expect(form.data.a).toBe('a1');

      await edit('b');
    });

    it('rolls back an editor without the buttons when the save fails: there is no other way out of it', async () => {
      const { reject } = await leave();

      component('a')._inlineEditSaveButton = null;
      reject(new Error('500'));
      await flush();

      expect(component('a')._isInlineEditingMode).toBe(false);
      expect(form.data.a).toBe('a1');
      expect(component('b')._isInlineEditingMode).toBe(true);
    });
  });

  it('the cancel of another field does not touch the one whose save is on its way', async () => {
    let settle;

    await createForm([textfield('a'), textfield('b')], { a: 'a1', b: '' });
    jest.spyOn(form, 'submit').mockImplementation(() => new Promise(resolve => (settle = resolve)));
    await edit('a', 'a2');
    save('a');
    await edit('b');
    component('b').cancelInlineEdit();

    expect(form.data.a).toBe('a2');

    settle({});
    await flush();

    expect(form.data.a).toBe('a2');
    expect(component('a')._isInlineEditingMode).toBe(false);
  });

  it('the cancel of another field keeps the value whose save has failed', async () => {
    let fail;

    await createForm([textfield('a'), textfield('b')], { a: 'a1', b: '' });
    jest.spyOn(form, 'submit').mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await edit('a', 'a2');
    save('a');
    await edit('b');
    fail(new Error('500'));
    await flush();
    component('b').cancelInlineEdit();

    expect(component('b')._isInlineEditingMode).toBe(false);
    expect(component('a')._isInlineEditingMode).toBe(true);
    expect(form.data.a).toBe('a2');

    cancel('a');

    expect(form.data.a).toBe('a1');
  });

  it('resets a field with a dotted key that had no value', async () => {
    await createForm([textfield('a'), textfield('meta.late')], { a: 'a1' });
    delete form.data.meta;

    await edit('a', 'a2');
    component('meta.late').setValue('computed');
    expect(form.data.meta.late).toBe('computed');
    cancel('a');

    expect(form.data.a).toBe('a1');
    expect(get(form.data, 'meta.late') || null).toBe(null);
  });

  describe('two changed fields open at once', () => {
    // The second field is opened while the first one is being saved, and that save fails
    const openTwo = async (components, data, first = 'a', second = 'b') => {
      let fail;

      await createForm(components, data);
      jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      await edit(first, 'first draft');
      save(first);
      await edit(second);
      fail(new Error('500'));
      await flush();
      component(second).setValue('second draft', { changeByUser: true });

      expect(component(first)._isInlineEditingMode).toBe(true);
    };

    const openTwoFields = () => openTwo([textfield('a'), textfield('b'), textfield('c')], { a: 'a1', b: 'b1', c: 'c1' });
    const openKeys = () => ['a', 'b', 'c'].filter(key => component(key) && component(key)._isInlineEditingMode);

    it('the cancel of the first one keeps the draft of the second one, and both can be cancelled', async () => {
      await openTwoFields();

      cancel('a');
      expect(form.data).toMatchObject({ a: 'a1', b: 'second draft' });
      expect(component('b').getValue()).toBe('second draft');
      expect(openKeys()).toEqual(['b']);

      cancel('b');
      expect(form.data).toMatchObject({ a: 'a1', b: 'b1', c: 'c1' });
      expect(openKeys()).toEqual([]);
    });

    it('the cancel of the second one keeps the draft of the first one, and both can be cancelled', async () => {
      await openTwoFields();

      cancel('b');
      expect(form.data).toMatchObject({ a: 'first draft', b: 'b1' });
      expect(openKeys()).toEqual(['a']);

      cancel('a');
      expect(form.data).toMatchObject({ a: 'a1', b: 'b1', c: 'c1' });
    });

    it('the draft of a cancelled Lexical editor does not come back with the cancel of the other field', async () => {
      await openTwoFields();
      component('a').isLexicalEditor = true;

      cancel('a');
      expect(form.data).toMatchObject({ a: 'a1', b: 'second draft' });

      cancel('b');
      expect(form.data).toMatchObject({ a: 'a1', b: 'b1' });
    });

    it('a field filled in from the cancelled one is rolled back to its own value', async () => {
      let fail;

      await createForm([textfield('a'), textfield('b')], { a: 'a1', b: 'b1' });
      jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      await edit('a', 'a2');
      component('b').setValue('filled in from a2');
      save('a');
      await edit('b', 'second draft');
      fail(new Error('500'));
      await flush();

      cancel('a');
      expect(form.data).toMatchObject({ a: 'a1', b: 'second draft' });

      cancel('b');
      expect(form.data).toMatchObject({ a: 'a1', b: 'b1' });
      expect(component('b').getValue()).toBe('b1');
    });

    it.each([
      ['filled in from the first one', textfield('b'), { a: 'a1', b: 'b1' }, 'filled in from a2'],
      ['an empty number', { type: 'number', key: 'b', label: 'b', input: true }, { a: 'a1' }, undefined]
    ])('the cancel in the reverse order brings everything back when the second one is %s', async (_, second, data, filled) => {
      let fail;

      await createForm([textfield('a'), second], data);
      !('b' in data) && delete form.data.b;
      jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
      await edit('a', 'a2');
      filled && component('b').setValue(filled);
      save('a');
      await edit('b', filled ? 'second draft' : 7);
      fail(new Error('500'));
      await flush();

      cancel('b');
      expect(form.data.a).toBe('a2');
      expect(openKeys()).toEqual(['a']);

      cancel('a');
      expect(form.data.a).toBe('a1');
      expect(form.data.b || '').toBe(data.b || '');
      expect(component('a').getValue()).toBe('a1');
    });

    it('the cancel of the first one does not roll back the second one saved by its button, nor what depends on it', async () => {
      await openTwoFields();
      component('c').setValue('filled in from b');
      form.submit.mockResolvedValue({});
      save('b');
      await flush();
      expect(openKeys()).toEqual(['a']);

      cancel('a');
      expect(form.data).toMatchObject({ a: 'a1', b: 'second draft', c: 'filled in from b' });
    });

    it('the last change of the other field, not reported by its widget yet, is kept', async () => {
      await openTwoFields();

      const { updateValue } = component('b');

      // What a calendar does: the input has the value, and the form learns about it later
      component('b').updateValue = function (...args) {
        form.data.b = 'late change';

        return updateValue.apply(this, args);
      };
      component('b').getValue = () => form.data.b;
      cancel('a');

      expect(form.data).toMatchObject({ a: 'a1', b: 'late change' });
    });

    it('a field inside a container is cancelled apart from the other one', async () => {
      await openTwo(
        [{ type: 'container', key: 'box', input: true, tree: true, components: [textfield('inner')] }, textfield('b')],
        { box: { inner: 'i1' }, b: 'b1' },
        'inner',
        'b'
      );

      cancel('inner');
      expect(form.data).toMatchObject({ box: { inner: 'i1' }, b: 'second draft' });

      cancel('b');
      expect(form.data).toMatchObject({ box: { inner: 'i1' }, b: 'b1' });
    });

    it('the pencil of a third one saves both by one request and opens it', async () => {
      await openTwoFields();
      form.submit.mockReset().mockResolvedValue({});

      await edit('c');

      expect(form.submit).toHaveBeenCalledTimes(1);
      expect(openKeys()).toEqual(['c']);

      cancel('c');
      expect(form.data).toMatchObject({ a: 'first draft', b: 'second draft', c: 'c1' });
    });

    it('sends both values to the server once', async () => {
      const sent = [];

      await openTwoFields();
      form.submit.mockRestore();
      form.on('submit', ({ data }) => sent.push({ ...data }));
      pencil('c').click();

      // `Webform.submit` first waits for the pending changes of the form
      for (let i = 0; i < 40 && !component('c')._isInlineEditingMode; i++) {
        await flush(100);
      }

      expect(sent).toEqual([expect.objectContaining({ a: 'first draft', b: 'second draft', c: 'c1' })]);
      expect(openKeys()).toEqual(['c']);
    });

    it('both stay open with their drafts when the request of the third one fails', async () => {
      await openTwoFields();
      form.submit.mockReset().mockRejectedValue(new Error('500'));

      pencil('c').click();
      await flush();

      expect(form.submit).toHaveBeenCalledTimes(1);
      expect(openKeys()).toEqual(['a', 'b']);
      expect(form.data).toMatchObject({ a: 'first draft', b: 'second draft' });
    });

    it('nothing is sent while one of them is invalid', async () => {
      await openTwoFields();
      jest.spyOn(component('a'), 'checkValidity').mockReturnValue(false);
      form.submit.mockReset().mockResolvedValue({});

      pencil('c').click();
      await flush();

      expect(form.submit).not.toHaveBeenCalled();
      expect(openKeys()).toEqual(['a', 'b']);
    });

    it('both can be cancelled while the request never settles', async () => {
      await openTwoFields();
      form.submit.mockReset().mockReturnValue(new Promise(() => {}));

      pencil('c').click();
      await flush();
      cancel('a');
      cancel('b');

      expect(form.data).toMatchObject({ a: 'a1', b: 'b1', c: 'c1' });
      expect(openKeys()).toEqual([]);
    });
  });

  it('a field whose own save is on its way does not roll back the ones saved meanwhile', async () => {
    let fail;

    await createForm([textfield('a'), textfield('b'), textfield('c')], { a: 'a1', b: 'b1', c: 'c1' });
    jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await edit('a', 'a2');
    save('a');
    await edit('b', 'b2');
    form.submit.mockResolvedValue({});
    await edit('c');
    fail(false);
    await flush();
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', b: 'b2', c: 'c1' });
  });

  it('what depends on a field saved on the way to another one is not rolled back either', async () => {
    let fail;

    await createForm([textfield('a'), textfield('b'), textfield('c'), textfield('sum')], { a: 'a1', b: 'b1', c: 'c1', sum: 's1' });
    jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await edit('a', 'a2');
    save('a');
    await edit('b', 'b2');
    component('sum').setValue('s2');
    form.submit.mockResolvedValue({});
    await edit('c');
    fail(new Error('500'));
    await flush();
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', b: 'b2', c: 'c1', sum: 's2' });
  });

  it('an update from the server that comes during the save is not rolled back by the field that stays open', async () => {
    let done;

    await createForm([textfield('a'), textfield('b'), textfield('c')], { a: 'a1', b: 'b1', c: 'c1' });
    jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise(resolve => (done = resolve)));
    await edit('a', 'a2');
    save('a');
    await edit('b', 'b2');
    // What `softReload` does with a field changed on the server
    form.setValue({ data: { ...form.data, c: 'c3' } });
    ['a', 'b'].forEach(key => component(key).updateCachedData({ c: 'c3' }));
    done({});
    await flush();
    cancel('b');

    expect(form.data).toMatchObject({ a: 'a2', b: 'b1', c: 'c3' });
  });

  it('a draft given up before the save does not come back with the cancel of the field opened meanwhile', async () => {
    let fail;

    await createForm([textfield('a'), textfield('b')], { a: 'a1', b: 'b1' });
    jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await edit('a', 'a2');
    save('a');
    await edit('b', 'b2');
    fail(new Error('500'));
    await flush();
    component('a').setValue('a1', { changeByUser: true });
    form.submit.mockResolvedValue({});
    save('a');
    await flush();
    cancel('b');

    expect(form.data).toMatchObject({ a: 'a1', b: 'b1' });
  });

  it('an object that is the value of one field is taken whole, from the save or from the server', async () => {
    let done;
    const open = async () => {
      await createForm([textfield('a'), textfield('b'), textfield('json')], { a: 'a1', b: 'b1' });
      form.data.json = { x: 1, y: 1 };
      jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise(resolve => (done = resolve)));
      await edit('a', 'a2');
      form.data.json = { x: 2 };
      save('a');
      await edit('b', 'b2');
      component('b')._cachedData.json = { x: 1, y: 1 };
    };

    await open();
    done({});
    await flush();
    expect(component('b')._cachedData.json).toEqual({ x: 2 });

    form.destroy();
    await open();
    ['a', 'b'].forEach(key => component(key).updateCachedData({ json: { x: 1, y: 3 } }));
    done({});
    await flush();
    expect(component('b')._cachedData.json).toEqual({ x: 1, y: 3 });
  });

  it('saving a field of a container does not keep its neighbour filled in from a cancelled one', async () => {
    let fail;

    await createForm(
      [
        textfield('a'),
        { type: 'container', key: 'box', input: true, tree: true, components: [textfield('inner'), textfield('near')] },
        textfield('c')
      ],
      { a: 'a1', box: { inner: 'i1', near: 'n1' }, c: 'c1' }
    );
    jest.spyOn(form, 'submit').mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await edit('a', 'a2');
    component('near').setValue('from a2');
    save('a');
    await edit('inner', 'i2');
    form.submit.mockResolvedValue({});
    await edit('c');
    fail(new Error('500'));
    await flush();
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', box: { inner: 'i2', near: 'n1' }, c: 'c1' });
  });

  it.each([
    ['a plain key', 'n', {}],
    ['a dotted key', 'box.n', {}],
    ['a big number', 'n', { isBigNumber: true }]
  ])('closes the field when an empty number has been filled in from it: %s', async (_, key, extra) => {
    await createForm([textfield('a'), { type: 'number', key, label: key, input: true, ...extra }], { a: 'a1' });
    unset(form.data, key.split('.')[0]);

    await edit('a', 'a2');
    component(key).setValue(extra.isBigNumber ? '5' : 5);
    expect(String(get(form.data, key))).toBe('5');
    cancel('a');

    expect(component('a')._isInlineEditingMode).toBe(false);
    expect(form.data.a).toBe('a1');
    expect(get(form.data, key) || '').toBe('');
    expect(component(key).element.textContent).not.toMatch(/NaN|null|5/);
  });

  it('what was typed after the request has been sent does not count as saved', async () => {
    let failA;
    let saveB;

    await createForm([textfield('a'), textfield('b'), textfield('c')], { a: 'a1', b: 'b1', c: 'c1' });
    jest
      .spyOn(form, 'submit')
      .mockImplementationOnce(() => new Promise((_, reject) => (failA = reject)))
      .mockImplementationOnce(() => new Promise(resolve => (saveB = resolve)));
    await edit('a', 'a2');
    save('a');
    await edit('b', 'b2');
    pencil('c').click();
    await flush();
    component('b').setValue('b3', { changeByUser: true });
    saveB({});
    await flush();
    failA(false);
    await flush();
    cancel('a');

    expect(form.data).toMatchObject({ a: 'a1', b: 'b2' });
  });

  it('shows a field recalculated during the edit with its new value after the save', async () => {
    await createForm([textfield('a'), textfield('sum', { calculateValue: "value = data.a + '!'" })], { a: 'a1', sum: 'a1!' });
    jest.spyOn(form, 'submit').mockResolvedValue({});

    await edit('a', 'a2');
    form.checkData(form.data, {});
    save('a');
    await flush();

    expect(component('sum').element.textContent).toContain('a2!');
    expect(component('sum').element.querySelector('input')).toBeNull();
  });
});
