jest.mock('@/helpers/util', () => ({
  __esModule: true,
  ...jest.requireActual('@/helpers/util'),
  getEnabledWorkspaces: jest.fn(() => true)
}));

import Records, { configure, getConfig } from '@citeck/records-core';

import { addWorkspaceToSearch, getLinkTargetRefs, resolveLinkWorkspaceId } from '../linkWorkspace';

import { getEnabledWorkspaces } from '@/helpers/util';

const FAIL = 'fail';
const HANG = 'hang';

/**
 * Stands in for the server behind the real Records API, which turns failed requests into nulls and
 * remembers every answer — both matter here. `records` are attributes by ref (or FAIL, or HANG),
 * `members` are the workspaces of the user.
 */
const http = jest.fn();
const mockServer = (records, members = []) => {
  const answer = (ref, att) => {
    if (att.startsWith('isCurrentUserMember')) {
      return members.includes(ref.replace('emodel/workspace@', ''));
    }

    return att === '_notExists?bool!' ? !records[ref] : (records[ref]?.[att] ?? null);
  };

  http.mockImplementation(async (url, { body }) => {
    if (body.records.some(ref => records[ref] === HANG)) {
      return new Promise(() => {});
    }

    const ok = !body.records.some(ref => records[ref] === FAIL);

    return {
      ok,
      statusText: ok ? 'OK' : 'Server error',
      json: async () =>
        ok
          ? { records: body.records.map(id => ({ id, attributes: Object.fromEntries(body.attributes.map(a => [a, answer(id, a)])) })) }
          : {}
    };
  });
};

const requestedRefs = () => http.mock.calls.flatMap(([, { body }]) => body.records);

describe('getLinkTargetRefs', () => {
  it('orders the objects of a link from the most specific one', () => {
    const search = '?journalId=j1&recordRef=emodel/doc@1&viewMode=kanban&boardId=uiserv/board@b1';

    expect(getLinkTargetRefs('/v2/journals', search)).toEqual(['uiserv/board@b1', 'emodel/doc@1', 'uiserv/rjournal@j1']);
  });

  it('accepts a board and a journal both with and without their source', () => {
    expect(getLinkTargetRefs('/v2/journals', '?journalId=uiserv/journal@j1&boardId=b1')).toEqual(['uiserv/board@b1', 'uiserv/rjournal@j1']);
  });

  it('keeps a workspace-scoped local id whole', () => {
    expect(getLinkTargetRefs('/v2/journals', '?journalId=type$ws-1:deal')).toEqual(['uiserv/rjournal@type$ws-1:deal']);
  });

  it('cuts the edit alias and adds the prefix of an alfresco node', () => {
    expect(getLinkTargetRefs('/v2/dashboard', '?recordRef=emodel/doc@1-alias-2')).toEqual(['emodel/doc@1']);
    expect(getLinkTargetRefs('/v2/dashboard', '?recordRef=workspace://SpacesStore/id')).toEqual(['alfresco/@workspace://SpacesStore/id']);
  });

  it('ignores a ref with no local id', () => {
    expect(getLinkTargetRefs('/v2/dashboard', '?recordRef=emodel/doc@')).toEqual([]);
  });

  it('knows the pages that show an object', () => {
    const search = '?recordRef=eproc/bpmn-def@p1';

    ['/v2/dashboard', '/v2/dashboard/', '/v2/journals', '/v2/bpmn-editor', '/v2/dmn-editor'].forEach(pathname => {
      expect(getLinkTargetRefs(pathname, search)).toHaveLength(1);
    });
    ['/v2/admin', '/v2/orgstructure', '/v2/bpmn-process', '/v2', '/'].forEach(pathname => {
      expect(getLinkTargetRefs(pathname, search)).toEqual([]);
    });
  });
});

describe('addWorkspaceToSearch', () => {
  it('keeps the encoded parameters of the link as they are', () => {
    const params = 'journalId=j1&search=R%26D%23team&from=10%3A00%2B03&viewMode=kanban';
    const search = addWorkspaceToSearch(`?${params}`, 'user$admin');

    expect(search).toBe(`?ws=user%24admin&${params}`);
    expect(new URLSearchParams(search).get('ws')).toBe('user$admin');
    expect(new URLSearchParams(search).get('search')).toBe('R&D#team');
  });

  it('replaces an empty `ws` and nothing that merely looks like it', () => {
    expect(addWorkspaceToSearch('?ws=&wsName=a&recordRef=emodel/doc@1', 'ws-1')).toBe('?ws=ws-1&wsName=a&recordRef=emodel/doc@1');
  });
});

