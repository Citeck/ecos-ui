import ecosFetch from '@/helpers/ecosFetch';
import { getMLValue, t } from '@/helpers/util';
import { extractHttpErrorMessage } from '../../util/errorUtils';
import ActionsExecutor from '../ActionsExecutor';

const DEFAULT_ERROR_KEY = 'record-action.transform.error.failed';

export default class TransformAction extends ActionsExecutor {
  static ACTION_ID = 'transform';

  async execForRecord(record, action, context) {
    const config = (action && action.config) || {};
    const input = config.input || {
      type: 'entity-content',
      config: { entityRef: record.id }
    };
    const transformations = config.transformations || [];
    const output = config.output || {
      type: 'temp-file',
      config: {}
    };

    const fallbackMessage = t(DEFAULT_ERROR_KEY);
    let response;

    try {
      response = await ecosFetch('/gateway/transformations/api/tfm/transform', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          input,
          transformations,
          output
        })
      });
    } catch (e) {
      console.error('[TransformAction] Request failed', { recordId: record && record.id, actionId: action && action.id, error: e });
      const err = new Error(fallbackMessage);
      err.cause = e;
      throw err;
    }

    if (!response || !response.ok) {
      const userMessage = await extractHttpErrorMessage(response, {
        fallback: fallbackMessage,
        resolveText: getMLValue
      });
      console.error('[TransformAction] HTTP error', {
        status: response && response.status,
        statusText: response && response.statusText,
        recordId: record && record.id,
        actionId: action && action.id
      });
      const err = new Error(userMessage || fallbackMessage);
      if (response && response.status != null) {
        err.status = response.status;
      }
      throw err;
    }

    let json;
    try {
      json = await response.json();
    } catch (e) {
      console.error('[TransformAction] Failed to parse response JSON', {
        recordId: record && record.id,
        actionId: action && action.id,
        error: e
      });
      const err = new Error(fallbackMessage);
      err.cause = e;
      throw err;
    }

    if (!config.output) {
      const a = document.createElement('a');
      a.setAttribute('href', '/gateway/emodel/api/ecos/webapp/content?ref=' + json.result + '&download=true');
      document.body.appendChild(a); // required for firefox
      a.click();
      a.remove();
      return false;
    }
    return json;
  }

  getDefaultActionModel() {
    return {
      name: 'record-action.name.download',
      icon: 'icon-download'
    };
  }
}
