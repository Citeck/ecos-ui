import { render } from '@testing-library/react';
import React from 'react';

import { ResultTypes } from '../../util/constants';
import ExecuteInfoAction from '../ExecuteInfoAction';

let mockGridProps;

jest.mock('@/components/common', () => ({
  Loader: () => null
}));

jest.mock('@/components/common/grid', () => ({
  Grid: props => {
    mockGridProps = props;

    return null;
  }
}));

jest.mock('@/helpers/export/util', () => ({
  t: key => key
}));

describe('ExecuteInfoAction download link', () => {
  const renderLink = url => {
    mockGridProps = undefined;

    render(<ExecuteInfoAction type={ResultTypes.LINK} data={{ url }} />);

    const column = mockGridProps.columns.find(item => item.dataField === 'link');
    const Formatter = column.formatExtraData.formatter;
    const { container } = render(<Formatter cell={mockGridProps.data[0].link} />);

    return container.querySelector('a');
  };

  it('asks the ecos content endpoint for an attachment', () => {
    const link = renderLink('/gateway/emodel/api/ecos/webapp/content?ref=emodel/temp-file@report');

    expect(link.getAttribute('href')).toEqual('/gateway/emodel/api/ecos/webapp/content?ref=emodel/temp-file@report&download=true');
    expect(link.hasAttribute('download')).toEqual(true);
  });

  it('overrides the inline disposition of an ecos content url', () => {
    const link = renderLink('/gateway/emodel/api/ecos/webapp/content?ref=emodel/temp-file@report&download=false');

    expect(link.getAttribute('href')).toEqual('/gateway/emodel/api/ecos/webapp/content?ref=emodel/temp-file@report&download=true');
    expect(link.getAttribute('href').match(/download=/g)).toHaveLength(1);
  });

  it('keeps the signed query string of a link of another endpoint', () => {
    const url = 'https://s3.example.com/reports/report.xlsx?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc123';
    const link = renderLink(url);

    expect(link.getAttribute('href')).toEqual(url);
    expect(link.getAttribute('href')).not.toContain('download=');
  });

  it('proxies an alfresco node link and leaves its own disposition convention alone', () => {
    const link = renderLink('citeck/node/workspace://SpacesStore/1234/content?a=true');

    expect(link.getAttribute('href')).toEqual('/gateway/alfresco/alfresco/s/citeck/node/workspace://SpacesStore/1234/content?a=true');
    expect(link.getAttribute('href')).not.toContain('download=');
  });

  it('renders a url with a quote as text instead of letting it out of the attribute', () => {
    const link = renderLink('https://s3.example.com/r.xlsx?a="><img src=x onerror=alert(1)>');

    expect(link.getAttribute('href')).toEqual('https://s3.example.com/r.xlsx?a="><img src=x onerror=alert(1)>');
    expect(link.querySelector('img')).toBeNull();
  });
});

