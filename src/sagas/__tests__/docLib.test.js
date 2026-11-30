import { DocLibUrlParams, SourcesId } from '@citeck/constants';
import clone from 'lodash/clone';
import { runSaga } from 'redux-saga';

import {
  loadFolderData,
  initSidebar,
  loadFilesViewerData,
  setFolderId,
  setGroupActions,
  setIsDocLibEnabled,
  setIsGroupActionsReady,
  setSearchText,
  setSidebarIsReady
} from '../../actions/docLib';
import DocLibService from '@/components/journals/Journals/DocLib/DocLibService';
import JournalsService from '@/components/journals/Journals/service/journalsService';
import { wrapArgs } from '../../helpers/redux';
import { t } from '../../helpers/util';
import { NotificationManager } from '@/services/notifications';
import {
  loadDocumentLibrarySettings,
  sagaCreateNode,
  sagaExecGroupAction,
  sagaGetTypeRef,
  sagaInitDocumentLibrary,
  sagaInitDocumentLibrarySidebar,
  sagaInitGroupActions,
  sagaSetParentItem
} from '../docLib';

const journalId = 'testJournalId';
const typeRef = 'testTypeRef';
const stateId = 'testStateId';
const rootId = 'testRootId';
const dirType = 'testDirType';
const fileType = 'testFileType';
const w = wrapArgs(stateId);

const fakeState = {
  journals: {
    [stateId]: {
      url: {}
    }
  },
  documentLibrary: {
    [stateId]: {
      rootId: ''
    }
  }
};

console.error = jest.fn();

afterEach(() => {
  jest.clearAllMocks();
});

beforeEach(() => {
  console.error.mockClear();
});

