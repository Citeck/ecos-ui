import Records from '@citeck/records-core';

import { t } from '@/helpers/export/util';
import * as actionUtils from '../../../util/actionUtils';
import { ResultTypes } from '../../../util/constants';
import ServerGroupActionV2 from '../ServerGroupActionV2';

import { DialogManager } from '@/components/common/dialogs';

const TARGET_APP = 'emodel';
const STOP = 'stop after save';

let groupActionRec;
let getSpy;

beforeEach(() => {
  groupActionRec = {
    att: jest.fn(),
    save: jest.fn(() => Promise.reject(new Error(STOP)))
  };
  getSpy = jest.spyOn(Records, 'get').mockImplementation(() => groupActionRec);
});

afterEach(() => {
  getSpy.mockRestore();
});

const getSentValues = () => {
  const call = groupActionRec.att.mock.calls.find(([name]) => name === 'values');
  return call && call[1];
};

const execForQuery = async (query, valuesParams) => {
  const action = { config: { targetApp: TARGET_APP, valuesParams } };
  await expect(new ServerGroupActionV2().execForQuery(query, action)).rejects.toThrow(STOP);
  return action;
};

describe('ServerGroupActionV2 valuesParams', () => {
  it('nested config.pageSize is merged into values.config without losing the query', async () => {
    const query = { sourceId: 'emodel/type', query: { t: 'eq', a: '_type', v: 'x' } };

    await execForQuery(query, { limit: 20000, config: { pageSize: 1000 } });

    expect(getSpy).toHaveBeenCalledWith(TARGET_APP + '/group-action@');
    expect(getSentValues()).toEqual({
      type: 'records-query',
      limit: 20000,
      config: { query, pageSize: 1000 }
    });
  });

  it('keeps the records list for execForRecords', async () => {
    const action = { config: { targetApp: TARGET_APP, valuesParams: { config: { pageSize: 50 } } } };

    await expect(new ServerGroupActionV2().execForRecords([{ id: 'a' }, { id: 'b' }], action)).rejects.toThrow(STOP);

    expect(getSentValues()).toEqual({
      type: 'records-list',
      config: { records: ['a', 'b'], pageSize: 50 }
    });
  });

  it('does not mutate the action config', async () => {
    const valuesParams = { config: { pageSize: 1000 } };
    const action = await execForQuery({ sourceId: 'emodel/type' }, valuesParams);

    expect(action.config.valuesParams).toEqual({ config: { pageSize: 1000 } });
  });
});

describe('ServerGroupActionV2 result normalization and lifecycle', () => {
  const ACTION_INSTANCE_ID = 'emodel/group-action@123';
  let mockDialog;
  let showCustomDialogSpy;
  let notifyStartSpy;
  let removeNotifySpy;
  let forgetSpy;

  const setupCompletedAction = rawResult => {
    const actionStatusRec = {
      load: jest.fn().mockResolvedValue({
        'status?str': 'COMPLETED',
        'result?json': rawResult,
        'totalCount?num': 1,
        'processedCount?num': 1
      })
    };

    groupActionRec.save = jest.fn().mockResolvedValue(ACTION_INSTANCE_ID);
    getSpy.mockImplementation(id => (id === ACTION_INSTANCE_ID ? actionStatusRec : groupActionRec));

    return actionStatusRec;
  };

  beforeEach(() => {
    mockDialog = { setVisible: jest.fn() };
    showCustomDialogSpy = jest.spyOn(DialogManager, 'showCustomDialog').mockReturnValue(mockDialog);
    notifyStartSpy = jest.spyOn(actionUtils, 'notifyStart').mockReturnValue('mock-notify-id');
    removeNotifySpy = jest.spyOn(actionUtils, 'removeNotify').mockImplementation(() => {});
    forgetSpy = jest.spyOn(Records, 'forget').mockImplementation(() => {});
  });

  afterEach(() => {
    showCustomDialogSpy.mockRestore();
    notifyStartSpy.mockRestore();
    removeNotifySpy.mockRestore();
    forgetSpy.mockRestore();
  });

  it.each([
    ['execForRecord', (executor, action) => executor.execForRecord({ id: 'emodel/doc@1' }, action), 'Single line message'],
    [
      'execForRecords',
      (executor, action) => executor.execForRecords([{ id: 'emodel/doc@1' }, { id: 'emodel/doc@2' }], action),
      'Line 1\nLine 2'
    ],
    ['execForQuery', (executor, action) => executor.execForQuery({ sourceId: 'emodel/doc' }, action), 'First line\nSecond line\nThird line']
  ])(
    '%s normalizes ActionResultMessage (type: "MESSAGE") to ResultTypes.MSG without mutating loaded result and cleans up dialog/notify',
    async (_methodName, run, message) => {
      const rawResult = { type: 'MESSAGE', data: { message } };
      setupCompletedAction(rawResult);

      const executor = new ServerGroupActionV2();
      const result = await run(executor, { config: { targetApp: TARGET_APP } });

      expect(result).toEqual({
        type: ResultTypes.MSG,
        data: { message }
      });
      expect(result).not.toBe(rawResult);
      expect(rawResult.type).toBe('MESSAGE');
      expect(mockDialog.setVisible).toHaveBeenCalledWith(false);
      expect(removeNotifySpy).toHaveBeenCalledWith('mock-notify-id');
      expect(forgetSpy).toHaveBeenCalledWith(ACTION_INSTANCE_ID);
    }
  );

  it.each([
    ['LINK', ResultTypes.LINK, { url: '/content?ref=1' }],
    ['RESULTS', ResultTypes.RESULTS, { results: [{ status: 'OK', message: 'Done' }] }],
    ['ERROR', ResultTypes.ERROR, { message: 'Failed' }],
    ['INFO', ResultTypes.INFO, 'Info text']
  ])('normalizes backend result type %s to %s without mutating raw result', async (rawType, expectedType, data) => {
    const rawResult = { type: rawType, data };
    setupCompletedAction(rawResult);

    const result = await new ServerGroupActionV2().execForRecord({ id: 'emodel/doc@1' }, { config: { targetApp: TARGET_APP } });

    expect(result).toEqual({ type: expectedType, data });
    expect(result).not.toBe(rawResult);
    expect(rawResult.type).toBe(rawType);
  });

  it('rejects with clean localized error message (without serialized JSON) and cleans up resources on unexpected status', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const actionAtts = {
      'status?str': 'FAILED',
      'result?json': { internalDebug: 'secret-stack' },
      'totalCount?num': 2,
      'processedCount?num': 1
    };
    const actionStatusRec = {
      load: jest.fn().mockResolvedValue(actionAtts)
    };

    groupActionRec.save = jest.fn().mockResolvedValue(ACTION_INSTANCE_ID);
    getSpy.mockImplementation(id => (id === ACTION_INSTANCE_ID ? actionStatusRec : groupActionRec));

    try {
      await expect(new ServerGroupActionV2().execForRecord({ id: 'emodel/doc@1' }, { config: { targetApp: TARGET_APP } })).rejects.toThrow(
        t('records-actions.server-group-actions-v2.error.unexpected-status')
      );

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[ServerGroupActionV2] error',
        expect.objectContaining({
          actionAtts
        })
      );
      expect(mockDialog.setVisible).toHaveBeenCalledWith(false);
      expect(removeNotifySpy).toHaveBeenCalledWith('mock-notify-id');
      expect(forgetSpy).toHaveBeenCalledWith(ACTION_INSTANCE_ID);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
