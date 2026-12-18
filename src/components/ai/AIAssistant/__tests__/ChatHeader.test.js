import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import ChatHeader, { ACTIVE_AGENT_STATUSES, AGENT_STATUS_LABELS } from '../components/ChatHeader';
import { AGENT_STATUSES } from '../types';

// Mock Icon component
jest.mock('@/components/common', () => ({
  Icon: ({ className }) => <i className={className} data-testid="icon" />
}));

jest.mock('@/helpers/export/util', () => ({
  t: key => key
}));

describe('ChatHeader', () => {
  const defaultProps = {
    isMinimized: false,
    onMinimize: jest.fn(),
    onClose: jest.fn()
  };

  it('renders title without agent badge when agentStatus is null', () => {
    render(<ChatHeader {...defaultProps} />);
    expect(screen.getByText('Citeck AI')).toBeTruthy();
    expect(screen.queryByText('Agent')).toBeNull();
  });

  it('renders title without agent badge when agentStatus is COMPLETED', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.COMPLETED} />);
    expect(screen.getByText('Citeck AI')).toBeTruthy();
    expect(screen.queryByText('Agent')).toBeNull();
  });

  it('renders title without agent badge when agentStatus is FAILED', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.FAILED} />);
    expect(screen.queryByText('Agent')).toBeNull();
  });

  it('shows agent badge when agentStatus is PLANNING', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.PLANNING} />);
    expect(screen.getByText('ai-assistant.agent-badge')).toBeTruthy();
  });

  it('shows agent badge when agentStatus is EXECUTING', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.EXECUTING} />);
    expect(screen.getByText('ai-assistant.agent-badge')).toBeTruthy();
  });

  it('shows agent badge when agentStatus is WAITING_PLAN_APPROVAL', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.WAITING_PLAN_APPROVAL} />);
    expect(screen.getByText('ai-assistant.agent-badge')).toBeTruthy();
  });

  it('shows agent badge when agentStatus is WAITING_STEP_APPROVAL', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.WAITING_STEP_APPROVAL} />);
    expect(screen.getByText('ai-assistant.agent-badge')).toBeTruthy();
  });

  it('badge has correct title attribute for PLANNING', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.PLANNING} />);
    const badge = screen.getByText('ai-assistant.agent-badge').closest('.ai-assistant-chat__agent-badge');
    expect(badge.getAttribute('title')).toBe('ai-assistant.agent-status.planning');
  });

  it('badge has correct title attribute for EXECUTING', () => {
    render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.EXECUTING} />);
    const badge = screen.getByText('ai-assistant.agent-badge').closest('.ai-assistant-chat__agent-badge');
    expect(badge.getAttribute('title')).toBe('ai-assistant.agent-status.executing');
  });

  it('badge icon is a glyph Font Awesome 4.7 actually has', () => {
    // `fa-robot` is FA5 and renders as an empty box in the 4.7 bundle this project ships
    const { container } = render(<ChatHeader {...defaultProps} agentStatus={AGENT_STATUSES.PLANNING} />);
    const icon = container.querySelector('.ai-assistant-chat__agent-badge-icon');
    expect(icon.className).toContain('fa-cogs');
    expect(icon.className).not.toContain('fa-robot');
  });

  it('renders custom title', () => {
    render(<ChatHeader {...defaultProps} title="Custom Title" />);
    expect(screen.getByText('Custom Title')).toBeTruthy();
  });

  it('renders selectedAgent name instead of default title', () => {
    render(<ChatHeader {...defaultProps} selectedAgent={{ id: 'agent-1', name: 'Бизнес-аналитик' }} />);
    expect(screen.getByText('Бизнес-аналитик')).toBeTruthy();
    expect(screen.queryByText('Citeck AI')).toBeNull();
  });

  it('renders default title when selectedAgent is null', () => {
    render(<ChatHeader {...defaultProps} selectedAgent={null} />);
    expect(screen.getByText('Citeck AI')).toBeTruthy();
  });
});

