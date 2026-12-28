import DocLibConverter from '../docLib';

import DeleteAction from '@/components/core/Records/actions/handler/executor/DeleteAction';
import recordActions from '@/components/core/Records/actions/recordActions';
import { markErrorNotified } from '@/components/core/Records/actions/util/errorUtils';
import { NotificationManager } from '@/services/notifications';

describe('DocLibConverter.prepareFileListItem', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('catches recordActions.execForRecord rejection on action click without unhandled rejection, duplicate notification, or callback', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    const callback = jest.fn();
    const notifiedErr = markErrorNotified(new Error('Transform failed'));
    const execSpy = jest.spyOn(recordActions, 'execForRecord').mockRejectedValueOnce(notifiedErr);

    const source = {
      id: 'emodel/doclib$emodel/doc@1',
      title: 'Test.pdf',
      nodeType: 'FILE',
      modified: '2026-01-01T00:00:00Z',
      typeRef: 'emodel/type@doc'
    };
    const action = { id: 'transform-pdf', type: 'transform', name: 'Download PDF' };

    const item = DocLibConverter.prepareFileListItem(source, { [source.id]: [action] }, callback, {});
    const stopPropagation = jest.fn();

    item.actions[0].onClick({ stopPropagation });
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(execSpy).toHaveBeenCalledWith('emodel/doc@1', action);
    expect(consoleErrorSpy).toHaveBeenCalledWith('[DocLibConverter] Failed to execute action', notifiedErr);
    expect(notifyErrorSpy).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });

  it('invokes callback when delete action succeeds', async () => {
    const callback = jest.fn();
    jest.spyOn(recordActions, 'execForRecord').mockResolvedValueOnce(true);

    const source = {
      id: 'emodel/doclib$emodel/doc@2',
      title: 'Test2.pdf',
      nodeType: 'FILE'
    };
    const action = { id: 'delete', type: DeleteAction.ACTION_ID, name: 'Delete' };

    const item = DocLibConverter.prepareFileListItem(source, { [source.id]: [action] }, callback, {});
    item.actions[0].onClick({ stopPropagation: jest.fn() });
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(callback).toHaveBeenCalledTimes(1);
  });
});
