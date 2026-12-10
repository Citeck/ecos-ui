import Records from '@citeck/records-core';
import cloneDeep from 'lodash/cloneDeep';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import isFunction from 'lodash/isFunction';

function getRecordId(record) {
  if (!record) {
    return null;
  }

  if (typeof record === 'string') {
    return record;
  }

  return record.id || record.recordRef || record.nodeRef || null;
}

function getLocalRecordId(record) {
  const ref = getRecordId(record);
  if (typeof ref !== 'string' || !ref) {
    return null;
  }

  const localIdDelimIdx = ref.indexOf('@');
  if (localIdDelimIdx === -1) {
    return ref;
  }

  if (localIdDelimIdx === ref.length - 1) {
    return null;
  }

  return ref.substring(localIdDelimIdx + 1);
}

function getBasePredicates(baseQuery) {
  if (isEmpty(baseQuery)) {
    return [];
  }

  if (baseQuery.t === 'and' && Array.isArray(baseQuery.val)) {
    return cloneDeep(baseQuery.val);
  }

  return [cloneDeep(baseQuery)];
}

/**
 * @class
 * @desc Batches of records by a given number are requested
 */
class RecordsIterator {
  _page = 1;
  _amountPerIteration;
  _throwOnError = false;
  _query = null;
  _queryInitial = null;
  _lastDate = null;
  _lastDateIds = new Set();
  _lastRecordRef = null;
  _isEnd = false;

  /**
   * @param {Object} query
   * @param {IterableRecordsConfig} config
   */
  constructor(query, config) {
    if (isEmpty(query)) {
      throw new Error('No Query');
    }

    this._query = cloneDeep(query);
    this._queryInitial = cloneDeep(query);
    const { amountPerIteration = 10, throwOnError = false } = config || {};
    this._amountPerIteration = Number(amountPerIteration);
    this._throwOnError = Boolean(throwOnError);
  }

  get pagination() {
    return {
      skipCount: 0,
      maxItems: this._amountPerIteration,
      page: this._page
    };
  }

  stop() {
    this._isEnd = true;
  }

  async next() {
    this._query.page = this.pagination;
    const res = await Records.query(this._query, ['_created']).catch(e => {
      console.error(e);
      if (this._throwOnError) {
        throw e;
      }
      return [];
    });

    let isDuplicatePage = false;

    if (res.records && res.records.length) {
      const lastRec = res.records[res.records.length - 1];
      const lastCreated = lastRec && lastRec._created;
      const lastRecordId = getRecordId(lastRec);

      if (!lastCreated) {
        this._isEnd = true;
      } else if (lastCreated === this._lastDate) {
        let addedNewId = false;

        res.records.forEach(record => {
          if (record && record._created === this._lastDate) {
            const localRecordId = getLocalRecordId(record);
            if (localRecordId && !this._lastDateIds.has(localRecordId)) {
              this._lastDateIds.add(localRecordId);
              addedNewId = true;
            }
          }
        });

        if (!addedNewId) {
          this._isEnd = true;
          isDuplicatePage = true;
        } else if (lastRecordId === this._lastRecordRef) {
          this._isEnd = true;
        }
      } else if (lastRecordId && lastRecordId === this._lastRecordRef) {
        this._isEnd = true;
      } else {
        this._lastDate = lastCreated;
        this._lastDateIds = new Set();

        res.records.forEach(record => {
          if (record && record._created === this._lastDate) {
            const localRecordId = getLocalRecordId(record);
            if (localRecordId) {
              this._lastDateIds.add(localRecordId);
            }
          }
        });
      }

      this._lastRecordRef = lastRecordId || null;
    }

    if (this._lastDate) {
      const predicates = [
        ...getBasePredicates(this._queryInitial.query),
        {
          att: '_created',
          t: 'ge',
          val: this._lastDate
        }
      ];

      if (this._lastDateIds.size > 0) {
        predicates.push({
          t: 'not',
          val: {
            t: 'in',
            att: 'id',
            val: Array.from(this._lastDateIds)
          }
        });
      }

      this._query.query = {
        t: 'and',
        val: predicates
      };
    }

    this._page++;

    if (isDuplicatePage || !get(res, 'records.length')) {
      return null;
    }

    return res;
  }

  /**
   * Iterate query by page
   * @param {?Function} callback
   */
  async iterate(callback) {
    while (!this._isEnd) {
      const res = await this.next();

      if (res && isFunction(callback)) {
        const callbackRes = await callback(res);
        if (callbackRes === false) {
          this._isEnd = true;
        }
      }

      if (!res || (res.records && res.records.length < this._amountPerIteration)) {
        this._isEnd = true;
      }
    }
  }
}

export default RecordsIterator;
