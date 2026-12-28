import { TAB_ERROR_ICON_CLASS, TAB_ERRORS_CLASS } from '../components/override/tabs/tabErrors';
import {
  EMPTY_REQUIRED_CLASS,
  EMPTY_REQUIRED_FIELDS,
  EMPTY_REQUIRED_TABS,
  getEmptyRequiredMode,
  refreshEmptyRequired,
  showEmptyRequired
} from '../emptyRequired';
import { TestForm } from '../test/forms2/TestForm';

const field = (key, extra = {}) => ({ type: 'textfield', input: true, key, label: key, validate: { required: true }, ...extra });
const optional = key => field(key, { validate: { required: false } });
const tabs = (key, panes) => ({
  type: 'tabs',
  key,
  input: false,
  persistent: false,
  components: panes.map((components, index) => ({ label: `${key}-${index}`, key: `${key}-${index}`, components }))
});

const nestedTabs = () => ({
  components: [tabs('outer', [[tabs('inner', [[field('innerField')], [optional('innerOptional')]])], [field('outerField')]])]
});

const message = (form, key) => {
  const node = form.getComponent(key).element.querySelector(`.${EMPTY_REQUIRED_CLASS}`);
  return node ? node.textContent : null;
};
const markedTabs = (form, key) => form.getComponent(key).tabLinks.map(item => !!item.tabLink.querySelector(`.${TAB_ERROR_ICON_CLASS}`));

/** What a user's edit does: the value is set and the form is told which field has changed. */
async function type(wrapper, key, value) {
  const form = wrapper.getForm();
  const component = form.getComponent(key);

  await wrapper.setInputValue(key, value);
  component.setPristine(false);
  form.onChange({ modified: true }, { instance: component, component: component.component, value });
}

async function open(definition, mode, data) {
  const wrapper = await TestForm.create(definition, {}, data);
  showEmptyRequired(wrapper.getForm(), mode);
  return wrapper;
}

