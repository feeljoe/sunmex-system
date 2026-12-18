"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ReactNode } from "react";

import { usePathname, useRouter } from "next/navigation";

import FloatingAddButton from
  "@/components/ui/FloatingAddButton";

interface AddAction {
  pathname: string;
  label: string;
  execute: () => void;
}

interface RegisteredAction extends AddAction {
  token: symbol;
}

type RegisterAction = (
  action: AddAction
) => () => void;

const FloatingAddContext =
  createContext<RegisterAction | null>(null);

// =========================================
// GLOBAL PROVIDER
// =========================================

export function FloatingAddProvider({
  children,
  role,
  hidden = false,
}: {
  children: ReactNode;
  role: string;
  hidden?: boolean;
}) {
  const pathname = usePathname();

  const [action, setAction] =
    useState<RegisteredAction | null>(null);

  const register = useCallback<RegisterAction>(
    (newAction) => {
      const token = Symbol("floating-add-action");

      setAction({
        ...newAction,
        token,
      });

      // Only unregister the action that owns this token.
      return () => {
        setAction(current =>
          current?.token === token
            ? null
            : current
        );
      };
    },
    []
  );

  const canShow =
    !hidden &&
    role !== "owner" &&
    action !== null &&
    action.pathname === pathname;

  return (
    <FloatingAddContext.Provider value={register}>

      {children}

      {canShow && action && (
        <FloatingAddButton
          key={action.pathname}
          label={action.label}
          onClick={action.execute}
        />
      )}

    </FloatingAddContext.Provider>
  );
}

// =========================================
// REGISTER A CUSTOM ACTION
// =========================================

export function useFloatingAdd(
  label: string,
  onClick: () => void,
  enabled = true
) {
  const pathname = usePathname();
  const register = useContext(FloatingAddContext);

  const callbackRef = useRef(onClick);

  // Keep the latest callback without registering again
  // every time a table re-renders.
  useEffect(() => {
    callbackRef.current = onClick;
  }, [onClick]);

  useEffect(() => {
    if (!register || !enabled) return;

    return register({
      pathname,
      label,
      execute: () => callbackRef.current(),
    });

  }, [register, pathname, label, enabled]);
}

// =========================================
// REGISTER NAVIGATION TO ANOTHER PAGE
// =========================================

export function FloatingAddLink({
  href,
  label,
  enabled = true,
}: {
  href: string;
  label: string;
  enabled?: boolean;
}) {
  const router = useRouter();

  useFloatingAdd(
    label,
    () => router.push(href),
    enabled
  );

  // This component registers the action.
  // The actual button is rendered by the provider.
  return null;
}