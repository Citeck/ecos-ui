import { act, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

import HierarchicalTreeDashlet from '../HierarchicalTreeDashlet';
import { tooltipIdCreate, tooltipIdSettings } from '../constants';

import Records from '@citeck/records-core';

let mockSearchParams: Record<string, string> = {};
let mockAtts: Record<string, any> = {};
let mockCategories: Record<string, any[]> = {};
let mockActiveTabId = 'tab-a';
const mockLoad = jest.fn();

jest.mock('@citeck/records-core', () => ({
  __esModule: true,
  default: {
    get: (ref: string) => ({
      watch: jest.fn(),
      load: (att: string, force?: boolean) => {
        mockLoad(ref, att, force);
        // The wiki root is asked for its pages as well as for the permission
        return Promise.resolve(att.startsWith('children') ? [] : (mockAtts[ref] ?? null));
      }
    }),
    query: jest.fn((query: any) => Promise.resolve({ records: mockCategories[query.query.v] || [] }))
  }
}));

jest.mock('@/helpers/urls', () => ({
  ...jest.requireActual('@/helpers/urls'),
  getSearchParams: () => mockSearchParams,
  getRecordRef: () => '',
  getWorkspaceId: () => 'ws',
  updateCurrentUrl: jest.fn()
}));

jest.mock('@/helpers/util', () => ({
  ...jest.requireActual('@/helpers/util'),
  getCurrentUserName: () => 'user',
  isMobileDevice: () => false
}));

jest.mock('@/components/forms/EcosForm/FormManager', () => ({ __esModule: true, default: { openFormModal: jest.fn() } }));
jest.mock('@/services/pageTabs/PageTabList', () => ({
  __esModule: true,
  default: {
    get activeTabId() {
      return mockActiveTabId;
    }
  }
}));
jest.mock('../Settings', () => ({ __esModule: true, default: () => null }));

const PERSON = 'emodel/person@user';
const WIKI_ROOT = 'emodel/wiki@ws$ROOT';
const JOURNAL = 'uiserv/journal@deals';
const GENERATED_JOURNAL = 'uiserv/journal@type$deal';

const renderWidget = async (stateId = '', journals: Record<string, any> = {}) => {
  const props: any = { id: 'widget', record: '', config: {}, stateId };
  const store = createStore((state: any = { journals }, action: any) => (action.type === 'SET' ? { journals: action.journals } : state));

  await act(async () => {
    render(
      <Provider store={store}>
        <HierarchicalTreeDashlet {...props} />
      </Provider>
    );
  });

  return (nextJournals: Record<string, any>) =>
    act(async () => {
      store.dispatch({ type: 'SET', journals: nextJournals } as any);
    });
};

const controls = () => ({
  plus: !!document.getElementById(tooltipIdCreate),
  add: !!document.querySelector('.ecos-hierarchical-tree-widget-empty button'),
  settings: !!document.getElementById(tooltipIdSettings)
});

describe('HierarchicalTreeDashlet permissions', () => {
  beforeEach(() => {
    mockLoad.mockClear();
    mockSearchParams = {};
    mockAtts = {};
    mockCategories = {};
    mockActiveTabId = 'tab-a';
  });

  it('offers no category creation in an auto-generated journal, but keeps the settings of an admin', async () => {
    mockSearchParams = { journalId: 'type$deal' };
    mockAtts = { [PERSON]: true, [GENERATED_JOURNAL]: false };
    await renderWidget();

    expect(mockLoad).toHaveBeenCalledWith(GENERATED_JOURNAL, 'permissions._has.Write?bool', true);
    expect(controls()).toEqual({ plus: false, add: false, settings: true });
  });

  it('offers everything to an admin in an ordinary journal', async () => {
    mockSearchParams = { journalId: 'deals' };
    mockAtts = { [PERSON]: true, [JOURNAL]: true };
    await renderWidget();

    expect(controls()).toEqual({ plus: true, add: true, settings: true });
  });

  it('offers category creation to a user who may change the journal', async () => {
    mockSearchParams = { journalId: 'deals' };
    mockAtts = { [PERSON]: false, [JOURNAL]: true };
    await renderWidget();

    expect(controls()).toEqual({ plus: true, add: true, settings: false });
  });

  it.each([false, null])('offers nothing to a user without the write permission (%s)', async canWrite => {
    mockSearchParams = { journalId: 'deals' };
    mockAtts = { [PERSON]: false, [JOURNAL]: canWrite };
    await renderWidget();

    expect(controls()).toEqual({ plus: false, add: false, settings: false });
  });

  it.each([
    ['an admin', { [PERSON]: true }, true],
    ['a user with the write permission on the wiki root', { [PERSON]: false, [WIKI_ROOT]: true }, true],
    ['a user without it', { [PERSON]: false, [WIKI_ROOT]: false }, false]
  ])('keeps the wiki rules for %s', async (_, atts, expected) => {
    mockAtts = atts;
    await renderWidget();

    expect(controls()).toEqual({ plus: expected, add: expected, settings: expected });
  });

  it.each([true, false])('shows the actions of a category only with the write permission (%s)', async canWrite => {
    mockSearchParams = { journalId: 'deals' };
    mockAtts = { [PERSON]: false, [JOURNAL]: canWrite };
    mockCategories = { [JOURNAL]: [{ id: 'c1', name: 'Category', parent: JOURNAL, children: [] }] };
    await renderWidget();

    const node = document.querySelector('.tree-summary')!;
    expect(node.textContent).toContain('Category');
    expect(['edit', 'plus', 'delete'].map(icon => !!node.querySelector(`.tree-actions .icon-${icon}`))).toEqual(Array(3).fill(canWrite));
    expect(node.getAttribute('draggable') === 'true').toBe(canWrite);
  });

  describe('on a page kept in a hidden tab', () => {
    const STATE_ID = '[tab-a]-[type$deal]-[ws]';

    beforeEach(() => {
      (Records.query as jest.Mock).mockClear();
      // The address bar already belongs to another tab with a journal that may be changed
      mockActiveTabId = 'tab-b';
      mockSearchParams = { journalId: 'deals' };
      mockAtts = { [PERSON]: false, [JOURNAL]: true, [GENERATED_JOURNAL]: false };
      mockCategories = { [JOURNAL]: [{ id: 'c1', name: 'Foreign', parent: JOURNAL, children: [] }] };
    });

    it('takes the journal of its own page, not of the address bar', async () => {
      await renderWidget(STATE_ID, { [STATE_ID]: { url: { journalId: 'type$deal' } } });

      expect(mockLoad).not.toHaveBeenCalledWith(JOURNAL, expect.anything(), expect.anything());
      expect(document.body.textContent).not.toContain('Foreign');
      expect(controls()).toEqual({ plus: false, add: false, settings: false });
    });

    it('asks for nothing until its own journal is known', async () => {
      const journals = { [STATE_ID]: { url: { journalId: 'deals' } } };
      const setJournals = await renderWidget(STATE_ID, journals);

      expect(Records.query).not.toHaveBeenCalled();
      expect(controls()).toEqual({ plus: false, add: false, settings: false });

      mockSearchParams = { journalId: 'type$deal' };
      mockActiveTabId = 'tab-a';
      await setJournals({ ...journals });

      expect(mockLoad).toHaveBeenCalledWith(GENERATED_JOURNAL, 'permissions._has.Write?bool', true);
      expect(Records.query).toHaveBeenCalledTimes(1);
    });

    it('works on a page opened without a journal', async () => {
      const stateId = '[tab-b]-[generated-uuid]-[ws]';
      await renderWidget(stateId, { [stateId]: { url: {} } });

      expect(document.body.textContent).toContain('Foreign');
      expect(controls()).toEqual({ plus: true, add: false, settings: false });
    });

    it('keeps its journal when the address bar goes to another tab', async () => {
      const stateId = '[tab-b]-[generated-uuid]-[ws]';
      const journals = { [stateId]: { url: {} } };
      const setJournals = await renderWidget(stateId, journals);

      mockActiveTabId = 'tab-c';
      mockSearchParams = { journalId: 'type$deal' };
      await setJournals({ ...journals });

      expect(document.body.textContent).toContain('Foreign');
      expect(Records.query).toHaveBeenCalledTimes(1);
    });
  });

  it('ignores a late answer about the previous journal', async () => {
    const stateId = '[tab-a]-[uuid]-[ws]';
    let answerLate: (value: any) => void = () => undefined;
    (Records.query as jest.Mock).mockImplementationOnce(() => new Promise(resolve => (answerLate = resolve)));
    mockAtts = { [PERSON]: true, [JOURNAL]: true, 'uiserv/journal@acts': true };
    mockCategories = { 'uiserv/journal@acts': [{ id: 'b1', name: 'Of acts', parent: '', children: [] }] };

    mockSearchParams = { journalId: 'deals' };
    const setJournals = await renderWidget(stateId, { [stateId]: { url: {} } });
    mockSearchParams = { journalId: 'acts' };
    await setJournals({ [stateId]: { url: {} } });
    await act(async () => answerLate({ records: [{ id: 'a1', name: 'Of deals', parent: '', children: [] }] }));

    expect(document.body.textContent).toContain('Of acts');
    expect(document.body.textContent).not.toContain('Of deals');
  });

  it('understands a full journal reference in the address', async () => {
    mockSearchParams = { journalId: JOURNAL };
    mockAtts = { [PERSON]: false, [JOURNAL]: true };
    mockCategories = { [JOURNAL]: [{ id: 'c1', name: 'Category', parent: JOURNAL, children: [] }] };
    await renderWidget();

    expect(document.body.textContent).toContain('Category');
    expect(controls().plus).toBe(true);
  });
});
