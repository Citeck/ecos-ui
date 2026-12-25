import { DEFAULT_WORKSPACE_ID, SourcesId } from '@citeck/constants';
import Records from '@citeck/records-core';

import { getWorkspaceId } from '@/helpers/urls.js';

// Upper bound for swimlane groups. Each group costs one board-cards request per row, so the list has
// to stay bounded — but the bound is an explicit page (and a warning when the server has more),
// not a silent post-hoc cut of an unbounded answer, which used to make column badges under-count.
// Accepted trade-off: a high-cardinality grouping loads up to this many row requests (in bounded
// concurrent batches, see SWIMLANE_ROWS_CHUNK in sagas/kanban.js); loading rows lazily by viewport
// would remove the total-work cost but is out of scope for this fix.
export const MAX_SWIMLANE_GROUPS = 500;

export class KanbanApi {
  /**
   * Boards of the journal that belong to the current workspace, followed by the global ones.
   *
   * The server returns the boards of every workspace, and an administrator is allowed to read them
   * all, so the list is narrowed here (COREDEV-725). Boards of the current workspace go first because
   * the first item is the board opened by default. A board without a workspace is one the user
   * cannot read: for a readable board the server always fills it in, `default` for a global one.
   */
  async getBoardList({ journalId }) {
    // Read before the request: it comes from the page address, which may change while we wait.
    const workspaceId = getWorkspaceId();
    const boards =
      (await Records.get(`${SourcesId.RESOLVED_JOURNAL}@${journalId}`).load(
        'boardRefs[]{id:?id,name,workspace:workspaceRef?localId}![]',
        true
      )) || [];

    // Empty when workspaces are disabled: there is nothing to narrow the list by.
    if (!workspaceId) {
      return boards;
    }

    const ownBoards = boards.filter(({ workspace }) => workspace === workspaceId);

    if (workspaceId === DEFAULT_WORKSPACE_ID) {
      return ownBoards;
    }

    return [...ownBoards, ...boards.filter(({ workspace }) => workspace === DEFAULT_WORKSPACE_ID)];
  }

  getBoardConfig({ boardId = '' }) {
    const id = boardId.replace(SourcesId.BOARD, SourcesId.RESOLVED_BOARD);

    return Records.get(id).load(
      {
        actions: 'actions[]?id![]',
        cardFormRef: 'cardFormRef?id',
        columns: 'columns[]{id,name,hasSum?bool,sumAtt,additionalFilter?json}![]',
        journalRef: 'journalRef?id',
        name: 'name',
        disableTitle: 'disableTitle?bool!false',
        cardTitleTemplate: 'cardTitleTemplate?str!',
        cardFieldsLabelLayout: 'cardFieldsLabelLayout?str!TOP',
        typeRef: 'typeRef?id',
        readOnly: 'readOnly?bool!true'
      },
      true
    );
  }

  getTypeStatuses(typeRef) {
    return Records.get(typeRef).load('model.statuses{id,name}[]');
  }

  getBoardSettings(journalId) {
    return Records.query(
      {
        sourceId: SourcesId.PRESETS,
        query: { journalId, workspaces: [getWorkspaceId()] }
      },
      {
        name: '.disp',
        settings: 'settings?json'
      }
    ).then(result => result.records);
  }

  getDistinctValues({ sourceId, attribute, predicates, workspaces }) {
    return Records.query(
      {
        sourceId,
        query: {
          t: 'and',
          v: predicates.filter(Boolean)
        },
        language: 'predicate',
        workspaces,
        groupBy: [attribute],
        page: { skipCount: 0, maxItems: MAX_SWIMLANE_GROUPS }
      },
      {
        id: attribute + '?str',
        label: attribute + '?disp'
      }
    ).then(result => {
      const records = result.records || [];
      const totalCount = result.totalCount;
      const hasMore = result.hasMore || (typeof totalCount === 'number' && totalCount > records.length);

      if (hasMore) {
        // No group count in the message: with groupBy the backend disables total counting and
        // reports a synthetic totalCount, so only the fact of truncation is reliable.
        console.warn(
          `[kanban/getDistinctValues] grouping by "${attribute}": showing ${records.length} groups ` +
            `(limit ${MAX_SWIMLANE_GROUPS}), the server has more; records of the omitted groups are not counted in the column badges`
        );
      }

      return records;
    });
  }

  async getBoardCards({ boardRef, columns = null, filter = null, maxItemsPerColumn, grouping = '', attributes }) {
    // One request: board-cards returns the ordered cards per column AND hydrates each card inline via
    // the `cards` association (cards is List<EntityRef> on the backend, so `cards[]{...}` resolves them).
    // `id:?id` gives every record its ref as `id`: the attr map aliases the ref as `cardId`, but the
    // sagas dedup/key cards by `record.id` — without it all cards collapse to one.
    // Request the attributes under short aliases (a0, a1, …) and restore the original keys below: form
    // keys may hold `:`, `,` or `\`, and the server cuts such a name at the colon even when it is
    // escaped, so the value came back under a key no form field has (COREDEV-723).
    const attEntries = Object.entries(attributes || {});
    const inner = attEntries.map(([, schema], i) => `a${i}:${schema}`);
    const cardsAtt = `cards[]{${[...inner, 'id:?id'].join(',')}}`;

    const colRes = await Records.query(
      {
        sourceId: SourcesId.BOARD_CARDS,
        query: { board: boardRef, columns, filter, maxItemsPerColumn, grouping },
        // Card order is workspaceScope=PRIVATE on the backend; scope the read to the current workspace.
        workspaces: [getWorkspaceId()]
      },
      { columnId: 'columnId', totalCount: 'totalCount?num', cards: cardsAtt }
    );

    const restoreKeys = card => {
      const record = {};

      attEntries.forEach(([key], i) => {
        const alias = `a${i}`;

        if (card && alias in card) {
          record[key] = card[alias];
        }
      });

      // Last on purpose: a form field with the key `id` must not replace the record ref.
      record.id = card && card.id;

      return record;
    };

    return (colRes.records || []).map(c => ({
      columnId: c.columnId,
      totalCount: c.totalCount,
      records: (c.cards || []).map(restoreKeys)
    }));
  }

  moveCard({ boardRef, card, column, afterCard = null, grouping = '', cards = [] }) {
    const rec = Records.getRecordToEdit(`${SourcesId.BOARDS_SERVICE}@`);
    rec.att('action', 'move-card');
    // Workspace goes inside config (the sibling _workspace control-att isn't delivered to the
    // boards-service action DTO); order is workspaceScope=PRIVATE and scoped by it.
    // `cards` is the target column's refs in the order we render them — the service positions the
    // card within this list instead of re-fetching the column.
    rec.att('config', { board: boardRef, card, column, afterCard, grouping, cards, workspace: getWorkspaceId() });
    return rec.save();
  }
}
