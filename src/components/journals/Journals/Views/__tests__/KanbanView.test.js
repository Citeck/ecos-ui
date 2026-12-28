import { render, screen } from '@testing-library/react';
import React from 'react';

import ConnectedKanbanView from '../KanbanView';

// The Kanban board and its bar drag in dnd, record actions and the whole widget registry —
// none of that can (or needs to) load in jsdom for lifecycle-level tests.
jest.mock('../../Kanban', () => ({
  __esModule: true,
  default: () => null,
  Bar: () => null
}));

jest.mock('../../Kanban/SwimlaneGroupingDropdown', () => ({
  __esModule: true,
  default: () => null
}));

jest.mock('../../ViewTabs', () => ({
  __esModule: true,
  default: () => <div>view tabs</div>
}));

jest.mock('@/components/common/form', () => ({
  Dropdown: () => null
}));

const KanbanView = ConnectedKanbanView.WrappedComponent;

const BOARD_REF = 'uiserv/board@main';
const OTHER_BOARD_REF = 'uiserv/board@other';
const SCOPED_BOARD_REF = 'uiserv/board@ws-1:scoped';
const FOREIGN_BOARD_REF = 'uiserv/board@another-workspace:foreign';

const makeProps = (overrides = {}) => ({
  isActivePage: true,
  stateId: 'stateId',
  journalId: 'journal-1',
  urlParams: { viewMode: 'kanban', boardId: BOARD_REF },
  boardList: [{ id: BOARD_REF }, { id: OTHER_BOARD_REF }],
  boardConfig: { id: BOARD_REF },
  getJournalsData: jest.fn(),
  reloadBoardData: jest.fn(),
  getBoardData: jest.fn(),
  ...overrides
});

const createInstance = props => {
  const instance = new KanbanView(props);

  instance.state = { isClose: false };
  instance.requestedBoardId = props.boardConfig && props.boardConfig.id;
  instance.setState = jest.fn((partial, cb) => {
    instance.state = { ...instance.state, ...partial };
    cb && cb();
  });

  return instance;
};