describe('Marks of empty required fields (COREDEV-603)', () => {
  it('picks what to show by the form mode', () => {
    expect(getEmptyRequiredMode({ formMode: 'EDIT' })).toBe(EMPTY_REQUIRED_FIELDS);
    expect(getEmptyRequiredMode({ formMode: 'CREATE' })).toBe(EMPTY_REQUIRED_TABS);
    expect(getEmptyRequiredMode({ formMode: 'CLONE' })).toBe(EMPTY_REQUIRED_TABS);
    expect(getEmptyRequiredMode({ formMode: 'EDIT', readOnly: true })).toBeNull();
    expect(getEmptyRequiredMode({ formMode: 'VIEW' })).toBeNull();
    expect(getEmptyRequiredMode({ formMode: 'VIEW', readOnly: true, viewAsHtml: true })).toBeNull();
    expect(getEmptyRequiredMode({ readOnly: true, viewAsHtml: true, showValidationInViewMode: true })).toBe(EMPTY_REQUIRED_TABS);
    expect(getEmptyRequiredMode()).toBeNull();
  });

  it('marks the tabs, nested ones included, and every empty required field', async () => {
    const form = (await open(nestedTabs(), EMPTY_REQUIRED_FIELDS)).getForm();

    expect(markedTabs(form, 'outer')).toEqual([true, true]);
    expect(markedTabs(form, 'inner')).toEqual([true, false]);
    expect(message(form, 'innerField')).toContain('innerField');
    expect(message(form, 'outerField')).toContain('outerField');
    expect(message(form, 'innerOptional')).toBeNull();
  });

  it('marks only the tabs in the tabs mode', async () => {
    const wrapper = await open(nestedTabs(), EMPTY_REQUIRED_TABS);
    const form = wrapper.getForm();

    expect(markedTabs(form, 'outer')).toEqual([true, true]);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();

    await type(wrapper, 'outerField', 'filled');

    expect(markedTabs(form, 'outer')).toEqual([true, false]);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
  });

  it('keeps the marks of the other tabs in view mode while one field is edited inline', async () => {
    const options = { readOnly: true, viewAsHtml: true, viewAsHtmlConfig: {}, canWrite: true, showValidationInViewMode: true };
    const wrapper = await TestForm.create(nestedTabs(), options);
    const form = wrapper.getForm();
    showEmptyRequired(form, getEmptyRequiredMode(options));
    expect(markedTabs(form, 'outer')).toEqual([true, true]);

    form.getComponent('innerField').element.querySelector('.ecos-form__inline-edit-button').click();
    await type(wrapper, 'innerField', 'filled');

    expect(markedTabs(form, 'outer')).toEqual([false, true]);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
  });

  it('shows nothing on a form it was not turned on for', async () => {
    const wrapper = await open(nestedTabs(), null);
    const form = wrapper.getForm();

    await type(wrapper, 'outerField', 'filled');

    expect(markedTabs(form, 'outer')).toEqual([false, false]);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
  });

  it('leaves the state of the form alone', async () => {
    const custom = jest.fn();
    window.__emptyRequiredCustom = custom;
    const wrapper = await TestForm.create({
      components: [field('title', { validate: { required: true, custom: 'window.__emptyRequiredCustom(); valid = true;' } }), field('name')]
    });
    const form = wrapper.getForm();
    const dataBefore = wrapper.getFormData();
    const events = jest.fn();
    ['change', 'componentChange', 'componentError', 'error'].forEach(event => form.on(event, events));
    custom.mockClear();

    showEmptyRequired(form, EMPTY_REQUIRED_FIELDS);

    expect(message(form, 'title')).not.toBeNull();
    expect(events).not.toHaveBeenCalled();
    expect(custom).not.toHaveBeenCalled();
    expect(form.errors).toEqual([]);
    expect(form.getComponent('title').pristine).toBe(true);
    expect(wrapper.getFormData()).toEqual(dataBefore);
    // the widgets ask for the validity of the touched fields only
    expect(form.checkValidity(form.submission.data, false)).toBe(true);
    expect(form.element.querySelector('.has-error, .is-invalid, .alert')).toBeNull();
    delete window.__emptyRequiredCustom;
  });

  it('drops the marks of a filled field and keeps the ones of the rest', async () => {
    const wrapper = await open(nestedTabs(), EMPTY_REQUIRED_FIELDS);
    const form = wrapper.getForm();

    await type(wrapper, 'innerField', 'filled');

    expect(message(form, 'innerField')).toBeNull();
    expect(markedTabs(form, 'inner')).toEqual([false, false]);
    expect(markedTabs(form, 'outer')).toEqual([false, true]);
    expect(message(form, 'outerField')).not.toBeNull();

    await type(wrapper, 'innerField', '');

    expect(markedTabs(form, 'inner')).toEqual([true, false]);
    expect(markedTabs(form, 'outer')).toEqual([true, true]);
  });

  it('follows a value set by the form itself', async () => {
    const wrapper = await open(nestedTabs(), EMPTY_REQUIRED_FIELDS);
    const form = wrapper.getForm();

    await wrapper.setFormData({ innerField: 'a', outerField: 'b' });

    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    expect(markedTabs(form, 'outer')).toEqual([false, false]);
  });

  it('skips the fields a submit would not ask for', async () => {
    const form = (
      await open(
        {
          components: [
            field('hiddenField', { hidden: true }),
            field('disabledField', { disabled: true }),
            field('disabledOptionalFalseField', { disabled: true, optionalWhenDisabled: false }),
            field('unreadableField', { unreadable: true }),
            { type: 'panel', key: 'panel', input: false, hidden: true, components: [field('inHiddenPanel')] }
          ]
        },
        EMPTY_REQUIRED_FIELDS
      )
    ).getForm();

    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
  });

  it('follows the visibility of a conditional field', async () => {
    const wrapper = await open(
      { components: [optional('trigger'), field('dependent', { customConditional: 'show = data.trigger === "on";' })] },
      EMPTY_REQUIRED_FIELDS
    );
    const form = wrapper.getForm();
    expect(message(form, 'dependent')).toBeNull();

    await type(wrapper, 'trigger', 'on');
    expect(message(form, 'dependent')).not.toBeNull();

    await type(wrapper, 'trigger', 'off');
    expect(message(form, 'dependent')).toBeNull();
  });

  it('survives a redraw of the field and of the tabs', async () => {
    const form = (await open(nestedTabs(), EMPTY_REQUIRED_FIELDS)).getForm();

    form.getComponent('innerField').redraw();
    expect(form.getComponent('innerField').element.querySelectorAll(`.${EMPTY_REQUIRED_CLASS}`)).toHaveLength(1);

    form.getComponent('outer').redraw();
    expect(message(form, 'innerField')).not.toBeNull();
    expect(markedTabs(form, 'outer')).toEqual([true, true]);
    expect(markedTabs(form, 'inner')).toEqual([true, false]);
  });

  it('does not duplicate the message on repeated passes', async () => {
    const form = (await open({ components: [field('title')] }, EMPTY_REQUIRED_FIELDS)).getForm();
    const node = form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`);

    refreshEmptyRequired(form);
    refreshEmptyRequired(form);

    expect(form.element.querySelectorAll(`.${EMPTY_REQUIRED_CLASS}`)).toHaveLength(1);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBe(node);
  });

  it('uses the custom message of the field', async () => {
    const form = (
      await open({ components: [field('title', { validate: { required: true, customMessage: 'Fill me in' } })] }, EMPTY_REQUIRED_FIELDS)
    ).getForm();

    expect(message(form, 'title')).toBe('Fill me in');
  });

  it('checks the rows of a data grid only once the grid is touched', async () => {
    const grid = { type: 'datagrid', input: true, key: 'grid', label: 'grid', components: [field('cell'), optional('note')] };
    const wrapper = await open({ components: [grid] }, EMPTY_REQUIRED_FIELDS);
    const form = wrapper.getForm();
    const asked = () => form.element.querySelectorAll(`.${EMPTY_REQUIRED_CLASS}`).length;
    const isValidOnSubmit = () => form.checkValidity(form.submission.data, true);

    expect(asked() === 0).toBe(isValidOnSubmit());

    await wrapper.setFormData({ grid: [{ cell: '', note: 'text' }] });
    expect(asked()).toBe(1);
    expect(isValidOnSubmit()).toBe(false);
  });

  it('takes the mark off the tab together with the removed row', async () => {
    const grid = { type: 'datagrid', input: true, key: 'grid', label: 'grid', components: [field('cell'), optional('note')] };
    const wrapper = await open({ components: [tabs('outer', [[grid], [field('other')]])] }, EMPTY_REQUIRED_FIELDS, {
      grid: [{ cell: 'a' }, { cell: '', note: 'text' }]
    });
    const form = wrapper.getForm();
    expect(markedTabs(form, 'outer')).toEqual([true, true]);

    form.getComponent('grid').removeValue(1);
    form.onChange();

    expect(markedTabs(form, 'outer')).toEqual([false, true]);
  });

  it('does not run the scripts of the defaults of a data grid', async () => {
    window.__emptyRequiredDefault = jest.fn(() => 'auto');
    const columns = [
      field('cell'),
      optional('note'),
      { ...optional('auto'), customDefaultValue: 'value = window.__emptyRequiredDefault();' }
    ];
    const wrapper = await TestForm.create({
      components: [{ type: 'datagrid', input: true, key: 'grid', label: 'grid', components: columns }]
    });
    const form = wrapper.getForm();
    window.__emptyRequiredDefault.mockClear();

    showEmptyRequired(form, EMPTY_REQUIRED_FIELDS);
    refreshEmptyRequired(form);

    expect(window.__emptyRequiredDefault).not.toHaveBeenCalled();
    // the row holds nothing but its own default
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    delete window.__emptyRequiredDefault;
  });

  it('does not take a computed default date of a data grid for user input', async () => {
    const date = { type: 'datetime', input: true, key: 'date', label: 'date', defaultDate: 'moment()', enableTime: true };
    const grid = { type: 'datagrid', input: true, key: 'grid', label: 'grid', components: [field('cell'), date] };
    const options = { readOnly: true, viewAsHtml: true, viewAsHtmlConfig: {}, showValidationInViewMode: true };
    const wrapper = await TestForm.create({ components: [tabs('outer', [[grid]])] }, options);
    const form = wrapper.getForm();
    const readDefault = jest.spyOn(form.getComponent('grid').rows[0].date, 'defaultValue', 'get');

    showEmptyRequired(form, getEmptyRequiredMode(options));
    refreshEmptyRequired(form);

    expect(readDefault).not.toHaveBeenCalled();
    expect(markedTabs(form, 'outer')).toEqual([false]);
  });

  it('marks a data grid row where only an optional column is filled', async () => {
    const scripted = { ...optional('note'), customDefaultValue: 'value = "auto";' };
    const checkbox = { type: 'checkbox', input: true, key: 'note', label: 'note', defaultValue: true };

    for (const [column, value] of [
      [scripted, 'text'],
      [checkbox, false]
    ]) {
      const grid = { type: 'datagrid', input: true, key: 'grid', label: 'grid', components: [field('cell'), column] };
      const wrapper = await open({ components: [grid, optional('other')] }, EMPTY_REQUIRED_FIELDS, { grid: [{ cell: '', note: value }] });
      const form = wrapper.getForm();

      // the script of a default is not run on opening, the validation of the first change does it
      await type(wrapper, 'other', 'x');

      expect(form.element.querySelectorAll(`.${EMPTY_REQUIRED_CLASS}`)).toHaveLength(1);
      expect(form.checkValidity(form.submission.data, true)).toBe(false);
    }
  });

  it('does not mark a field redrawn inside an untouched data grid', async () => {
    const grid = { type: 'datagrid', input: true, key: 'grid', label: 'grid', components: [field('cell'), optional('note')] };
    const form = (await open({ components: [tabs('outer', [[grid]])] }, EMPTY_REQUIRED_FIELDS)).getForm();

    form.getComponent('grid').rows[0].cell.redraw();

    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    expect(markedTabs(form, 'outer')).toEqual([false]);
  });

  it('does not touch the data of a radio checkbox', async () => {
    const radio = {
      type: 'checkbox',
      inputType: 'radio',
      input: true,
      key: 'pick',
      label: 'pick',
      value: 'selected',
      validate: { required: true }
    };
    const wrapper = await TestForm.create({ components: [radio] }, {}, { pick: 'selected' });
    const form = wrapper.getForm();
    form.data.pick = 'selected';

    showEmptyRequired(form, EMPTY_REQUIRED_FIELDS);
    refreshEmptyRequired(form);

    expect(form.data.pick).toBe('selected');
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
  });

  it('marks an empty multiple field in view mode', async () => {
    const options = { readOnly: true, viewAsHtml: true, viewAsHtmlConfig: {}, showValidationInViewMode: true };
    const wrapper = await TestForm.create({ components: [tabs('outer', [[field('many', { multiple: true })]])] }, options, { many: [] });
    const form = wrapper.getForm();

    showEmptyRequired(form, getEmptyRequiredMode(options));

    expect(markedTabs(form, 'outer')).toEqual([true]);
  });

  it('marks an edit grid and the fields of its open row, but not of a closed one', async () => {
    const grid = {
      type: 'editgrid',
      input: true,
      key: 'grid',
      label: 'grid',
      defaultOpen: false,
      validate: { required: true },
      components: [field('cell'), optional('note')]
    };
    const wrapper = await open({ components: [tabs('outer', [[grid], [optional('free')]])] }, EMPTY_REQUIRED_FIELDS);
    const form = wrapper.getForm();
    const component = form.getComponent('grid');
    const texts = () => Array.from(form.element.querySelectorAll(`.${EMPTY_REQUIRED_CLASS}`)).map(node => node.textContent);

    expect(texts()).toEqual([expect.stringContaining('grid')]);
    form.checkValidity(form.submission.data, true);
    expect(texts()).toEqual([]);

    await wrapper.setFormData({ grid: [{ cell: '', note: 'text' }] });
    expect(texts()).toEqual([]);

    component.editRow(0);
    expect(texts()).toEqual([expect.stringContaining('cell')]);
    expect(markedTabs(form, 'outer')).toEqual([true, false]);

    component.cancelRow(0);
    expect(texts()).toEqual([]);
    expect(markedTabs(form, 'outer')).toEqual([false, false]);
  });

  it('does not keep the user of a failed submit on a tab that is only marked', async () => {
    const wrapper = await open(nestedTabs(), EMPTY_REQUIRED_TABS);
    const form = wrapper.getForm();
    const outer = form.getComponent('outer');

    // the only error of the submit is on the second tab, while the first one still has something to fill
    form.getComponent('outerField').setCustomValidity('Already exists', true);
    form.onSubmissionError();

    expect(markedTabs(form, 'outer')).toEqual([true, true]);
    expect(outer.currentTab).toBe(1);
  });

  it('gives way to the errors of a failed submit', async () => {
    const wrapper = await open(nestedTabs(), EMPTY_REQUIRED_FIELDS);
    const form = wrapper.getForm();

    form.setPristine(false);
    form.checkValidity(form.submission.data, true);
    form.onSubmissionError();

    expect(form.getComponent('outerField').element.querySelectorAll('.help-block')).toHaveLength(1);
    expect(form.element.querySelector(`.${EMPTY_REQUIRED_CLASS}`)).toBeNull();
    expect(form.element.querySelectorAll(`.${TAB_ERRORS_CLASS}`)).toHaveLength(2);
    expect(form.errors).toHaveLength(2);
  });
});
