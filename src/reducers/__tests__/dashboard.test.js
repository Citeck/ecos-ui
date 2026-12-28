import { getDashboardConfig, setWarningMessage } from '@/actions/dashboard';
import { setUserData } from '@/actions/user';
import reducer from '@/reducers/dashboard';

describe('dashboard reducer', () => {
  it('keeps a dashboard loading when a user profile widget of the same tab gets its data', () => {
    const loading = reducer({}, getDashboardConfig({ key: 'page-tab-1', recordRef: '' }));
    const state = reducer(loading, setUserData({ stateId: '[page-tab-1]-[widget-1]', data: {} }));

    expect(state['page-tab-1'].isLoading).toBe(true);
  });

  it('forgets the warning about the previous record once another dashboard is requested', () => {
    const warned = reducer({}, setWarningMessage({ key: 'page-tab-1', message: 'No permission' }));
    const state = reducer(warned, getDashboardConfig({ key: 'page-tab-1', recordRef: '' }));

    expect(state['page-tab-1'].warningMessage).toBe('');
  });
});
