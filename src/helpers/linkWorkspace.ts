import { DEFAULT_WORKSPACE_ID, JournalUrlParams, KanbanUrlParams, SourcesId, URL as Urls } from '@citeck/constants';
import Records from '@citeck/records-core';

import { stripRecordRefAlias } from '@/components/ai/AIAssistant/utils';
import { getRefWithAlfrescoPrefix, parseJournalId } from '@/helpers/ref';
import { getEnabledWorkspaces } from '@/helpers/util';

/** Pages that show the object named in the link; the admin section lives in a workspace of its own. */
const OBJECT_PAGES: string[] = [Urls.DASHBOARD, Urls.JOURNAL, Urls.BPMN_EDITOR, Urls.CMMN_EDITOR, Urls.DMN_EDITOR, Urls.CAMEL_DSL_EDITOR];

const TASK_SOURCES: string[] = [SourcesId.TASK, SourcesId.PROC_TASK, SourcesId.PROC_HISTORIC_TASK];

/** Applications whose records are artifacts: they answer an empty `_workspace` and keep it in `workspace`. */
const ARTIFACT_APPS = ['uiserv/', 'eproc/'];

/** The application does not render until the workspace is known, so a stuck service must not hold it. */
const RESOLVE_TIMEOUT_MS = 5000;

/**
 * Refs of the objects a link points to, the most specific one first: board, record, journal.
 */
export function getLinkTargetRefs(pathname: string, search: string): string[] {
  if (!OBJECT_PAGES.includes(pathname.replace(/\/+$/, ''))) {
    return [];
  }

  const params = new URLSearchParams(search);
  const boardId = params.get(KanbanUrlParams.BOARD_ID);
  const recordRef = getRefWithAlfrescoPrefix(stripRecordRefAlias(params.get(JournalUrlParams.RECORD_REF)));
  const journalId = params.get(JournalUrlParams.JOURNAL_ID);

  return [boardId && (boardId.includes('@') ? boardId : `${SourcesId.BOARD}@${boardId}`), recordRef, parseJournalId(journalId)].filter(
    // A ref with no local id ("emodel/task@") names nothing that could have a workspace
    (ref): ref is string => !!ref && !ref.endsWith('@')
  );
}

/**
 * Workspace of a single object: an empty string for a global one, null when it could not be loaded.
 */
async function loadObjectWorkspaceId(ref: string): Promise<string | null> {
  const isTask = TASK_SOURCES.includes(ref.split('@')[0]);
  const isArtifact = ARTIFACT_APPS.some(app => ref.startsWith(app));

  const attributes: Record<string, string> = {
    // Records turns a failed request into nulls. This one is never null in an answer of the server,
    // which is what tells a failure from an object without a workspace
    answered: '_notExists?bool!',
    own: '_workspace?localId',
    // A record moved to another workspace is opened by its old ref and redirected to the new one
    moved: '_movedToRef._workspace?localId',
    // A task of a global process reports `default`, although its document belongs to a workspace
    ...(isTask && { document: 'documentRef._workspace?localId' }),
    ...(isArtifact && { artifact: 'workspace?str' })
  };

  const loaded = await Records.get(ref).load(attributes);

  if (typeof loaded.answered !== 'boolean') {
    return null;
  }

  return [loaded.own, loaded.moved, loaded.document, loaded.artifact].find(id => id && id !== DEFAULT_WORKSPACE_ID) || '';
}

/** One attempt to resolve a link: the refs it has read, and whether the application still waits for it. */
interface Attempt {
  usedRefs: string[];
  isOver: boolean;
}

async function resolve(attempt: Attempt): Promise<string> {
  // All objects are requested at once, but only the ones that matter are waited for
  const loads = attempt.usedRefs.map(ref => loadObjectWorkspaceId(ref).catch(() => null));
  let workspaceId: string | null = '';

  for (const load of loads) {
    workspaceId = await load;

    // The first object that is not global decides, and so does the first one that failed to load:
    // the workspace of a less specific object would be a guess
    if (workspaceId !== '') {
      break;
    }
  }

  // A late answer must not start a request whose result nobody would drop from Records
  if (!workspaceId || attempt.isOver) {
    return '';
  }

  const workspaceRef = `${SourcesId.WORKSPACE}@${workspaceId}`;
  attempt.usedRefs.push(workspaceRef);

  const isMember = await Records.get(workspaceRef).load('isCurrentUserMember?bool');

  return isMember === true ? workspaceId : '';
}

/**
 * Workspace a link without the `ws` parameter has to be opened in: the one its object belongs to.
 *
 * Returns an empty string — "open it where such links have always opened" — when the link names its
 * workspace itself or points to no object, when the object is global, and when the workspace cannot
 * be determined or the user is not a member of it.
 */
export async function resolveLinkWorkspaceId(pathname: string, search: string): Promise<string> {
  if (!getEnabledWorkspaces() || new URLSearchParams(search).get('ws')) {
    return '';
  }

  const refs = getLinkTargetRefs(pathname, search);

  if (!refs.length) {
    return '';
  }

  const attempt: Attempt = { usedRefs: refs, isOver: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>(done => {
    timer = setTimeout(() => done(''), RESOLVE_TIMEOUT_MS);
  });

  try {
    return await Promise.race([resolve(attempt), timeout]);
  } catch (e) {
    console.error('[resolveLinkWorkspaceId] cannot resolve the workspace of the link', e);
    return '';
  } finally {
    clearTimeout(timer);
    attempt.isOver = true;
    // Records remembers a failed and even a pending answer for the life of the page. Left there, it
    // would deny access to a page that asks again, or keep it waiting for the request that hangs
    Records.forget(attempt.usedRefs);
  }
}

/**
 * Search string of a link with the workspace added and every other parameter left exactly as it is.
 *
 * `getUrlWithWorkspace` will not do: it decodes the parameters it has serialized, so an encoded `&`,
 * `#` or `+` inside a search or a filter would break the address.
 */
export function addWorkspaceToSearch(search: string, workspaceId: string): string {
  const params = search
    .replace(/^\?/, '')
    .split('&')
    .filter(param => param && !/^ws(=|$)/.test(param));

  return `?${[`ws=${encodeURIComponent(workspaceId)}`, ...params].join('&')}`;
}
