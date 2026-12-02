"use client";

import Image from "next/image";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { containRect, swipeDirection, wrapIndex } from "@/lib/lightbox";

export interface StoryPhoto {
  src: string;
  alt: string;
  caption: string;
  /** CSS object-position focus point for the arch-cropped thumbnail. */
  position?: string;
}

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * The home page's "From our travels" photos: arch-cropped thumbnails (look unchanged) that open a lightbox with the
 * whole, uncropped photo. Lightbox: close button / Esc / tap outside the photo; ←/→ keys, buttons or a swipe move
 * between photos (wrapping); focus stays inside while open and returns to the thumbnail; page scroll is locked.
 */
export function StoryPhotos({ photos }: { photos: StoryPhoto[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);
  const openedFrom = useRef<number | null>(null);

  const show = (i: number) => {
    openedFrom.current = i;
    setOpen(i);
  };
  const close = useCallback(() => {
    setOpen(null);
    const from = openedFrom.current;
    if (from !== null) triggers.current[from]?.focus();
  }, []);
  const navigate = useCallback((step: number) => setOpen((i) => (i === null ? i : wrapIndex(i + step, photos.length))), [photos.length]);

  return (
    <>
      <ul className="mt-10 grid grid-cols-3 gap-3 sm:gap-8">
        {photos.map((p, i) => (
          <li key={p.src} className={i === 1 ? "sm:-mt-6" : "mt-6 sm:mt-0"}>
            <figure>
              <button
                type="button"
                ref={(el) => {
                  triggers.current[i] = el;
                }}
                onClick={() => show(i)}
                aria-label={`View photo: ${p.alt}`}
                aria-haspopup="dialog"
                data-testid="story-photo"
                className="block w-full cursor-zoom-in rounded-[999px_999px_4px_4px]"
              >
                {/* Same boxes as before (spans, as a button may only hold phrasing content). */}
                <span className="arch relative block aspect-[3/4] w-full border border-[var(--line-soft)] p-1 shadow-[var(--shadow-card)]">
                  <span className="arch relative block h-full w-full">
                    <Image
                      src={`/images/${p.src}`}
                      alt={p.alt}
                      fill
                      sizes="(min-width: 768px) 280px, 30vw"
                      className="object-cover sepia-[0.18] saturate-[0.85]"
                      style={{ objectPosition: p.position ?? "50% 55%" }}
                    />
                  </span>
                </span>
              </button>
              <figcaption className="mt-3 text-sm text-ink-soft italic sm:text-base">{p.caption}</figcaption>
            </figure>
          </li>
        ))}
      </ul>
      {open !== null && typeof document !== "undefined"
        ? createPortal(<Lightbox photos={photos} index={open} onClose={close} onNavigate={navigate} />, document.body)
        : null}
    </>
  );
}

function Lightbox({
  photos,
  index,
  onClose,
  onNavigate,
}: {
  photos: StoryPhoto[];
  index: number;
  onClose: () => void;
  onNavigate: (step: number) => void;
}) {
  const photo = photos[index];
  const many = photos.length > 1;
  const captionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointer = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(false);

  // Focus the close button, lock page scroll, keyboard: Esc / arrows / Tab trap.
  useEffect(() => {
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        if (!many) return;
        e.preventDefault();
        onNavigate(e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !dialog.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !dialog.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose, onNavigate, many]);

  // Tap outside the photo (backdrop, letterbox) closes; taps on the photo, caption or buttons don't.
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest("button, [data-lightbox-keep]")) return;
    if (target instanceof HTMLImageElement) {
      const box = target.getBoundingClientRect();
      const r = containRect(box.width, box.height, target.naturalWidth, target.naturalHeight);
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return;
    }
    onClose();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    swiped.current = false;
    pointer.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = pointer.current;
    pointer.current = null;
    if (!start || start.id !== e.pointerId || !many) return;
    const dir = swipeDirection(e.clientX - start.x, e.clientY - start.y);
    if (dir !== 0) {
      swiped.current = true;
      onNavigate(dir);
    }
  };

  return (
    <div className="fixed inset-0 z-50">
      <div className="anim-fade absolute inset-0 bg-[rgba(28,24,21,0.94)]" aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Photo: ${photo.caption}`}
        aria-describedby={captionId}
        data-testid="photo-lightbox"
        data-index={index}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          pointer.current = null;
        }}
        className="anim-fade absolute inset-0 flex touch-pan-y flex-col text-paper select-none"
        style={{
          paddingTop: "calc(var(--safe-top) + 0.5rem)",
          paddingBottom: "calc(var(--safe-bottom) + 0.75rem)",
          paddingLeft: "var(--safe-left, 0px)",
          paddingRight: "var(--safe-right, 0px)",
        }}
      >
        <div className="flex items-center justify-between px-3">
          <p className="px-2 text-sm tracking-[0.2em] tabular-nums opacity-80" data-lightbox-keep>
            {many ? `${index + 1} / ${photos.length}` : null}
          </p>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close photo"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-paper"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className="relative mx-2 mt-2 min-h-0 flex-1" data-testid="photo-lightbox-stage">
          <Image
            key={photo.src}
            src={`/images/${photo.src}`}
            alt={photo.alt}
            fill
            sizes="100vw"
            loading="eager"
            draggable={false}
            className="object-contain"
            data-testid="photo-lightbox-image"
          />
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 px-3">
          {many ? (
            <button
              type="button"
              onClick={() => onNavigate(-1)}
              aria-label="Previous photo"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-paper"
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
          ) : (
            <span className="w-11" />
          )}
          <p id={captionId} className="min-w-0 flex-1 text-center text-lg italic" data-lightbox-keep>
            {photo.caption}
          </p>
          {many ? (
            <button
              type="button"
              onClick={() => onNavigate(1)}
              aria-label="Next photo"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-paper"
            >
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          ) : (
            <span className="w-11" />
          )}
        </div>
      </div>
    </div>
  );
}
