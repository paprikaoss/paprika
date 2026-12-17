/** Why a step did not go through, as the owner of the screen reads it from the server's answer. */
export type AuthFailureKind = "wrong-password" | "wrong-code" | "wrong-totp" | "weak-password" | "rate-limited" | "expired" | "busy" | "other";

export type AuthFailure = { kind: AuthFailureKind; message?: string; retryAfter?: number };

/** A submit answers nothing when it went through (the owner moves to the next screen) or the failure to show. */
export type AuthSubmit<A extends unknown[]> = (...args: A) => Promise<AuthFailure | undefined>;

/** The steps of the first setup, in order; the optional ones each have a Skip. */
export type OnboardingStep = "profile" | "codes" | "twoFactor" | "backup" | "agent" | "encrypt";

export type SetupProfileScreenProps = {
  minPassword: number;
  steps?: readonly OnboardingStep[];
  /** `migration`: an old image with a plain database is getting its owner (PAP-A-187). */
  variant?: "new" | "migration";
  /** ISO time the setup claim of this browser ends. */
  expiresAt?: string;
  onSubmit: AuthSubmit<[name: string, password: string]>;
};

export type SetupCodesScreenProps = {
  steps?: readonly OnboardingStep[];
  codes: string[];
  onConfirm: AuthSubmit<[code: string]>;
};

/** Which system keychain the desktop app can use (`DesktopOptions.Kind` in `server/internal/server/login_desktop.go`). */
export type KeychainKind = "macos" | "windows" | "secret-service" | "none";

/** "Remember on this computer" (PAP-A-189): only in the desktop app window. */
export type RememberOption = { keychain: KeychainKind; checked: boolean; failed: boolean };

export type UnlockScreenProps = {
  /** `locked`: the server restarted; `signin`: it is open but this browser has no session. */
  variant: "locked" | "signin";
  remember?: RememberOption;
  onUnlock: AuthSubmit<[password: string, remember?: boolean]>;
  onUseCode: () => void;
  now?: number;
};

export type RecoveryScreenProps = {
  minPassword: number;
  onSubmit: AuthSubmit<[code: string, newPassword: string]>;
  onBack: () => void;
  now?: number;
};

export type SetupBusyScreenProps = {
  /** Address of the browser that holds the setup; absent when nobody started it and this browser is not on the same computer. */
  from?: string;
  startedAt?: string;
  expiresAt?: string;
  /** The server runs in the Docker image: the setup link comes from `docker compose exec`. */
  docker?: boolean;
  /** Localhost URL of this Paprika server, offered as a link to open in the default browser when not in Docker. */
  localUrl?: string;
};

export type SetupExpiredScreenProps = {
  onReload: () => void;
};

export type TwoFactorStepScreenProps = {
  steps: readonly OnboardingStep[];
  /** Base32 secret and its `otpauth://` URI, from the server; `undefined` while they load. */
  secret?: string;
  uri?: string;
  onEnable: AuthSubmit<[code: string]>;
  onSkip: () => void;
};

export type BackupStepScreenProps = {
  steps: readonly OnboardingStep[];
  /** Where the automatic backup goes; absent when the server has no destination. */
  destination?: string;
  docsUrl: string;
  onRun: AuthSubmit<[]>;
  onSkip: () => void;
};

export type AgentStepScreenProps = {
  steps: readonly OnboardingStep[];
  mcpUrl: string;
  /** Creates the first agent token and gives it back once. */
  onCreate: (name: string) => Promise<{ token: string } | AuthFailure>;
  onFinish: () => void;
};

export type EncryptStepScreenProps = {
  steps: readonly OnboardingStep[];
  onEncrypt: () => void;
};

export type EncryptRunningScreenProps = {
  steps: readonly OnboardingStep[];
  plainCopy?: string;
};

export type EncryptDoneScreenProps = {
  plainCopy?: string;
  importedAgent: boolean;
  onOpen: () => void;
  onDeleteCopy: AuthSubmit<[]>;
};

export type EncryptFailedScreenProps = {
  plainCopy?: string;
  error?: string;
  onRetry: () => void;
};

export type TwoFactorCodeScreenProps = {
  onSubmit: AuthSubmit<[code: string]>;
  onUseCode: () => void;
  now?: number;
};
