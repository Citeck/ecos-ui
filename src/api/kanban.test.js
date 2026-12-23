import Records from '@citeck/records-core';

import { KanbanApi, MAX_SWIMLANE_GROUPS } from './kanban';

const { SourcesId } = jest.requireActual('@citeck/constants');

jest.mock('@citeck/records-core', () => {
  const query = jest.fn(() => Promise.resolve({ records: [], totalCount: 0 }));
  const load = jest.fn(() => Promise.resolve([]));
  const get = jest.fn(() => ({ load }));
  const save = jest.fn(() => Promise.resolve({ id: 'move-card' }));
  const att = jest.fn();
  const getRecordToEdit = jest.fn(() => ({ att, save }));
  return { __esModule: true, default: { query, get, getRecordToEdit }, _mocks: { query, get, load, save, att, getRecordToEdit } };
});

describe('KanbanApi board-cards integration', () => {
  const api = new KanbanApi();
  afterEach(() => jest.clearAllMocks());

  it('getBoardCards builds a single board-cards query that hydrates cards inline', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    query.mockResolvedValueOnce({ records: [] });

    await api.getBoardCards({
      boardRef: 'uiserv/rboard@b1',
      columns: [{ id: 'OPEN', skipCount: 20, maxItems: 10 }],
      filter: { t: 'eq', att: 'a', val: 1 },
      maxItemsPerColumn: 10,
      grouping: '',
      attributes: { name: '.disp', cardId: '.id' }
    });

    expect(Records.query).toHaveBeenCalledWith(
      {
        sourceId: SourcesId.BOARD_CARDS,
        query: {
          board: 'uiserv/rboard@b1',
          columns: [{ id: 'OPEN', skipCount: 20, maxItems: 10 }],
          filter: { t: 'eq', att: 'a', val: 1 },
          maxItemsPerColumn: 10,
          grouping: ''
        },
        // order is workspaceScope=PRIVATE on the backend -> read is scoped to the current workspace
        workspaces: ['']
      },
      // cards hydrated inline in ONE request via the association; short aliases instead of the form keys,
      // id:?id keeps every record's ref
      { columnId: 'columnId', totalCount: 'totalCount?num', cards: 'cards[]{a0:.disp,a1:.id,id:?id}' }
    );
  });

  it('getBoardCards returns [{columnId,totalCount,records}] from the inline cards in one request', async () => {
    const { query, get } = jest.requireMock('@citeck/records-core')._mocks;
    query.mockResolvedValueOnce({
      records: [
        {
          columnId: 'OPEN',
          totalCount: 3,
          cards: [
            { id: 'src@c1', a0: 'one' },
            { id: 'src@c2', a0: 'two' }
          ]
        },
        { columnId: 'DONE', totalCount: 1, cards: [{ id: 'src@c3', a0: 'three' }] }
      ]
    });

    const result = await api.getBoardCards({
      boardRef: 'uiserv/rboard@b1',
      columns: null,
      maxItemsPerColumn: 10,
      attributes: { name: '.disp' }
    });

    // single request: no separate hydration round-trip
    expect(get).not.toHaveBeenCalled();
    expect(result).toEqual([
      {
        columnId: 'OPEN',
        totalCount: 3,
        records: [
          { id: 'src@c1', name: 'one' },
          { id: 'src@c2', name: 'two' }
        ]
      },
      { columnId: 'DONE', totalCount: 1, records: [{ id: 'src@c3', name: 'three' }] }
    ]);
  });

  it('getBoardCards always requests id:?id so each card keeps a distinct id (no dedup collapse)', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    query.mockResolvedValueOnce({ records: [] });

    await api.getBoardCards({ boardRef: 'uiserv/rboard@b1', attributes: { cardId: '.id' } });

    expect(query.mock.calls[0][1].cards).toContain('id:?id');
  });

  it.each(['docs:documents', 'edge__docs:documents', 'a,b', 'a\\b', 'items[]', 'a0'])(
    'getBoardCards never sends the key %s to the server and restores it in the records (COREDEV-723)',
    async key => {
      const { query } = jest.requireMock('@citeck/records-core')._mocks;
      query.mockResolvedValueOnce({
        records: [{ columnId: 'OPEN', totalCount: 1, cards: [{ id: 'src@c1', a0: 'one', a1: ['doc'] }] }]
      });

      const [column] = await api.getBoardCards({
        boardRef: 'uiserv/rboard@b1',
        attributes: { name: '.disp', [key]: '.atts(n:"x"){disp}' }
      });

      expect(query.mock.calls[0][1].cards).toBe('cards[]{a0:.disp,a1:.atts(n:"x"){disp},id:?id}');
      expect(column.records).toEqual([{ id: 'src@c1', name: 'one', [key]: ['doc'] }]);
    }
  );

  it('getBoardCards keeps the record ref when the form has a field with the key "id"', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    query.mockResolvedValueOnce({ records: [{ columnId: 'OPEN', totalCount: 1, cards: [{ id: 'src@c1', a0: 'form value' }] }] });

    const [column] = await api.getBoardCards({ boardRef: 'uiserv/rboard@b1', attributes: { id: '.disp' } });

    expect(column.records).toEqual([{ id: 'src@c1' }]);
  });

  it('moveCard mutates boards-service with move-card action and grouping', () => {
    const { att, save, getRecordToEdit } = jest.requireMock('@citeck/records-core')._mocks;
    api.moveCard({ boardRef: 'uiserv/rboard@b1', card: 'src@c1', column: 'DONE', afterCard: 'src@c2', grouping: 'priority' });
    expect(getRecordToEdit).toHaveBeenCalledWith(`${SourcesId.BOARDS_SERVICE}@`);
    expect(att).toHaveBeenCalledWith('action', 'move-card');
    expect(att).toHaveBeenCalledWith('config', {
      board: 'uiserv/rboard@b1',
      card: 'src@c1',
      column: 'DONE',
      afterCard: 'src@c2',
      grouping: 'priority',
      cards: [],
      // order is workspaceScope=PRIVATE on the backend -> workspace travels inside config
      workspace: ''
    });
    expect(save).toHaveBeenCalled();
  });

  it('getDistinctValues requests a bounded page of groups and drops empty predicates', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    const predicate = { t: 'eq', att: '_status', val: 'open' };
    query.mockResolvedValueOnce({ records: [{ id: 'high', label: 'High' }], totalCount: 1 });

    const records = await api.getDistinctValues({
      sourceId: 'src',
      attribute: 'priority',
      predicates: [predicate, null],
      workspaces: ['w']
    });

    expect(Records.query).toHaveBeenCalledWith(
      {
        sourceId: 'src',
        query: { t: 'and', v: [predicate] },
        language: 'predicate',
        workspaces: ['w'],
        groupBy: ['priority'],
        // an explicit page, not a silent post-hoc cut — the cut made column badges under-count
        page: { skipCount: 0, maxItems: MAX_SWIMLANE_GROUPS }
      },
      { id: 'priority?str', label: 'priority?disp' }
    );
    expect(records).toEqual([{ id: 'high', label: 'High' }]);
  });

  it('getDistinctValues warns when the server has more groups than the page', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    query.mockResolvedValueOnce({ records: [{ id: 'a' }, { id: 'b' }], totalCount: 5 });

    const records = await api.getDistinctValues({ sourceId: 'src', attribute: 'assignee', predicates: [], workspaces: ['w'] });

    expect(records).toHaveLength(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('assignee');
    warn.mockRestore();
  });

  it('getDistinctValues trusts the hasMore flag even when totalCount is not ahead', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    // groupBy queries disable total counting on the backend — hasMore is the authoritative flag
    query.mockResolvedValueOnce({ records: [{ id: 'a' }], totalCount: 1, hasMore: true });

    await api.getDistinctValues({ sourceId: 'src', attribute: 'priority', predicates: [], workspaces: ['w'] });

    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('getDistinctValues stays quiet when every group fits the page', async () => {
    const { query } = jest.requireMock('@citeck/records-core')._mocks;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    query.mockResolvedValueOnce({ records: [{ id: 'a' }], totalCount: 1 });

    await api.getDistinctValues({ sourceId: 'src', attribute: 'priority', predicates: [], workspaces: ['w'] });

    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
