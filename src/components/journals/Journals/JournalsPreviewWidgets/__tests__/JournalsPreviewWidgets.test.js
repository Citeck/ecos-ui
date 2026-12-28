import { act, render, screen } from '@testing-library/react';
import mapValues from 'lodash/mapValues';
import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

import JournalsPreviewWidgets, { isSameWidgetsComposition } from '../JournalsPreviewWidgets';

import { updateJournalWidgetsConfig } from '@/actions/journals';

const mockMounted = jest.fn();
const mockCheckConditions = jest.fn();
const mockProps = {};

jest.mock('@/api/dashboard', () => ({
  DashboardApi: class {
    getDisplayElementsByCondition = (...args) => mockCheckConditions(...args);
  }
}));
jest.mock('@/components/dashboard/widgets/Components', () => {
  const React = require('react');

  const createWidget = name => props => {
    mockProps[props.id || name] = props;
    React.useEffect(() => {
      mockMounted(props.id || name);
    }, []);

    return (
      <div data-testid="widget" data-name={name} data-id={props.id} data-record={props.record}>
        {props.config?.formId || 'default-form'}
      </div>
    );
  };

  const widgets = {
    properties: createWidget('properties'),
    comments: createWidget('comments'),
    'doc-preview': createWidget('doc-preview'),
    'hierarchical-tree': createWidget('hierarchical-tree')
  };

  return {
    __esModule: true,
    WidgetsKeys: { DOC_PREVIEW: 'doc-preview' },
    default: {
      components: {},
      get: name => widgets[name],
      getProps: name => (name === 'hierarchical-tree' ? { isStaticPreviewWidget: true } : {})
    }
  };
});
jest.mock('@/components/journals/Journals/constants', () => ({ DEFAULT_TABLE_WIDGETS: ['doc-preview'] }));
jest.mock('@/components/common', () => ({ Loader: () => null }));
jest.mock('@/components/common/btns', () => ({ Btn: () => <button>settings</button> }));
jest.mock('@/services/WidgetService', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/pageTabs/PageTabList', () => ({ __esModule: true, default: { activeTabId: 'tab' } }));

const STATE_ID = 'state';
const WORKS_FORM = 'uiserv/form@ept-issue-works-organizations';

const PROPERTIES = { name: 'properties', id: 'properties', dndId: 'dnd-1' };
const WORKS = { name: 'properties', id: 'works-organization', dndId: 'dnd-2', props: { config: { formId: WORKS_FORM } } };
const COMMENTS = { name: 'comments', id: 'comments', dndId: 'dnd-3' };

const without = (widget, field) => {
  const { [field]: _omitted, ...rest } = widget;
  return rest;
};

describe('JournalsPreviewWidgets', () => {
  let consoleError;

  const setup = (widgets, recordId = 'emodel/ept-issue@1', isAdmin = true) => {
    const getState = items => ({
      user: { isAdmin },
      journals: { [STATE_ID]: { journalConfig: { id: 'journal' }, widgetsConfig: items ? { widgets: [items] } : {} } }
    });
    const actions = [];
    const store = createStore((state, action) => {
      actions.push(action);
      return action.type === 'SET' ? getState(action.widgets) : state;
    }, getState(widgets));
    const tree = record => (
      <Provider store={store}>
        <JournalsPreviewWidgets stateId={STATE_ID} recordId={record} isDraggingRow={false} />
      </Provider>
    );
    const { rerender } = render(tree(recordId));

    return {
      saved: () => actions.filter(({ type }) => type === updateJournalWidgetsConfig.toString()).map(({ payload }) => payload._args),
      setRecord: record => rerender(tree(record)),
      setWidgets: items => act(() => void store.dispatch({ type: 'SET', widgets: items }))
    };
  };

  const rendered = () => screen.queryAllByTestId('widget').map(el => [el.dataset.id || el.dataset.name, el.textContent, el.dataset.record]);

  const keyWarnings = () => consoleError.mock.calls.filter(([message]) => /same key|unique "key"/.test(String(message)));

  beforeEach(() => {
    mockMounted.mockClear();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => consoleError.mockRestore());

  it('renders two widgets of the same type, each with its own form', () => {
    setup([PROPERTIES, WORKS, COMMENTS]);

    expect(rendered()).toEqual([
      ['properties', 'default-form', 'emodel/ept-issue@1'],
      ['works-organization', WORKS_FORM, 'emodel/ept-issue@1'],
      ['comments', 'default-form', 'emodel/ept-issue@1']
    ]);
    expect(keyWarnings()).toEqual([]);
  });

  it('keeps the widgets apart when the config has no dndId', () => {
    setup([without(PROPERTIES, 'dndId'), without(WORKS, 'dndId')]);

    expect(rendered().map(([id]) => id)).toEqual(['properties', 'works-organization']);
    expect(keyWarnings()).toEqual([]);
  });

  it('switches every widget to the newly selected record', () => {
    const { setRecord } = setup([PROPERTIES, WORKS, COMMENTS]);

    setRecord('emodel/ept-issue@2');

    expect(rendered()).toEqual([
      ['properties', 'default-form', 'emodel/ept-issue@2'],
      ['works-organization', WORKS_FORM, 'emodel/ept-issue@2'],
      ['comments', 'default-form', 'emodel/ept-issue@2']
    ]);
    expect(mockMounted).toHaveBeenCalledTimes(6);
    expect(keyWarnings()).toEqual([]);
  });

  it('leaves the other widget of the same type mounted when one is removed', () => {
    const { setWidgets } = setup([PROPERTIES, WORKS]);
    mockMounted.mockClear();

    setWidgets([WORKS]);

    expect(rendered()).toEqual([['works-organization', WORKS_FORM, 'emodel/ept-issue@1']]);
    expect(mockMounted).not.toHaveBeenCalled();
  });

  it('does not hand the state of a removed widget to its neighbour when there is no dndId', () => {
    const works = without(WORKS, 'dndId');
    const { setWidgets } = setup([without(PROPERTIES, 'dndId'), works]);
    mockMounted.mockClear();

    setWidgets([works]);

    expect(rendered().map(([id]) => id)).toEqual(['works-organization']);
    expect(mockMounted).not.toHaveBeenCalled();
  });

  it('renders each widget once after a reorder when dndId repeats', () => {
    const works = { ...WORKS, dndId: PROPERTIES.dndId };
    const { setWidgets } = setup([PROPERTIES, works, COMMENTS]);

    setWidgets([COMMENTS, PROPERTIES, works]);

    expect(rendered().map(([id]) => id)).toEqual(['comments', 'properties', 'works-organization']);
    expect(keyWarnings()).toEqual([]);
  });

  it('renders the default set, which has no dndId', () => {
    setup(null);

    expect(rendered()).toEqual([['doc-preview', 'default-form', 'emodel/ept-issue@1']]);
  });

  it('keeps a static widget mounted on a record change and shows it without a record', () => {
    const { setRecord } = setup([PROPERTIES, { name: 'hierarchical-tree', id: 'tree', dndId: 'dnd-4' }], null);
    expect(rendered().map(([id]) => id)).toEqual(['tree']);

    setRecord('emodel/ept-issue@1');

    expect(rendered().map(([id]) => id)).toEqual(['tree', 'properties']);
    expect(mockMounted.mock.calls.filter(([id]) => id === 'tree')).toHaveLength(1);
  });

  describe('widget settings', () => {
    const FORM = 'uiserv/form@custom';

    it('saves the settings of the very widget they were changed in', () => {
      const { saved } = setup([PROPERTIES, WORKS, COMMENTS]);
      const callback = jest.fn();

      mockProps['works-organization'].onSave('works-organization', { config: { formId: FORM } }, callback);

      expect(saved()).toEqual([{ widgets: [[PROPERTIES, { ...WORKS, props: { config: { formId: FORM } } }, COMMENTS]] }]);
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it('does not mix up widgets whose id repeats', () => {
      const second = { ...WORKS, id: PROPERTIES.id };
      const { saved } = setup([PROPERTIES, second]);

      mockProps[PROPERTIES.id].onSave(PROPERTIES.id, { config: { formId: FORM } });

      expect(saved()[0].widgets[0]).toEqual([PROPERTIES, { ...second, props: { config: { formId: FORM } } }]);
    });

    it('turns the default set into a stored one on the first save', () => {
      const { saved } = setup(null);

      mockProps['doc-preview'].onSave(undefined, { config: { showAllDocuments: true } });

      const [config] = saved();

      expect(config.widgets[0]).toEqual([expect.objectContaining({ name: 'doc-preview', props: { config: { showAllDocuments: true } } })]);
      // otherwise the journal would drop the selected row right after the save
      expect(isSameWidgetsComposition({ widgets: null }, config)).toBe(true);
    });

    it('keeps the settings the widget did not send', () => {
      const { saved } = setup([{ ...WORKS, props: { config: { collapsed: true, formId: WORKS_FORM } } }]);

      mockProps['works-organization'].onSave('works-organization', { config: { formId: FORM } });

      expect(saved()[0].widgets[0][0].props.config).toEqual({ collapsed: true, formId: FORM });
    });

    it('offers no settings to a user who may not change the shared panel', () => {
      setup([PROPERTIES, WORKS], 'emodel/ept-issue@1', false);

      expect(mockProps.properties).toMatchObject({ isSettingsHidden: true, onSave: undefined });
    });
  });

  describe('display condition', () => {
    const RECORD = 'emodel/ept-issue@1';
    const OTHER_RECORD = 'emodel/ept-issue@2';
    const condition = val => ({ t: 'or', val: [{ t: 'or', val: [{ t: 'eq', att: 'summary', val }] }] });
    const withCondition = (widget, val) => ({
      ...widget,
      props: { ...widget.props, config: { ...widget.props?.config, widgetDisplayCondition: condition(val) } }
    });
    const TREE = { name: 'hierarchical-tree', id: 'tree', dndId: 'dnd-4' };
    const isHiddenTextShown = () => !!document.querySelector('.ecos-journals-preview__empty-record');

    const ids = () => rendered().map(([id]) => id);

    /** Answers by hand: `answer(record, values)` - the conditions with these values are met. */
    const deferChecks = () => {
      const pending = [];
      mockCheckConditions.mockImplementation(
        (conditions, { recordRef }) => new Promise(resolve => pending.push({ conditions, recordRef, resolve }))
      );

      return (record, values) =>
        act(async () => {
          const index = pending.findIndex(({ recordRef }) => recordRef === record);
          const [{ conditions, resolve }] = pending.splice(index, 1);
          resolve(Object.fromEntries(Object.keys(conditions).map(key => [key, values.some(value => key.includes(`"${value}"`))])));
        });
    };

    beforeEach(() => mockCheckConditions.mockReset());

    it('asks nothing when no widget has a condition', () => {
      setup([PROPERTIES, COMMENTS]);

      expect(ids()).toEqual(['properties', 'comments']);
      expect(mockCheckConditions).not.toHaveBeenCalled();
    });

    it('shows a widget with a condition only once the condition is met', async () => {
      const answer = deferChecks();
      setup([PROPERTIES, withCondition(WORKS, 'a'), withCondition(COMMENTS, 'b')]);
      expect(ids()).toEqual(['properties']);

      await answer(RECORD, ['a']);

      expect(ids()).toEqual(['properties', 'works-organization']);
    });

    it('checks the conditions again for the newly selected record', async () => {
      const answer = deferChecks();
      const { setRecord } = setup([PROPERTIES, withCondition(COMMENTS, 'a')]);
      await answer(RECORD, ['a']);
      expect(ids()).toEqual(['properties', 'comments']);

      setRecord(OTHER_RECORD);
      expect(ids()).toEqual(['properties']);
      await answer(OTHER_RECORD, []);

      expect(ids()).toEqual(['properties']);
    });

    it('ignores a late answer for the previous record', async () => {
      const answer = deferChecks();
      const { setRecord } = setup([withCondition(COMMENTS, 'a')]);
      setRecord(OTHER_RECORD);
      await answer(OTHER_RECORD, []);

      await answer(RECORD, ['a']);

      expect(ids()).toEqual([]);
    });

    it('ignores a late answer for the same record selected again', async () => {
      const pending = [];
      mockCheckConditions.mockImplementation(
        conditions => new Promise(resolve => pending.push(met => resolve(mapValues(conditions, () => met))))
      );
      const { setRecord } = setup([withCondition(COMMENTS, 'a')]);
      setRecord(OTHER_RECORD);
      setRecord(RECORD);

      await act(async () => pending[2](false));
      await act(async () => pending[0](true));

      expect(ids()).toEqual([]);
    });

    it('does not show the old result for a record selected again', async () => {
      const answer = deferChecks();
      const { setRecord } = setup([withCondition(COMMENTS, 'a')]);
      await answer(RECORD, ['a']);
      setRecord(OTHER_RECORD);

      setRecord(RECORD);
      expect(ids()).toEqual([]);
      await answer(RECORD, ['a']);

      expect(ids()).toEqual(['comments']);
    });

    it('checks a condition changed in the settings and leaves the others mounted', async () => {
      const answer = deferChecks();
      const { setWidgets } = setup([withCondition(PROPERTIES, 'a'), COMMENTS]);
      await answer(RECORD, ['a']);
      mockMounted.mockClear();

      setWidgets([withCondition(PROPERTIES, 'a'), withCondition(COMMENTS, 'b')]);
      expect(ids()).toEqual(['properties']);
      await answer(RECORD, ['a', 'b']);

      expect(ids()).toEqual(['properties', 'comments']);
      expect(mockMounted.mock.calls).toEqual([['comments']]);
    });

    it('saves the right widget and keeps the hidden one before it', async () => {
      const answer = deferChecks();
      const hidden = withCondition(PROPERTIES, 'a');
      const { saved } = setup([hidden, WORKS]);
      await answer(RECORD, []);
      expect(ids()).toEqual(['works-organization']);

      mockProps['works-organization'].onSave('works-organization', { config: { formId: 'new' } });

      expect(saved()).toEqual([{ widgets: [[hidden, { ...WORKS, props: { config: { formId: 'new' } } }]] }]);
    });

    it('does not take a panel hidden by conditions for an unconfigured one', async () => {
      const answer = deferChecks();
      setup([withCondition(PROPERTIES, 'a')]);
      expect(screen.queryByText('settings')).toBeNull();
      expect(isHiddenTextShown()).toBe(false);

      await answer(RECORD, []);

      expect(isHiddenTextShown()).toBe(true);
      expect(screen.queryByText('settings')).toBeNull();
    });

    it('still offers the settings when the panel has no widgets', () => {
      setup([]);

      expect(screen.getByText('settings')).toBeTruthy();
      expect(isHiddenTextShown()).toBe(false);
    });

    it('does not remount a static widget while its condition is checked for another record', async () => {
      const answer = deferChecks();
      const { setRecord } = setup([withCondition(TREE, 'a')], null);
      expect(ids()).toEqual(['tree']);

      setRecord(RECORD);
      await answer(RECORD, ['a']);
      setRecord(OTHER_RECORD);
      expect(ids()).toEqual(['tree']);
      expect(mockMounted).toHaveBeenCalledTimes(1);
      await answer(OTHER_RECORD, []);

      expect(ids()).toEqual([]);
    });
  });

  it('tells a change of the composition from a change of the settings', () => {
    const base = { widgets: [[PROPERTIES, WORKS]], isLeftPositionWidgets: false };

    expect(isSameWidgetsComposition(base, { ...base, widgets: [[PROPERTIES, { ...WORKS, props: {} }]] })).toBe(true);
    expect(isSameWidgetsComposition(base, { ...base, widgets: [[WORKS, PROPERTIES]] })).toBe(false);
    expect(isSameWidgetsComposition(base, { ...base, isLeftPositionWidgets: true })).toBe(false);
    expect(isSameWidgetsComposition({}, base)).toBe(false);
  });
});
