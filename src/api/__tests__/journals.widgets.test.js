import Records from '@citeck/records-core';

import { JournalsApi } from '../journals';

describe('JournalsApi.saveConfigWidgets', () => {
  afterEach(() => jest.restoreAllMocks());

  it('sends the saves one after another, and a refused one does not block the next', async () => {
    const pending = [];
    const save = jest.fn(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
    // one cached instance for every call, as the real `Records.get` returns
    const att = jest.fn();
    jest.spyOn(Records, 'get').mockReturnValue({ att, save });
    const getConfigs = () => att.mock.calls.filter(([name]) => name === 'config?json').map(([, value]) => value.n);

    const first = JournalsApi.saveConfigWidgets({ journalId: 'a', config: { n: 1 } });
    const second = JournalsApi.saveConfigWidgets({ journalId: 'a', config: { n: 2 } });
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(getConfigs()).toEqual([1]);

    pending[0].reject(new Error('denied'));
    await expect(first).rejects.toThrow('denied');
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    expect(getConfigs()).toEqual([1, 2]);

    pending[1].resolve();
    await second;
  });
});
