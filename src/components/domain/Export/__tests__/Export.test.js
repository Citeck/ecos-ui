import { render } from '@testing-library/react';
import React from 'react';

import recordActions from '@/components/core/Records/actions/recordActions';
import journalsService from '@/components/journals/Journals/service/journalsService';
import { NotificationManager } from '@/services/notifications';
import Export from '../Export';

describe('Export component tests', () => {
  test('should render Export component', () => {
    const { container } = render(<Export />);
    expect(container).toMatchSnapshot();
  });

  test('should render Export component with empty className props', () => {
    const { container } = render(<Export />);
    expect(container.getElementsByClassName('ecos-btn-export')).toHaveLength(1);
  });

  test('should render Export component with className props', () => {
    const { container } = render(<Export className={'ecos-journal__settings-bar-export'} />);
    expect(container.getElementsByClassName('ecos-journal__settings-bar-export')).toHaveLength(1);
  });

  test('test equal dropdown source and snapshots data', async () => {
    const { container } = render(<Export />);

    const dropdownSource = new Export().dropdownSourceVariants();
    const list = container.getElementsByTagName('ul').item(0);

    expect(list.children.length).toBe(5);
  });

  test('handleExport releases #actionsDoing lock in finally when execForQuery rejects and does not leave unhandled rejection', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warningSpy = jest.spyOn(NotificationManager, 'warning').mockImplementation(() => {});
    const getQuerySpy = jest
      .spyOn(journalsService, 'getRecordsQuery')
      .mockResolvedValue({ sourceId: 'emodel/doc', query: { t: 'eq', a: 'x', v: '1' } });
    const getActionInfoSpy = jest.spyOn(recordActions, 'getActionInfo').mockReturnValue({ type: 'records-export', config: {} });
    const execSpy = jest
      .spyOn(recordActions, 'execForQuery')
      .mockRejectedValueOnce(new Error('Export action failed'))
      .mockResolvedValueOnce(true);

    try {
      const ref = React.createRef();
      render(
        <Export
          ref={ref}
          journalConfig={{ meta: { title: 'Docs' }, columns: [{ attribute: 'cm:name', text: 'Name', default: true }] }}
          grid={{ journalId: 'docs', columns: [{ attribute: 'cm:name', text: 'Name', default: true }], predicates: [] }}
        />
      );

      const exportItem = { id: 2, title: 'Excel', type: 'xlsx', download: true, target: '_self' };

      await expect(ref.current.handleExport(exportItem)).resolves.toBeUndefined();
      // Second click must NOT be blocked by a stale #actionsDoing lock
      await expect(ref.current.handleExport(exportItem)).resolves.toBeUndefined();

      expect(warningSpy).not.toHaveBeenCalled();
      expect(execSpy).toHaveBeenCalledTimes(2);
    } finally {
      getQuerySpy.mockRestore();
      getActionInfoSpy.mockRestore();
      execSpy.mockRestore();
      warningSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    }
  });
});
