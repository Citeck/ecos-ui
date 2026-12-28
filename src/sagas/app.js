import { SourcesId, URL } from '@citeck/constants';
import { replace } from 'connected-react-router';
import get from 'lodash/get';
import isBoolean from 'lodash/isBoolean';
import isFunction from 'lodash/isFunction';
import isPlainObject from 'lodash/isPlainObject';
import isString from 'lodash/isString';
import omit from 'lodash/omit';
import lodashSet from 'lodash/set';
import queryString from 'query-string';
import { call, put, select, takeEvery, takeLatest } from 'redux-saga/effects';

import {
  backPageFromTransitionsHistory,
  getAppEdition,
  getDashboardEditable,
  getWidgetEditable,
  getFooter,
  getSeparateActionListForQuery,
  initAppFailure,
  initAppRequest,
  initAppSettings,
  initAppSuccess,
  setAppEdition,
  setDashboardEditable,
  setWidgetEditable,
  setFooter,
  setHomeLink,
  setLeftMenuEditable,
  setRedirectToNewUi,
  setSeparateActionListForQuery,
  setAllowToCreateWorkspace
} from '@/actions/app';
import { registerEventListeners } from '@/actions/customEvent';
import { getMenuConfig, setMenuConfig } from '@/actions/menu';
import { deleteTab } from '@/actions/pageTabs';
import { setNewUIAvailableStatus, validateUserFailure, validateUserSuccess } from '@/actions/user';
import { detectMobileDevice, setJournalsPagination } from '@/actions/view';
import { getWorkspaces, setBlockedCurrentWorkspace, setDefaultWorkspace } from '@/actions/workspaces';
import { OrgStructApi } from '@/api/orgStruct';
import { addWorkspaceToSearch, resolveLinkWorkspaceId } from '@/helpers/linkWorkspace';
import { getWorkspaceId } from '@/helpers/urls';
import { getCurrentUserName, getEnabledWorkspaces } from '@/helpers/util';
import { selectWorkspaces } from '@/selectors/workspaces';
import PageService from '@/services/PageService';
import AuthorityService from '@/services/authrority/AuthorityService';
import { isManagerCurrentUser } from '@/services/authrority/authorityApi';
import ConfigService, {
  DEFAULT_WORKSPACE,
  WORKSPACES_ENABLED,
  FOOTER_CONTENT,
  HOME_LINK_URL,
  JOURNALS_PAGINATION,
  WORKSPACES_ALLOW_CREATE
} from '@/services/config/ConfigService';
import PageTabList from '@/services/pageTabs/PageTabList';

/**
 * Attributes loaded for the current user when the app starts.
 *
 * `OrgStructApi.userAttributes` describes an authority in the orgstruct tree, where `fullName` is
 * the authority name — the login. The app's user state means the person's display name by
 * `fullName` and the header renders it (AvatarBtn, UserMenu), so that alias must not reach
 * `UserApi.getUserData`, which lets the caller's attributes override its own (COREDEV-384).
 *
 * Read lazily: `api/orgStruct` sits in an import cycle, so it may still be initializing when this
 * module is evaluated.
 */
export const getCurrentUserAttributes = () => omit(OrgStructApi.userAttributes, ['fullName']);

/**
 * Puts the workspace of the opened object into an address that names none (COREDEV-856).
 *
 * Must run before anything reads the current workspace: the menu, the tabs and the check for a
 * blocked workspace all take it from the address, and without `ws` there they get the default one.
 */
function* openLinkInObjectWorkspace() {
  const { pathname, search, hash } = window.location;
  const workspaceId = yield call(resolveLinkWorkspaceId, pathname, search);

  if (workspaceId) {
    yield put(replace(pathname + addWorkspaceToSearch(search, workspaceId) + hash));
  }
}

