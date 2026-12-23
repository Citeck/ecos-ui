import { render } from '@testing-library/react';
import React from 'react';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

import WidgetSettings from '../WidgetSettings';

const mockSetWidgets = jest.fn(() => null);

jest.mock('@/components/dashboard/DashboardSettings/parts/SetWidgets', () => ({
  __esModule: true,
  default: props => mockSetWidgets(props)
}));
jest.mock('@/services/pageTabs/PageTabList', () => ({ __esModule: true, default: { activeTabId: 'tab' } }));

const TYPE = 'emodel/type@ept-issue';

describe('widgets settings of a journal', () => {
  const setup = widgets => {
    window.history.replaceState({}, '', '/v2/journals?journalId=issues');
    const store = createStore(() => ({
      journals: { '[tab]-[issues]': { journalConfig: { id: 'issues', typeRef: TYPE }, widgetsConfig: { widgets: [widgets] } } }
    }));
    render(
      <Provider store={store}>
        <WidgetSettings />
      </Provider>
    );

    return mockSetWidgets.mock.calls[mockSetWidgets.mock.calls.length - 1][0];
  };

  const getIds = ({ availableWidgets }, widgetName) => availableWidgets.filter(({ name }) => name === widgetName).map(({ id }) => id);

  it('passes the type of the journal, by which the forms are listed', () => {
    expect(setup([]).typeRef).toBe(TYPE);
  });

  it('offers one more `properties` widget under a new id, and only it', () => {
    const props = setup([
      { name: 'properties', id: 'properties', dndId: '1' },
      { name: 'comments', id: 'comments', dndId: '2' }
    ]);

    expect(getIds(props, 'properties')).toEqual([expect.not.stringMatching(/^properties$/)]);
    expect(getIds(props, 'comments')).toEqual(['comments']);
  });

  it('keeps the plain id for the first `properties` widget', () => {
    expect(getIds(setup([]), 'properties')).toEqual(['properties']);
  });

  it('gives a missing dndId to the stored widgets, or they could not be dragged', () => {
    const { activeWidgets } = setup([{ name: 'doc-preview' }]);

    expect(activeWidgets[0]).toEqual([{ name: 'doc-preview', dndId: expect.any(String) }]);
  });
});
