import { act, render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

import WidgetSettings from '../WidgetSettings';

const mockSetWidgets = jest.fn(() => null);
const mockGetModelAttributes = jest.fn();

jest.mock('@/api/dashboard', () => ({
  DashboardApi: class {
    getModelAttributes = (...args) => mockGetModelAttributes(...args);
  }
}));

jest.mock('@/components/dashboard/DashboardSettings/parts/SetWidgets', () => ({
  __esModule: true,
  default: props => mockSetWidgets(props)
}));
jest.mock('@/services/pageTabs/PageTabList', () => ({ __esModule: true, default: { activeTabId: 'tab' } }));

const TYPE = 'emodel/type@ept-issue';

describe('widgets settings of a journal', () => {
  beforeEach(() => mockSetWidgets.mockClear());

  beforeEach(() => mockGetModelAttributes.mockReset().mockResolvedValue([]));

  const setup = async widgets => {
    window.history.replaceState({}, '', '/v2/journals?journalId=issues');
    const store = createStore(() => ({
      journals: { '[tab]-[issues]': { journalConfig: { id: 'issues', typeRef: TYPE }, widgetsConfig: { widgets: [widgets] } } }
    }));
    await act(async () => {
      render(
        <Provider store={store}>
          <WidgetSettings />
        </Provider>
      );
    });

    return mockSetWidgets.mock.calls[mockSetWidgets.mock.calls.length - 1][0];
  };

  const getIds = ({ availableWidgets }, widgetName) => availableWidgets.filter(({ name }) => name === widgetName).map(({ id }) => id);

  it('passes the type of the journal, by which the forms are listed', async () => {
    expect((await setup([])).typeRef).toBe(TYPE);
  });

  it('passes the attributes of that type, from which display conditions are built', async () => {
    const attributes = [{ id: 'summary', name: 'Summary', type: 'TEXT' }];
    mockGetModelAttributes.mockResolvedValue(attributes);

    expect((await setup([])).modelAttributes).toEqual(attributes);
    // the items of the list keep the attributes they were first drawn with
    expect(mockSetWidgets.mock.calls[0][0].modelAttributes).toEqual(attributes);
    expect(mockGetModelAttributes).toHaveBeenCalledWith(TYPE);
  });

  it('offers one more `properties` widget under a new id, and only it', async () => {
    const props = await setup([
      { name: 'properties', id: 'properties', dndId: '1' },
      { name: 'comments', id: 'comments', dndId: '2' }
    ]);

    expect(getIds(props, 'properties')).toEqual([expect.not.stringMatching(/^properties$/)]);
    expect(getIds(props, 'comments')).toEqual(['comments']);
  });

  it('keeps the plain id for the first `properties` widget', async () => {
    expect(getIds(await setup([]), 'properties')).toEqual(['properties']);
  });

  it('gives a missing dndId to the stored widgets, or they could not be dragged', async () => {
    const { activeWidgets } = await setup([{ name: 'doc-preview' }]);

    expect(activeWidgets[0]).toEqual([{ name: 'doc-preview', dndId: expect.any(String) }]);
  });
});