export function* initApp({ api }, { payload }) {
  try {
    let isAuthenticated = false;
    let hasError = false;

    try {
      const { query } = queryString.parseUrl(window.location.href);

      const userResponse = yield call(api.user.getUserData, getCurrentUserAttributes());
      const isAllowToCreateWorkspace = yield ConfigService.getValue(WORKSPACES_ALLOW_CREATE);

      const defaultWorkspace = yield ConfigService.getValue(DEFAULT_WORKSPACE);
      const isWorkspacesEnabled = yield ConfigService.getValue(WORKSPACES_ENABLED);
      // Loaded before any journal renders: the journals page sizes its first request from it
      const journalsPagination = yield ConfigService.getValue(JOURNALS_PAGINATION);

      if (isAllowToCreateWorkspace || get(userResponse, 'payload.isAdmin', false)) {
        yield put(setAllowToCreateWorkspace(true));
      }

      if (isString(defaultWorkspace)) {
        yield put(setDefaultWorkspace(defaultWorkspace));
      }

      if (isPlainObject(journalsPagination)) {
        yield put(setJournalsPagination(journalsPagination));
      }

      if (isWorkspacesEnabled) {
        yield put(getWorkspaces());
      }

      if (!userResponse.success) {
        hasError = true;
        yield put(validateUserFailure());
      } else {
        isAuthenticated = true;
        yield put(validateUserSuccess(userResponse.payload));

        // TODO remove in future: see src/helpers/util.js getCurrentUserName()
        lodashSet(window, 'Citeck.constants.USERNAME', get(userResponse.payload, 'userName'));
        lodashSet(window, 'Citeck.constants.FIRSTNAME', get(userResponse.payload, 'firstName'));
        lodashSet(window, 'Citeck.constants.CURRENT_USER', userResponse.payload);
        lodashSet(window, 'Citeck.navigator.WORKSPACES_ENABLED', isWorkspacesEnabled);
        lodashSet(window, 'Citeck.navigator.DEFAULT_WORKSPACE', defaultWorkspace || `user$${getCurrentUserName()}`);

        if (get(window, 'Citeck.navigator.WORKSPACES_ENABLED', false)) {
          yield* openLinkInObjectWorkspace();
          lodashSet(window, 'Citeck.navigator.WORKSPACE', getWorkspaceId());
        }
      }

      if (isWorkspacesEnabled) {
        const wsId = get(query, 'ws') || getWorkspaceId(defaultWorkspace || `user$${getCurrentUserName()}`);
        const workspace = yield call(api.workspaces.getWorkspace, `${SourcesId.WORKSPACE}@${wsId}`);

        if (isBoolean(get(workspace, 'isCurrentUserMember'))) {
          yield put(setBlockedCurrentWorkspace(workspace));
        }
      }

      yield put(setNewUIAvailableStatus(true));

      const isForceOldUserDashboardEnabled = yield call(api.app.isForceOldUserDashboardEnabled);

      if (!hasError) {
        yield put(setRedirectToNewUi(!isForceOldUserDashboardEnabled));

        const homeLink = yield ConfigService.getValue(HOME_LINK_URL);

        yield put(setHomeLink(homeLink));
      }
    } catch (e) {
      if (e.message === 'User is disabled') {
        alert('User is disabled');
      }
      console.error('[initApp saga] error inner', e);
      yield put(validateUserFailure());
    }

    yield put(detectMobileDevice());

    if (hasError) {
      yield put(initAppFailure());
    } else {
      yield put(initAppSuccess());
    }

    payload && isFunction(payload.onRender) && payload.onRender(isAuthenticated);
  } catch (e) {
    console.error('[app saga] initApp error', e);
    yield put(initAppFailure());
  }
}

export function* fetchAppSettings() {
  try {
    yield put(getMenuConfig());
    yield put(getDashboardEditable());
    yield put(getWidgetEditable());
    yield put(getAppEdition());
    yield put(getFooter());
    yield put(getSeparateActionListForQuery());
    yield put(registerEventListeners());
  } catch (e) {
    console.error('[app saga] fetchAppSettings error', e);
  }
}

export function* sagaRedirectToLoginPage({ api }) {
  try {
    const url = yield call(api.app.getLoginPageUrl);

    if (url && url !== window.location.pathname) {
      window.open(url, '_self');
      return;
    }

    if (!url) {
      const reloadCount = parseInt(sessionStorage.getItem('loginRedirectReloadCount') || '0', 10);
      const maxReloadAttempts = 3;

      if (reloadCount < maxReloadAttempts) {
        sessionStorage.setItem('loginRedirectReloadCount', (reloadCount + 1).toString());

        setTimeout(() => {
          window.location.reload();
        }, 1000);
      } else {
        sessionStorage.removeItem('loginRedirectReloadCount');
        console.error('[app saga] Maximum reload attempts reached. Unable to redirect to login page.');
      }
    }
  } catch (e) {
    console.error('[app saga] sagaRedirectToLoginPage error', e);

    const reloadCount = parseInt(sessionStorage.getItem('loginRedirectReloadCount') || '0', 10);
    const maxReloadAttempts = 3;

    if (reloadCount < maxReloadAttempts) {
      sessionStorage.setItem('loginRedirectReloadCount', (reloadCount + 1).toString());
      setTimeout(() => {
        window.location.reload();
      }, 1000);
    } else {
      sessionStorage.removeItem('loginRedirectReloadCount');
    }
  }
}

