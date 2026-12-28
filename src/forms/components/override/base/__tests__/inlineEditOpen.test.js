import Records from '@citeck/records-core';

import { TestForm } from '../../../../test/forms2/TestForm';

/**
 * The pencil of an empty field opens its selection window, list or calendar, and a dismissal of that
 * window leaves the edit mode (COREDEV-873).
 */
describe('Inline edit: opening an empty field', () => {
  const flush = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

  const journal = (extra = {}) => ({ type: 'selectJournal', key: 'ref', label: 'ref', input: true, journalId: 'j', ...extra });
  const orgstruct = (extra = {}) => ({ type: 'selectOrgstruct', key: 'person', label: 'person', input: true, ...extra });

  let form;
  let submitted;

  beforeEach(() => {
    submitted = [];
    jest.spyOn(Records, 'get').mockImplementation(id => ({
      id,
      load: jest.fn(async atts =>
        Array.isArray(id) ? id.map(() => true) : typeof atts === 'string' ? `disp-${id}` : { cost: `cost-${id}` }
      ),
      loadEditorKey: async () => null,
      getBaseRecord() {
        return this;
      },
      watch: () => ({ getWatchedAttributes: () => ({}), unwatch: jest.fn() })
    }));
  });

  afterEach(async () => {
    form && form.destroy();
    form = null;
    // The React roots are unmounted by a timer: until then the mocks are still in use
    await flush();
    jest.restoreAllMocks();
  });

  async function createForm(components, data, options = {}) {
    const wrapper = await TestForm.create(
      { components },
      { readOnly: true, viewAsHtml: true, viewAsHtmlConfig: {}, canWrite: true, formMode: 'VIEW', ...options },
      data
    );

    form = wrapper.getForm();
    form.on('submit', submission => submitted.push(submission));

    return form;
  }

  const component = key => form.getComponent(key);
  const pencil = key => component(key).element.querySelector('.ecos-form__inline-edit-button');

  async function edit(key) {
    pencil(key).click();
    await flush(30);
    expect(component(key)._isInlineEditingMode).toBe(true);
  }

  const isClosed = key => !component(key)._isInlineEditingMode;

  describe('opening an empty field', () => {
    it.each([
      ['an empty journal field', {}, '', true],
      ['a filled one', {}, 'a', false],
      ['an empty list of records', { multiple: true }, [], true],
      ['a field whose journal is not known', { journalId: '' }, '', false],
      ['a field with its own creation menu', { enableCreateButton: true, hideCreateButton: true }, '', false],
      ['a field whose journal is a template', { customJournalId: "value = '$' + '{x}'" }, '', false]
    ])('%s', async (_, extra, value, isOpen) => {
      await createForm([journal(extra)], { ref: value });
      const getInitialReactProps = jest.spyOn(component('ref'), 'getInitialReactProps');

      await edit('ref');
      const [props] = await Promise.all(getInitialReactProps.mock.results.map(({ value: result }) => result).filter(Boolean));

      expect(!!(props && props.isSelectModalOpen)).toBe(isOpen);

      getInitialReactProps.mockClear();
      component('ref').redraw();
      const [redrawnProps] = await Promise.all(getInitialReactProps.mock.results.map(({ value: result }) => result));

      expect(!!redrawnProps.isSelectModalOpen).toBe(false);
    });

    it('the journal window is not opened once the card has been closed', async () => {
      await createForm([journal()], { ref: '' });
      const target = component('ref');

      pencil('ref').click();
      await Promise.resolve();
      target._isInlineEditingMode = true;
      target._shouldOpenOnEdit = true;
      form.destroy();

      expect(target.takeOpenOnEdit()).toBe(false);
    });

    it('a late answer with the journal settings does not detach the opened window from the edit', async () => {
      await createForm([journal()], { ref: '' });
      await edit('ref');
      await flush(30);

      expect((await component('ref').getInitialReactProps()).isSelectModalOpen).toBe(true);
      component('ref').onCancelSelection();

      expect(isClosed('ref')).toBe(true);
    });

    it('an answer that comes after the card has been closed does not open the window again', async () => {
      await createForm([journal()], { ref: '' });
      await flush(30);

      const target = component('ref');
      const fetchAsyncProperties = target.fetchAsyncProperties.bind(target);
      let answer;

      // The render in view mode waits for its properties longer than the one started by the pencil
      jest
        .spyOn(target, 'fetchAsyncProperties')
        .mockImplementationOnce(source => new Promise(resolve => (answer = () => resolve(fetchAsyncProperties(source)))));
      target.redraw();
      await edit('ref');
      await flush(30);

      const windows = () => document.querySelectorAll('.modal').length;

      expect(target._isWindowAutoOpened).toBe(true);
      form.destroy();
      await flush(30);

      const closed = windows();
      const root = target.react.container._root;
      const render = jest.spyOn(root, 'render');

      answer();
      await flush(100);

      // Plain values: jest runs out of memory printing a React root
      expect(target.react.container._root === root).toBe(true);
      expect(render.mock.calls.length).toBe(0);
      expect(windows()).toBe(closed);
    });

    describe.each([
      ['journal', journal(), 'ref', 'b', (target, value) => target.onChangeValue(value)],
      ['orgstruct', orgstruct(), 'person', 'emodel/person@ivan', (target, value) => target.onValueChange(value)]
    ])('the %s window', (_, definition, key, value, pick) => {
      const open = async initial => {
        await createForm([definition], { [key]: initial });
        await edit(key);
        await flush(30);

        return component(key);
      };

      it('opened with the field cancels the edit when dismissed', async () => {
        (await open('')).onCancelSelection();

        expect(isClosed(key)).toBe(true);
        expect(submitted).toEqual([]);
      });

      it('reopened after a choice only closes: the choice waits for the check mark', async () => {
        const target = await open('');

        pick(target, value);
        target.onCancelSelection();

        expect(isClosed(key)).toBe(false);
        expect(target.getValue()).toBe(value);
        expect(submitted).toEqual([]);
      });

      it('opened by the user over a filled field only closes', async () => {
        (await open(value)).onCancelSelection();

        expect(isClosed(key)).toBe(false);
      });
    });

    it.each([
      ['', true],
      ['emodel/person@ivan', false]
    ])('orgstruct with the value "%s": %s', async (value, isOpen) => {
      await createForm([orgstruct()], { person: value });
      await edit('person');
      const target = component('person');

      expect(target._autoOpenRoot === target._root).toBe(isOpen);

      target.redraw();
      expect(target._autoOpenRoot === target._root).toBe(false);
    });

    it.each([
      ['datetime', { enableTime: false }, '', '2026-12-24', () => component('field').inputs[0].widget.calendar.isOpen],
      [
        'select',
        { data: { values: [{ label: 'One', value: 'one' }] }, dataSrc: 'values' },
        '',
        'one',
        () => component('field').choices.dropdown.isActive
      ]
    ])('%s: opens when empty and stays open after the click on the pencil', async (type, extra, empty, filled, isOpen) => {
      const definition = { type, key: 'field', input: true, ...extra };

      await createForm([definition], { field: empty });
      document.body.appendChild(form.element);
      await edit('field');
      await flush(50);
      expect(isOpen()).toBe(true);
      form.destroy();

      await createForm([definition], { field: filled });
      const open = jest.spyOn(component('field'), 'openInlineEditor');
      await edit('field');
      await flush(50);
      expect(open).not.toHaveBeenCalled();
    });

    it('a list without Choices has nothing to open', async () => {
      await createForm([{ type: 'select', key: 'field', input: true, widget: 'html5', data: { values: [] } }], { field: '' });
      await edit('field');
      await flush(20);

      expect(component('field').choices).toBeFalsy();
    });

    it.each([0, false])('%s is a value: the list does not open', async value => {
      await createForm([{ type: 'select', key: 'field', input: true, dataSrc: 'values', data: { values: [{ label: 'V', value }] } }], {
        field: value
      });
      const open = jest.spyOn(component('field'), 'openInlineEditor');

      await edit('field');
      await flush(20);

      expect(open).not.toHaveBeenCalled();
    });
  });
});
