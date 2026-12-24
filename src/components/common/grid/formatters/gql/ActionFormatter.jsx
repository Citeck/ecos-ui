import React from 'react';

import { extractLabel } from '../../../../../helpers/util';
import RecordActions from '@/components/core/Records/actions/recordActions';
import DefaultGqlFormatter from './DefaultGqlFormatter';

class ActionFormatter extends DefaultGqlFormatter {
  state = {
    info: {}
  };

  componentDidMount() {
    const info = RecordActions.getActionInfo(this.props.params);
    this.setState({ info });
  }

  onClick = () => {
    const { row, params } = this.props;
    const ref = row.id || row.recordRef;

    Promise.resolve(RecordActions.execForRecord(ref, params))
      .then(r => r)
      .catch(e => {
        console.error('[ActionFormatter] Failed to execute action', e);
      });
  };

  render() {
    const { cell } = this.props;
    const { info } = this.state;
    const actionName = extractLabel(info.name);

    return (
      <this.PopperWrapper text={cell}>
        <div className="ecos-formatter-action__text" onClick={this.onClick} title={actionName}>
          {cell}
        </div>
      </this.PopperWrapper>
    );
  }
}

export default ActionFormatter;
