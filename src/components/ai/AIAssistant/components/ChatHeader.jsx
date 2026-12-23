import classNames from 'classnames';
import React, { useState, useRef, useEffect, useCallback } from 'react';

import { AGENT_STATUSES } from '../types';

import { Icon } from '@/components/common';
import AiAssistant from '@/components/common/icons/global/AiAssistant';
import { t } from '@/helpers/export/util';

const ACTIVE_AGENT_STATUSES = [
  AGENT_STATUSES.PLANNING,
  AGENT_STATUSES.WAITING_PLAN_APPROVAL,
  AGENT_STATUSES.EXECUTING,
  AGENT_STATUSES.WAITING_STEP_APPROVAL
];

const AGENT_STATUS_LABELS = {
  [AGENT_STATUSES.PLANNING]: 'ai-assistant.agent-status.planning',
  [AGENT_STATUSES.WAITING_PLAN_APPROVAL]: 'ai-assistant.agent-status.waiting-plan',
  [AGENT_STATUSES.EXECUTING]: 'ai-assistant.agent-status.executing',
  [AGENT_STATUSES.WAITING_STEP_APPROVAL]: 'ai-assistant.agent-status.waiting-step'
};

/**
 * Chat header component with export, minimize, full-screen and close buttons.
 * The full-screen button is rendered only when `onToggleMaximize` is given (the chat leaves it out
 * on mobile, where the panel already fills the screen) and never while minimized.
 */
const ChatHeader = ({
  isMinimized,
  onMinimize,
  isMaximized = false,
  onToggleMaximize,
  onClose,
  title = 'Citeck AI',
  agentStatus = null,
  selectedAgent = null,
  onExportMarkdown,
  onExportHtml,
  hasMessages = false
}) => {
  const isAgentActive = agentStatus && ACTIVE_AGENT_STATUSES.includes(agentStatus);
  const [showExportDropdown, setShowExportDropdown] = useState(false);
  const exportDropdownRef = useRef(null);
  // Header buttons carry data-tooltip (the module's styled tooltip, drawn below the button —
  // see _chat-base.scss) together with aria-label: data-tooltip alone is purely visual and gives
  // the button no accessible name. `title` is deliberately NOT set — it would draw the native
  // browser tooltip on top of the styled one.
  const exportLabel = t('ai-assistant.export.button-title');
  const minimizeLabel = isMinimized ? t('ai-assistant.header.expand') : t('ai-assistant.header.minimize');
  const maximizeLabel = isMaximized ? t('ai-assistant.header.restore-size') : t('ai-assistant.header.maximize');
  const closeLabel = t('ai-assistant.header.close');

  const handleClickOutside = useCallback(event => {
    if (exportDropdownRef.current && !exportDropdownRef.current.contains(event.target)) {
      setShowExportDropdown(false);
    }
  }, []);

  useEffect(() => {
    if (showExportDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showExportDropdown, handleClickOutside]);

  return (
    <div className="ai-assistant-chat__header">
      <div className="ai-assistant-chat__header-left">
        <span className="ai-assistant-chat__logo" aria-hidden="true">
          <AiAssistant />
        </span>
        <h3 className="ai-assistant-chat__title">{selectedAgent ? selectedAgent.name : title}</h3>
        {isAgentActive && (
          // `fa-cogs`, not `fa-robot`: the latter is Font Awesome 5 and renders blank in the 4.7
          // bundle this project ships — the same trap `ToolStepProgress` documents. The label is
          // localized like the rest of the panel; the precise status stays in `title`, because the
          // longest of them («Ожидание подтверждения шага») would not fit a pill next to the title.
          <span className="ai-assistant-chat__agent-badge" title={t(AGENT_STATUS_LABELS[agentStatus])}>
            <Icon className="ai-assistant-chat__agent-badge-icon fa fa-cogs" />
            <span className="ai-assistant-chat__agent-badge-text">{t('ai-assistant.agent-badge')}</span>
          </span>
        )}
      </div>
      <div className="ai-assistant-chat__header-actions" ref={exportDropdownRef}>
        {hasMessages && (
          <>
            <button
              className="ai-assistant-chat__minimize"
              onClick={() => setShowExportDropdown(!showExportDropdown)}
              aria-label={exportLabel}
              data-tooltip={exportLabel}
            >
              <Icon className="ai-assistant-chat__icon fa fa-download" />
            </button>
            {showExportDropdown && (
              <div className="ai-assistant-chat__export-dropdown">
                <div
                  className="ai-assistant-chat__export-dropdown-item"
                  onClick={() => {
                    onExportMarkdown?.();
                    setShowExportDropdown(false);
                  }}
                >
                  Markdown (.md)
                </div>
                <div
                  className="ai-assistant-chat__export-dropdown-item"
                  onClick={() => {
                    onExportHtml?.();
                    setShowExportDropdown(false);
                  }}
                >
                  HTML (.html)
                </div>
              </div>
            )}
          </>
        )}
        {/* `fa-minus`, not `fa-window-minimize`: that glyph is drawn at the bottom of its box and sat
            below the line of its neighbours. */}
        <button className="ai-assistant-chat__minimize" onClick={onMinimize} aria-label={minimizeLabel} data-tooltip={minimizeLabel}>
          <Icon className={classNames('ai-assistant-chat__icon', 'fa', isMinimized ? 'fa-window-restore' : 'fa-minus')} />
        </button>
        {onToggleMaximize && !isMinimized && (
          // `fa-expand`/`fa-compress`, not `fa-window-maximize`/`fa-window-restore`: the minimize
          // button already shows `fa-window-restore` for «Развернуть» out of the minimized bar.
          <button
            className="ai-assistant-chat__minimize ai-assistant-chat__maximize"
            onClick={onToggleMaximize}
            aria-label={maximizeLabel}
            data-tooltip={maximizeLabel}
          >
            <Icon className={classNames('ai-assistant-chat__icon', 'fa', isMaximized ? 'fa-compress' : 'fa-expand')} />
          </button>
        )}
        <button className="ai-assistant-chat__close" onClick={onClose} aria-label={closeLabel} data-tooltip={closeLabel}>
          <Icon className="ai-assistant-chat__icon fa fa-times" />
        </button>
      </div>
    </div>
  );
};

export { ACTIVE_AGENT_STATUSES, AGENT_STATUS_LABELS };
export default ChatHeader;