describe('KanbanView componentDidUpdate', () => {
  it('on return to the page tab dispatches one silent reload even when prevProps.urlParams describe another tab', () => {
    const props = makeProps();
    const instance = createInstance(props);
    const prevProps = {
      ...props,
      isActivePage: false,
      // Another tab's URL: every kanban-related param differs from the current one
      urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF, search: 'other-tab-search', journalSettingId: 'other-template' }
    };

    instance.componentDidUpdate(prevProps);

    expect(props.reloadBoardData).toHaveBeenCalledTimes(1);
    expect(props.reloadBoardData).toHaveBeenCalledWith({ silent: true });
    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
  });

  it('on return to the page tab with identical urlParams (kanban -> kanban switch) still dispatches the silent reload', () => {
    const props = makeProps();
    const instance = createInstance(props);
    const prevProps = { ...props, isActivePage: false };

    instance.componentDidUpdate(prevProps);

    expect(props.reloadBoardData).toHaveBeenCalledTimes(1);
    expect(props.reloadBoardData).toHaveBeenCalledWith({ silent: true });
    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
  });

  it('on a genuine search change of the active tab dispatches a silent reload', () => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: BOARD_REF, search: 'new' } });
    const instance = createInstance(props);
    const prevProps = { ...props, urlParams: { viewMode: 'kanban', boardId: BOARD_REF, search: 'old' } };

    instance.componentDidUpdate(prevProps);

    expect(props.reloadBoardData).toHaveBeenCalledTimes(1);
    expect(props.reloadBoardData).toHaveBeenCalledWith({ silent: true });
    expect(props.getBoardData).not.toHaveBeenCalled();
  });

  it('on a genuine boardId change of the active tab reopens the board and requests its data', () => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF } });
    const instance = createInstance(props);
    const prevProps = { ...props, urlParams: { viewMode: 'kanban', boardId: BOARD_REF } };

    instance.componentDidUpdate(prevProps);

    expect(instance.setState).toHaveBeenCalledWith({ isClose: false }, expect.any(Function));
    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(OTHER_BOARD_REF, '');
    expect(props.reloadBoardData).not.toHaveBeenCalled();
  });

  it.each([
    ['the journal has no suitable board', false],
    ['the board list is still loading', undefined]
  ])('does not open a linked board while %s', (_, isEnabled) => {
    const props = makeProps({
      isEnabled,
      boardList: undefined,
      boardConfig: undefined,
      urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF }
    });
    const instance = createInstance(props);

    instance.state = { isClose: true };
    instance.componentDidUpdate({ ...props, urlParams: { viewMode: 'kanban' } });

    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
  });

  it('opens the linked board as soon as the board list is loaded', () => {
    const props = makeProps({ isEnabled: true, boardConfig: undefined, urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF } });
    const instance = createInstance(props);

    instance.state = { isClose: true };
    instance.componentDidUpdate({ ...props, isEnabled: undefined, boardList: undefined });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(OTHER_BOARD_REF, '');
  });

  it.each([
    ['its local id', 'other', OTHER_BOARD_REF],
    ['its local id with a workspace', 'ws-1:scoped', SCOPED_BOARD_REF],
    ['the local id of a board that is not in the list', 'unknown', BOARD_REF]
  ])('opens the board the address names by %s', (_, boardId, expected) => {
    const props = makeProps({
      boardList: [{ id: BOARD_REF }, { id: OTHER_BOARD_REF }, { id: SCOPED_BOARD_REF }],
      boardConfig: undefined,
      urlParams: { viewMode: 'kanban', boardId }
    });
    const instance = createInstance(props);

    instance.state = { isClose: true };
    instance.componentDidUpdate({ ...props, boardList: undefined });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(expected, '');
  });

  it('closes the board when the list becomes empty, and opens one again once there is any', () => {
    const props = makeProps();
    const instance = createInstance(props);
    const emptyProps = { ...props, boardList: [] };

    instance.props = emptyProps;
    instance.componentDidUpdate(props);

    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(instance.state.isClose).toBe(true);

    instance.componentDidUpdate({ ...emptyProps, isActivePage: false });
    instance.componentDidUpdate({ ...emptyProps, urlParams: { ...props.urlParams, search: 'other' } });
    expect(props.reloadBoardData).not.toHaveBeenCalled();

    instance.props = props;
    instance.componentDidUpdate(emptyProps);

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(BOARD_REF, '');
  });

  it('opens the default board when the address names a board of another workspace', () => {
    const props = makeProps({ boardConfig: undefined, urlParams: { viewMode: 'kanban', boardId: FOREIGN_BOARD_REF } });
    const instance = createInstance(props);

    instance.state = { isClose: true };
    instance.componentDidUpdate({ ...props, boardList: undefined });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(BOARD_REF, '');
  });

  it('keeps the opened default board when a link to a board of another workspace is followed', () => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: FOREIGN_BOARD_REF } });
    const instance = createInstance(props);

    instance.componentDidUpdate({ ...props, urlParams: { viewMode: 'kanban', boardId: BOARD_REF } });

    expect(props.getBoardData).not.toHaveBeenCalled();
  });

  it('returns to the default board when a link to a board of another workspace replaces another board', () => {
    const props = makeProps({ boardConfig: { id: OTHER_BOARD_REF }, urlParams: { viewMode: 'kanban', boardId: FOREIGN_BOARD_REF } });
    const instance = createInstance(props);

    instance.componentDidUpdate({ ...props, urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF } });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(BOARD_REF, '');
  });

  it('opens the board of the address when it changes while another board is still loading', () => {
    // The user picked OTHER, its config has not arrived yet, so the store still holds the first board
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: FOREIGN_BOARD_REF } });
    const instance = createInstance(props);

    instance.requestedBoardId = OTHER_BOARD_REF;
    instance.componentDidUpdate({ ...props, urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF } });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(BOARD_REF, '');
  });

  it.each([
    ['a board of another workspace', FOREIGN_BOARD_REF],
    ['another board of the list', BOARD_REF]
  ])('on return to the page tab by a link to %s opens the board of the address', (_, boardId) => {
    const props = makeProps({ boardConfig: { id: OTHER_BOARD_REF }, urlParams: { viewMode: 'kanban', boardId } });
    const instance = createInstance(props);

    instance.componentDidUpdate({ ...props, isActivePage: false });

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
    expect(props.getBoardData).toHaveBeenCalledWith(BOARD_REF, '');
    // The full load replaces the in-place refresh of the board being left
    expect(props.reloadBoardData).not.toHaveBeenCalled();
  });

  it('requests a board once while it is loading', () => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: OTHER_BOARD_REF } });
    const instance = createInstance(props);

    instance.componentDidUpdate({ ...props, urlParams: { viewMode: 'kanban', boardId: BOARD_REF } });
    instance.componentDidUpdate(props);

    expect(props.getBoardData).toHaveBeenCalledTimes(1);
  });

  it('on a genuine templateId change of the active tab closes the board', () => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId: BOARD_REF, journalSettingId: 'template-2' } });
    const instance = createInstance(props);
    const prevProps = { ...props, urlParams: { viewMode: 'kanban', boardId: BOARD_REF, journalSettingId: 'template-1' } };

    instance.componentDidUpdate(prevProps);

    expect(instance.setState).toHaveBeenCalledWith({ isClose: true });
    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(props.reloadBoardData).not.toHaveBeenCalled();
  });

  it('does nothing on a no-change update of the active tab', () => {
    const props = makeProps();
    const instance = createInstance(props);
    const prevProps = { ...props };

    instance.componentDidUpdate(prevProps);

    expect(props.reloadBoardData).not.toHaveBeenCalled();
    expect(props.getBoardData).not.toHaveBeenCalled();
    expect(props.getJournalsData).not.toHaveBeenCalled();
    expect(instance.setState).not.toHaveBeenCalled();
  });
});

