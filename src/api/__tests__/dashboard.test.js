// The orgstructure page looks its dashboards up in the `orgstructure` scope. With a person picked it
// is a dashboard of the person type that differs from the one of the person's profile; with nobody
// picked it is the page's own dashboard type, `orgstructure-dashboard`.

jest.mock('@citeck/records-core', () => ({
  __esModule: true,
  default: { get: jest.fn(), queryOne: jest.fn() }
}));

import { EmodelTypes } from '@citeck/constants';
import Records from '@citeck/records-core';

import { DashboardApi } from '../dashboard';

const PERSON = 'emodel/person@ivan';
const PERSON_TYPE = 'emodel/type@person';

describe('DashboardApi.getDashboardByRecordRef', () => {
  const api = new DashboardApi();
  let citeck;

  // The api keeps a module-level cache keyed by the user, so every case runs as a user of its own
  const openAs = (user, url) => {
    window.Citeck = { ...window.Citeck, constants: { ...window.Citeck.constants, USERNAME: user } };
    window.history.replaceState({}, '', url);
  };

  // Records.queryOne is called twice: for the type key ('typeRef?id') and for the dashboard itself
  const dashboardQueries = () => Records.queryOne.mock.calls.filter(([, atts]) => atts !== 'typeRef?id').map(([{ query }]) => query);
  const keyQueries = () => Records.queryOne.mock.calls.filter(([, atts]) => atts === 'typeRef?id').map(([{ query }]) => query);

  beforeAll(() => {
    citeck = window.Citeck;
    window.Citeck = { ...citeck };
  });

  afterAll(() => {
    window.Citeck = citeck;
  });

  beforeEach(() => {
    jest.clearAllMocks();

    Records.get.mockReturnValue({ load: jest.fn().mockResolvedValue(PERSON_TYPE) });
    Records.queryOne.mockImplementation((request, atts) => {
      if (atts === 'typeRef?id') {
        return Promise.resolve(request.query.typeRef);
      }

      return Promise.resolve({ id: request.query.scope === 'orgstructure' ? 'orgstructure-dashboard-of-person' : 'profile-dashboard' });
    });
  });

  it('with nobody picked on the orgstructure page, asks for the orgstructure dashboard type in the orgstructure scope', async () => {
    openAs('user-without-pick', '/v2/orgstructure');

    await api.getDashboardByRecordRef('');

    expect(dashboardQueries()).toEqual([
      {
        typeRef: EmodelTypes.ORGSTRUCTURE_DASHBOARD,
        authority: 'user-without-pick',
        scope: 'orgstructure'
      }
    ]);
  });

  it('with a person picked on the orgstructure page, asks for the person type in the orgstructure scope', async () => {
    openAs('user-with-pick', `/v2/orgstructure?recordRef=${PERSON}`);

    await api.getDashboardByRecordRef(PERSON);

    expect(dashboardQueries()).toEqual([
      {
        typeRef: PERSON_TYPE,
        authority: 'user-with-pick',
        recordRef: PERSON,
        scope: 'orgstructure'
      }
    ]);
  });

  // The key lookup only decides the cache entry, but it has to ask for the dashboard that is then loaded
  it('looks the key up with the same type and scope as the dashboard on the orgstructure page', async () => {
    openAs('user-key-without-pick', '/v2/orgstructure');
    await api.getDashboardByRecordRef('');

    openAs('user-key-with-pick', `/v2/orgstructure?recordRef=${PERSON}`);
    await api.getDashboardByRecordRef(PERSON);

    expect(keyQueries()).toEqual([
      {
        typeRef: EmodelTypes.ORGSTRUCTURE_DASHBOARD,
        authority: 'user-key-without-pick',
        recordRef: '',
        scope: 'orgstructure'
      },
      {
        typeRef: PERSON_TYPE,
        authority: 'user-key-with-pick',
        recordRef: PERSON,
        scope: 'orgstructure'
      }
    ]);
  });

  it('does not hand the dashboard of a profile to the same person opened in the orgstructure, nor back', async () => {
    const user = 'user-visiting-both';

    openAs(user, `/v2/dashboard?recordRef=${PERSON}`);
    expect(await api.getDashboardByRecordRef(PERSON)).toEqual({ id: 'profile-dashboard' });

    openAs(user, `/v2/orgstructure?recordRef=${PERSON}`);
    expect(await api.getDashboardByRecordRef(PERSON)).toEqual({ id: 'orgstructure-dashboard-of-person' });

    openAs(user, `/v2/dashboard?recordRef=${PERSON}`);
    expect(await api.getDashboardByRecordRef(PERSON)).toEqual({ id: 'profile-dashboard' });
  });
});

