export type VerifyOverlayMode = "diff" | "capture" | "off";

export type VerifyReportFailure = {
  kind: "score" | "cheat" | "regression" | "contrast" | string;
  code: string;
  message: string;
};

export type VerifyReportContrast = {
  label: string;
  ratio: number;
  minRatio: number;
  pass: boolean;
};

export type VerifyReportMetrics = {
  diffPixels: number;
  antiAliased: number;
  masked: number;
  sizeMismatch: number;
};

export type VerifyReportScreen = {
  id: string;
  screen: string;
  mode: "light" | "dark";
  frameId: string;
  ok: boolean;
  similarity: number;
  diffUrl: string | null;
  captureUrl: string | null;
  metrics: VerifyReportMetrics | null;
  contrastFailures: readonly VerifyReportContrast[];
  failures: readonly VerifyReportFailure[];
};

export type VerifyReportRound = {
  round: number;
  ok: boolean;
  minSimilarity: number;
  passed: number;
  total: number;
  cheating: number;
  regressions: number;
  contrastFailures: number;
  averageSimilarity: number;
  globalFailures: readonly VerifyReportFailure[];
  screens: readonly VerifyReportScreen[];
};

export type VerifyReportDecision = {
  outcome: "approved" | "rejected";
  note?: string;
  decidedAt: string;
};

export type VerifyReportSession = {
  maxRounds: number;
  status: "passed" | "needs_human";
  latestRound: number;
  rounds: readonly VerifyReportRound[];
  decision: VerifyReportDecision | null;
};

export type VerifyReportPanelProps = {
  session: VerifyReportSession;
  selectedRound: number;
  onSelectRound: (round: number) => void;
  layer: VerifyOverlayMode;
  onLayerChange: (mode: VerifyOverlayMode) => void;
  opacity: number;
  onOpacityChange: (opacity: number) => void;
  activeFrameId: string | null;
  onSelectScreen: (screen: VerifyReportScreen) => void;
  onDecide?: (outcome: "approved" | "rejected", note: string) => void | Promise<void>;
  deciding?: boolean;
  onClear?: () => void | Promise<void>;
  clearing?: boolean;
  readOnly?: boolean;
  onClose: () => void;
};

export type VerifyLegendBarProps = {
  opacity: number;
  onOpacityChange: (opacity: number) => void;
};
