import moment from 'moment';
import get from 'lodash/get';

import { t } from '../helpers/util';

export default class EsignConverter {
  static _toIsoDate(value) {
    if (!value) {
      return '';
    }

    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? '' : value.toISOString();
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed) {
        return '';
      }

      const strictRu = moment(trimmed, ['DD.MM.YYYY HH:mm:ss', 'DD.MM.YYYY'], true);
      if (strictRu.isValid()) {
        return strictRu.toISOString();
      }

      const iso = moment(trimmed, moment.ISO_8601, true);
      if (iso.isValid()) {
        return iso.toISOString();
      }

      const fallback = new Date(trimmed);
      return Number.isNaN(fallback.getTime()) ? '' : fallback.toISOString();
    }

    const parsed = moment(value);
    return parsed.isValid() ? parsed.toISOString() : '';
  }

  static async getCertificateForModal(source = {}) {
    const target = {};

    if (!source || (source && !Object.keys(source).length)) {
      return target;
    }

    const subjectInfo = source.friendlySubjectInfo();
    const issuerInfo = source.friendlyIssuerInfo();
    const subjectCN = subjectInfo.find(item => item.code === 'CN');
    const issuerCN = issuerInfo.find(item => item.code === 'CN');
    const validFromRaw = get(source, 'validPeriod.from');
    const validToRaw = get(source, 'validPeriod.to');

    target.id = source.serialNumber;
    target.serialNumber = source.serialNumber;
    target.thumbprint = source.thumbprint;
    target.subject = get(subjectCN, 'text', '');
    target.issuer = get(issuerCN, 'text', '');
    target.dateFrom = moment(validFromRaw || new Date()).format('DD.MM.YYYY HH:mm:ss');
    target.dateTo = moment(validToRaw || new Date()).format('DD.MM.YYYY HH:mm:ss');
    target.validFrom = EsignConverter._toIsoDate(validFromRaw);
    target.validTo = EsignConverter._toIsoDate(validToRaw);
    target.provider = await source.privateKey.ProviderName;
    target.name = `${get(subjectCN, 'text', '')} ${t('от')} ${target.dateFrom}`;
    target.friendlySubjectInfo = source.friendlySubjectInfo();
    target.friendlyIssuerInfo = source.friendlyIssuerInfo();

    return target;
  }

  static getCertificateMetadata(certificate = {}, options = {}) {
    const cert = certificate || {};
    const subjectInfo = Array.isArray(cert.friendlySubjectInfo)
      ? cert.friendlySubjectInfo
      : typeof cert.friendlySubjectInfo === 'function'
        ? cert.friendlySubjectInfo()
        : [];

    const findSubjectValue = code => {
      const entry = subjectInfo.find(item => item && item.code === code);
      return entry && entry.text ? String(entry.text).trim() : '';
    };

    const sn = findSubjectValue('SN');
    const g = findSubjectValue('G');
    const fio = [sn, g].filter(Boolean).join(' ').trim();

    const certOwner =
      (cert.subject && String(cert.subject).trim()) ||
      findSubjectValue('CN') ||
      fio ||
      findSubjectValue('O') ||
      (cert.name && String(cert.name).trim()) ||
      '';

    const certSerial = cert.serialNumber || cert.id || '';
    const validFrom = EsignConverter._toIsoDate(cert.validFrom || get(cert, 'validPeriod.from') || cert.dateFrom);
    const validTo = EsignConverter._toIsoDate(cert.validTo || get(cert, 'validPeriod.to') || cert.dateTo);
    const signType =
      options.signType ||
      cert.signType ||
      (options.devMode === 'stub' ? 'STUB' : options.devMode === 'remote' ? 'REMOTE_DEV' : 'CADES_BES');
    const signedAt = options.signedAt || new Date().toISOString();

    return {
      certOwner,
      certSerial,
      validFrom,
      validTo,
      signType,
      signedAt
    };
  }

  static getSignQueryParams(source = {}) {
    const target = {};

    if (!source || (source && !Object.keys(source))) {
      return target;
    }

    const { document, signedMessage, user, isApprovementSignature, thumbprint } = source;

    if (document) {
      target.documentRef = target.nodeRef = document;
    }

    if (signedMessage) {
      target.sign = signedMessage;
    }

    if (user) {
      target.signer = user;
    }

    if (isApprovementSignature === true) {
      target.isApprovementSignature = true;
    }

    if (thumbprint) {
      target.thumbprint = thumbprint;
    }

    return target;
  }
}