describe('DashboardApi attributes and display conditions', () => {
  const api = new DashboardApi();
  const ATTRIBUTES = [{ id: 'summary', name: 'Summary', type: 'TEXT' }];
  let load;
  let consoleError;

  beforeEach(() => {
    jest.clearAllMocks();
    load = jest.fn().mockResolvedValue(ATTRIBUTES);
    Records.get.mockReturnValue({ load });
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => consoleError.mockRestore());

  it.each(['emodel/type@ept-issue', 'ept-issue'])('loads the attributes of the type %s, the inherited ones included', async ref => {
    expect(await api.getModelAttributes(ref)).toEqual(ATTRIBUTES);
    expect(Records.get).toHaveBeenCalledWith('emodel/type@ept-issue');
    expect(load).toHaveBeenCalledWith(expect.stringMatching(/^resolvedModel\.attributes\[]\{id,name,type,.*options:.*journalId:/));
  });

  it('has no attributes without a type or when the request fails', async () => {
    expect(await api.getModelAttributes(undefined)).toEqual([]);
    expect(Records.get).not.toHaveBeenCalled();

    load.mockRejectedValue(new Error('no'));
    expect(await api.getModelAttributes('ept-issue')).toEqual([]);
  });

  it('builds the links of a journal widget from the attributes of the journal', async () => {
    load.mockResolvedValueOnce([...ATTRIBUTES, { id: 'project', name: 'Project', type: 'ASSOC' }]);
    load.mockResolvedValueOnce({ project: 'projects' });

    expect(await api.getLinkedAttributesWithJournal('ept-issue', 'issues')).toEqual([{ label: 'Project', value: 'project' }]);
    expect(load.mock.calls[0][0]).toBe('typeRef.model.attributes[]{id,name,type}');
    expect(Records.get.mock.calls[0][0]).toMatch(/journal@issues$/);
  });

  it('checks a list of conditions as a whole and not by the first of them', async () => {
    const conditions = [
      { t: 'eq', att: 'a', val: '1' },
      { t: 'eq', att: 'b', val: '2' }
    ];
    Records.queryOne.mockResolvedValue(false);

    expect(await DashboardApi.getIsAvailableWidget('emodel/ept-issue@1', JSON.stringify(conditions))).toBe(false);
    expect(Records.queryOne.mock.calls[0][0].query).toEqual({
      record: 'emodel/ept-issue@1',
      predicate: { t: 'and', val: conditions }
    });
  });

  it('keeps the widgets whose condition is met and those without one', async () => {
    const widget = (id, widgetDisplayCondition) => ({ id, props: { config: { widgetDisplayCondition } } });
    const condition = val => ({ t: 'eq', att: 'summary', val });
    Records.queryOne.mockImplementation(({ query }) =>
      query.predicate.val === 'fail' ? Promise.reject(new Error('no')) : Promise.resolve(query.predicate.val === 'met')
    );
    const widgets = [
      { id: 'plain' },
      widget('met', condition('met')),
      widget('string', JSON.stringify(condition('met'))),
      widget('not-met', condition('other')),
      widget('failed', condition('fail')),
      widget('broken', '{')
    ];

    expect((await api.getFilteredWidgets(widgets, { recordRef: 'r@1' })).map(({ id }) => id)).toEqual(['plain', 'met', 'string']);
  });
});
