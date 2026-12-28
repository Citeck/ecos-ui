import Records from '@citeck/records-core';
import classNames from 'classnames';
import isEmpty from 'lodash/isEmpty';
import uniqueId from 'lodash/uniqueId';
import PropTypes from 'prop-types';
import React, { Component } from 'react';

import { Tooltip } from '../../../../common';
import { Btn, IcoBtn } from '../../../../common/btns';
import { Grid } from '../../../../common/grid';
import InlineToolsDisconnected from '../../../grid/InlineTools/InlineToolsDisconnected';
import { AssocLink } from '../../AssocLink';
import CreateVariants from '../CreateVariants';
import MenuCreateVariants from '../CreateVariants/MenuCreateVariants';
import { Labels } from '@/components/common/form/SelectJournal/constants';

import DebugFormAction from '@/components/core/Records/actions/handler/executor/DebugFormAction';
import RecordActions from '@/components/core/Records/actions/recordActions';
import { isErrorNotified, isSilentActionError } from '@/components/core/Records/actions/util/errorUtils';
import { getFormattedLink, getFormatter } from '@/components/common/form/SelectJournal/helpers';
import ChevronRight from '@/components/common/icons/ChevronRight';
import Close from '@/components/common/icons/Close';
import Edit from '@/components/common/icons/Edit';
import Subtract from '@/components/common/icons/Subtract';
import VerticalActions from '@/components/common/icons/VerticalActions';
import Debug from '@/components/common/icons/global/Debug';
import { getEnabledWorkspaces, getMLValue, t } from '@/helpers/util';
import { NotificationManager } from '@/services/notifications';

import './InputView.scss';

class InputView extends Component {
  shouldComponentUpdate(nextProps, nextState) {
    if (nextProps.selectedRows !== this.props.selectedRows) return true;
    if (nextProps.disabled !== this.props.disabled) return true;
    if (nextProps.viewMode !== this.props.viewMode) return true;
    if (nextProps.openNewBrowserTab !== this.props.openNewBrowserTab) return true;
    if (nextProps.isModalMode !== this.props.isModalMode) return true;
    if (nextProps.multiple !== this.props.multiple) return true;
    if (nextProps.isCompact !== this.props.isCompact) return true;
    if (nextProps.gridData !== this.props.gridData) return true;
    // The value error lands after the fetch, with nothing else changing (COREDEV-466).
    if (nextProps.error !== this.props.error) return true;
    if (nextProps.valueError !== this.props.valueError) return true;
    if (nextProps.hideActionButton !== this.props.hideActionButton) return true;
    if (nextProps.hideDeleteRowButton !== this.props.hideDeleteRowButton) return true;
    if (nextProps.hideEditRowButton !== this.props.hideEditRowButton) return true;
    if (nextState.aditionalButtons !== this.state.aditionalButtons) return true;
    if (nextState.createVariants !== this.state.createVariants) return true;
    if (nextState.isOpenMenuActions !== this.state.isOpenMenuActions) return true;

    if (nextProps.gridData && nextProps.gridData.data !== this.props.gridData?.data) return true;
    if (nextProps.gridData && nextProps.gridData.columns !== this.props.gridData?.columns) return true;
    if (nextProps.gridData && nextProps.gridData.total !== this.props.gridData?.total) return true;

    return false;
  }

  menuRef = React.createRef();

  state = {
    aditionalButtons: [],
    createVariants: [],
    targetId: uniqueId('SelectJournal'),
    isOpenMenuActions: false,
    isFlipped: false
  };

  stopBlur = false;

  componentDidMount() {
    const { createVariants } = this.state;

    if (this.props.enableCreateButton && createVariants.length === 0) {
      this.fetchCreateVariants().then(variants => {
        this.setState({ createVariants: variants });
      });
    }

    if (!this.props.multiple) {
      document.addEventListener('click', this.closeMenuActions);
    }
  }