describe('KanbanView without a board to show', () => {
  const renderView = overrides =>
    render(
      <KanbanView
        {...makeProps({ viewMode: 'kanban', boardList: undefined, boardConfig: undefined, ...overrides })}
        UnavailableView={() => <div>unavailable</div>}
      />
    );

  it('explains that the view is unavailable and lets the user choose another one', () => {
    renderView({ isEnabled: false });

    expect(screen.getByText('unavailable')).toBeTruthy();
    expect(screen.getByText('view tabs')).toBeTruthy();
  });

  it('shows nothing until the board list is loaded', () => {
    const { container } = renderView({ isEnabled: undefined });

    expect(container.innerHTML).toBe('');
  });

  it('shows nothing while another view of the journal is open', () => {
    const { container } = renderView({ isEnabled: false, viewMode: 'table' });

    expect(container.innerHTML).toBe('');
  });
});

describe('KanbanView board selection', () => {
  it.each([
    ['named by the full reference', BOARD_REF],
    ['named by the local id', 'main'],
    ['not named by the address', undefined]
  ])('picking the open board, %s, starts no loading that nothing would end', (_, boardId) => {
    const props = makeProps({ urlParams: { viewMode: 'kanban', boardId }, selectBoardId: jest.fn() });
    const instance = createInstance(props);

    instance.handleChangeBoard({ id: BOARD_REF });
    expect(props.selectBoardId).not.toHaveBeenCalled();

    instance.handleChangeBoard({ id: OTHER_BOARD_REF });
    expect(props.selectBoardId).toHaveBeenCalledWith(OTHER_BOARD_REF);
  });
});
