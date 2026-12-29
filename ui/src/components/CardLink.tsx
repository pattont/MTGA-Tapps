import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from 'react';
import {
  cachedCardPreviewOrientation,
  cardPreviewImageUrl,
  loadCardPreviewOrientation,
  previewImageHasFailed,
  rememberFailedPreviewImage,
} from '../cardPreview';
import { nameKey, rememberedCard } from '../cardImageStore';
import { formatCardName } from '../format';
import { cardRouteHash } from '../routes';

interface CardLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  cardName: string;
  children?: ReactNode;
  returnHash?: string;
  /** Show the hover image only; the name is plain text, not a link to the card page. */
  previewOnly?: boolean;
}

function CardLinkPreview({
  cardName,
  children,
  className,
  returnHash,
  previewOnly = false,
  ...anchorProps
}: CardLinkProps) {
  // A picture this browser already found (a page's batched lookup) needs no
  // request, and its answer said whether the card is drawn sideways.
  const remembered = rememberedCard(nameKey(cardName));
  const previewUrl = remembered?.urls.normal ?? cardPreviewImageUrl(cardName);
  const displayName = formatCardName(cardName);
  const [open, setOpen] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageFailed, setImageFailed] = useState(() => previewImageHasFailed(previewUrl));
  const [lookedUpOrientation, setOrientation] = useState(() => cachedCardPreviewOrientation(cardName));
  const knownOrientation = remembered?.urls.normal ? (remembered.wide ? 'landscape' : 'portrait') : null;
  const orientation = knownOrientation ?? lookedUpOrientation;
  const {
    context,
    elements,
    floatingStyles,
    refs: { setFloating, setReference },
  } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'right-start',
    // In a narrow dialog neither side of the card name may fit a preview.
    middleware: [
      offset(10),
      flip({ padding: 12, fallbackAxisSideDirection: 'end' }),
      shift({ padding: 12, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, {
    delay: { open: 180, close: 80 },
    mouseOnly: true,
  });
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });
  const { getFloatingProps, getReferenceProps } = useInteractions([
    hover,
    focus,
    dismiss,
    role,
  ]);

  useEffect(() => {
    if (!open || !cardName.includes('//') || knownOrientation) {
      return;
    }
    const controller = new AbortController();
    void loadCardPreviewOrientation(cardName, controller.signal)
      .then(setOrientation)
      .catch((error: unknown) => {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          setOrientation('portrait');
        }
      });
    return () => controller.abort();
  }, [cardName, open, knownOrientation]);

  return (
    <>
      {previewOnly ? (
        <span
          ref={setReference}
          className={['card-preview-trigger', className].filter(Boolean).join(' ')}
          {...getReferenceProps(anchorProps)}
        >
          {children ?? displayName}
        </span>
      ) : (
        <a
          ref={setReference}
          className={['card-link', className].filter(Boolean).join(' ')}
          href={cardRouteHash(cardName, returnHash)}
          {...getReferenceProps(anchorProps)}
        >
          {children ?? displayName}
        </a>
      )}
      {open ? (
        <FloatingPortal root={elements.reference instanceof HTMLElement ? elements.reference.closest<HTMLDialogElement>('dialog') ?? undefined : undefined}>
          <div
            ref={setFloating}
            className={orientation === 'landscape' ? 'card-preview card-preview-landscape' : 'card-preview'}
            data-card-name={cardName}
            data-card-orientation={orientation}
            style={floatingStyles}
            {...getFloatingProps()}
          >
            <div className="card-preview-media">
              {imageFailed ? (
                <div className="card-preview-fallback">
                  <strong>{displayName}</strong>
                  <span>Card image unavailable</span>
                </div>
              ) : (
                <>
                  {!imageLoaded ? <div className="card-preview-loading">Loading card...</div> : null}
                  <img
                    className={imageLoaded ? 'card-preview-image card-preview-image-loaded' : 'card-preview-image'}
                    src={previewUrl}
                    alt={`${displayName} card preview`}
                    onLoad={() => setImageLoaded(true)}
                    onError={() => {
                      rememberFailedPreviewImage(previewUrl);
                      setImageFailed(true);
                    }}
                  />
                </>
              )}
            </div>
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}

export function CardLink(props: CardLinkProps) {
  return <CardLinkPreview key={props.cardName} {...props} />;
}
