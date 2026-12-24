import '../../../index';
import FormManager from '@/components/forms/EcosForm/FormManager';
import * as actionUtils from '../../../util/actionUtils';
import ServerGroupAction from '../ServerGroupAction';

describe('ServerGroupAction.execForQuery', () => {
  let openFormModalSpy;
  let notifyStartSpy;
  let removeNotifySpy;

  beforeEach(() => {
    notifyStartSpy = jest.spyOn(actionUtils, 'notifyStart').mockReturnValue('mock-notify-token');
    removeNotifySpy = jest.spyOn(actionUtils, 'removeNotify').mockImplementation(() => {});
  });

  afterEach(() => {
    openFormModalSpy && openFormModalSpy.mockRestore();
    jest.restoreAllMocks();
  });

  it('returns false without starting notification or throwing when form modal is cancelled', async () => {
    openFormModalSpy = jest.spyOn(FormManager, 'openFormModal').mockImplementation(({ onModalCancel }) => {
      onModalCancel();
    });
    const fetchSpy = jest.spyOn(global, 'fetch');

    const executor = new ServerGroupAction();
    const result = await executor.execForQuery(
      { sourceId: 'emodel/doc', query: {} },
      { config: { formKey: 'test-form', params: { actionId: 'act-1' } } },
      {}
    );

    expect(result).toBe(false);
    expect(notifyStartSpy).not.toHaveBeenCalled();
    expect(removeNotifySpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('removes started notification in finally when executeAction rejects', async () => {
    const executor = new ServerGroupAction();

    await expect(
      executor.execForQuery(
        { sourceId: 'emodel/doc', query: {} },
        {
          config: {
            params: {
              js_action: 'throw new Error("Group query failure");'
            }
          }
        },
        {}
      )
    ).rejects.toThrow('Group query failure');

    expect(notifyStartSpy).toHaveBeenCalledTimes(1);
    expect(removeNotifySpy).toHaveBeenCalledWith('mock-notify-token');
  });
});
