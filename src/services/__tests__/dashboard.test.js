import { CONFIG_VERSION } from '@citeck/constants/dashboard';
import { LayoutTypes } from '@citeck/constants/layout';
import get from 'lodash/get';

import en from '../../i18n/en.json';
import ru from '../../i18n/ru.json';
import {
  CONFIGS,
  FULL_DASHBOARD_ID,
  getDefaultDashboardConfig,
  OLD_TO_NEW_CONFIG,
  SHORT_DASHBOARD_ID,
  WIDGETS_BY_ID
} from '../__mocks__/dashboard.mock';
import DashboardService from '../dashboard';
import pageTabList from '../pageTabs/PageTabList';

describe('Dashboard Service', () => {
  describe('Getter key', () => {
    it('Without active tab', () => {
      const key = DashboardService.key;

      expect(key).toEqual(null);
    });

    it('There is an active tab', () => {
      pageTabList.tabs = {
        tabs: [{ isActive: true, id: 'page-test-id' }]
      };
      const key = DashboardService.key;

      expect(key).toEqual('page-test-id');
    });
  });

  describe('Method defaultDashboardTab', () => {
    it('Tab with default label and transmitted layout id', () => {
      const idLayout = DashboardService.newIdLayout;
      const tab = DashboardService.defaultDashboardTab(idLayout);

      expect(tab).toEqual({
        idLayout,
        label: {
          ru: ru['page-tabs.tab-name-default'],
          en: en['page-tabs.tab-name-default']
        }
      });
    });
  });

  describe('Method defaultDashboardConfig', () => {
    it('Default dashboard config with transmitted layout id', () => {
      const idLayout = DashboardService.newIdLayout;
      const config = DashboardService.defaultDashboardConfig(idLayout);

      expect(config).toEqual(getDefaultDashboardConfig(idLayout));
    });
  });

  describe('Method formShortId', () => {
    const data = [
      {
        title: 'Input parameter - full dashboard id',
        input: FULL_DASHBOARD_ID,
        output: SHORT_DASHBOARD_ID
      },
      {
        title: 'Input parameter - short dashboard id',
        input: SHORT_DASHBOARD_ID,
        output: SHORT_DASHBOARD_ID
      },
      {
        title: 'Without input parameter',
        input: '',
        output: ''
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        expect(DashboardService.formShortId(item.input)).toEqual(item.output);
      });
    });
  });

  describe('Method getIdWithoutWorkspace', () => {
    const data = [
      {
        title: 'Workspace-scoped local id - strips the workspace prefix',
        input: `admin$workspace:${SHORT_DASHBOARD_ID}`,
        output: SHORT_DASHBOARD_ID
      },
      {
        title: 'Short dashboard id without workspace - unchanged',
        input: SHORT_DASHBOARD_ID,
        output: SHORT_DASHBOARD_ID
      },
      {
        title: 'Without input parameter',
        input: '',
        output: ''
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        expect(DashboardService.getIdWithoutWorkspace(item.input)).toEqual(item.output);
      });
    });
  });

  describe('Method checkDashboardResult', () => {
    it('Empty dashboard result - generate default dashboard config', () => {
      const result = DashboardService.checkDashboardResult();
      const defaultConfig = getDefaultDashboardConfig();

      expect(get(result, '[0].layout.columns')).toEqual(get(defaultConfig, 'layout.columns'));
      expect(get(result, '[0].layout.tab.label')).toEqual(get(defaultConfig, 'layout.tab.label'));
      expect(get(result, '[0].layout.type')).toEqual(LayoutTypes.TWO_COLUMNS_BS);
    });

    it('Not empty dashboard result', () => {
      const result = DashboardService.checkDashboardResult([{ layout: {} }]);

      expect(result).toEqual([{ layout: {} }]);
    });
  });

  describe('Method parseRequestResult', () => {
    const data = [
      {
        title: 'Empty request result',
        input: null,
        output: {}
      },
      {
        title: 'Request without id',
        input: { params: {} },
        output: { dashboardId: '' }
      },
      {
        title: 'Request without dashboard id (full format)',
        input: { id: FULL_DASHBOARD_ID },
        output: { dashboardId: SHORT_DASHBOARD_ID }
      },
      {
        title: 'Request without dashboard id (short format)',
        input: { id: SHORT_DASHBOARD_ID },
        output: { dashboardId: SHORT_DASHBOARD_ID }
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        expect(DashboardService.parseRequestResult(item.input)).toEqual(item.output);
      });
    });
  });

  describe('Method getCacheKey', () => {
    const data = [
      {
        title: 'Empty input data',
        input: undefined,
        output: 'undefined|undefined'
      },
      {
        title: 'Input object with type data',
        input: { type: 'dashboard' },
        output: 'dashboard|undefined'
      },
      {
        title: 'Input object with user data',
        input: { user: 'admin' },
        output: 'undefined|admin'
      },
      {
        title: 'Input object with type & user data',
        input: { user: 'admin', type: 'dashboard' },
        output: 'dashboard|admin'
      },
      {
        title: 'Input object with type, user & scope data',
        input: { user: 'admin', type: 'dashboard', scope: 'orgstructure' },
        output: 'dashboard|admin|orgstructure'
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        expect(DashboardService.getCacheKey(item.input)).toEqual(item.output);
      });
    });

    it('a scoped dashboard and a dashboard of the same type without a scope get different keys', () => {
      const params = { user: 'admin', type: 'emodel/type@person' };

      expect(DashboardService.getCacheKey({ ...params, scope: 'orgstructure' })).not.toEqual(DashboardService.getCacheKey(params));
    });
  });

  describe('Method defineWaySavingDashboard', () => {
    const data = [
      {
        title: 'Create (keys equal, not for all users, not user dashboard)',
        input: [true],
        output: DashboardService.SaveWays.CREATE
      },
      {
        title: 'Update (keys equal, not for all users, is user dashboard)',
        input: [true, false, true],
        output: DashboardService.SaveWays.UPDATE
      },
      {
        title: 'Update (keys equal, for all users, not user dashboard)',
        input: [true, true],
        output: DashboardService.SaveWays.UPDATE
      },
      {
        title: 'Confirm (keys not equal)',
        input: [false],
        output: DashboardService.SaveWays.CONFIRM
      },
      {
        title: 'Confirm (keys equal, for all users, is user dashboard)',
        input: [true, true, true],
        output: DashboardService.SaveWays.CONFIRM
      },
      {
        title: 'Confirm (without params)',
        input: [],
        output: DashboardService.SaveWays.CONFIRM
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        expect(DashboardService.defineWaySavingDashboard(...item.input)).toEqual(item.output);
      });
    });
  });

  describe('Method generateNewMobileConfig', () => {
    const data = [
      {
        title: 'Empty config',
        input: [],
        output: []
      },
      {
        title: 'Not empty config',
        input: CONFIGS[0][0],
        output: CONFIGS[0][1]
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        const result = DashboardService.generateNewMobileConfig(item.input);

        expect(result).toEqual(item.output);
      });
    });
  });

  describe('Method getWidgetsById', () => {
    const data = [
      {
        title: 'Without widgets',
        input: [],
        output: {}
      },
      {
        title: 'With widgets',
        input: WIDGETS_BY_ID[0][0],
        output: WIDGETS_BY_ID[0][1]
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        const result = DashboardService.getWidgetsById(item.input);

        expect(result).toEqual(item.output);
      });
    });
  });

  describe('Method migrateConfigFromOldVersion', () => {
    const data = [
      {
        title: 'Input config of old version',
        input: OLD_TO_NEW_CONFIG[0][0],
        output: OLD_TO_NEW_CONFIG[0][1]
      },
      {
        title: 'Input config of new version',
        input: OLD_TO_NEW_CONFIG[1][0],
        output: OLD_TO_NEW_CONFIG[1][1]
      }
    ];

    data.forEach(item => {
      it(item.title, () => {
        const result = DashboardService.migrateConfigFromOldVersion(item.input);

        expect(result).toEqual(item.output);
      });
    });

    it('Input empty data (generate default new version config)', () => {
      const result = DashboardService.migrateConfigFromOldVersion();

      expect(result.version).toEqual(CONFIG_VERSION);
      expect(get(result, [result.version, 'desktop'], []).length).toEqual(1);
      expect(get(result, [result.version, 'mobile'], []).length).toEqual(1);
      expect(get(result, [result.version, 'desktop', 0, 'id'])).toEqual(get(result, [result.version, 'mobile', 0, 'id']));
    });
  });
});

describe('DashboardService.mergeWidgetProps', () => {
  const props = { id: 'tasks', config: { settings: { format: 'a' }, widgetDisplayCondition: { t: 'or', val: [] } } };

  it('keeps the display condition when a widget sends only its own settings', () => {
    expect(DashboardService.mergeWidgetProps(props, { config: { settings: { format: 'b' } } })).toEqual({
      id: 'tasks',
      config: { settings: { format: 'b' }, widgetDisplayCondition: { t: 'or', val: [] } }
    });
  });

  it('does not bring back the other settings a widget has dropped', () => {
    expect(DashboardService.mergeWidgetProps({ config: { a: 1 } }, { config: { b: 2 } })).toEqual({ config: { b: 2 } });
  });
});