export function* fetchDashboardEditable({ api }) {
  try {
    const username = getCurrentUserName();
    const editable = yield call(api.app.isDashboardEditable, { username });

    if (getEnabledWorkspaces()) {
      const wsId = getWorkspaceId();
      const workspaces = yield select(state => selectWorkspaces(state));

      if (wsId && workspaces && workspaces.length) {
        const currentWs = workspaces.find(ws => ws && ws.id && ws.id === wsId);

        if (currentWs) {
          yield put(setDashboardEditable(get(currentWs, 'isCurrentUserManager') || editable));
          return;
        }
      }
    }

    yield put(setDashboardEditable(editable));
  } catch (e) {
    console.error('[app saga] fetchDashboardEditable error', e);
  }
}

export function* fetchWidgetEditable({ api }) {
  try {
    const username = getCurrentUserName();
    const editable = yield call(api.app.isWidgetEditable, { username });

    yield put(setWidgetEditable(editable));
  } catch (e) {
    console.error('[app saga] fetchWidgetEditable error', e);
  }
}

export function* fetchAppEdition({ api }) {
  try {
    const edition = yield call(api.app.getAppEdition);
    yield put(setAppEdition(edition));
  } catch (e) {
    console.error('[app saga] fetchAppEdition error', e);
  }
}

export function* fetchLeftMenuEditable() {
  try {
    const state = yield select();
    const workspaces = selectWorkspaces(state);
    const wsId = getWorkspaceId();

    const isAdmin = get(state, 'user.isAdmin', false);
    const menuVersion = get(state, 'menu.version', 0);
    const workspacesEnabled = get(window, 'Citeck.navigator.WORKSPACES_ENABLED', false);

    let isEditable = isAdmin && menuVersion > 0;

    if (workspacesEnabled) {
      const isCurrentUserManager = yield call(isManagerCurrentUser);

      isEditable = (isAdmin || isCurrentUserManager) && menuVersion > 0;
    }

    yield put(setLeftMenuEditable(isEditable));
  } catch (e) {
    console.error('[app saga] fetchLeftMenuEditable error', e);
  }
}

export function* fetchFooter() {
  try {
    let footer = yield ConfigService.getValue(FOOTER_CONTENT);
    if (footer) {
      yield put(setFooter(footer));
    }
  } catch (e) {
    console.error('[app saga] fetchFooter error', e);
  }
}

function* sagaBackFromHistory() {
  try {
    const isShowTabs = yield select(state => get(state, 'pageTabs.isShow'));

    if (!isShowTabs) {
      window.history.length > 1 ? window.history.back() : PageService.changeUrlLink(URL.DASHBOARD);
    } else {
      const activeTab = PageTabList.activeTab;
      if (activeTab.id && PageTabList.tabs.some(tab => tab.id !== activeTab.id && tab.workspace === activeTab.workspace)) {
        yield put(deleteTab(activeTab));
        return;
      }

      const location = yield select(state => state.router.location);
      const subsidiaryLink = location ? location.pathname + location.search : window.location.href;
      const pageUrl = PageService.extractWhereLinkOpen({ subsidiaryLink }) || URL.DASHBOARD;

      PageService.changeUrlLink(pageUrl, { reopen: true });
    }
  } catch (e) {
    console.error('[app saga] sagaBackFromHistory error', e);
  }
}

function* fetchGetSeparateActionListForQuery({ api }) {
  try {
    const flag = yield call(api.app.getSeparateActionListForQuery);
    yield put(setSeparateActionListForQuery(flag));
  } catch (e) {
    console.error('[app saga] fetchGetSeparateActionListForQuery error', e);
  }
}

function* appSaga(ea) {
  yield takeLatest(initAppRequest().type, initApp, ea);

  yield takeEvery(initAppSettings().type, fetchAppSettings, ea);
  yield takeEvery(getDashboardEditable().type, fetchDashboardEditable, ea);
  yield takeEvery(getWidgetEditable().type, fetchWidgetEditable, ea);
  yield takeEvery(getAppEdition().type, fetchAppEdition, ea);
  yield takeEvery([setMenuConfig().type], fetchLeftMenuEditable, ea);
  yield takeEvery(getFooter().type, fetchFooter, ea);
  yield takeEvery(backPageFromTransitionsHistory().type, sagaBackFromHistory, ea);
  yield takeEvery(validateUserFailure().type, sagaRedirectToLoginPage, ea);
  yield takeEvery(getSeparateActionListForQuery().type, fetchGetSeparateActionListForQuery, ea);
}

export default appSaga;
