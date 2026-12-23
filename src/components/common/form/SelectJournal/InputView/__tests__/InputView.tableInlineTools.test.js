import { fireEvent, render } from '@testing-library/react';
import React from 'react';

import InputView from '../InputView';

jest.mock('@citeck/records-core', () => ({ __esModule: true, default: { get: jest.fn() } }));
jest.mock('@/components/core/Records/actions/handler/executor/DebugFormAction', () => ({ __esModule: true, default: {} }));
jest.mock('@/components/core/Records/actions/recordActions', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/notifications', () => ({ __esModule: true, NotificationManager: { error: jest.fn(), success: jest.fn() } }));

describe('SelectJournal InputView — table viewMode inline row tools', () => {
  const columns = [{ id: 'name', dataField: 'disp', text: 'Name', attribute: 'disp', default: true }];

  const buildRows = () => [
    { id: 'emodel/doc@1', disp: 'Editable Row', canEdit: true },
    { id: 'emodel/doc@2', disp: 'Readonly Row', canEdit: false }
  ];

  const buildProps = (overrides = {}) => {
    const selectedRows = overrides.selectedRows || buildRows();
    const gridData = overrides.gridData || {
      columns,
      data: selectedRows,
      total: selectedRows.length,
      editable: false,
      singleSelectable: false,
      multiSelectable: false,
      className: 'select-journal__grid',
      scrollable: false
    };

    return {
      journalId: 'test-journal',
      viewMode: 'table',
      selectedRows,
      gridData,
      editValue: jest.fn(),
      deleteValue: jest.fn(),
      openSelectModal: jest.fn(),
      ...overrides
    };
  };

  let consoleErrorSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  const getRelevantPropTypeErrors = () =>
    consoleErrorSpy.mock.calls.filter(args => {
      const msg = String(args[2] || args[0] || '');
      return (
        msg.includes('InlineToolsDisconnected') || msg.includes('selectedRecords') || msg.includes('rowId') || msg.includes('InputView')
      );
    });

  const getBodyRows = container => Array.from(container.querySelectorAll('tbody tr.ecos-grid__row'));
  const getDeleteBtn = rowEl => rowEl.querySelector('.fitnesse-inline-tools-actions-btn__delete');
  const getEditBtn = rowEl => rowEl.querySelector('.fitnesse-inline-tools-actions-btn__edit');

  it('renders delete for every row and edit only for editable rows via real Grid without PropTypes warnings or selected highlight', () => {
    const props = buildProps();
    const { container } = render(<InputView {...props} />);

    const rows = getBodyRows(container);
    expect(rows).toHaveLength(2);

    // Row 1: canEdit = true -> both edit and delete icons
    expect(getEditBtn(rows[0])).not.toBeNull();
    expect(getEditBtn(rows[0]).querySelector('.icon-edit')).not.toBeNull();
    expect(getDeleteBtn(rows[0])).not.toBeNull();
    expect(getDeleteBtn(rows[0]).querySelector('.icon-delete')).not.toBeNull();

    // Row 2: canEdit = false -> only delete icon
    expect(getEditBtn(rows[1])).toBeNull();
    expect(getDeleteBtn(rows[1])).not.toBeNull();
    expect(getDeleteBtn(rows[1]).querySelector('.icon-delete')).not.toBeNull();

    // No yellow selected highlight (SelectJournal table has no selection checkboxes)
    expect(container.querySelectorAll('.ecos-inline-tools_selected')).toHaveLength(0);
    // No PropTypes warnings for InlineToolsDisconnected / selectedRecords / rowId / InputView
    expect(getRelevantPropTypeErrors()).toHaveLength(0);
  });

  it('invokes deleteValue(row.id) and editValue(row.id) on click and stops event propagation', () => {
    const props = buildProps();
    const onParentClick = jest.fn();
    const { container } = render(
      <div onClick={onParentClick}>
        <InputView {...props} />
      </div>
    );

    const rows = getBodyRows(container);

    fireEvent.click(getEditBtn(rows[0]));
    expect(props.editValue).toHaveBeenCalledTimes(1);
    expect(props.editValue).toHaveBeenCalledWith('emodel/doc@1');

    fireEvent.click(getDeleteBtn(rows[1]));
    expect(props.deleteValue).toHaveBeenCalledTimes(1);
    expect(props.deleteValue).toHaveBeenCalledWith('emodel/doc@2');

    expect(onParentClick).not.toHaveBeenCalled();
  });

  it('hides edit button when hideEditRowButton is true while keeping delete button', () => {
    const props = buildProps({ hideEditRowButton: true });
    const { container } = render(<InputView {...props} />);

    const rows = getBodyRows(container);
    expect(rows).toHaveLength(2);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(0);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);
  });

  it('hides delete button when hideDeleteRowButton is true and renders edit only for editable rows without empty action wrappers', () => {
    const props = buildProps({ hideDeleteRowButton: true });
    const { container } = render(<InputView {...props} />);

    const rows = getBodyRows(container);
    expect(rows).toHaveLength(2);

    expect(getEditBtn(rows[0])).not.toBeNull();
    expect(getDeleteBtn(rows[0])).toBeNull();

    expect(getEditBtn(rows[1])).toBeNull();
    expect(getDeleteBtn(rows[1])).toBeNull();
    expect(rows[1].querySelector('.ecos-inline-tools-actions')).toBeNull();
  });

  it('renders no inline row actions when disabled, hideActionButton, or both hide row button flags are set', () => {
    for (const flagProps of [{ disabled: true }, { hideActionButton: true }, { hideDeleteRowButton: true, hideEditRowButton: true }]) {
      const props = buildProps(flagProps);
      const { container, unmount } = render(<InputView {...props} />);

      expect(getBodyRows(container)).toHaveLength(2);
      expect(container.querySelectorAll('.ecos-inline-tools-actions')).toHaveLength(0);
      expect(container.querySelectorAll('.icon-delete')).toHaveLength(0);
      expect(container.querySelectorAll('.icon-edit')).toHaveLength(0);

      unmount();
    }
  });

  it('updates inline row actions on dynamic prop changes (disabled, hideActionButton, hideDeleteRowButton, hideEditRowButton)', () => {
    const props = buildProps();
    const { container, rerender } = render(<InputView {...props} />);

    // Initial: 1 edit + 2 delete
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);

    // Toggle disabled -> hides all actions
    rerender(<InputView {...props} disabled />);
    expect(container.querySelectorAll('.ecos-inline-tools-actions')).toHaveLength(0);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(0);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(0);

    // Re-enable -> actions reappear and still work
    rerender(<InputView {...props} disabled={false} />);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);

    // Toggle hideActionButton (view-only) -> hides all actions
    rerender(<InputView {...props} hideActionButton />);
    expect(container.querySelectorAll('.ecos-inline-tools-actions')).toHaveLength(0);

    // Clear hideActionButton -> actions reappear
    rerender(<InputView {...props} hideActionButton={false} />);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);

    // Toggle hideEditRowButton -> hides only edit
    rerender(<InputView {...props} hideEditRowButton />);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(0);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);

    // Toggle hideDeleteRowButton while hideEditRowButton is false -> shows only edit on editable row
    rerender(<InputView {...props} hideEditRowButton={false} hideDeleteRowButton />);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(0);

    // Restore both -> both edit and delete are back and functional
    rerender(<InputView {...props} hideEditRowButton={false} hideDeleteRowButton={false} />);
    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(2);

    fireEvent.click(container.querySelector('.fitnesse-inline-tools-actions-btn__delete'));
    expect(props.deleteValue).toHaveBeenCalledWith('emodel/doc@1');
  });

  it('updates edit action when row.canEdit changes dynamically without changing row count', () => {
    const initialRows = [{ id: 'emodel/doc@1', disp: 'Row 1', canEdit: false }];
    const initialProps = buildProps({ selectedRows: initialRows });
    const { container, rerender } = render(<InputView {...initialProps} />);

    expect(container.querySelectorAll('.icon-edit')).toHaveLength(0);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(1);

    const editableRows = [{ id: 'emodel/doc@1', disp: 'Row 1', canEdit: true }];
    rerender(
      <InputView
        {...initialProps}
        selectedRows={editableRows}
        gridData={{ ...initialProps.gridData, data: editableRows, total: editableRows.length }}
      />
    );

    expect(container.querySelectorAll('.icon-edit')).toHaveLength(1);
    expect(container.querySelectorAll('.icon-delete')).toHaveLength(1);
  });

  it('falls back to settings.row when row is absent from selectedRows and guards disabled/missing row in renderInlineTools', () => {
    const selectedRows = [{ id: 'emodel/doc@other', disp: 'Other', canEdit: false }];
    const gridRows = [{ id: 0, disp: 'Numeric Zero Id Row', canEdit: true }];
    const props = buildProps({
      selectedRows,
      gridData: {
        columns,
        data: gridRows,
        total: gridRows.length,
        editable: false,
        singleSelectable: false,
        multiSelectable: false,
        scrollable: false
      }
    });

    const { container } = render(<InputView {...props} />);
    const rows = getBodyRows(container);
    expect(rows).toHaveLength(1);
    expect(getEditBtn(rows[0])).not.toBeNull();
    expect(getDeleteBtn(rows[0])).not.toBeNull();

    fireEvent.click(getEditBtn(rows[0]));
    expect(props.editValue).toHaveBeenCalledWith(0);

    fireEvent.click(getDeleteBtn(rows[0]));
    expect(props.deleteValue).toHaveBeenCalledWith(0);
    expect(getRelevantPropTypeErrors()).toHaveLength(0);
  });

  it('returns null from renderInlineTools when disabled, hideActionButton, or row id is missing', () => {
    const ref = React.createRef();
    const props = buildProps();
    const { rerender } = render(<InputView ref={ref} {...props} />);

    expect(ref.current.renderInlineTools()).toBeNull();
    expect(ref.current.renderInlineTools(null)).toBeNull();
    expect(ref.current.renderInlineTools({ row: {} })).toBeNull();

    rerender(<InputView ref={ref} {...props} disabled />);
    expect(ref.current.renderInlineTools({ row: props.selectedRows[0], position: 0 })).toBeNull();

    rerender(<InputView ref={ref} {...props} disabled={false} hideActionButton />);
    expect(ref.current.renderInlineTools({ row: props.selectedRows[0], position: 0 })).toBeNull();
  });
});