  checkFlip() {
    const el = this.menuRef.current;
    if (!el) {
      return;
    }

    const rect = el.getBoundingClientRect();
    const spaceRight = window.innerWidth - rect.right;
    const required = 200;
    const shouldFlip = spaceRight < required;
    if (shouldFlip !== this.state.isFlipped && !this.state.isFlipped) {
      this.setState({ isFlipped: shouldFlip });
    }
  }

  componentDidUpdate(prevProps, _prevState) {
    const { customActionRefs, selectedRows } = this.props;

    if (!isEmpty(customActionRefs) && prevProps.selectedRows !== selectedRows) {
      this.fetchActionButtons(selectedRows.map(row => row.id));
    }

    if (this.state.isOpenMenuActions && !_prevState.isOpenMenuActions) {
      this.checkFlip();
    }
  }

  componentWillUnmount() {
    if (!this.props.multiple) {
      document.removeEventListener('click', this.closeMenuActions);
    }
  }

  get textForModal() {
    const { selectedRows, multiple } = this.props;
    return isEmpty(selectedRows) ? t(Labels.INPUT_BTN_SELECT) : multiple ? t(Labels.INPUT_BTN_ADD) : t(Labels.INPUT_BTN_CHANGE);
  }

  onBlur = () => {
    const { onBlur } = this.props;

    if (!this.stopBlur && typeof onBlur === 'function') {
      onBlur.call(this);
    }
  };

  onClick = () => {
    const { openSelectModal } = this.props;

    if (typeof openSelectModal === 'function') {
      this.stopBlur = true;
      openSelectModal.call(this);
    }
  };

  closeMenuActions = () => {
    this.setState({ isOpenMenuActions: false });
  };

  toggleIsOpenMenuActions = e => {
    if (e) {
      e.stopPropagation();
    }

    this.setState(state => ({ isOpenMenuActions: !state.isOpenMenuActions }));
  };

  onCustomActionClick = async (recordRef, action) => {
    try {
      await RecordActions.execForRecord(recordRef, action);
    } catch (e) {
      console.error(`Exception while execForRecord. RecordRef: ${recordRef}, Action: ${action}`, e);

      if (!isErrorNotified(e) && !isSilentActionError(e)) {
        NotificationManager.error(t('journals.formatter.action.execution-error'));
      }
    }
  };

  fetchCreateVariants = async () => {
    const { journalId } = this.props;
    const recordRef = `uiserv/rjournal@${journalId}`;

    try {
      const variants = (await Records.get(recordRef).load('createVariants[]?json', true)) || [];

      return variants.map(variant => ({
        ...variant,
        title: getMLValue(variant.name)
      }));
    } catch (e) {
      console.error(`Error during loading journals(${journalId}) create variants`, e);

      return [];
    }
  };

  fetchActionButtons = records => {
    const onCreate = this.props.onCreate;
    const refs = this.props.customActionRefs;
    const options = {
      newBrowserTab: this.props.isModalMode,
      onRecordCreated: onCreate
    };

    RecordActions.getActionsForRecords(records, refs, options)
      .then(({ forRecord }) => {
        if (!isEmpty(forRecord)) {
          this.setState({ aditionalButtons: forRecord });
        }
      })
      .catch(e => {
        console.error(`Error during loading action buttons(${refs.join(',')})`, e);
      });
  };

  renderSelectedValue(item) {
    const { isSelectedValueAsText, isModalMode, openNewBrowserTab, linkFormatter } = this.props;
    const enabledWorkspaces = getEnabledWorkspaces();

    const formatterFunc = getFormatter(linkFormatter);

    const props = {};

    if (!isSelectedValueAsText) {
      const link = getFormattedLink({ item, formatterFunc });

      props.link = link;
      props.paramsLink = { openNewBrowserTab: typeof openNewBrowserTab === 'boolean' ? openNewBrowserTab : isModalMode };

      const newUrl = new URL(link, window.location.origin);
      const searchParams = new URLSearchParams(newUrl.search);

      if (enabledWorkspaces) {
        props.paramsLink = {
          ...props.paramsLink,
          workspaceId: searchParams.get('ws')
        };
      }
    }

    return <AssocLink label={item.disp} asText={isSelectedValueAsText} {...props} className="select-journal__values-list-disp" />;
  }

