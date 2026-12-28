import React from 'react';

import { t, extractLabel } from '@/helpers/util';
import RecordActions from '@/components/core/Records/actions/recordActions';
import { isErrorNotified, isSilentActionError } from '@/components/core/Records/actions/util/errorUtils';
import BaseFormatter from '../../BaseFormatter';

import { NotificationManager } from '@/services/notifications';

export default class ActionFormatter extends BaseFormatter {
  static TYPE = 'action';

  format(props) {
    const { row, cell, config = {} } = props;

    if (!row || !(row.id || row.recordRef)) {
      return '';
    }

    const { type, actionId } = config;
    let handler = () => {
      const ref = row.id || row.recordRef;
      Promise.resolve(RecordActions.execForRecord(ref, { type })).catch(e => {
        console.error('[ActionFormatter] Failed to execute action', e);
      });
    };
    let actionName = '';
    if (!actionId) {
      const info = RecordActions.getActionInfo({ type });
      actionName = extractLabel(info.name);
    } else {
      handler = async () => {
        const ref = row.id || row.recordRef;
        try {
          const actions = await RecordActions.getActionsForRecord(ref, [actionId]);
          if (!actions.length) {
            NotificationManager.error(t('journals.formatter.action.execution-error'));
          } else {
            await RecordActions.execForRecord(ref, actions[0]);
          }
        } catch (e) {
          console.error('[ActionFormatter] Failed to execute action', e);
          if (!isErrorNotified(e) && !isSilentActionError(e)) {
            NotificationManager.error(t('journals.formatter.action.execution-error'));
          }
        }
      };
    }
    return (
      <div className="ecos-formatter-action__text" onClick={handler} title={actionName}>
        {cell}
      </div>
    );
  }

  getAliases() {
    return ['ActionFormatter'];
  }
}