describe('ACTIVE_AGENT_STATUSES', () => {
  it('includes PLANNING, WAITING_PLAN_APPROVAL, EXECUTING, WAITING_STEP_APPROVAL', () => {
    expect(ACTIVE_AGENT_STATUSES).toContain(AGENT_STATUSES.PLANNING);
    expect(ACTIVE_AGENT_STATUSES).toContain(AGENT_STATUSES.WAITING_PLAN_APPROVAL);
    expect(ACTIVE_AGENT_STATUSES).toContain(AGENT_STATUSES.EXECUTING);
    expect(ACTIVE_AGENT_STATUSES).toContain(AGENT_STATUSES.WAITING_STEP_APPROVAL);
  });

  it('does not include COMPLETED or FAILED', () => {
    expect(ACTIVE_AGENT_STATUSES).not.toContain(AGENT_STATUSES.COMPLETED);
    expect(ACTIVE_AGENT_STATUSES).not.toContain(AGENT_STATUSES.FAILED);
  });
});

describe('AGENT_STATUS_LABELS', () => {
  it('has labels for all active statuses', () => {
    ACTIVE_AGENT_STATUSES.forEach(status => {
      expect(AGENT_STATUS_LABELS[status]).toBeTruthy();
    });
  });
});

// D-405-3: header buttons are named via aria-label + data-tooltip (the module's styled tooltip)
// instead of title, which would draw a second, native tooltip on top of the styled one.
// The mocked t() returns keys as-is, so accessible names are compared against locale keys.
describe('Header button tooltips and accessible names (D-405-3)', () => {
  const defaultProps = {
    isMinimized: false,
    onMinimize: jest.fn(),
    onClose: jest.fn()
  };

  it('close button has accessible name and styled tooltip', () => {
    render(<ChatHeader {...defaultProps} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.header.close' });
    expect(button.getAttribute('aria-label')).toBe('ai-assistant.header.close');
    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.header.close');
  });

  it('minimize button has accessible name and styled tooltip', () => {
    render(<ChatHeader {...defaultProps} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.header.minimize' });
    expect(button.getAttribute('aria-label')).toBe('ai-assistant.header.minimize');
    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.header.minimize');
  });

  it('minimize button label switches to expand when minimized', () => {
    render(<ChatHeader {...defaultProps} isMinimized={true} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.header.expand' });
    expect(button.getAttribute('aria-label')).toBe('ai-assistant.header.expand');
    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.header.expand');
    expect(screen.queryByRole('button', { name: 'ai-assistant.header.minimize' })).toBeNull();
  });

  it('export button has accessible name and styled tooltip', () => {
    render(<ChatHeader {...defaultProps} hasMessages={true} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.export.button-title' });
    expect(button.getAttribute('aria-label')).toBe('ai-assistant.export.button-title');
    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.export.button-title');
  });

  it('header buttons have no title attribute', () => {
    render(<ChatHeader {...defaultProps} hasMessages={true} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.length).toBe(3);
    buttons.forEach(button => {
      expect(button.hasAttribute('title')).toBe(false);
    });
  });
});

describe('Export button', () => {
  const defaultProps = {
    isMinimized: false,
    onMinimize: jest.fn(),
    onClose: jest.fn(),
    onExportMarkdown: jest.fn(),
    onExportHtml: jest.fn()
  };

  const getExportButton = container => {
    const downloadIcon = container.querySelector('.fa-download');
    return downloadIcon ? downloadIcon.closest('button') : null;
  };

  it('does not render export button when hasMessages is false', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={false} />);
    expect(getExportButton(container)).toBeNull();
  });

  it('renders export button when hasMessages is true', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={true} />);
    expect(getExportButton(container)).not.toBeNull();
  });

  it('shows dropdown on export button click', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={true} />);
    fireEvent.click(getExportButton(container));
    expect(container.querySelector('.ai-assistant-chat__export-dropdown')).not.toBeNull();
  });

  it('calls onExportMarkdown when Markdown option clicked', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={true} />);
    fireEvent.click(getExportButton(container));
    const items = container.querySelectorAll('.ai-assistant-chat__export-dropdown-item');
    fireEvent.click(items[0]);
    expect(defaultProps.onExportMarkdown).toHaveBeenCalled();
  });

  it('calls onExportHtml when HTML option clicked', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={true} />);
    fireEvent.click(getExportButton(container));
    const items = container.querySelectorAll('.ai-assistant-chat__export-dropdown-item');
    fireEvent.click(items[1]);
    expect(defaultProps.onExportHtml).toHaveBeenCalled();
  });

  it('closes dropdown after selection', () => {
    const { container } = render(<ChatHeader {...defaultProps} hasMessages={true} />);
    fireEvent.click(getExportButton(container));
    expect(container.querySelector('.ai-assistant-chat__export-dropdown')).not.toBeNull();
    const items = container.querySelectorAll('.ai-assistant-chat__export-dropdown-item');
    fireEvent.click(items[0]);
    expect(container.querySelector('.ai-assistant-chat__export-dropdown')).toBeNull();
  });
});

