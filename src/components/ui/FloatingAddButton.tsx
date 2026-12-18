"use client";

import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { PlusIcon } from "@heroicons/react/24/outline";

type Position = "top" | "bottom";

interface FloatingAddButtonProps {
  label: string;
  onClick: () => void;
}

const STORAGE_KEY = "sunmex-floating-add-position";
const DRAG_THRESHOLD = 8;

interface DragState {
  pointerId: number;
  startY: number;
  startTop: number;
  height: number;
  moved: boolean;
}

export default function FloatingAddButton({
  label,
  onClick,
}: FloatingAddButtonProps) {
  const [position, setPosition] =
    useState<Position>("bottom");

  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const railRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressClick = useRef(false);

  // Restore the last selected position.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);

      if (saved === "top" || saved === "bottom") {
        setPosition(saved);
      }
    } catch {
      // Storage may be unavailable in private browsing.
    }
  }, []);

  function savePosition(next: Position) {
    setPosition(next);

    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The button still works without localStorage.
    }
  }

  function handlePointerDown(
    event: PointerEvent<HTMLButtonElement>
  ) {
    if (!event.isPrimary || event.button !== 0) return;

    const rail = railRef.current;

    if (!rail) return;

    suppressClick.current = false;

    const buttonRect =
      event.currentTarget.getBoundingClientRect();

    const railRect = rail.getBoundingClientRect();

    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTop: buttonRect.top - railRect.top,
      height: buttonRect.height,
      moved: false,
    };

    event.currentTarget.setPointerCapture(
      event.pointerId
    );
  }

  function getOffset(clientY: number) {
    const drag = dragRef.current;
    const rail = railRef.current;

    if (!drag || !rail) return 0;

    const delta = clientY - drag.startY;

    const minOffset = -drag.startTop;

    const maxOffset = Math.max(
      minOffset,
      rail.clientHeight - drag.height - drag.startTop
    );

    return Math.max(
      minOffset,
      Math.min(maxOffset, delta)
    );
  }

  function handlePointerMove(
    event: PointerEvent<HTMLButtonElement>
  ) {
    const drag = dragRef.current;

    if (
      !drag ||
      drag.pointerId !== event.pointerId
    ) return;

    const delta = event.clientY - drag.startY;

    if (
      !drag.moved &&
      Math.abs(delta) >= DRAG_THRESHOLD
    ) {
      drag.moved = true;
      setDragging(true);
    }

    if (drag.moved) {
      setDragOffset(getOffset(event.clientY));
    }
  }

  function handlePointerUp(
    event: PointerEvent<HTMLButtonElement>
  ) {
    const drag = dragRef.current;
    const rail = railRef.current;

    if (
      !drag ||
      drag.pointerId !== event.pointerId
    ) return;

    if (
      drag.moved ||
      Math.abs(event.clientY - drag.startY) >=
        DRAG_THRESHOLD
    ) {
      suppressClick.current = true;

      if (rail) {
        const finalCenter =
          drag.startTop +
          getOffset(event.clientY) +
          drag.height / 2;

        savePosition(
          finalCenter < rail.clientHeight / 2
            ? "top"
            : "bottom"
        );
      }
    }

    dragRef.current = null;
    setDragging(false);
    setDragOffset(0);

    if (
      event.currentTarget.hasPointerCapture(
        event.pointerId
      )
    ) {
      event.currentTarget.releasePointerCapture(
        event.pointerId
      );
    }
  }

  function cancelDrag() {
    if (!dragRef.current) return;

    suppressClick.current = true;
    dragRef.current = null;
    setDragging(false);
    setDragOffset(0);
  }

  return (
    <div
      ref={railRef}
      className="
        pointer-events-none
        fixed z-40 w-14
      "
      style={{
        right: "max(16px, env(safe-area-inset-right))",

        // Keep the top position below the navbar.
        top: "calc(env(safe-area-inset-top) + 64px)",

        bottom:
          "calc(env(safe-area-inset-bottom) + 16px)",
      }}
    >
      <button
        type="button"
        title={label}
        aria-label={label}
        aria-description="Drag vertically to reposition, or use the up and down arrow keys."

        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}

        onClick={event => {
          // Dragging must never open a wizard.
          if (suppressClick.current && event.detail !== 0) {
            suppressClick.current = false;
            return;
          }

          suppressClick.current = false;
          onClick();
        }}

        onKeyDown={event => {
          if (event.key === "ArrowUp") {
            event.preventDefault();
            savePosition("top");
          }

          if (event.key === "ArrowDown") {
            event.preventDefault();
            savePosition("bottom");
          }
        }}

        style={{
          top:
            position === "top"
              ? "0px"
              : "calc(100% - 56px)",

          transform: `translateY(${dragOffset}px)`,
        }}

        className={`
          pointer-events-auto
          absolute right-0
          flex size-14 shrink-0
          touch-none select-none
          items-center justify-center
          rounded-full
          bg-(--quarteary)
          text-white shadow-xl
          ring-2 ring-white/80
          focus-visible:outline-2
          focus-visible:outline-offset-4
          focus-visible:outline-blue-500

          ${
            dragging
              ? "cursor-grabbing opacity-80"
              : `
                cursor-pointer
                transition-[top,transform,background-color,box-shadow]
                duration-200
                hover:bg-blue-700
                hover:shadow-2xl
              `
          }
        `}
      >
        <PlusIcon
          className="size-8"
          strokeWidth={2.5}
        />
      </button>
    </div>
  );
}