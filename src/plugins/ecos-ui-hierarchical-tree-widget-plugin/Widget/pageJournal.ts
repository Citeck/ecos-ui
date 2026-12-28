import { JournalUrlParams as JUP } from '@citeck/constants';
import get from 'lodash/get';

import { getSearchParams } from '@/helpers/urls';
import PageTabList from '@/services/pageTabs/PageTabList';
import { RootState } from '@/types/store';

/**
 * The journal of the page a widget belongs to. The address bar follows the active tab, so a widget
 * of a hidden tab must not take the journal from it: it would show, and offer to edit, the
 * categories of another journal (COREDEV-880). The address kept in the store may come from another
 * tab as well, hence the check against `stateId`, which holds the journal the page was opened with.
 *
 * `undefined` - not a journal page; an empty string - the journal of the page is not known yet.
 */
export const getPageJournalId = (state: RootState, stateId?: string): string | undefined => {
  const page = stateId ? get(state, ['journals', stateId]) : undefined;

  if (!stateId || !page) {
    return undefined;
  }

  const addressId = String(get(getSearchParams(), JUP.JOURNAL_ID, ''));
  const ownId = [get(page, ['url', JUP.JOURNAL_ID]), addressId].find(id => id && stateId.includes(`[${id}]`));

  if (ownId) {
    return ownId;
  }

  // A page opened without a journal gets one later, and `stateId` does not know it.
  const activeTabId = PageTabList.activeTabId;

  return !activeTabId || stateId.includes(`[${activeTabId}]`) ? addressId : '';
};