// COREDEV-847: the full-screen toggle next to «Свернуть» and «Закрыть».
describe('ChatHeader full-screen button', () => {
  const baseProps = {
    isMinimized: false,
    onMinimize: jest.fn(),
    onClose: jest.fn()
  };

  const getMaximizeButton = container => container.querySelector('.ai-assistant-chat__maximize');

  it('is not rendered without onToggleMaximize (the chat leaves it out on mobile)', () => {
    const { container } = render(<ChatHeader {...baseProps} />);
    expect(getMaximizeButton(container)).toBeNull();
  });

  it('is not rendered while the window is minimized', () => {
    const { container } = render(<ChatHeader {...baseProps} isMinimized onToggleMaximize={jest.fn()} />);
    expect(getMaximizeButton(container)).toBeNull();
  });

  it('offers full screen with an accessible name and the expand icon when not maximized', () => {
    const { container } = render(<ChatHeader {...baseProps} onToggleMaximize={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.header.maximize' });

    expect(button).toBe(getMaximizeButton(container));
    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.header.maximize');
    // The label alone says the state: `aria-pressed` next to a label that changes would announce it twice.
    expect(button.hasAttribute('aria-pressed')).toBe(false);
    expect(button.querySelector('.fa-expand')).not.toBeNull();
  });

  it('offers restoring the size with the compress icon when maximized', () => {
    render(<ChatHeader {...baseProps} isMaximized onToggleMaximize={jest.fn()} />);
    const button = screen.getByRole('button', { name: 'ai-assistant.header.restore-size' });

    expect(button.getAttribute('data-tooltip')).toBe('ai-assistant.header.restore-size');
    expect(button.querySelector('.fa-compress')).not.toBeNull();
  });

  it('calls onToggleMaximize on click and leaves minimize and close alone', () => {
    const onToggleMaximize = jest.fn();
    const onMinimize = jest.fn();
    const onClose = jest.fn();
    render(<ChatHeader {...baseProps} onMinimize={onMinimize} onClose={onClose} onToggleMaximize={onToggleMaximize} />);

    fireEvent.click(screen.getByRole('button', { name: 'ai-assistant.header.maximize' }));

    expect(onToggleMaximize).toHaveBeenCalledTimes(1);
    expect(onMinimize).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sits between the minimize and the close buttons', () => {
    const { container } = render(<ChatHeader {...baseProps} onToggleMaximize={jest.fn()} />);
    const buttons = [...container.querySelectorAll('.ai-assistant-chat__header-actions > button')];

    expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
      'ai-assistant.header.minimize',
      'ai-assistant.header.maximize',
      'ai-assistant.header.close'
    ]);
  });
});
