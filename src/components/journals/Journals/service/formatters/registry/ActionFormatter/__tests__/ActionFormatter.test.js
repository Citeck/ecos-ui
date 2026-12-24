import { fireEvent, render } from '@testing-library/react';
import React from 'react';

import GqlActionFormatter from '@/components/common/grid/formatters/gql/ActionFormatter';
import RecordActions from '@/components/core/Records/actions/recordActions';
import { markErrorNotified } from '@/components/core/Records/actions/util/errorUtils';
import { NotificationManager } from '@/services/notifications';
import ActionFormatter from '../ActionFormatter';

describe('ActionFormatter rejection handling', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('journals ActionFormatter catches execForRecord rejections for type-based actions without unhandled rejection', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    jest.spyOn(RecordActions, 'getActionInfo').mockReturnValue({ name: 'Download' });
    const execSpy = jest.spyOn(RecordActions, 'execForRecord').mockRejectedValueOnce(markErrorNotified(new Error('Transform failed')));

    const formatter = new ActionFormatter();
    const element = formatter.format({
      row: { id: 'emodel/doc@1' },
      cell: 'Download',
      config: { type: 'transform' }
    });

    const { getByText } = render(element);
    fireEvent.click(getByText('Download'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(execSpy).toHaveBeenCalledWith('emodel/doc@1', { type: 'transform' });
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(notifyErrorSpy).not.toHaveBeenCalled();
  });

  it('journals ActionFormatter catches execForRecord rejections for actionId-based actions without duplicate error notifications', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const notifyErrorSpy = jest.spyOn(NotificationManager, 'error').mockImplementation(() => {});
    const actionObj = { id: 'act-1', type: 'transform' };
    jest.spyOn(RecordActions, 'getActionsForRecord').mockResolvedValueOnce([actionObj]);
    const execSpy = jest.spyOn(RecordActions, 'execForRecord').mockRejectedValueOnce(markErrorNotified(new Error('Transform failed')));

    const formatter = new ActionFormatter();
    const element = formatter.format({
      row: { id: 'emodel/doc@1' },
      cell: 'Run action',
      config: { actionId: 'act-1' }
    });

    const { getByText } = render(element);
    fireEvent.click(getByText('Run action'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(execSpy).toHaveBeenCalledWith('emodel/doc@1', actionObj);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(notifyErrorSpy).not.toHaveBeenCalled();
  });

  it('gql ActionFormatter catches execForRecord rejections without unhandled rejection', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(RecordActions, 'getActionInfo').mockReturnValue({ name: 'Transform' });
    const execSpy = jest.spyOn(RecordActions, 'execForRecord').mockRejectedValueOnce(markErrorNotified(new Error('Transform failed')));

    const { getByText } = render(<GqlActionFormatter row={{ id: 'emodel/doc@1' }} cell="Transform" params={{ type: 'transform' }} />);
    fireEvent.click(getByText('Transform'));
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(execSpy).toHaveBeenCalledWith('emodel/doc@1', { type: 'transform' });
    expect(consoleErrorSpy).toHaveBeenCalled();
  });
});
