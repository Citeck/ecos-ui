import pageTabList from '../PageTabList';

describe('PageTabList popstate handler', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
    pageTabList.tabs = { tabs: [] };
  });

  it('activates the matched tab and updates its stored link to the restored history URL', () => {
    const journalLink = '/v2/journals?ws=default&journalId=contracts&viewMode=table';
    const journalSearchLink = '/v2/journals?ws=default&journalId=contracts&viewMode=table&search=%D0%90%D0%BB%D1%8C%D1%84%D0%B0';
    const dashboardLink = '/v2/dashboard?ws=default';

    pageTabList.tabs = {
      tabs: [
        { id: 'tab-journal', link: journalLink, title: { ru: 'Договоры', en: 'Contracts' }, isActive: false },
        { id: 'tab-dashboard', link: dashboardLink, title: { ru: 'Главная', en: 'Home' }, isActive: true }
      ]
    };

    window.history.replaceState({}, '', journalSearchLink);
    window.dispatchEvent(new PopStateEvent('popstate'));

    const activeTab = pageTabList.activeTab;
    expect(activeTab.id).toBe('tab-journal');
    expect(activeTab.isActive).toBe(true);
    expect(activeTab.link).toBe('/v2/journals?ws=default&journalId=contracts&viewMode=table&search=Альфа');

    const dashboardTab = pageTabList.getTabById('tab-dashboard');
    expect(dashboardTab.isActive).toBe(false);
  });
});
