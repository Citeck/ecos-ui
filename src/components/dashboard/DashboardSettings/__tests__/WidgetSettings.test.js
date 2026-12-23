import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { openWidgetSettings } from '../parts/WidgetSettings';

import { PropertiesApi } from '@/api/properties';
import { DialogManager } from '@/components/common/dialogs';

const FORM = 'uiserv/form@works';
const TYPE = 'emodel/type@ept-issue';

describe('settings of a `properties` widget in the dialog of its container', () => {
  const setup = (widget = {}, typeRef = TYPE, modelAttributes) => {
    const edit = jest.fn();
    const hide = jest.fn();
    let body;

    jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(options => {
      body = options.body;
      return { hide };
    });
    openWidgetSettings({
      widget: { name: 'properties', id: 'properties', label: 'label', ...widget },
      executors: { edit },
      modelAttributes,
      typeRef
    });
    render(body);

    return { edit, hide, apply: () => fireEvent.click(screen.getByText('btn.apply.label')) };
  };

  beforeEach(() => {
    jest.spyOn(PropertiesApi, 'getFormListByType').mockResolvedValue({ records: [{ id: FORM, title: 'Works' }] });
  });

  afterEach(() => jest.restoreAllMocks());

  it('stores the chosen form where the widget reads it from', async () => {
    const { edit, hide, apply } = setup();

    fireEvent.click(await screen.findByText('properties-widget.settings.default-form'));
    fireEvent.click(await screen.findByText('Works'));
    fireEvent.click(screen.getByText('properties-widget.settings.title-as-form-name'));
    apply();

    expect(PropertiesApi.getFormListByType).toHaveBeenCalledWith(TYPE);
    expect(edit.mock.calls[0][0].props.config).toMatchObject({ formId: FORM, titleAsFormName: true });
    expect(hide).toHaveBeenCalled();
  });

  it('shows the stored form and keeps it when nothing is changed', async () => {
    const { edit, apply } = setup({ props: { config: { formId: FORM, titleAsFormName: true } } });

    expect(await screen.findByText('Works')).toBeTruthy();
    apply();

    expect(edit.mock.calls[0][0].props.config).toMatchObject({ formId: FORM, titleAsFormName: true });
  });

  it('survives a failed request for the forms and keeps the stored one', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    PropertiesApi.getFormListByType.mockRejectedValue(new Error('no'));
    const { edit, apply } = setup({ props: { config: { formId: FORM } } });

    expect(await screen.findByText('properties-widget.settings.forms-not-loaded')).toBeTruthy();
    expect(screen.queryByText('properties-widget.settings.form-not-existed-in-list')).toBeNull();
    apply();

    expect(edit.mock.calls[0][0].props.config.formId).toBe(FORM);
    expect(consoleError).toHaveBeenCalled();
  });

  it('offers no choice of a form when the type is unknown', async () => {
    const { apply, edit } = setup({}, null);

    await waitFor(() => apply());

    expect(screen.queryByText('properties-widget.settings.displayed-properties')).toBeNull();
    expect(PropertiesApi.getFormListByType).not.toHaveBeenCalled();
    expect(edit.mock.calls[0][0].props.config).not.toHaveProperty('formId');
  });

  describe('display condition', () => {
    const ATTRIBUTES = [{ id: 'summary', name: 'Summary', type: 'TEXT' }];
    const PREDICATE = { t: 'contains', att: 'summary', val: 'text' };
    const CONDITION = { t: 'or', val: [{ t: 'or', val: [PREDICATE] }] };
    const withCondition = widgetDisplayCondition => ({ props: { config: { widgetDisplayCondition } } });

    it.each([
      ['made in the editor', CONDITION],
      ['a single predicate', PREDICATE],
      ['a list', [PREDICATE]],
      ['a string', JSON.stringify(PREDICATE)]
    ])('shows the stored condition: %s', async (_name, condition) => {
      const { edit, apply } = setup(withCondition(condition), TYPE, ATTRIBUTES);

      expect(await screen.findByDisplayValue('text')).toBeTruthy();
      apply();

      expect(edit.mock.calls[0][0].props.config.widgetDisplayCondition).toEqual(condition);
    });

    it('stores an edited condition', async () => {
      const { edit, apply } = setup(withCondition(CONDITION), TYPE, ATTRIBUTES);
      const input = await screen.findByDisplayValue('text');

      fireEvent.change(input, { target: { value: 'other' } });
      fireEvent.blur(input);
      apply();

      expect(JSON.stringify(edit.mock.calls[0][0].props.config.widgetDisplayCondition)).toContain('"val":"other"');
    });

    it('offers to add a rule when there is no condition, and stores none', async () => {
      const { edit, apply } = setup({}, TYPE, ATTRIBUTES);

      expect(await screen.findByText('widget-settings.dc-no-rules')).toBeTruthy();
      apply();

      expect(edit.mock.calls[0][0].props.config).not.toHaveProperty('widgetDisplayCondition');
    });

    it('says so when the type has no attributes', async () => {
      setup({}, TYPE, []);

      expect(await screen.findByText('widget-settings.dc-no-attributes')).toBeTruthy();
    });
  });
});
