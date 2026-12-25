import Records from '@citeck/records-core';

import { KanbanApi } from '../kanban';

import { getWorkspaceId } from '@/helpers/urls.js';

jest.mock('@citeck/records-core', () => ({
  __esModule: true,
  default: { get: jest.fn(), query: jest.fn(), getRecordToEdit: jest.fn() }
}));

jest.mock('@/helpers/urls.js', () => ({ getWorkspaceId: jest.fn() }));

const OWN = { id: 'uiserv/board@ws-a:own', name: 'Own', workspace: 'ws-a' };
const FOREIGN = { id: 'uiserv/board@ws-b:foreign', name: 'Foreign', workspace: 'ws-b' };
const GLOBAL = { id: 'uiserv/board@global', name: 'Global', workspace: 'default' };
const UNREADABLE = { id: 'uiserv/board@ws-c:hidden', name: null, workspace: null };

describe('KanbanApi.getBoardList', () => {
  const load = jest.fn();
  const getIds = async () => (await new KanbanApi().getBoardList({ journalId: 'contracts' })).map(({ id }) => id);

  beforeEach(() => {
    jest.clearAllMocks();
    Records.get.mockReturnValue({ load });
    getWorkspaceId.mockReturnValue('ws-a');
  });

  it('requests the workspace of every board of the journal', async () => {
    load.mockResolvedValue([]);
    await getIds();

    expect(Records.get).toHaveBeenCalledWith('uiserv/rjournal@contracts');
    expect(load).toHaveBeenCalledWith('boardRefs[]{id:?id,name,workspace:workspaceRef?localId}![]', true);
  });

  it('drops the boards of other workspaces and puts the own ones before the global ones', async () => {
    load.mockResolvedValue([GLOBAL, FOREIGN, OWN]);

    expect(await getIds()).toEqual([OWN.id, GLOBAL.id]);
  });

  it('drops a board the user cannot read', async () => {
    load.mockResolvedValue([UNREADABLE, GLOBAL]);

    expect(await getIds()).toEqual([GLOBAL.id]);
  });

  it('is empty when the journal has only boards of other workspaces', async () => {
    load.mockResolvedValue([FOREIGN]);

    expect(await getIds()).toEqual([]);
  });

  it.each([[[]], [null], [undefined]])('is empty when the server answers %p', async answer => {
    load.mockResolvedValue(answer);

    expect(await getIds()).toEqual([]);
  });

  it('does not repeat the global boards in the default workspace', async () => {
    getWorkspaceId.mockReturnValue('default');
    load.mockResolvedValue([GLOBAL, OWN]);

    expect(await getIds()).toEqual([GLOBAL.id]);
  });

  it('keeps every board in the server order when workspaces are disabled', async () => {
    getWorkspaceId.mockReturnValue('');
    load.mockResolvedValue([GLOBAL, FOREIGN, OWN]);

    expect(await getIds()).toEqual([GLOBAL.id, FOREIGN.id, OWN.id]);
  });

  it('uses the workspace the request was started in', async () => {
    load.mockImplementation(async () => {
      getWorkspaceId.mockReturnValue('ws-b');
      return [FOREIGN, OWN];
    });

    expect(await getIds()).toEqual([OWN.id]);
  });

  it('passes a request failure on to the caller', async () => {
    load.mockRejectedValue(new Error('boom'));

    await expect(getIds()).rejects.toThrow('boom');
  });
});
