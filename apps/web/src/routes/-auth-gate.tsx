import { useCallback, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  RecoveryScreen,
  SetupBusyScreen,
  SetupCodesScreen,
  SetupExpiredScreen,
  SetupProfileScreen,
  TwoFactorCodeScreen,
  UnlockScreen,
  onboardingSteps,
  type OnboardingStep,
} from "@/components/frontends/auth";
import { isTwoFactorRequired, localSetupUrl, useAuthActions, useAuthState, type UnlockResult } from "@/data/queries/auth";
import { showStatusToast } from "@/lib/notify";
import { attempt } from "./-auth-attempt";
import { Onboarding } from "./-onboarding";

const setupWindowMs = 30 * 60 * 1000;

/**
 * The login of the owner (ADR 0015, PAP-A-185). Without `serve --login` it renders the app as it is; with it, only these screens open
 * until the first setup ends or the password unlocks, so the canvas and its socket never start against a 423.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const auth = useAuthState();
  const actions = useAuthActions();
  const [codes, setCodes] = useState<string[]>();
  const [recovery, setRecovery] = useState(false);
  const [flow, setFlow] = useState<{ steps: readonly OnboardingStep[]; at: OnboardingStep; password?: string }>();
  const [passwordForCode, setPasswordForCode] = useState<{ password: string; remember?: boolean }>();
  const next = useCallback(
    () =>
      setFlow((current) => {
        if (!current) return current;
        const at = current.steps[current.steps.indexOf(current.at) + 1];
        return at ? { ...current, at } : undefined;
      }),
    [],
  );
  const finish = useCallback(() => setFlow(undefined), []);

  const data = auth.data;
  if (!data) return auth.isError ? <>{children}</> : null;
  if (!data.login) return <>{children}</>;
  if (data.state === "unlocked" && data.authenticated) {
    if (flow && flow.at !== "profile" && flow.at !== "codes") return <Onboarding steps={flow.steps} at={flow.at} password={flow.password} onNext={next} onDone={finish} />;
    return <>{children}</>;
  }

  const minPassword = data.setup?.minPassword ?? 12;
  const codesLeft = (left: number) =>
    showStatusToast({ status: "warning", title: t("frontends.auth.codesLeft.title", { count: left }), description: t("frontends.auth.codesLeft.text") });

  if (data.state === "setup") {
    const setup = data.setup;
    if (setup?.expired) return <SetupExpiredScreen onReload={() => void actions.refresh()} />;
    if (setup?.claimed && !setup.mine) {
      const startedAt = setup.expiresAt ? new Date(Date.parse(setup.expiresAt) - setupWindowMs).toISOString() : undefined;
      return <SetupBusyScreen from={setup.from} startedAt={startedAt} expiresAt={setup.expiresAt} />;
    }
    if (!setup?.claimed) return <SetupBusyScreen docker={setup?.docker === true} localUrl={localSetupUrl()} />;
    const plain = setup.plainDatabase === true;
    const steps = onboardingSteps(plain);
    if (codes)
      return (
        <SetupCodesScreen
          steps={flow?.steps}
          codes={codes}
          onConfirm={(code) =>
            attempt(async () => {
              setFlow((current) => current && { ...current, at: "twoFactor" });
              try {
                await actions.confirm(code);
              } catch (error) {
                setFlow((current) => current && { ...current, at: "codes" });
                throw error;
              }
              setCodes(undefined);
            }, { badRequest: "wrong-code" })
          }
        />
      );
    return (
      <SetupProfileScreen
        minPassword={minPassword}
        expiresAt={setup.expiresAt}
        steps={steps}
        variant={plain ? "migration" : "new"}
        onSubmit={(name, password) =>
          attempt(async () => {
            const result = await actions.setup(name, password);
            setFlow({ steps, at: "codes", password: plain ? password : undefined });
            setCodes(result.codes);
          }, {})
        }
      />
    );
  }

  if (recovery)
    return (
      <RecoveryScreen
        minPassword={minPassword}
        onBack={() => setRecovery(false)}
        onSubmit={(code, newPassword) =>
          attempt(async () => {
            const result = await actions.unlockWithCode(code, newPassword);
            setRecovery(false);
            codesLeft(result.recoveryCodesLeft);
          }, { unauthorized: "wrong-code" })
        }
      />
    );

  const opened = (result: UnlockResult, remember?: boolean) => {
    if (result.recoveryCodesLeft <= 2) codesLeft(result.recoveryCodesLeft);
    if (remember && result.remembered === false)
      showStatusToast({ status: "warning", title: t("frontends.auth.unlock.remember.label"), description: t("frontends.auth.unlock.remember.refused") });
  };

  if (passwordForCode)
    return (
      <TwoFactorCodeScreen
        onUseCode={() => {
          setPasswordForCode(undefined);
          setRecovery(true);
        }}
        onSubmit={(code) =>
          attempt(async () => {
            const result = await actions.unlock(passwordForCode.password, { totp: code, remember: passwordForCode.remember });
            setPasswordForCode(undefined);
            opened(result, passwordForCode.remember);
          }, { unauthorized: "wrong-totp" })
        }
      />
    );

  return (
    <UnlockScreen
      variant={data.state === "locked" ? "locked" : "signin"}
      remember={data.desktop ? { keychain: data.desktop.keychain, checked: data.desktop.remembered, failed: data.desktop.rememberFailed } : undefined}
      onUseCode={() => setRecovery(true)}
      onUnlock={(password, remember) =>
        attempt(async () => {
          try {
            opened(await actions.unlock(password, { remember }), remember);
          } catch (error) {
            if (!isTwoFactorRequired(error)) throw error;
            setPasswordForCode({ password, remember });
          }
        }, { unauthorized: "wrong-password" })
      }
    />
  );
}