describe('docLib sagas tests', () => {
  describe('sagaSetParentItem', () => {
    const item = { id: 'folder', title: 'Folder', type: 'DIR' };
    let getParent;
    let changeParent;
    let dispatched;
    const move = (parent = 'target', movingItem = item) =>
      runSaga(
        { dispatch: action => dispatched.push(action), getState: () => ({ documentLibrary: { [stateId]: { rootId } } }) },
        sagaSetParentItem,
        { stateId, w },
        { payload: { item: movingItem, parent } }
      ).done;

    beforeEach(() => {
      dispatched = [];
      getParent = jest.spyOn(DocLibService, 'getParent').mockImplementation(async id => ({ folder: 'source', target: 'root' })[id] || null);
      changeParent = jest.spyOn(DocLibService, 'changeParent').mockResolvedValue({});
      jest.spyOn(DocLibService, 'loadNode').mockResolvedValue({ id: 'target', title: 'Target', nodeType: 'DIR' });
      jest.spyOn(DocLibService, 'getChildren').mockResolvedValue({ records: [] });
      jest.spyOn(NotificationManager, 'success').mockImplementation(() => {});
      jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    });

    afterEach(() => jest.restoreAllMocks());

    it('moves a folder and refreshes tree, files and breadcrumbs', async () => {
      await move();
      expect(changeParent).toHaveBeenCalledWith('folder', 'target', 'Folder');
      expect(dispatched).toEqual([initSidebar(w()), loadFilesViewerData(w()), loadFolderData(w())]);
      expect(NotificationManager.success).toHaveBeenCalledTimes(1);
    });

    it.each(['DIR', 'FILE'])('moves %s to the known virtual root without a nodeType', async type => {
      DocLibService.loadNode.mockResolvedValue({ id: rootId, title: 'Library' });
      await move(rootId, { ...item, type });
      expect(changeParent).toHaveBeenCalledWith(item.id, rootId, item.title);
      expect(dispatched).toEqual([initSidebar(w()), loadFilesViewerData(w()), loadFolderData(w())]);
      expect(getParent).toHaveBeenCalledTimes(1);
    });

    it('does not move the root itself', async () => {
      await move('target', { ...item, id: rootId });
      expect(getParent).not.toHaveBeenCalled();
      expect(changeParent).not.toHaveBeenCalled();
    });

    it('does nothing when the record is already in the root', async () => {
      getParent.mockResolvedValue(rootId);
      await move(rootId);
      expect(changeParent).not.toHaveBeenCalled();
      expect(DocLibService.getChildren).not.toHaveBeenCalled();
    });

    it.each(['folder', 'source'])('ignores self/current-parent drops (%s)', async parent => {
      await move(parent);
      expect(changeParent).not.toHaveBeenCalled();
      expect(DocLibService.getChildren).not.toHaveBeenCalled();
      expect(NotificationManager.success).not.toHaveBeenCalled();
    });

    it('blocks moving into descendants even beyond the breadcrumb depth limit', async () => {
      getParent.mockImplementation(async id => {
        if (id === 'folder') return 'source';
        if (id === 'target') return 'ancestor-25';
        const depth = Number(id.split('-')[1]);
        return depth > 0 ? `ancestor-${depth - 1}` : 'folder';
      });
      await move();
      expect(getParent).toHaveBeenCalledWith('ancestor-0');
      expect(changeParent).not.toHaveBeenCalled();
      expect(NotificationManager.error).toHaveBeenCalledTimes(1);
    });

    it('stops on an already cyclic destination hierarchy', async () => {
      getParent.mockImplementation(async id => (id === 'folder' ? 'source' : 'target'));
      await move();
      expect(getParent).toHaveBeenCalledTimes(2);
      expect(changeParent).not.toHaveBeenCalled();
    });

    it.each(['FILE', undefined])('rejects a non-directory destination (%s)', async nodeType => {
      DocLibService.loadNode.mockResolvedValue({ nodeType });
      await move();
      expect(changeParent).not.toHaveBeenCalled();
    });

    it('reports a failed move without showing success or refreshing the tree', async () => {
      changeParent.mockRejectedValue(new Error('Permission denied'));
      await move();
      expect(NotificationManager.error).toHaveBeenCalledWith('Permission denied');
      expect(NotificationManager.success).not.toHaveBeenCalled();
      expect(dispatched).toEqual([]);
    });
  });

  describe('sagaGetTypeRef saga', () => {
    it('should set isDocLibEnabled=false if typeRef is empty', async () => {
      const dispatched = [];
      const getTypeRefSpy = jest.spyOn(DocLibService, 'getTypeRef').mockResolvedValue(null);

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaGetTypeRef,
        { stateId, w },
        { payload: { journalId } }
      ).done;

      expect(getTypeRefSpy).toHaveBeenCalledTimes(1);
      expect(dispatched[0]).toEqual(setIsDocLibEnabled(w(false)));
    });

    it('should set isDocLibEnabled and typeRef saga', async () => {
      const dispatched = [];
      const getTypeRefSpy = jest.spyOn(DocLibService, 'getTypeRef').mockResolvedValue(typeRef);
      const isDocLibEnabledSpy = jest.spyOn(DocLibService, 'isDocLibEnabled').mockResolvedValue(true);

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaGetTypeRef,
        { stateId, w },
        { payload: { journalId } }
      ).done;

      expect(getTypeRefSpy).toHaveBeenCalledTimes(1);
      expect(getTypeRefSpy).toHaveBeenCalledWith(journalId);
      expect(isDocLibEnabledSpy).toHaveBeenCalled();
      expect(isDocLibEnabledSpy).toHaveBeenCalledWith(typeRef);
      expect(dispatched.length).toEqual(3);
    });
  });

  describe('loadDocumentLibrarySettings saga', () => {
    it('should done loadDocumentLibrarySettings saga', async () => {
      const dispatched = [];
      const getFileTypeRefsSpy = jest.spyOn(DocLibService, 'getFileTypeRefs').mockResolvedValue([fileType]);
      const getDirTypeRefSpy = jest.spyOn(DocLibService, 'getDirTypeRef').mockResolvedValue(dirType);
      const getCreateVariantsSpy = jest.spyOn(DocLibService, 'getCreateVariants').mockResolvedValue([]);
      const getRootIdSpy = jest.spyOn(DocLibService, 'getRootId').mockResolvedValue(rootId);

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        loadDocumentLibrarySettings,
        typeRef,
        w
      ).done;

      expect(getFileTypeRefsSpy).toHaveBeenCalled();
      expect(getFileTypeRefsSpy).toHaveBeenCalledWith(typeRef);
      expect(getDirTypeRefSpy).toHaveBeenCalled();
      expect(getDirTypeRefSpy).toHaveBeenCalledWith(typeRef);
      expect(getCreateVariantsSpy).toHaveBeenCalled();
      expect(getCreateVariantsSpy).toHaveBeenCalledWith(dirType, [fileType]);
      expect(getRootIdSpy).toHaveBeenCalled();
      expect(getRootIdSpy).toHaveBeenCalledWith(typeRef);
      expect(dispatched.length).toBe(4);
    });
  });

  describe('sagaInitDocumentLibrary saga', () => {
    it('should set folderId=rootId if No "folderId" url-parameter', async () => {
      const dispatched = [];
      const thisState = clone(fakeState);
      thisState.documentLibrary[stateId].rootId = rootId;
      thisState.documentLibrary[stateId].typeRef = typeRef;

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => thisState
        },
        sagaInitDocumentLibrary,
        { stateId, w }
      ).done;

      const setFolderIdAction = dispatched.find(item => item.type === setFolderId().type);
      expect(setFolderIdAction.payload).toEqual(w(rootId));
    });

    it(`should set folderId from "${DocLibUrlParams.FOLDER_ID}" url-parameter`, async () => {
      const dispatched = [];
      const thisState = clone(fakeState);
      thisState.journals[stateId].url[DocLibUrlParams.FOLDER_ID] = 'folder1';

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => thisState
        },
        sagaInitDocumentLibrary,
        { stateId, w }
      ).done;

      const setFolderIdAction = dispatched.find(item => item.type === setFolderId().type);
      expect(setFolderIdAction.payload).toEqual(w('folder1'));
    });

    it(`should set searchText from "${DocLibUrlParams.SEARCH}" url-parameter`, async () => {
      const dispatched = [];
      const thisState = clone(fakeState);
      thisState.journals[stateId].url[DocLibUrlParams.SEARCH] = 'search text';

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => thisState
        },
        sagaInitDocumentLibrary,
        { stateId, w }
      ).done;

      const setSearchTextAction = dispatched.find(item => item.type === setSearchText().type);
      expect(setSearchTextAction.payload).toEqual(w('search text'));
    });

    it('should put loadFolderData', async () => {
      const dispatched = [];

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => fakeState
        },
        sagaInitDocumentLibrary,
        { stateId, w }
      ).done;

      const loadFolderDataAction = dispatched.findIndex(item => item.type === loadFolderData().type);
      expect(loadFolderDataAction).not.toEqual(-1);
    });
  });

  describe('sagaInitDocumentLibrarySidebar saga', () => {
    it('should done sagaInitDocumentLibrarySidebar', async () => {
      const dispatched = [];
      const thisState = clone(fakeState);
      thisState.documentLibrary[stateId].rootId = rootId;
      thisState.documentLibrary[stateId].typeRef = typeRef;

      const unfoldedItems = ['unfoldedItem1', 'unfoldedItem2', 'unfoldedItem3'];

      const getFolderTitleSpy = jest.spyOn(DocLibService, 'getFolderTitle').mockResolvedValue('Folder 1');
      const loadUnfoldedFoldersSpy = jest.spyOn(DocLibService, 'loadUnfoldedFolders').mockResolvedValue(unfoldedItems);
      const getChildrenDirsSpy = jest.spyOn(DocLibService, 'getChildrenDirs').mockResolvedValue([]);
      const removeUnfoldedItemSpy = jest.spyOn(DocLibService, 'removeUnfoldedItem').mockResolvedValue([]);

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => thisState
        },
        sagaInitDocumentLibrarySidebar,
        { stateId, w }
      ).done;

      expect(getFolderTitleSpy).toHaveBeenCalledTimes(1);
      expect(getFolderTitleSpy).toHaveBeenCalledWith(rootId);

      expect(loadUnfoldedFoldersSpy).toHaveBeenCalledTimes(1);
      expect(loadUnfoldedFoldersSpy).toHaveBeenCalledWith(typeRef);

      expect(getChildrenDirsSpy).toHaveBeenCalledTimes(unfoldedItems.length);

      // remove all unfoldedItems, because getChildrenDirsSpy always returns mockResolvedValue([])
      expect(removeUnfoldedItemSpy).toHaveBeenCalledTimes(unfoldedItems.length);

      const setSidebarIsReadyActions = dispatched.filter(item => item.type === setSidebarIsReady().type);
      expect(setSidebarIsReadyActions.length).toBe(2);
      expect(setSidebarIsReadyActions[0].payload).toEqual(w(false));
      expect(setSidebarIsReadyActions[1].payload).toEqual(w(true));
    });
  });

  describe('sagaInitGroupActions saga', () => {
    it('should set empty group actions if no selected items', async () => {
      const dispatched = [];

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaInitGroupActions,
        { stateId, w },
        { payload: [] }
      ).done;

      expect(dispatched[0]).toEqual(setGroupActions(w({})));
      expect(dispatched[1]).toEqual(setIsGroupActionsReady(w(true)));
    });

    it('should done sagaInitGroupActions', async () => {
      const dispatched = [];

      const selectedItems = ['item1', 'item2'];
      const actions = { forRecord: {}, forRecords: {}, forQuery: {} };
      const getRecordActionsSpy = jest.spyOn(JournalsService, 'getRecordActions').mockResolvedValue(actions);

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaInitGroupActions,
        { stateId, w, skipDelay: true },
        { payload: selectedItems }
      ).done;

      expect(dispatched[0]).toEqual(setIsGroupActionsReady(w(false)));
      expect(dispatched[dispatched.length - 1]).toEqual(setIsGroupActionsReady(w(true)));

      expect(getRecordActionsSpy).toHaveBeenCalledTimes(1);
    });

    it('should handle exception', async () => {
      const dispatched = [];

      const selectedItems = ['item1', 'item2'];
      const getRecordActionsSpy = jest
        .spyOn(JournalsService, 'getRecordActions')
        .mockRejectedValue(new Error('JournalsService.getRecordActions error'));

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaInitGroupActions,
        { stateId, w, skipDelay: true },
        { payload: selectedItems }
      ).done;

      expect(getRecordActionsSpy).toHaveBeenCalledTimes(1);
      expect(console.error).toHaveBeenCalledTimes(1);

      expect(dispatched[dispatched.length - 1]).toEqual(setIsGroupActionsReady(w(true)));
    });
  });

  describe('sagaExecGroupAction saga', () => {
    it('should done sagaExecGroupAction', async () => {
      const dispatched = [];
      const selected = ['selectedItem1', 'selectedItem2'];
      const thisState = clone(fakeState);
      const journalId = 'test-journal';
      thisState.documentLibrary[stateId] = { fileViewer: { selected }, journalId };

      const api = {
        recordActions: {
          executeAction: jest.fn().mockResolvedValue([])
        }
      };

      await runSaga(
        {
          dispatch: action => dispatched.push(action),
          getState: () => thisState
        },
        sagaExecGroupAction,
        {
          api,
          stateId,
          w
        },
        { payload: {} }
      ).done;

      expect(api.recordActions.executeAction).toHaveBeenCalledTimes(1);
      expect(api.recordActions.executeAction).toHaveBeenCalledWith({ action: {}, records: selected, context: { journalId } });
    });

    it('should handle exception', async () => {
      const dispatched = [];

      await runSaga(
        {
          dispatch: action => dispatched.push(action)
        },
        sagaExecGroupAction,
        {
          api: {
            recordActions: {
              executeAction: jest.fn().mockRejectedValue(new Error('api.recordActions.executeAction error'))
            }
          },
          stateId,
          w
        },
        { payload: {} }
      ).done;

      expect(console.error).toHaveBeenCalledTimes(1);
    });
  });

  // @todo add tests for other docLib sagas

  describe('sagaCreateNode saga', () => {
    const createState = {
      documentLibrary: {
        [stateId]: {
          rootId,
          folderId: rootId,
          folderTitle: 'Root',
          fileViewer: { items: [] }
        }
      }
    };
    const createVariant = { nodeType: 'DIR', typeRef: dirType };
    const submission = { name: 'New folder' };
    const genericText = t('document-library.error.create.other', { message: t('document-library.child-name.folder2') });

    // COREDEV-466: Records throws the gateway's records-error text; it must reach the user
    it('shows the server text under the generic title when createChild rejects', async () => {
      const serverText = 'Folder name must be unique';
      jest.spyOn(DocLibService, 'createChild').mockRejectedValue(new Error(serverText));
      const errorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});

      await runSaga(
        { dispatch: () => {}, getState: () => createState },
        sagaCreateNode,
        { api: {}, stateId, w },
        {
          payload: { createVariant, submission }
        }
      ).done;

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(serverText, genericText);
    });

    it('keeps the bare generic text when the rejection carries no message', async () => {
      jest.spyOn(DocLibService, 'createChild').mockRejectedValue(new Error(''));
      const errorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});

      await runSaga(
        { dispatch: () => {}, getState: () => createState },
        sagaCreateNode,
        { api: {}, stateId, w },
        {
          payload: { createVariant, submission }
        }
      ).done;

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(genericText);
    });

    it('keeps the dedicated permissions text for "Permission Denied"', async () => {
      jest.spyOn(DocLibService, 'createChild').mockRejectedValue(new Error('Permission Denied: doclib'));
      const errorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});

      await runSaga(
        { dispatch: () => {}, getState: () => createState },
        sagaCreateNode,
        { api: {}, stateId, w },
        {
          payload: { createVariant, submission }
        }
      ).done;

      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenCalledWith(
        t('document-library.error.create.permissions-dined', { message: t('document-library.child-name.folder') })
      );
    });
  });
});
