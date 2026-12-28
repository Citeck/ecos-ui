import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import DocStatus from '../DocStatus';
import DocStatusDashlet from '../DocStatusDashlet';

import { isMobileDevice } from '@/helpers/util';

jest.mock('react-redux', () => ({
  connect: () => Widget => props => <Widget status={{ id: 'initial', name: 'На доработке' }} {...props} />
}));

jest.mock('@/helpers/util', () => ({ deepClone: value => value, isMobileDevice: jest.fn(), t: key => key }));
jest.mock('@/services/docStatus', () => ({ NO_STATUS: { id: 'none' } }));
jest.mock('@/actions/docStatus', () => ({}));
jest.mock('@/selectors/docStatus', () => ({}));

jest.mock('../../BaseWidget', () => {
  const { Component } = require('react');

  return class BaseWidget extends Component {
    observableFieldsToUpdate = [];
    componentDidMount() {}
    componentDidUpdate() {
      this.props.onUpdate?.(this);
    }
    componentWillUnmount() {}
    get isCollapsed() {
      return this.state?.collapsed ?? this.props.config?.collapsed ?? false;
    }
    handleToggleContent = collapsed => this.setState({ collapsed });
  };
});

jest.mock('@/components/common/form/index', () => ({
  Caption: ({ className, children }) => <h4 className={className}>{children}</h4>,
  DropdownOuter: ({ className, children, disabled, source, onChange }) => (
    <div className={className} data-disabled={disabled}>
      <div>{children}</div>
      <button onClick={() => onChange(source[0])}>Select first status</button>
    </div>
  )
}));

jest.mock('@/components/common/index', () => ({
  Loader: ({ className }) => <div className={className} data-testid="status-loader" />,
  PointsLoader: ({ className }) => <div className={className} />
}));

jest.mock('@/components/dashboard/Dashlet/Dashlet', () => {
  const { cloneElement } = require('react');

  return ({ children, noHeader, isCollapsed, onToggleCollapse, onResize, title, actionDrag, collapsible = true, isMobile }) => (
    <>
      <button onClick={() => onResize(227, 50)}>Narrow column</button>
      <button onClick={() => onResize(227, 68)}>Grow widget</button>
      {!noHeader && (
        <header>
          {title}
          <button onClick={() => onToggleCollapse(!isCollapsed)}>{isCollapsed ? 'Expand widget' : 'Collapse widget'}</button>
          {actionDrag && <button>Drag widget</button>}
        </header>
      )}
      {collapsible && isMobile && <button>Mobile footer collapse</button>}
      {!isCollapsed && cloneElement(children, { initDocStatus: jest.fn(), resetDocStatus: jest.fn() })}
    </>
  );
});

const longStatus = { id: 'verification', name: 'На доработке по запросу верификатора' };
const shortStatus = { id: 'revision', name: 'На доработке' };
const widgetProps = { record: 'app/source@case', stateId: 'case', title: 'Статус', initDocStatus: jest.fn(), resetDocStatus: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  isMobileDevice.mockReturnValue(false);
});

it('renders the full long name and keeps the status id available for theme styling', () => {
  render(<DocStatus {...widgetProps} status={longStatus} />);

  const title = screen.getByRole('heading', { name: 'Статус' });
  const label = screen.getByText(longStatus.name);
  expect(label.closest('[data-value]')).toHaveAttribute('data-value', longStatus.id);
  expect(title.nextElementSibling).toBe(label.parentElement);
});

it('uses the same indicator slot for the chevron, loader and result', () => {
  const changeDocStatus = jest.fn();
  const props = { ...widgetProps, status: longStatus, allowChangeStatus: true, availableToChangeStatuses: [shortStatus], changeDocStatus };
  const { container, rerender } = render(<DocStatus {...props} />);
  const indicator = container.querySelector('.ecos-doc-status__pill-indicator');
  const control = container.querySelector('.ecos-doc-status__control');

  expect(indicator.firstElementChild).toHaveClass('ecos-doc-status__pill-chevron');
  fireEvent.click(screen.getByRole('button', { name: 'Select first status' }));
  expect(changeDocStatus).toHaveBeenCalledWith({ stateId: 'case', record: widgetProps.record, status: shortStatus.id });

  rerender(<DocStatus {...props} isChanging />);
  expect(control).toHaveAttribute('data-disabled', 'true');
  expect(indicator.firstElementChild).toHaveClass('ecos-doc-status__pill-loader');
  expect(screen.getByText(longStatus.name)).toBeVisible();

  rerender(<DocStatus {...props} status={shortStatus} changeResult="success" />);
  expect(indicator.firstElementChild).toHaveClass('ecos-doc-status__pill-result-icon_success');
  expect(screen.getByText(shortStatus.name)).toBeVisible();
});

it('keeps the existing narrow header and respects the collapsed-by-default setting', () => {
  render(<DocStatusDashlet id="doc-status" record={widgetProps.record} title="Статус" config={{ collapsed: true }} />);

  fireEvent.click(screen.getByRole('button', { name: 'Narrow column' }));
  expect(screen.getByRole('banner')).toHaveTextContent('Статус');
  expect(screen.queryByText(shortStatus.name)).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Expand widget' }));
  expect(screen.getByText(shortStatus.name)).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Статус' })).not.toBeInTheDocument();
});

it('notifies the dashboard on a height change without crossing the narrow threshold', () => {
  const onUpdate = jest.fn();
  render(<DocStatusDashlet id="doc-status" record={widgetProps.record} onUpdate={onUpdate} />);

  fireEvent.click(screen.getByRole('button', { name: 'Narrow column' }));
  onUpdate.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Grow widget' }));
  expect(onUpdate).toHaveBeenCalledTimes(1);
});

it('keeps the caption during loading', () => {
  const props = { ...widgetProps, status: longStatus, allowChangeStatus: true, availableToChangeStatuses: [shortStatus] };
  const { rerender } = render(<DocStatus {...props} isLoading />);
  expect(screen.getByTestId('status-loader')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Статус' })).toBeVisible();

  rerender(<DocStatus {...props} />);
  expect(screen.queryByTestId('status-loader')).not.toBeInTheDocument();
  expect(screen.getByText(longStatus.name)).toBeVisible();
});

it('keeps the existing mobile header and collapse controls', () => {
  isMobileDevice.mockReturnValue(true);
  render(<DocStatusDashlet id="doc-status" record={widgetProps.record} title="Статус" isMobile />);

  expect(screen.queryByRole('heading', { name: 'Статус' })).not.toBeInTheDocument();
  expect(screen.getByRole('banner')).toHaveTextContent('Статус');
  expect(screen.getByRole('button', { name: 'Collapse widget' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Mobile footer collapse' })).toBeVisible();
  expect(screen.getByText(shortStatus.name)).toBeVisible();
});

it('shows the status without the header even if the widget was collapsed: there is nothing to expand it with', () => {
  render(<DocStatusDashlet id="doc-status" record={widgetProps.record} title="Статус" config={{ collapsed: true }} />);

  expect(screen.queryByRole('banner')).not.toBeInTheDocument();
  expect(screen.getByText(shortStatus.name)).toBeVisible();
});
