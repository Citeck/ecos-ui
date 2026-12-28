import Records from '@citeck/records-core';

import ExecuteInfoAction from '../../components/ExecuteInfoAction';
import { DetailActionResult, prepareResult } from '../actionUtils';
import { ResultTypes, normalizeResultType } from '../constants';

import DialogManager from '@/components/common/dialogs/Manager';

describe('normalizeResultType', () => {
  it('maps MESSAGE / message variants to ResultTypes.MSG and trims/lowercases other strings', () => {
    expect(normalizeResultType('MESSAGE')).toBe(ResultTypes.MSG);
    expect(normalizeResultType('message')).toBe(ResultTypes.MSG);
    expect(normalizeResultType('  Message  ')).toBe(ResultTypes.MSG);
    expect(normalizeResultType('MSG')).toBe(ResultTypes.MSG);
    expect(normalizeResultType('LINK')).toBe(ResultTypes.LINK);
    expect(normalizeResultType('RESULTS')).toBe(ResultTypes.RESULTS);
    expect(normalizeResultType('ERROR')).toBe(ResultTypes.ERROR);
    expect(normalizeResultType('INFO')).toBe(ResultTypes.INFO);
    expect(normalizeResultType('')).toBe('');
  });

  it('returns non-string inputs unchanged', () => {
    expect(normalizeResultType(null)).toBeNull();
    expect(normalizeResultType(undefined)).toBeUndefined();
    expect(normalizeResultType(123)).toBe(123);
  });
});

describe('prepareResult', () => {
  it('normalizes MESSAGE and message result types to ResultTypes.MSG', () => {
    expect(prepareResult({ type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } })).toEqual({
      type: ResultTypes.MSG,
      data: { message: 'Line 1\nLine 2' }
    });
    expect(prepareResult({ type: 'message', data: { message: 'Hello' } })).toEqual({
      type: ResultTypes.MSG,
      data: { message: 'Hello' }
    });
  });

  it('handles null, undefined, and primitive non-boolean inputs safely', () => {
    expect(prepareResult(null)).toBeNull();
    expect(prepareResult(undefined)).toBeUndefined();
    expect(prepareResult('raw')).toBe('raw');
  });

  it('preserves boolean, array, and error results', () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      expect(prepareResult(true)).toBe(true);
      expect(prepareResult(false)).toBe(false);
      expect(prepareResult({ error: 'Boom' })).toEqual({
        type: ResultTypes.ERROR,
        data: { message: 'Boom' }
      });
      expect(consoleErrorSpy).toHaveBeenCalledWith('Boom');
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});

