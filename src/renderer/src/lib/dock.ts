import { useEffect, useState } from 'react';
import { useStore } from '../state/store';

export const DOCK_MIN_WIDTH = 340;
/** Room always left for the terminals beside the dock. */
const STAGE_MIN = 360;

export function dockMaxWidth(): number {
  const { prefs } = useStore.getState();
  return Math.max(DOCK_MIN_WIDTH, window.innerWidth - (prefs.sidebar ? prefs.sidebarWidth : 0) - STAGE_MIN);
}

/** The dock's width as drawn: the saved width, capped so the terminals keep room. Also App's grid track. */
export function dockTrack(width: number, sidebarWidth: number): string {
  return `min(${width}px, max(${DOCK_MIN_WIDTH}px, calc(100vw - ${sidebarWidth}px - ${STAGE_MIN}px)))`;
}

export function shownDockWidth(width: number, sidebarWidth: number, windowWidth: number): number {
  return Math.min(width, Math.max(DOCK_MIN_WIDTH, windowWidth - sidebarWidth - STAGE_MIN));
}

export function useWindowWidth(): number {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}
