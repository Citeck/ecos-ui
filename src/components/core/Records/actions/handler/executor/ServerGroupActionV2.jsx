import Records from '@citeck/records-core';
import get from 'lodash/get';
import isEmpty from 'lodash/isEmpty';
import merge from 'lodash/merge';
import React from 'react';

import { t } from '@/helpers/export/util';
import EcosProgressBar from '@/components/common/EcosProgressBar';
import { DialogManager } from '@/components/common/dialogs';
import { notifyStart, removeNotify } from '../../util/actionUtils';
import { ResultTypes, normalizeResultType } from '../../util/constants';
import ActionsExecutor from '../ActionsExecutor';

const STATUS_WAITING = 'WAITING';
const STATUS_RUNNING = 'RUNNING';
const STATUS_COMPLETED = 'COMPLETED';

const ATT_STATUS = 'status?str';
const ATT_RESULT = 'result?json';
const ATT_TOTAL_COUNT = 'totalCount?num';
const ATT_PROCESSED_COUNT = 'processedCount?num';

const WAITING_DELAY_TIME = [200, 500, 1000, 2000, 3000, 4000, 5000];

const Labels = {
  SENDING_TO_EMAIL: 'record-action.name.export-report.msg.sending-to-email',
  UNEXPECTED_STATUS: 'records-actions.server-group-actions-v2.error.unexpected-status'
};

export default class ServerGroupActionV2 extends ActionsExecutor {
  static ACTION_ID = 'server-group-action-v2';

  async execForRecord(record, action, context) {
    const values = {
      type: 'records-list',
      config: {
        records: [record.id]
      }
    };
    return this.execForValues(values, action);
  }

  async execForRecords(records, action, context) {
    const values = {
      type: 'records-list',
      config: {
        records: records.map(r => r.id)
      }
    };
    return this.execForValues(values, action);
  }

  async execForQuery(query, action, context) {
    const values = {
      type: 'records-query',
      config: {
        query
      }
    };
    return this.execForValues(values, action);
  }

  async execForValues(values, action) {
    const { targetApp, executionParams = {}, valuesParams = {}, outputParams = {} } = action.config || {};

    // deep merge: valuesParams.config (e.g. pageSize) must extend values.config, not replace its records/query
    const actionValuesParams = merge({}, values, valuesParams);
    const actionExecutionParams = { ...executionParams };
    const actionOutputParams = { ...outputParams };

    const groupActionRec = Records.get(targetApp + '/group-action@');
    groupActionRec.att('values', actionValuesParams);
    groupActionRec.att('execution', actionExecutionParams);

    if (!isEmpty(actionOutputParams) && actionOutputParams.type) {
      groupActionRec.att('output', actionOutputParams);
    }

    const actionId = await groupActionRec.save();

    let notify;
    let promiseResolve;
    let promiseReject;
    const promise = new Promise((resolve, reject) => {
      promiseResolve = resolve;
      promiseReject = reject;
    });

    if (get(actionOutputParams, 'type', '').toLowerCase() === 'email') {
      return {
        type: ResultTypes.INFO,
        data: t(Labels.SENDING_TO_EMAIL)
      };
    } else {
      notify = notifyStart('');
    }

    const progressBar = React.createRef();
    let dialog;
    let isFirst = true;

    const waitComplete = async iteration => {
      try {
        const actionAtts = await Records.get(actionId).load([ATT_STATUS, ATT_RESULT, ATT_TOTAL_COUNT, ATT_PROCESSED_COUNT], true);

        const totalCount = actionAtts[ATT_TOTAL_COUNT];
        const processedCount = actionAtts[ATT_PROCESSED_COUNT];

        if (isFirst) {
          isFirst = false;

          dialog = DialogManager.showCustomDialog({
            title: t('group-action.message.processing-the-request'),
            modalClass: 'ecos-modal_width-xs',
            body:
              totalCount === -1 ? (
                <div ref={progressBar}>{t('group-action.message.records-is-unknown', { processedCount: 0 })}</div>
              ) : (
                <EcosProgressBar
                  ref={progressBar}
                  max={totalCount}
                  value={processedCount}
                  filledColor="var(--primary-color)"
                  emptyColor="#f3f7f9"
                  height={10}
                  showPercentage
                />
              )
          });
        } else if (progressBar.current) {
          if (progressBar.current.updateValue) {
            progressBar.current.updateValue(processedCount);
          } else {
            progressBar.current.innerText = t('group-action.message.records-is-unknown', { processedCount });
          }
        }

        const status = actionAtts[ATT_STATUS] || '';
        if (status === STATUS_WAITING || status === STATUS_RUNNING) {
          let timeoutIdx = iteration;
          if (WAITING_DELAY_TIME.length <= timeoutIdx) {
            timeoutIdx = WAITING_DELAY_TIME.length - 1;
          }
          setTimeout(() => waitComplete(iteration + 1), WAITING_DELAY_TIME[timeoutIdx]);
        } else {
          if (status === STATUS_COMPLETED) {
            let result = actionAtts[ATT_RESULT];
            if (result && typeof result === 'object' && result.type) {
              result = {
                ...result,
                type: normalizeResultType(result.type)
              };
            }
            promiseResolve(result);
          } else {
            console.error('[ServerGroupActionV2] error', { values, action, actionAtts });
            promiseReject(new Error(t(Labels.UNEXPECTED_STATUS)));
          }
        }
      } catch (e) {
        console.error('[ServerGroupActionV2] error', { values, action });
        promiseReject(e);
      }
    };
    waitComplete(0);

    return promise.finally(() => {
      if (dialog) {
        dialog.setVisible(false);
      }
      if (notify) {
        removeNotify(notify);
      }
      Records.forget(actionId);
    });
  }
}
