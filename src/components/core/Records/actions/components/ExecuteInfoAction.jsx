import { PROXY_URI } from '@citeck/constants/alfresco';
import get from 'lodash/get';
import isNil from 'lodash/isNil';
import isString from 'lodash/isString';
import PropTypes from 'prop-types';
import React from 'react';

import { ResultTypes, normalizeResultType } from '../util/constants';

import { Loader } from '@/components/common';
import { Grid } from '@/components/common/grid';
import { t } from '@/helpers/export/util';
import { isEcosContentUrl, setDownloadParam } from '@/helpers/urls';

import './ExecuteInfoAction.scss';

const Labels = {
  RECORD: 'group-action.label.record',
  STATUS: 'group-action.label.status',
  MSG: 'group-action.label.message',
  ERROR: 'batch-edit.message.ERROR',
  DOWNLOAD: 'actions.document.download',
  REPORT: 'group-action.label.report'
};

const ExecuteInfoAction = React.memo((props = {}) => {
  const type = normalizeResultType(get(props, 'type'));
  let keyField;
  let data;
  let plainMessage = '';
  let isPlainMessage = false;
  let resultsMessage = '';
  let columns = [
    {
      dataField: 'title',
      text: t(Labels.RECORD)
    },
    {
      dataField: 'status',
      text: t(Labels.STATUS),
      width: '275px'
    },
    {
      dataField: 'message',
      text: t(Labels.MSG)
    }
  ];

  switch (type) {
    case ResultTypes.MSG: {
      const rawData = get(props, 'data');
      const rawStatus = isString(rawData) ? undefined : get(rawData, 'status');
      const hasStatus = !isNil(rawStatus) && String(rawStatus).trim() !== '';

      if (hasStatus) {
        keyField = 'status';
        columns = [columns[1], columns[2]];
        data = [{ ...rawData }];
      } else {
        isPlainMessage = true;
        const messageText = isString(rawData) ? rawData : get(rawData, 'message', '');
        plainMessage = isNil(messageText) ? '' : String(messageText);
      }
      break;
    }
    case ResultTypes.ERROR: {
      keyField = 'status';
      columns = [columns[1], columns[2]];
      data = [{ status: t(Labels.ERROR), message: get(props, 'data.message') }];
      break;
    }
    case ResultTypes.LINK: {
      keyField = 'link';
      columns = [
        columns[1],
        {
          dataField: 'link',
          text: t(Labels.DOWNLOAD),
          formatExtraData: {
            formatter: ({ cell }) => {
              let url = cell;

              if (cell.indexOf('workspace://SpacesStore/') !== -1) {
                url = PROXY_URI + cell;
              } else if (isEcosContentUrl(url)) {
                // The `download` attribute below is honoured only for a plain click on the link:
                // opening it in a new tab or copying it has to carry the intent in the url itself.
                url = setDownloadParam(url, true);
              }

              return (
                <a href={url} download onClick={event => event.stopPropagation()}>
                  {t(Labels.DOWNLOAD)}
                </a>
              );
            }
          }
        }
      ];
      data = [{ status: t(Labels.REPORT), link: get(props, 'data.url') }];
      break;
    }
    case ResultTypes.INFO: {
      data = get(props, 'data');
      break;
    }
    case ResultTypes.RESULTS:
    default: {
      keyField = 'nodeRef';
      data = get(props, 'data.results') || [];
      if (type === ResultTypes.RESULTS) {
        const rawResultsMessage = get(props, 'data.message');
        if (isString(rawResultsMessage) && rawResultsMessage.length > 0) {
          resultsMessage = rawResultsMessage;
        }
      }
      break;
    }
  }

  const renderContent = () => {
    if (type === ResultTypes.INFO) {
      return <p>{data}</p>;
    }

    if (isPlainMessage) {
      return <p className="ecos-execute-info-action__message">{plainMessage}</p>;
    }

    const grid = <Grid keyField={keyField} data={data} columns={columns} fixedHeader autoHeight maxHeight="calc(100vh - 200px)" />;

    if (resultsMessage) {
      return (
        <>
          <p className="ecos-execute-info-action__message ecos-execute-info-action__message_with-grid">{resultsMessage}</p>
          {grid}
        </>
      );
    }

    return grid;
  };

  return (
    <>
      {get(props.options, 'isLoading') && <Loader blur rounded />}
      {get(props.options, 'text') && <p className="font-weight-bold">{props.options.text}</p>}
      {renderContent()}
    </>
  );
});

ExecuteInfoAction.propTypes = {
  type: PropTypes.string,
  options: PropTypes.object,
  data: PropTypes.oneOfType([PropTypes.string, PropTypes.object])
};

export default ExecuteInfoAction;
