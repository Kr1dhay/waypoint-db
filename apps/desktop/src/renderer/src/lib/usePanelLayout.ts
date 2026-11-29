// Panel visibility + resizable-width state for the SQL-mode workspace
// (Explorer/Results/AI panels) — extracted out of App.tsx alongside its
// sibling hooks (useTheme.ts, useSchemaSharing.ts, useDeleteConfirmations.ts).
// Pure UI-layout state: nothing here reaches into connections, tabs, or chat.
import { useCallback, useEffect, useRef, useState } from 'react';

const DEFAULT_LEFT_WIDTH = 250;
const MIN_LEFT_WIDTH = 150;
const MAX_LEFT_WIDTH = 420;
const DEFAULT_RIGHT_WIDTH = 250;
const MIN_RIGHT_WIDTH = 240;
const MAX_RIGHT_WIDTH = 420;
const COMPACT_LAYOUT_BREAKPOINT = 800;

export interface PanelLayoutState {
  showLeft: boolean;
  showRight: boolean;
  showPanel: boolean;
  setShowPanel: (show: boolean) => void;
  leftPanelWidth: number;
  rightPanelWidth: number;
  draggingLeftPanel: boolean;
  draggingRightPanel: boolean;
  setDraggingLeftPanel: (dragging: boolean) => void;
  setDraggingRightPanel: (dragging: boolean) => void;
  toggleExplorer: () => void;
  toggleResultsPanel: () => void;
  toggleAgentPanel: () => void;
}

export function usePanelLayout(): PanelLayoutState {
  const [showLeft, setShowLeft] = useState(true);
  const [showRight, setShowRight] = useState(false);
  // Set only by the compact-breakpoint auto-hide below, distinct from a
  // deliberate user toggle — see the resize effect's comment.
  const [showRightAutoHidden, setShowRightAutoHidden] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const hasInitialLayoutCheck = useRef(false);
  const [leftPanelWidth, setLeftPanelWidth] = useState(DEFAULT_LEFT_WIDTH);
  const [rightPanelWidth, setRightPanelWidth] = useState(DEFAULT_RIGHT_WIDTH);
  const [draggingLeftPanel, setDraggingLeftPanel] = useState(false);
  const [draggingRightPanel, setDraggingRightPanel] = useState(false);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (draggingLeftPanel) {
        const nextWidth = Math.min(MAX_LEFT_WIDTH, Math.max(MIN_LEFT_WIDTH, event.clientX - 48));
        setLeftPanelWidth(nextWidth);
      }

      if (draggingRightPanel) {
        const nextWidth = Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, window.innerWidth - event.clientX));
        setRightPanelWidth(nextWidth);
      }
    };

    const handleMouseUp = () => {
      setDraggingLeftPanel(false);
      setDraggingRightPanel(false);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.body.style.cursor = draggingLeftPanel || draggingRightPanel ? 'col-resize' : '';

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
    };
  }, [draggingLeftPanel, draggingRightPanel]);

  useEffect(() => {
    const handleResize = () => {
      if (!hasInitialLayoutCheck.current) {
        hasInitialLayoutCheck.current = true;
        return;
      }

      if (window.innerWidth < COMPACT_LAYOUT_BREAKPOINT) {
        if (showRight && !showRightAutoHidden) {
          setShowRight(false);
          setShowRightAutoHidden(true);
        }
      } else if (showRightAutoHidden) {
        setShowRight(true);
        setShowRightAutoHidden(false);
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [showRight, showRightAutoHidden]);

  const toggleExplorer = useCallback(() => setShowLeft((v) => !v), []);
  const toggleResultsPanel = useCallback(() => setShowPanel((v) => !v), []);
  const toggleAgentPanel = useCallback(() => {
    setShowRight((v) => !v);
    setShowRightAutoHidden(false);
  }, []);

  return {
    showLeft,
    showRight,
    showPanel,
    setShowPanel,
    leftPanelWidth,
    rightPanelWidth,
    draggingLeftPanel,
    draggingRightPanel,
    setDraggingLeftPanel,
    setDraggingRightPanel,
    toggleExplorer,
    toggleResultsPanel,
    toggleAgentPanel,
  };
}
