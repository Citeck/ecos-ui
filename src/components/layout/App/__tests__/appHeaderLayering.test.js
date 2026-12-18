/**
 * @jest-environment jsdom
 */
import path from 'path';

import { ROOT, cascade, compileScss } from '@/testUtils/cssCascade';

// COREDEV-847: the AI assistant window (a body-level portal) is above everything on the page, the
// application header included. The header is lifted above it only while one of its popups is open,
// and never while a modal is open — otherwise it would bury the modal under that popup.
describe('application header layering over the AI assistant window', () => {
  let appSheets;
  let chatSheets;

  beforeAll(() => {
    appSheets = [compileScss(path.join(ROOT, 'src/components/layout/App/App.scss'))];
    chatSheets = [compileScss(path.join(ROOT, 'src/components/ai/AIAssistant/styles/index.scss'))];
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
  });

  // The markup the selectors are written against: `App.jsx` renders the header as
  // `div#alf-hd.app-header` inside `.app-container`, a reactstrap Dropdown marks its open menu
  // `.dropdown-menu.show`, and `WorkspaceSidebar` is mounted only while open.
  const renderHeader = (popup = '') => {
    document.body.innerHTML = `
      <div class="app-container">
        <div id="alf-hd" class="app-header">
          <div class="ecos-header">${popup}</div>
        </div>
      </div>`;
    return document.querySelector('.app-header');
  };

  const OPEN_MENU = '<div class="ecos-header-user dropdown show"><div class="ecos-header-user__menu dropdown-menu show"></div></div>';
  const CLOSED_MENU = '<div class="ecos-header-user dropdown"><div class="ecos-header-user__menu dropdown-menu"></div></div>';
  const WORKSPACE_PANEL = '<div class="citeck-workspace-sidebar"></div>';

  const headerZ = header => Number(cascade(header, appSheets, 'z-index'));

  const chatZ = () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="ai-assistant-resizable"></div>');
    return Number(cascade(document.querySelector('.ai-assistant-resizable'), chatSheets, 'z-index'));
  };

  it('keeps the header below the assistant window while nothing is open', () => {
    const header = renderHeader(CLOSED_MENU);
    expect(headerZ(header)).toBe(906);
    expect(headerZ(header)).toBeLessThan(chatZ());
  });

  it('lifts the header above the assistant window while a header dropdown is open', () => {
    const header = renderHeader(OPEN_MENU);
    expect(headerZ(header)).toBeGreaterThan(chatZ());
  });

  it('lifts the header above the assistant window while the workspace panel is open', () => {
    const header = renderHeader(WORKSPACE_PANEL);
    expect(headerZ(header)).toBeGreaterThan(chatZ());
  });

  it.each([
    ['a header dropdown', OPEN_MENU],
    ['the workspace panel', WORKSPACE_PANEL]
  ])('leaves the header under a modal even with %s open', (_, popup) => {
    const header = renderHeader(popup);
    document.body.classList.add('modal-open');
    expect(headerZ(header)).toBe(906);
  });
});
