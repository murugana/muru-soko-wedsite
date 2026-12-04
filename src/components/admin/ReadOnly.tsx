"use client";

import { createContext, useContext } from "react";

/**
 * Read-only /admin for managers (role "manager"): admin components hide their forms and edit / delete / send buttons.
 * Display only — every API route that changes something checks the role on the server (`requireAdmin` → 403).
 */
const ReadOnlyContext = createContext(false);

export function ReadOnlyProvider({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
  return <ReadOnlyContext.Provider value={readOnly}>{children}</ReadOnlyContext.Provider>;
}

export const useReadOnly = () => useContext(ReadOnlyContext);
