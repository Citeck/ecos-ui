import { SourcesId } from '@citeck/constants';
import Records from '@citeck/records-core';

export class PropertiesApi {
  static isDraftStatus = async record => {
    const recordInstance = Records.get(record);
    if (recordInstance.id.indexOf('alfresco/') !== -1) {
      return recordInstance.load('invariants:isDraft?bool', true);
    } else {
      return recordInstance.load('_isDraft?bool', true);
    }
  };

  static resetPropertipesDashlet = async record => {
    const isReset = await Records.get(record).reset();

    return isReset;
  };

  getFormList = async function ({ record }) {
    const typeRef = await Records.get(record).load('_etype?id');

    return PropertiesApi.getFormListByType(typeRef);
  };

  static getFormListByType = typeRef =>
    Records.query(
      {
        sourceId: SourcesId.FORM,
        language: 'forms-for-type',
        query: { typeRef }
      },
      ['title']
    );
}
