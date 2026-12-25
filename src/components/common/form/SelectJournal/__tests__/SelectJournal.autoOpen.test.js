import SelectJournal from '../SelectJournal';

import { DataTypes, DisplayModes } from '@/components/common/form/SelectJournal/constants';

describe('SelectJournal: the table attributes of the selected rows', () => {
  const load = async (props, rows) => {
    const instance = new SelectJournal({ ...SelectJournal.defaultProps, viewMode: DisplayModes.TABLE, ...props });

    instance.getJournalConfig = jest.fn().mockResolvedValue({});
    instance.refreshGridData = jest.fn().mockResolvedValue({ columns: [] });
    instance.getColumns = () => [];
    await instance.fetchTableAttributes(rows);

    return instance.refreshGridData.mock.calls.length;
  };

  it('an empty field whose window opens at mount leaves the loading to the window', async () => {
    expect(await load({ isSelectModalOpen: true }, [])).toBe(0);
  });

  it('are loaded otherwise', async () => {
    expect(await load({}, [])).toBe(1);
    expect(await load({ isSelectModalOpen: true }, [{ id: 'a' }])).toBe(1);
  });
});

describe('SelectJournal: the journal of a field that keeps a query', () => {
  const load = (props, value) => {
    const instance = new SelectJournal({ ...SelectJournal.defaultProps, dataType: DataTypes.QUERY, ...props });

    instance.setState = jest.fn();
    instance.getJournalConfig = jest.fn().mockResolvedValue({});
    instance.refreshGridData = jest.fn().mockResolvedValue({});
    instance.setValue(value, false);

    return instance.getJournalConfig.mock.calls.length;
  };

  it('is loaded once when the window of an empty field opens at mount', async () => {
    const instance = new SelectJournal({
      ...SelectJournal.defaultProps,
      dataType: DataTypes.QUERY,
      journalId: 'journal',
      defaultValue: [],
      isSelectModalOpen: true
    });

    instance.setState = jest.fn((update, callback) => {
      instance.state = { ...instance.state, ...(typeof update === 'function' ? update(instance.state) : update) };
      callback && callback();
    });
    instance.getJournalConfig = jest.fn().mockResolvedValue({});
    instance.refreshGridData = jest.fn().mockResolvedValue({});
    instance.componentDidMount();
    await new Promise(resolve => setTimeout(resolve));

    expect(instance.getJournalConfig).toHaveBeenCalledTimes(1);
    expect(instance.refreshGridData).toHaveBeenCalledTimes(1);
  });

  it('is loaded by the field otherwise', () => {
    expect(load({}, [])).toBe(1);
    expect(load({ isSelectModalOpen: true }, { query: {} })).toBe(1);
  });
});