describe('DetailActionResult.showResult', () => {
  let showCustomDialogSpy;

  beforeEach(() => {
    DetailActionResult.options = undefined;
    showCustomDialogSpy = jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(props => {
      props.onHide && props.onHide();
      return { hide: jest.fn() };
    });
  });

  afterEach(() => {
    showCustomDialogSpy.mockRestore();
    DetailActionResult.options = undefined;
  });

  it.each([
    ['MESSAGE', { type: 'MESSAGE', data: { message: 'Line 1\nLine 2' } }],
    ['msg', { type: ResultTypes.MSG, data: { message: 'Line 1\nLine 2' } }]
  ])('opens DialogManager.showCustomDialog with ExecuteInfoAction(type="msg") for %s', async (_label, payload) => {
    await DetailActionResult.showResult(payload, { title: 'Action result' });

    expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
    const dialogConfig = showCustomDialogSpy.mock.calls[0][0];
    expect(dialogConfig.title).toBe('Action result');
    expect(dialogConfig.body.type).toBe(ExecuteInfoAction);
    expect(dialogConfig.body.props.type).toBe(ResultTypes.MSG);
    expect(dialogConfig.body.props.data).toEqual({ message: 'Line 1\nLine 2' });
    expect(dialogConfig.buttons).toHaveLength(1);
    expect(dialogConfig.buttons[0].label).toBe('button.ok');
  });

  it('does not leak withConfirm: true from an earlier confirmation dialog into a subsequent showResult call', async () => {
    await DetailActionResult.showResult([{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'ALLOWED' }], {
      title: 'Confirm',
      withConfirm: true
    });

    expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
    expect(showCustomDialogSpy.mock.calls[0][0].buttons.map(b => b.label)).toEqual(['btn.cancel.label', 'btn.confirm.label']);

    await DetailActionResult.showResult({ type: 'MESSAGE', data: { message: 'Completed successfully' } }, { title: 'Done' });

    expect(showCustomDialogSpy).toHaveBeenCalledTimes(2);
    const secondDialogConfig = showCustomDialogSpy.mock.calls[1][0];
    expect(secondDialogConfig.title).toBe('Done');
    expect(secondDialogConfig.body.props.type).toBe(ResultTypes.MSG);
    expect(secondDialogConfig.body.props.data).toEqual({ message: 'Completed successfully' });
    expect(secondDialogConfig.buttons.map(b => b.label)).toEqual(['button.ok']);
  });

  it('works safely when options argument is omitted or null', async () => {
    await DetailActionResult.showResult({ type: 'MESSAGE', data: { message: 'No options' } });
    await DetailActionResult.showResult(
      { type: ResultTypes.RESULTS, data: { results: [{ recordRef: 'emodel/doc@1', disp: 'Doc 1', status: 'OK', message: '' }] } },
      null
    );

    expect(showCustomDialogSpy).toHaveBeenCalledTimes(2);
  });
});

describe('DetailActionResult.showPreviewRecords and setStatus shouldShow / onDialogShown guards', () => {
  let showCustomDialogSpy;

  beforeEach(() => {
    DetailActionResult.options = undefined;
    showCustomDialogSpy = jest.spyOn(DialogManager, 'showCustomDialog').mockImplementation(() => ({ hide: jest.fn() }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    DetailActionResult.options = undefined;
  });

  it('skips late showCustomDialog in showPreviewRecords when shouldShow becomes false during .disp load and does not leak guards into static options', async () => {
    let resolveDisp;
    jest.spyOn(Records.get('emodel/doc@guard1'), 'load').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDisp = resolve;
        })
    );

    let allowed = true;
    const shownDialogs = [];
    const previewPromise = DetailActionResult.showPreviewRecords(['emodel/doc@guard1'], {
      title: 'Action A',
      shouldShow: () => allowed,
      onDialogShown: d => shownDialogs.push(d)
    });

    // Synchronous initial preview dialog was shown and tracked via onDialogShown
    expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
    expect(shownDialogs).toHaveLength(1);
    expect(DetailActionResult.options.shouldShow).toBeUndefined();
    expect(DetailActionResult.options.onDialogShown).toBeUndefined();

    // Abort before .disp resolves
    allowed = false;
    resolveDisp('Doc Guard 1');

    const result = await previewPromise;
    expect(result).toBeNull();
    expect(showCustomDialogSpy).toHaveBeenCalledTimes(1);
    expect(shownDialogs).toHaveLength(1);
  });

  it('skips showCustomDialog in setStatus when shouldShow becomes false during .disp load or is already false', async () => {
    const earlyRes = await DetailActionResult.setStatus(['emodel/doc@guard2'], {
      shouldShow: () => false
    });
    expect(earlyRes).toBeNull();
    expect(showCustomDialogSpy).not.toHaveBeenCalled();

    let resolveDisp;
    jest.spyOn(Records.get('emodel/doc@guard2'), 'load').mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveDisp = resolve;
        })
    );

    let allowed = true;
    const statusPromise = DetailActionResult.setStatus(['emodel/doc@guard2'], {
      forRecords: ['emodel/doc@guard2'],
      statuses: { 'emodel/doc@guard2': { type: 'OK', message: 'Done' } },
      shouldShow: () => allowed
    });

    allowed = false;
    resolveDisp('Doc Guard 2');

    const result = await statusPromise;
    expect(result).toBeNull();
    expect(showCustomDialogSpy).not.toHaveBeenCalled();
  });
});
