import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

import ChatMarkdownImage from '../components/ChatMarkdownImage';
import ChatMarkdownLink from '../components/ChatMarkdownLink';

jest.mock('@/helpers/export/util', () => ({ t: key => key }));

const SRC = '/gateway/emodel/api/ecos/webapp/content?ref=temp-file@a';
const overlay = () => document.querySelector('.ImagePreviewModal__overlay');
const open = () => fireEvent.click(screen.getByRole('button', { name: 'ai-assistant.message.open-image: cat.png' }));

describe('ChatMarkdownImage (COREDEV-554)', () => {
  it('opens the picture at full size, with a download link', () => {
    render(<ChatMarkdownImage src={SRC} alt="cat.png" node={{}} />);
    expect(overlay()).toBeNull();
    open();
    expect(overlay()).not.toBeNull();
    const link = screen.getByText('ai-assistant.message.download-image');
    expect(link.getAttribute('href')).toBe(SRC);
    expect(link.getAttribute('download')).toBe('cat.png');
  });

  it('takes Escape for itself, so the chat panel behind does not close', () => {
    const closePanel = jest.fn();
    const onKeyDown = e => e.key === 'Escape' && closePanel();
    document.addEventListener('keydown', onKeyDown);
    render(<ChatMarkdownImage src={SRC} alt="cat.png" />);

    open();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(overlay()).toBeNull();
    expect(closePanel).not.toHaveBeenCalled();

    // With the viewer closed the key is the panel's again.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(closePanel).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', onKeyDown);
  });

  it('renders nothing for a broken picture, and tries again for another address', () => {
    const { container, rerender } = render(<ChatMarkdownImage src={SRC} alt="cat.png" />);
    fireEvent.error(container.querySelector('img'));
    expect(container.firstChild).toBeNull();
    rerender(<ChatMarkdownImage src={`${SRC}2`} alt="cat.png" />);
    expect(container.querySelector('img')).not.toBeNull();
  });

  it('leaves the click to the link when the picture is inside one', () => {
    const { container } = render(
      <ChatMarkdownLink href="/v2/dashboard?recordRef=a">
        <ChatMarkdownImage src={SRC} alt="cat.png" />
      </ChatMarkdownLink>
    );
    expect(container.querySelector('a img')).not.toBeNull();
    expect(container.querySelector('button')).toBeNull();
  });

  it('opens a picture of another host in a new tab, where `download` has no effect', () => {
    render(<ChatMarkdownImage src="https://example.com/cat.png" alt="cat.png" />);
    open();
    expect(screen.getByText('ai-assistant.message.download-image').getAttribute('target')).toBe('_blank');
  });
});