describe('resolveLinkWorkspaceId', () => {
  let originalConfig;

  beforeEach(() => {
    originalConfig = getConfig();
    configure({ ...originalConfig, http });
    http.mockReset();
    // The cases below ask Records themselves, and it remembers the answers from one case to another
    Records.forget(['emodel/doc@1', 'emodel/workspace@ws-1']);
    getEnabledWorkspaces.mockReturnValue(true);
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.useRealTimers();
    console.error.mockRestore();
    configure(originalConfig);
  });

  it('sends no request when there is nothing to resolve', async () => {
    mockServer({});

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?ws=ws-2&recordRef=emodel/doc@1')).resolves.toBe('');
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '')).resolves.toBe('');
    getEnabledWorkspaces.mockReturnValue(false);
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');

    expect(http).not.toHaveBeenCalled();
  });

  it('opens a record in its workspace, an empty `ws` counting as none', async () => {
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' } }, ['ws-1']);

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('ws-1');
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?ws=&recordRef=emodel/doc@1')).resolves.toBe('ws-1');
  });

  it('does not take a business attribute named `workspace` for the workspace of a record', async () => {
    mockServer({ 'emodel/doc@1': { 'workspace?str': 'ws-1' } }, ['ws-1']);

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');
  });

  it('opens a journal, a board and a process in the workspace kept in `workspace`', async () => {
    const own = { 'workspace?str': 'ws-1' };
    mockServer({ 'uiserv/rjournal@j1': own, 'uiserv/board@b1': own, 'eproc/bpmn-def@p1': own }, ['ws-1']);

    await expect(resolveLinkWorkspaceId('/v2/journals', '?journalId=j1')).resolves.toBe('ws-1');
    await expect(resolveLinkWorkspaceId('/v2/journals', '?journalId=global&boardId=uiserv/board@b1')).resolves.toBe('ws-1');
    await expect(resolveLinkWorkspaceId('/v2/bpmn-editor', '?recordRef=eproc/bpmn-def@p1')).resolves.toBe('ws-1');
  });

  it('prefers the board to the record and the record to the journal', async () => {
    const records = {
      'uiserv/board@b1': { 'workspace?str': 'ws-board' },
      'emodel/doc@1': { '_workspace?localId': 'ws-record' },
      'uiserv/rjournal@j1': { 'workspace?str': 'ws-journal' }
    };
    const members = ['ws-board', 'ws-record', 'ws-journal'];
    const search = '?journalId=j1&recordRef=emodel/doc@1&boardId=uiserv/board@b1';

    mockServer(records, members);
    await expect(resolveLinkWorkspaceId('/v2/journals', search)).resolves.toBe('ws-board');

    // A global board says nothing about the workspace, so the next object decides
    mockServer({ ...records, 'uiserv/board@b1': { 'workspace?str': 'default' } }, members);
    await expect(resolveLinkWorkspaceId('/v2/journals', search)).resolves.toBe('ws-record');
  });

  it('opens a task in the workspace of its document, not of its process', async () => {
    mockServer(
      {
        'eproc/wftask@1': { 'workspace?str': 'default', 'documentRef._workspace?localId': 'ws-1' },
        'eproc/wftask@2': { 'workspace?str': 'ws-2' }
      },
      ['ws-1', 'ws-2']
    );

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=eproc/wftask@1')).resolves.toBe('ws-1');
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=eproc/wftask@2')).resolves.toBe('ws-2');
  });

  it('follows a record moved to another workspace', async () => {
    mockServer({ 'emodel/doc@old': { '_movedToRef._workspace?localId': 'ws-new' } }, ['ws-new']);

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@old')).resolves.toBe('ws-new');
  });

  it('resolves nothing for a global or a deleted object and does not ask for membership', async () => {
    mockServer({ 'uiserv/rjournal@j1': { 'workspace?str': 'default' } });

    await expect(resolveLinkWorkspaceId('/v2/journals', '?journalId=j1')).resolves.toBe('');
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@deleted')).resolves.toBe('');
    expect(requestedRefs()).toEqual(['uiserv/rjournal@j1', 'emodel/doc@deleted']);
  });

  it('resolves nothing when the user is not a member of the workspace', async () => {
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' } }, ['ws-2']);

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');
  });

  it('resolves nothing when the object fails to load', async () => {
    mockServer({ 'emodel/doc@1': FAIL });

    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');
  });

  it('does not guess by a less specific object when a more specific one fails to load', async () => {
    const own = { 'workspace?str': 'ws-1' };
    const search = '?journalId=j1&recordRef=emodel/doc@1';

    mockServer({ 'emodel/doc@1': FAIL, 'uiserv/rjournal@j1': own }, ['ws-1']);
    await expect(resolveLinkWorkspaceId('/v2/journals', search)).resolves.toBe('');

    // The other way round the answer is already known
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' }, 'uiserv/rjournal@j1': FAIL }, ['ws-1']);
    await expect(resolveLinkWorkspaceId('/v2/journals', search)).resolves.toBe('ws-1');
  });

  it('leaves no failed answer behind for the pages that ask again', async () => {
    const doc = { '_workspace?localId': 'ws-1' };

    mockServer({ 'emodel/doc@1': doc, 'emodel/workspace@ws-1': FAIL }, ['ws-1']);
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');
    mockServer({ 'emodel/doc@1': FAIL });
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');

    mockServer({ 'emodel/doc@1': doc }, ['ws-1']);
    await expect(Records.get('emodel/doc@1').load('_workspace?localId')).resolves.toBe('ws-1');
    await expect(Records.get('emodel/workspace@ws-1').load('isCurrentUserMember?bool')).resolves.toBe(true);
    await expect(Records.get('emodel/workspace@ws-1').load('isCurrentUserMember?bool!')).resolves.toBe(true);
  });

  it('sees the workspace after the user has joined it', async () => {
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' } });
    await expect(resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1')).resolves.toBe('');

    mockServer({}, ['ws-1']);
    await expect(Records.get('emodel/workspace@ws-1').load('isCurrentUserMember?bool!')).resolves.toBe(true);
  });

  it('does not wait for the objects that no longer matter', async () => {
    jest.useFakeTimers();
    mockServer({ 'uiserv/board@b1': { 'workspace?str': 'ws-1' }, 'emodel/doc@1': HANG }, ['ws-1']);

    const result = resolveLinkWorkspaceId('/v2/journals', '?recordRef=emodel/doc@1&boardId=uiserv/board@b1');
    await jest.advanceTimersByTimeAsync(1000);

    await expect(Promise.race([result, 'still waiting'])).resolves.toBe('ws-1');
  });

  it('asks nothing more when the object answers after the timeout', async () => {
    jest.useFakeTimers();
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' } }, ['ws-1']);
    const answer = http.getMockImplementation();
    http.mockImplementation(async (...args) => {
      await new Promise(done => setTimeout(done, 6000));
      return answer(...args);
    });

    const result = resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1');
    await jest.advanceTimersByTimeAsync(20000);

    await expect(result).resolves.toBe('');
    expect(requestedRefs()).toEqual(['emodel/doc@1']);
  });

  it.each([
    ['the object', { 'emodel/doc@1': HANG }],
    ['its workspace', { 'emodel/doc@1': { '_workspace?localId': 'ws-1' }, 'emodel/workspace@ws-1': HANG }]
  ])('does not hold the application when the request for %s hangs', async (name, records) => {
    jest.useFakeTimers();
    mockServer(records);

    const result = resolveLinkWorkspaceId('/v2/dashboard', '?recordRef=emodel/doc@1');
    await jest.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBe('');

    // Whoever asks next sends a request of its own instead of waiting for the one that hangs
    jest.useRealTimers();
    mockServer({ 'emodel/doc@1': { '_workspace?localId': 'ws-1' } }, ['ws-1']);
    await expect(Records.get('emodel/doc@1').load('_workspace?localId')).resolves.toBe('ws-1');
    await expect(Records.get('emodel/workspace@ws-1').load('isCurrentUserMember?bool')).resolves.toBe(true);
  });
});