describe('ExecuteInfoAction ResultTypes.MSG and other result types', () => {
  beforeEach(() => {
    mockGridProps = undefined;
  });

  it('renders plain multiline message text without mounting Grid when status is absent', () => {
    const { container } = render(<ExecuteInfoAction type={ResultTypes.MSG} data={{ message: 'Line 1\nLine 2' }} />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe('Line 1\nLine 2');
    expect(mockGridProps).toBeUndefined();
  });

  it.each([
    ['empty string status', { status: '', message: 'Empty status message' }],
    ['whitespace-only status', { status: '   ', message: 'Whitespace status message' }],
    ['null status', { status: null, message: 'Null status message' }],
    ['undefined status', { status: undefined, message: 'Undefined status message' }]
  ])('renders plain message paragraph without Grid for %s', (_label, payload) => {
    const { container } = render(<ExecuteInfoAction type={ResultTypes.MSG} data={payload} />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe(payload.message);
    expect(mockGridProps).toBeUndefined();
  });

  it('normalizes raw backend type="MESSAGE" and renders plain message without Grid', () => {
    const { container } = render(<ExecuteInfoAction type="MESSAGE" data={{ message: 'Raw backend message\nSecond line' }} />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe('Raw backend message\nSecond line');
    expect(mockGridProps).toBeUndefined();
  });

  it('renders defensive string data payload for ResultTypes.MSG without Grid', () => {
    const { container } = render(<ExecuteInfoAction type={ResultTypes.MSG} data="Plain string message" />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe('Plain string message');
    expect(mockGridProps).toBeUndefined();
  });

  it('renders HTML-like payload strictly as safe plain text without DOM injection', () => {
    const xssPayload = '<img src=x onerror=alert(1)>';
    const { container } = render(<ExecuteInfoAction type={ResultTypes.MSG} data={{ message: xssPayload }} />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe(xssPayload);
    expect(container.querySelector('img')).toBeNull();
    expect(mockGridProps).toBeUndefined();
  });

  it('preserves 2-column Grid rendering when ResultTypes.MSG includes non-empty status', () => {
    const { container } = render(<ExecuteInfoAction type={ResultTypes.MSG} data={{ status: 'OK', message: 'Done' }} />);

    expect(container.querySelector('p.ecos-execute-info-action__message')).toBeNull();
    expect(mockGridProps).toBeDefined();
    expect(mockGridProps.keyField).toBe('status');
    expect(mockGridProps.columns.map(col => col.dataField)).toEqual(['status', 'message']);
    expect(mockGridProps.data).toEqual([{ status: 'OK', message: 'Done' }]);
  });

  it('smoke: renders ResultTypes.INFO as paragraph without Grid', () => {
    const { container } = render(<ExecuteInfoAction type={ResultTypes.INFO} data="Sending to email" />);

    expect(container.querySelector('p').textContent).toBe('Sending to email');
    expect(mockGridProps).toBeUndefined();
  });

  it('smoke: renders ResultTypes.ERROR in 2-column Grid', () => {
    render(<ExecuteInfoAction type={ResultTypes.ERROR} data={{ message: 'Something went wrong' }} />);

    expect(mockGridProps).toBeDefined();
    expect(mockGridProps.keyField).toBe('status');
    expect(mockGridProps.columns.map(col => col.dataField)).toEqual(['status', 'message']);
    expect(mockGridProps.data).toEqual([{ status: 'batch-edit.message.ERROR', message: 'Something went wrong' }]);
  });

  it('smoke: renders ResultTypes.RESULTS in 3-column Grid with nodeRef keyField without message paragraph', () => {
    const results = [{ nodeRef: 'emodel/doc@1', title: 'Doc 1', status: 'OK', message: '' }];
    const { container } = render(<ExecuteInfoAction type={ResultTypes.RESULTS} data={{ results }} />);

    expect(container.querySelector('.ecos-execute-info-action__message')).toBeNull();
    expect(mockGridProps).toBeDefined();
    expect(mockGridProps.keyField).toBe('nodeRef');
    expect(mockGridProps.columns.map(col => col.dataField)).toEqual(['title', 'status', 'message']);
    expect(mockGridProps.data).toEqual(results);
  });

  it('renders both XSS-safe multiline message paragraph and Grid when ResultTypes.RESULTS includes message', () => {
    const results = [{ nodeRef: 'emodel/doc@1', title: 'Doc 1', status: 'SKIPPED', message: 'Skipped' }];
    const message = 'Line 1\n<img src=x onerror=alert(1)>';
    const { container } = render(<ExecuteInfoAction type={ResultTypes.RESULTS} data={{ results, message }} />);

    const paragraph = container.querySelector('p.ecos-execute-info-action__message.ecos-execute-info-action__message_with-grid');
    expect(paragraph).not.toBeNull();
    expect(paragraph.textContent).toBe(message);
    expect(container.querySelector('img')).toBeNull();
    expect(mockGridProps).toBeDefined();
    expect(mockGridProps.keyField).toBe('nodeRef');
    expect(mockGridProps.data).toEqual(results);
  });
});
