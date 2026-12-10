import Records from '@citeck/records-core';

import RecordsIterator from '../RecordsIterator';

const def_amountPerIteration = 10;
const stop_page = 5;

describe('RecordsIterator', () => {
  let fetchSpy;

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation((url, request) => {
      const body = JSON.parse(request.body);
      const page = body.query.page;
      const records =
        stop_page <= page.page
          ? []
          : Array.from({ length: page.maxItems }, (_, idx) => ({
              id: `workspace://SpacesStore/p${page.page}-r${idx}`,
              attributes: {
                0: `2026-01-0${page.page}T00:00:00Z`
              }
            }));

      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            records,
            messages: []
          })
      });
    });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  describe('constructor', () => {
    it('default', () => {
      const iterator = new RecordsIterator({ query: {} });
      expect(iterator.pagination).toEqual({ skipCount: 0, maxItems: def_amountPerIteration, page: 1 });
    });

    it('bad query / empty', () => {
      expect(() => new RecordsIterator()).toThrow('No Query');
    });

    it('custom amountPerIteration keeps skipCount=0', async () => {
      const amountPerIteration = 20;
      const iterator = new RecordsIterator({ query: {} }, { amountPerIteration });
      expect(iterator.pagination).toEqual({ skipCount: 0, maxItems: 20, page: 1 });

      const res = await iterator.next();
      expect(iterator.pagination).toEqual({ skipCount: 0, maxItems: amountPerIteration, page: 2 });
      expect(res.records.length).toEqual(amountPerIteration);
    });
  });

  describe('next', () => {
    it('iterates pages with skipCount=0 and returns null on empty last page', async () => {
      const iterator = new RecordsIterator({ query: {} });

      const page1 = await iterator.next();
      expect(iterator.pagination).toEqual({ skipCount: 0, maxItems: def_amountPerIteration, page: 2 });
      expect(page1.records.length).toEqual(def_amountPerIteration);

      const page2 = await iterator.next();
      expect(iterator.pagination).toEqual({ skipCount: 0, maxItems: def_amountPerIteration, page: 3 });
      expect(page2.records.length).toEqual(def_amountPerIteration);

      await iterator.next();
      await iterator.next();
      const last = await iterator.next();
      expect(last).toEqual(null);
      expect(iterator.pagination).toEqual({
        skipCount: 0,
        maxItems: def_amountPerIteration,
        page: stop_page + 1
      });
    });
  });

  describe('iterate', () => {
    it('iteration without callback', async () => {
      const iterator = new RecordsIterator({ query: {} });
      await iterator.iterate();

      expect(iterator.pagination).toEqual({
        skipCount: 0,
        maxItems: def_amountPerIteration,
        page: stop_page + 1
      });
    });

    it('iteration with callback', async () => {
      const iterator = new RecordsIterator({ query: {} });
      const pages = [];
      const spy = {
        callback: res => {
          pages.push(res.records.length);
          expect(res.records.length).toEqual(def_amountPerIteration);
        }
      };
      const spyOnCallback = jest.spyOn(spy, 'callback');
      await iterator.iterate(spy.callback);

      expect(iterator.pagination).toEqual({
        skipCount: 0,
        maxItems: def_amountPerIteration,
        page: stop_page + 1
      });
      expect(spyOnCallback).toHaveBeenCalledTimes(stop_page - 1);
      expect(pages).toEqual([10, 10, 10, 10]);
    });

    it('rethrows page load error when throwOnError=true and preserves legacy null fallback when false', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const querySpy = jest.spyOn(Records, 'query').mockRejectedValue(new Error('HTTP 503'));

      try {
        const legacyIterator = new RecordsIterator({ query: {} });
        await expect(legacyIterator.next()).resolves.toBeNull();

        const strictIterator = new RecordsIterator({ query: {} }, { throwOnError: true });
        await expect(strictIterator.iterate()).rejects.toThrow('HTTP 503');
      } finally {
        querySpy.mockRestore();
        consoleErrorSpy.mockRestore();
      }
    });

    it('paginates records with identical _created using skipCount=0 and AND NOT id IN without mutating initial query', async () => {
      const seenQueries = [];
      const querySpy = jest.spyOn(Records, 'query').mockImplementation(async q => {
        seenQueries.push(JSON.parse(JSON.stringify(q)));
        if (seenQueries.length === 1) {
          return {
            records: [
              { id: 'emodel/doc@1', _created: '2026-01-01T10:00:00Z' },
              { id: 'emodel/doc@2', _created: '2026-01-01T10:00:00Z' }
            ]
          };
        }
        if (seenQueries.length === 2) {
          return {
            records: [
              { id: 'emodel/doc@3', _created: '2026-01-01T10:00:00Z' },
              { id: 'emodel/doc@4', _created: '2026-01-01T10:00:00Z' }
            ]
          };
        }
        if (seenQueries.length === 3) {
          return {
            records: [
              { id: 'emodel/doc@5', _created: '2026-01-01T10:00:00Z' },
              { id: 'emodel/doc@6', _created: '2026-01-02T12:00:00Z' }
            ]
          };
        }
        return {
          records: [{ id: 'emodel/doc@7', _created: '2026-01-02T12:00:00Z' }]
        };
      });

      const initialQuery = {
        sourceId: 'emodel/doc',
        language: 'predicate',
        query: { t: 'eq', att: 'status', val: 'signing' }
      };
      const initialSnapshot = JSON.parse(JSON.stringify(initialQuery));
      const collectedIds = [];

      try {
        const iterator = new RecordsIterator(initialQuery, { amountPerIteration: 2 });
        await iterator.iterate(res => {
          collectedIds.push(...res.records.map(r => r.id));
        });

        expect(initialQuery).toEqual(initialSnapshot);
        expect(collectedIds).toEqual([
          'emodel/doc@1',
          'emodel/doc@2',
          'emodel/doc@3',
          'emodel/doc@4',
          'emodel/doc@5',
          'emodel/doc@6',
          'emodel/doc@7'
        ]);
        expect(seenQueries).toHaveLength(4);
        seenQueries.forEach(q => expect(q.page.skipCount).toBe(0));

        // Page 1 uses initial non-and query untouched
        expect(seenQueries[0].query).toEqual({ t: 'eq', att: 'status', val: 'signing' });

        // Page 2 wraps non-and query into AND with _created >= T1 and NOT id IN local IDs ['1', '2']
        expect(seenQueries[1].query).toEqual({
          t: 'and',
          val: [
            { t: 'eq', att: 'status', val: 'signing' },
            { att: '_created', t: 'ge', val: '2026-01-01T10:00:00Z' },
            { t: 'not', val: { t: 'in', att: 'id', val: ['1', '2'] } }
          ]
        });

        // Page 3 accumulates same-_created local IDs ['1', '2', '3', '4']
        expect(seenQueries[2].query).toEqual({
          t: 'and',
          val: [
            { t: 'eq', att: 'status', val: 'signing' },
            { att: '_created', t: 'ge', val: '2026-01-01T10:00:00Z' },
            { t: 'not', val: { t: 'in', att: 'id', val: ['1', '2', '3', '4'] } }
          ]
        });

        // Page 4 resets _lastDateIds when _created advances to T2 -> only ['6']
        expect(seenQueries[3].query).toEqual({
          t: 'and',
          val: [
            { t: 'eq', att: 'status', val: 'signing' },
            { att: '_created', t: 'ge', val: '2026-01-02T12:00:00Z' },
            { t: 'not', val: { t: 'in', att: 'id', val: ['6'] } }
          ]
        });
      } finally {
        querySpy.mockRestore();
      }
    });

    it('unwraps initial and-predicate and supports empty initial query', async () => {
      const seenQueries = [];
      const querySpy = jest.spyOn(Records, 'query').mockImplementation(async q => {
        seenQueries.push(JSON.parse(JSON.stringify(q)));
        if (seenQueries.length === 1) {
          return { records: [{ id: 'emodel/doc@a', _created: '2026-01-01T00:00:00Z' }] };
        }
        return { records: [] };
      });

      try {
        const andIterator = new RecordsIterator(
          {
            sourceId: 'emodel/doc',
            query: {
              t: 'and',
              val: [
                { t: 'eq', att: 'a', val: 1 },
                { t: 'eq', att: 'b', val: 2 }
              ]
            }
          },
          { amountPerIteration: 1 }
        );
        await andIterator.iterate();
        expect(seenQueries[1].query).toEqual({
          t: 'and',
          val: [
            { t: 'eq', att: 'a', val: 1 },
            { t: 'eq', att: 'b', val: 2 },
            { att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' },
            { t: 'not', val: { t: 'in', att: 'id', val: ['a'] } }
          ]
        });

        seenQueries.length = 0;
        const emptyIterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 1 });
        await emptyIterator.iterate();
        expect(seenQueries[1].query).toEqual({
          t: 'and',
          val: [
            { att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' },
            { t: 'not', val: { t: 'in', att: 'id', val: ['a'] } }
          ]
        });
      } finally {
        querySpy.mockRestore();
      }
    });

    it('Loop guard 1: returns page and stops without looping when _created is missing', async () => {
      const querySpy = jest.spyOn(Records, 'query').mockResolvedValue({
        records: [{ id: 'emodel/doc@no-date' }, { id: 'emodel/doc@no-date-2' }]
      });
      const callback = jest.fn();

      try {
        const iterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 2 });
        await iterator.iterate(callback);

        expect(querySpy).toHaveBeenCalledTimes(1);
        expect(callback).toHaveBeenCalledTimes(1);
      } finally {
        querySpy.mockRestore();
      }
    });

    it('Loop guard 2: stops and returns null without re-invoking callback when same _created yields no new IDs', async () => {
      const duplicatePage = {
        records: [
          { id: 'emodel/doc@1', _created: '2026-01-01T00:00:00Z' },
          { id: 'emodel/doc@2', _created: '2026-01-01T00:00:00Z' }
        ]
      };
      const querySpy = jest.spyOn(Records, 'query').mockResolvedValue(duplicatePage);
      const callback = jest.fn();

      try {
        const iterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 2 });
        await iterator.iterate(callback);

        // Page 1 advances cursor; page 2 detects duplicate records, returns null, and stops without repeating callback
        expect(querySpy).toHaveBeenCalledTimes(2);
        expect(callback).toHaveBeenCalledTimes(1);

        // Direct next() check: second page with same _created and no new IDs returns null
        const directIterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 2 });
        const page1 = await directIterator.next();
        const page2 = await directIterator.next();

        expect(page1).toEqual(duplicatePage);
        expect(page2).toBeNull();
      } finally {
        querySpy.mockRestore();
      }
    });

    it('Loop guard 3: stops when _created changes but lastRecordId repeats', async () => {
      const querySpy = jest
        .spyOn(Records, 'query')
        .mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@same', _created: '2026-01-01T00:00:00Z' }]
        })
        .mockResolvedValueOnce({
          records: [{ id: 'emodel/doc@same', _created: '2026-01-02T00:00:00Z' }]
        });
      const callback = jest.fn();

      try {
        const iterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 1 });
        await iterator.iterate(callback);

        expect(querySpy).toHaveBeenCalledTimes(2);
        expect(callback).toHaveBeenCalledTimes(2);
      } finally {
        querySpy.mockRestore();
      }
    });

    it('supports early stop via callback returning false or calling iterator.stop()', async () => {
      const querySpy = jest.spyOn(Records, 'query').mockImplementation(async q => ({
        records: [{ id: `emodel/doc@${q.page.page}`, _created: `2026-01-0${q.page.page}T00:00:00Z` }]
      }));

      try {
        // 1. callback returning false
        const iter1 = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 1 });
        const pages1 = [];
        await iter1.iterate(res => {
          pages1.push(res.records[0].id);
          return false;
        });
        expect(pages1).toEqual(['emodel/doc@1']);
        expect(querySpy).toHaveBeenCalledTimes(1);

        // 2. iterator.stop()
        querySpy.mockClear();
        const iter2 = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 1 });
        const pages2 = [];
        await iter2.iterate(res => {
          pages2.push(res.records[0].id);
          if (pages2.length === 2) {
            iter2.stop();
          }
        });
        expect(pages2).toEqual(['emodel/doc@1', 'emodel/doc@2']);
        expect(querySpy).toHaveBeenCalledTimes(2);
      } finally {
        querySpy.mockRestore();
      }
    });

    it('extracts local IDs for NOT (id IN [...]) across full refs, Alfresco refs, plain IDs, embedded @, and ignores empty local IDs', async () => {
      const seenQueries = [];
      const querySpy = jest.spyOn(Records, 'query').mockImplementation(async q => {
        seenQueries.push(JSON.parse(JSON.stringify(q)));
        if (seenQueries.length === 1) {
          return {
            records: [
              { id: 'emodel/doc@local-id', _created: '2026-01-01T00:00:00Z' },
              { id: 'alfresco/@workspace://SpacesStore/abc', _created: '2026-01-01T00:00:00Z' },
              { id: 'emodel/doc@', _created: '2026-01-01T00:00:00Z' }
            ]
          };
        }
        if (seenQueries.length === 2) {
          return {
            records: [
              { id: 'plain-id', _created: '2026-01-01T00:00:00Z' },
              { id: 'workspace://SpacesStore/raw-node', _created: '2026-01-01T00:00:00Z' },
              { id: 'emodel/doc@part1@part2', _created: '2026-01-01T00:00:00Z' }
            ]
          };
        }
        return { records: [] };
      });

      try {
        const iterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 3 });
        await iterator.iterate();

        expect(seenQueries).toHaveLength(3);
        expect(seenQueries[1].query).toEqual({
          t: 'and',
          val: [
            { att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' },
            {
              t: 'not',
              val: {
                t: 'in',
                att: 'id',
                val: ['local-id', 'workspace://SpacesStore/abc']
              }
            }
          ]
        });
        expect(seenQueries[2].query).toEqual({
          t: 'and',
          val: [
            { att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' },
            {
              t: 'not',
              val: {
                t: 'in',
                att: 'id',
                val: ['local-id', 'workspace://SpacesStore/abc', 'plain-id', 'workspace://SpacesStore/raw-node', 'part1@part2']
              }
            }
          ]
        });

        // Page containing only records with empty local ID omits NOT (id IN [...]) and stops safely if duplicated
        seenQueries.length = 0;
        querySpy.mockReset();
        querySpy.mockResolvedValue({
          records: [{ id: 'emodel/doc@', _created: '2026-01-01T00:00:00Z' }]
        });
        const callback = jest.fn();

        const emptyLocalIdIterator = new RecordsIterator({ sourceId: 'emodel/doc', query: {} }, { amountPerIteration: 1 });
        await emptyLocalIdIterator.iterate(callback);

        expect(querySpy).toHaveBeenCalledTimes(2);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(querySpy.mock.calls[1][0].query).toEqual({
          t: 'and',
          val: [{ att: '_created', t: 'ge', val: '2026-01-01T00:00:00Z' }]
        });
      } finally {
        querySpy.mockRestore();
      }
    });
  });
});
