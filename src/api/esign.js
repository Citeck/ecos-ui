import { PROXY_URI } from '@citeck/constants/alfresco';
import { EDI_REQUEST, Labels } from '@citeck/constants/esign';
import Records from '@citeck/records-core';
import get from 'lodash/get';
import set from 'lodash/set';

import { t } from '../helpers/util';
import getCadespluginAPI from '../services/asyncCadesPlugin';
import createDevStubApi, { DevModes, isDevModeEnabled } from '../services/asyncCadesPlugin/devStub';
import ConfigService, { ALFRESCO_ENABLED, ESIGN_DEV_MODE } from '../services/config/ConfigService';
import NotificationManager from '../services/notifications/NotificationManager';

class EsignApi {
  static _cadespluginApi = null;

  constructor() {
    /**
     * Disable standard notifications from the plugin
     */
    set(window, 'cadesplugin_skip_extension_install', true);
  }

  get cadespluginApi() {
    return EsignApi._cadespluginApi;
  }

  set cadespluginApi(api) {
    EsignApi._cadespluginApi = api;
    set(window, 'cadesplugin.api', api);
  }

  get hasCadesplugin() {
    return this.cadespluginApi !== null;
  }

  getDevModeConfig = async () => {
    const config = await ConfigService.getValue(ESIGN_DEV_MODE);

    return isDevModeEnabled(config) ? config : null;
  };

  getCadespluginApi = async (forcibly = false) => {
    const api = get(window, 'cadesplugin.api', null);

    if (!api || forcibly) {
      const devConfig = await this.getDevModeConfig();

      if (devConfig) {
        const devApi = createDevStubApi(devConfig);

        // The modal is not a reliable place to announce the mode: with a single
        // certificate the flow signs without opening it, and silentSign never opens it
        // at all. This fires once per page, when the stand-in is created.
        NotificationManager.warning(
          t(devApi.mode === DevModes.REMOTE ? Labels.DEV_MODE_REMOTE : Labels.DEV_MODE_STUB),
          t(Labels.DEV_MODE_TITLE)
        );
        this.cadespluginApi = devApi;

        return devApi;
      }

      const api = await getCadespluginAPI();

      this.cadespluginApi = api;

      if (api === null) {
        throw new Error();
      }

      this.cadespluginApi = api;

      return api;
    }

    return api;
  };

  async getCertificates(thumbprints) {
    if (Array.isArray(thumbprints) && thumbprints.length > 0) {
      return await Promise.all(thumbprints.map(this.cadespluginApi.getCert));
    } else if (typeof thumbprints === 'string' || thumbprints instanceof String) {
      return [await this.cadespluginApi.getCert(thumbprints)];
    } else {
      return await this.cadespluginApi.getValidCertificates();
    }
  }

  getDocumentData = async (record, contentAtt = '', hasAlfresco = null) => {
    if (hasAlfresco === null) {
      hasAlfresco = await ConfigService.getValue(ALFRESCO_ENABLED);
    }

    if (hasAlfresco) {
      return fetch(`${PROXY_URI}acm/digestAndAttr?nodeRef=${record}`, {
        method: 'GET',
        credentials: 'include'
      }).then(response => response.json());
    }

    return Records.query(
      {
        sourceId: EDI_REQUEST.GET_DIGEST,
        query: { documentRef: record, contentAtt: contentAtt }
      },
      {
        success: 'success?bool',
        digestResult: 'digestResult?str',
        errorString: 'errorString?str',
        data: 'data?str'
      }
    );
  };

  async getSignedDocument(thumbprint, base64) {
    return await this.cadespluginApi.signBase64(thumbprint, base64);
  }

  verifySigned = async (signedMessage, signedDocument) => {
    return await this.cadespluginApi.verifyBase64(signedMessage, signedDocument);
  };

  sendSignedDocument = async (body = {}, hasAlfresco = null, options = {}) => {
    if (hasAlfresco === null) {
      hasAlfresco = await ConfigService.getValue(ALFRESCO_ENABLED);
    }

    const throwOnError = Boolean(options && options.throwOnError);

    if (hasAlfresco) {
      const request = fetch(`${PROXY_URI}acm/digitalSignaturePut`, {
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify(body)
      }).then(async response => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        if (!throwOnError) {
          return;
        }

        const contentType =
          response.headers && typeof response.headers.get === 'function' ? response.headers.get('content-type') || '' : '';
        if (typeof response.json === 'function' && (!contentType || contentType.includes('application/json'))) {
          const parsed = await response.json().catch(() => null);
          if (parsed && typeof parsed === 'object') {
            return parsed;
          }
        }

        return { success: true };
      });

      if (throwOnError) {
        return request;
      }

      return request.catch(error => {
        console.error(error);
      });
    }

    const rec = Records.get(EDI_REQUEST.PUT_DIGITAL_SIGNATURE + '?alias=' + body.nodeRef.split('@')[1]);

    rec.att('_self', body);

    return rec.save('?json');
  };
}

export default new EsignApi();
