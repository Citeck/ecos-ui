import { handleActions } from 'redux-actions';

import { setSelectedPerson } from '../actions/orgstructure';

// Picked persons by the id of the page tab: several orgstructure tabs may be open at once, each with its own pick
export const initialState = {};

Object.freeze(initialState);

export default handleActions(
  {
    [setSelectedPerson]: (state, action) => ({
      ...state,
      [action.payload.key]: { id: action.payload.recordRef }
    })
  },
  initialState
);
