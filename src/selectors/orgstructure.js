import get from 'lodash/get';

export const selectSelectedPerson = (state, tabId) => get(state, ['orgstructure', tabId, 'id'], '');