  renderCompactList = () => {
    const { selectedRows, isCompact } = this.props;
    const { targetId } = this.state;

    if (!isCompact || isEmpty(selectedRows)) {
      return null;
    }

    const compactValue = selectedRows.map(item => item.disp).join(', ');

    return (
      <Tooltip showAsNeeded target={targetId} uncontrolled text={compactValue} className="select-journal__values-list-tooltip">
        <div id={targetId} className="select-journal__values-list_compact">
          {compactValue}
        </div>
      </Tooltip>
    );
  };

  renderInlineTools = (settings = {}) => {
    const { selectedRows = [], hideEditRowButton, hideDeleteRowButton, disabled, hideActionButton } = this.props;

    if (disabled || hideActionButton) {
      return null;
    }

    const rowFromSettings = settings?.row;
    const rowId = rowFromSettings?.id;
    const row = (rowId != null && Array.isArray(selectedRows) && selectedRows.find(item => item.id === rowId)) || rowFromSettings;

    if (!row || row.id == null) {
      return null;
    }

    const inlineToolsActionClassName =
      'ecos-btn_i ecos-btn_brown ecos-btn_width_auto ecos-btn_hover_t-dark-brown ecos-btn_x-step_10 ecos-inline-tools-btn';
    const iconButtons = [];

    if (row.canEdit && !hideEditRowButton) {
      iconButtons.push(
        <IcoBtn
          key={'edit'}
          type="button"
          icon={'icon-edit'}
          className={classNames(inlineToolsActionClassName, 'fitnesse-inline-tools-actions-btn__edit')}
          onClick={e => this.handleAction(e, () => this.props.editValue && this.props.editValue(row.id))}
        />
      );
    }

    if (!hideDeleteRowButton) {
      iconButtons.push(
        <IcoBtn
          key={'delete'}
          type="button"
          icon={'icon-delete'}
          className={classNames(inlineToolsActionClassName, 'fitnesse-inline-tools-actions-btn__delete')}
          onClick={e => this.handleAction(e, () => this.props.deleteValue && this.props.deleteValue(row.id))}
        />
      );
    }

    if (iconButtons.length === 0) {
      return null;
    }

    return <InlineToolsDisconnected rowId={row.id} tools={iconButtons} />;
  };

  handleAction = (e, callback) => {
    e && typeof e.stopPropagation === 'function' && e.stopPropagation();
    callback && !this.props.disabled && callback(e);
  };

  renderActionChoice = () =>
    !this.props.disabled && (
      <span
        className="select-journal__values-list-actions_item select-journal_action_open-modal"
        onClick={e => this.handleAction(e, this.onClick)}
        role="choice-control"
      >
        <ChevronRight width={14} height={14} />
      </span>
    );

