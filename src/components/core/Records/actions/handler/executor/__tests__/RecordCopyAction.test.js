import Records from '@citeck/records-core';

import DialogManager from '@/components/common/dialogs/Manager';
import { t } from '@/helpers/util';
import { NotificationManager } from '@/services/notifications';
import RecordCopyAction from '../RecordCopyAction';

describe('RecordCopyAction', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('resolves to false cleanly when the copy form dialog is cancelled/hidden without triggering error notifications', async () => {
    const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    const showFormDialogSpy = jest.spyOn(DialogManager, 'showFormDialog').mockImplementation(props => {
      expect(typeof props.onCancel).toBe('function');
      props.onCancel();
      return { hide: jest.fn() };
    });

    const action = new RecordCopyAction();
    const result = await action.execForRecord({ id: 'emodel/type$my-module' }, { config: {} }, {});

    expect(showFormDialogSpy).toHaveBeenCalledTimes(1);
    expect(result).toBe(false);
    expect(notifyErrorSpy).not.toHaveBeenCalled();
  });

  it('keeps onSubmit existing-module error local to form submit (for FormWrapper form.showErrors) and settles cleanly when cancelled afterwards', async () => {
    const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    jest.spyOn(Records, 'get').mockReturnValue({
      load: jest.fn().mockResolvedValue(false)
    });

    let capturedDialogProps;
    jest.spyOn(DialogManager, 'showFormDialog').mockImplementation(props => {
      capturedDialogProps = props;
      return { hide: jest.fn() };
    });

    const action = new RecordCopyAction();
    const execPromise = action.execForRecord({ id: 'emodel/type$existing-module' }, { config: {} }, {});

    await expect(capturedDialogProps.onSubmit({ data: { id: 'existing-module' } })).rejects.toThrow(
      t('admin-section.error.existed-module')
    );

    capturedDialogProps.onCancel();
    await expect(execPromise).resolves.toBe(false);
    expect(notifyErrorSpy).not.toHaveBeenCalled();
  });
});
