import React, { useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import { InsideLinkContext, externalLinkProps } from './ChatMarkdownLink';

import ImagePreviewModal from '@/components/editors/Lexical/ui/ImagePreviewModal';
import { t } from '@/helpers/export/util';

/**
 * A picture in an answer of the assistant: shown at the width of the message, opened at full size by
 * a click, with a download link there (COREDEV-554).
 *
 * The viewer is rendered into the body, in a layer above the chat panel (`_chat-messages.scss`).
 * @param {Object} props - Image props as produced by the markdown renderer
 * @param {*} [props.node] - The markdown AST node; consumed here so it never reaches the DOM
 */
const ChatMarkdownImage = ({ node, src, alt = '', ...props }) => {
  const [isBroken, setIsBroken] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const isInsideLink = useContext(InsideLinkContext);
  const close = useCallback(() => setIsOpen(false), []);

  useEffect(() => setIsBroken(false), [src]);

  // Escape belongs to the viewer while it is open. The chat panel closes itself on the same key from
  // a listener on the document, so the key is taken in the capture phase, before it gets there.
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    const handleKeyDown = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, close]);

  // Safety net for dead previews: a temp-file image URL 500s once its backing file is gone (saved,
  // cancelled, or expired by the 30-min sweep). The chat hook strips the preview it knows about; this
  // hides any broken image regardless of cause, so the broken-image icon is never shown. COREDEV-321.
  if (isBroken || !src) {
    return null;
  }

  const image = <img {...props} src={src} alt={alt} onError={() => setIsBroken(true)} />;

  if (isInsideLink) {
    return image;
  }

  return (
    <>
      <button
        type="button"
        className="ai-assistant-chat__image"
        aria-label={[t('ai-assistant.message.open-image'), alt].filter(Boolean).join(': ')}
        onClick={() => setIsOpen(true)}
      >
        {image}
      </button>
      {isOpen &&
        createPortal(
          <div className="ai-assistant-image-preview">
            <ImagePreviewModal src={src} altText={alt} onClose={close} />
            <a className="ai-assistant-image-preview__download" href={src} download={alt || true} {...externalLinkProps(src)}>
              {t('ai-assistant.message.download-image')}
            </a>
          </div>,
          document.body
        )}
    </>
  );
};

export default ChatMarkdownImage;