  renderActionsMenu = item => {
    const { onCreate, getCreateWorkspaceId } = this.props;
    const { aditionalButtons, isOpenMenuActions, createVariants, isFlipped } = this.state;

    return (
      <>
        {this.renderActionChoice()}
        {((item && !isEmpty(aditionalButtons[item.id])) || createVariants.length > 0) && (
          <span
            className={classNames('select-journal__values-list-actions_item', { active: isOpenMenuActions })}
            onClick={this.toggleIsOpenMenuActions}
            role="actions-control"
            {...(item && item.id && { ['data-id']: item.id })}
          >
            <VerticalActions width={14} height={14} />
            {isOpenMenuActions && (
              <ul ref={this.menuRef} className={classNames('select-journal__values-list-actions-menu', { flip: isFlipped })}>
                {createVariants.length > 0 && (
                  <MenuCreateVariants items={createVariants} onCreateFormSubmit={onCreate} getCreateWorkspaceId={getCreateWorkspaceId} />
                )}

                {item &&
                  !isEmpty(aditionalButtons[item.id]) &&
                  aditionalButtons[item.id].map(button => (
                    <li
                      key={button.id}
                      data-id={button.id}
                      onClick={e => this.handleAction(e, () => this.onCustomActionClick(item.id, button))}
                    >
                      {button.type === DebugFormAction.ACTION_ID ? <Debug /> : <span className={`icon ${button.icon}`} />}
                      <p>{button.name}</p>
                    </li>
                  ))}
              </ul>
            )}
          </span>
        )}
      </>
    );
  };

  renderList = () => {
    const {
      viewMode,
      disabled,
      multiple,
      editValue,
      placeholder,
      deleteValue,
      selectedRows,
      hideEditRowButton,
      hideDeleteRowButton,
      gridData,
      isCompact,
      selectedQueryInfo
    } = this.props;

    const { aditionalButtons } = this.state;

    if (isCompact) {
      return null;
    }

    if (selectedQueryInfo) {
      return (
        <div className="select-journal__value-selection">
          <div>{selectedQueryInfo}</div>
          {!disabled && (
            <div className="select-journal__values-list-actions">
              {!isEmpty(aditionalButtons[selectedQueryInfo.id]) &&
                aditionalButtons[selectedQueryInfo.id].map(button => (
                  <span
                    key={button.id}
                    data-id={button.id}
                    className={`icon ${button.icon}`}
                    onClick={() => this.onCustomActionClick(selectedQueryInfo.id, button)}
                  />
                ))}
              {!hideDeleteRowButton && (
                <span className="icon icon-delete" role="cancel-control" onClick={e => this.handleAction(e, deleteValue)} />
              )}
            </div>
          )}
        </div>
      );
    }

    if (viewMode !== 'table' && isEmpty(selectedRows) && !multiple) {
      return (
        <div
          className={classNames('select-journal__values-list', { multiple, disabled })}
          onClick={e => this.handleAction(e, this.onClick)}
        >
          <div className="select-journal__values-list_text-content">
            <span>{placeholder || t(Labels.PLACEHOLDER)}</span>
            <div className="select-journal__values-list-actions">{this.renderActionsMenu()}</div>
          </div>
        </div>
      );
    }

    if (viewMode === 'table') {
      const { hideActionButton } = this.props;

      const hasData = !isEmpty(selectedRows);
      const showInlineTools = hasData && !hideActionButton && !disabled && !(hideEditRowButton && hideDeleteRowButton);
      const isViewOnly = !!hideActionButton;
      const useScrollable = hasData && !isViewOnly;
      const inlineToolsKey = showInlineTools
        ? `${Number(Boolean(hideEditRowButton))}-${Number(Boolean(hideDeleteRowButton))}-${(selectedRows || [])
            .map(row => `${row?.id}=${row?.canEdit ? 1 : 0}`)
            .join('|')}`
        : 'off';

      return (
        <div className="mb-3">
          <Grid
            {...gridData}
            autoHeight={useScrollable}
            byContentHeight={useScrollable}
            scrollable={useScrollable}
            inlineTools={showInlineTools ? this.renderInlineTools : undefined}
            key={`grid-${gridData?.total}-${gridData?.data?.length || 0}-${inlineToolsKey}`}
          />
        </div>
      );
    }

    return (
      <ul className={classNames('select-journal__values-list', { multiple, disabled })} onClick={e => this.handleAction(e, this.onClick)}>
        {selectedRows.map(item => (
          <li className="select-journal__values-list_text-content" key={item.id}>
            {this.renderSelectedValue(item)}

            {!disabled && (
              <div className="select-journal__values-list-actions">
                {!(!item.canEdit || hideEditRowButton) && multiple && (
                  <span
                    className="select-journal__values-list-actions_item"
                    data-id={item.id}
                    onClick={e => this.handleAction(e, () => editValue(item.id))}
                  >
                    <Edit width={14} height={14} />
                  </span>
                )}
                {!hideDeleteRowButton && (
                  <span
                    className="select-journal__values-list-actions_item"
                    data-id={item.id}
                    onClick={e => this.handleAction(e, () => deleteValue(item.id))}
                    role="cancel-control"
                  >
                    <Close width={14} height={14} />
                  </span>
                )}
                {!multiple && this.renderActionsMenu(item)}
              </div>
            )}
          </li>
        ))}
        {!!multiple && !disabled && (
          <li onClick={e => this.handleAction(e, this.onClick)} role="choice-control" className="select-journal__values-list__action_add">
            <Subtract />
          </li>
        )}
      </ul>
    );
  };

