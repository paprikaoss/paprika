import { createContext, useContext } from "react";

/** Controlled aspect-ratio lock state shared by the inspector and the canvas. */
export type RatioLockControl = {
  locked: boolean;
  onChange: (locked: boolean) => void;
};

export const RatioLockContext = createContext<RatioLockControl | undefined>(undefined);

export const useRatioLock = () => useContext(RatioLockContext);