  renderActionButton() {
    const { error, disabled, autoFocus, hideActionButton } = this.props;

    if (error || hideActionButton) {
      return null;
    }

    return (
      <Btn
        className={classNames('ecos-btn_blue ecos-btn_narrow')}
        onClick={this.onClick}
        disabled={disabled}
        autoFocus={autoFocus}
        onBlur={this.onBlur}
        role="choice-control"
      >
        {this.textForModal}
      </Btn>
    );
  }

  renderCustomButtons() {
    const { onCreate, getCreateWorkspaceId } = this.props;
    const { createVariants } = this.state;

    if (createVariants.length > 0) {
      return <CreateVariants items={createVariants} onCreateFormSubmit={onCreate} getCreateWorkspaceId={getCreateWorkspaceId} />;
    }

    return null;
  }

  render() {
    const { error, valueError, className, isCompact, viewMode, multiple, disabled } = this.props;
    const wrapperClasses = classNames(
      'select-journal__input-view',
      {
        'select-journal__input-view_compact': isCompact
      },
      className
    );

    const isTable = viewMode === 'table';
    const hasActionButton = multiple || (isTable && !disabled);
    // The configuration error disables the whole field, so it outranks a failed value resolution;
    // either way the user gets the actual text, not a silent not-selected state (COREDEV-466).
    const shownError = error || valueError;

    return (
      <div className={wrapperClasses}>
        {this.renderList()}
        {shownError && <p className="select-journal__error">{shownError.message || t('error')}</p>}
        {(isCompact || isTable) && (
          <div className="select-journal__actions">
            {(isCompact || (isTable && hasActionButton)) && this.renderActionButton()}
            {this.renderCustomButtons()}
          </div>
        )}

        {this.renderCompactList()}
      </div>
    );
  }
}

InputView.propTypes = {
  journalId: PropTypes.string.isRequired,
  /** Returns the workspace to create a record in. An empty string means the backend decides. */
  getCreateWorkspaceId: PropTypes.func,
  selectedRows: PropTypes.array,
  placeholder: PropTypes.string,
  viewMode: PropTypes.string,
  error: PropTypes.instanceOf(Error),
  valueError: PropTypes.instanceOf(Error),
  disabled: PropTypes.bool,
  multiple: PropTypes.bool,
  isCompact: PropTypes.bool,
  enableCreateButton: PropTypes.bool,
  hideActionButton: PropTypes.bool,
  editValue: PropTypes.func,
  deleteValue: PropTypes.func,
  openSelectModal: PropTypes.func,
  onCreate: PropTypes.func,
  hideEditRowButton: PropTypes.bool,
  hideDeleteRowButton: PropTypes.bool,
  customActionRefs: PropTypes.array,
  isSelectedValueAsText: PropTypes.bool,
  openNewBrowserTab: PropTypes.bool,
  isInlineEditingMode: PropTypes.bool,
  gridData: PropTypes.object,
  dataType: PropTypes.string
};

export default InputView;
