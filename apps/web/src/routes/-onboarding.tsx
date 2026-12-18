import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  AgentStepScreen,
  BackupStepScreen,
  EncryptDoneScreen,
  EncryptFailedScreen,
  EncryptRunningScreen,
  EncryptStepScreen,
  TwoFactorStepScreen,
  type AuthFailure,
  type OnboardingStep,
} from "@/components/frontends/auth";
import { errorText } from "@/data/api";
import { backupDocsUrl, backupStatusQuery, mcpEndpoint, useBackupActions, useSecurityActions, useSettingsActions } from "@/data/queries/auth";
import { attempt } from "./-auth-attempt";

const agentDays = 90;

type Encryption = { phase: "ready" | "running" | "done" | "failed"; plainCopy?: string; importedAgent?: boolean; error?: string };

/**
 * The optional steps after the codes and, on an old plain database, the step that encrypts it.
 * The password typed in the profile step is kept only in memory and only for that last step.
 */
export function Onboarding({ steps, at, password, onNext, onDone }: { steps: readonly OnboardingStep[]; at: OnboardingStep; password?: string; onNext: () => void; onDone: () => void }) {
  const security = useSecurityActions();
  const settings = useSettingsActions();
  const backupActions = useBackupActions();
  const backup = useQuery({ ...backupStatusQuery(), enabled: at === "backup" });
  const [pairing, setPairing] = useState<{ secret: string; uri: string }>();
  const [encryption, setEncryption] = useState<Encryption>({ phase: "ready" });

  useEffect(() => {
    if (at !== "twoFactor" || pairing) return;
    let live = true;
    security.startTwoFactor().then(
      (value) => {
        if (live) setPairing(value);
      },
      () => {
        if (live) onNext();
      },
    );
    return () => {
      live = false;
    };
  }, [at, pairing, security, onNext]);

  const encrypt = async () => {
    setEncryption((current) => ({ ...current, phase: "running" }));
    try {
      const result = await security.encrypt(password ?? "");
      setEncryption({ phase: "done", plainCopy: result.encryption.plainCopy ?? undefined, importedAgent: result.importedAgent });
    } catch (error) {
      setEncryption((current) => ({ ...current, phase: "failed", error: errorText(error) }));
    }
  };

  if (at === "twoFactor")
    return (
      <TwoFactorStepScreen
        steps={steps}
        secret={pairing?.secret}
        uri={pairing?.uri}
        onSkip={onNext}
        onEnable={(code) =>
          attempt(async () => {
            await security.enableTwoFactor(code);
            onNext();
          }, { unauthorized: "wrong-totp" })
        }
      />
    );
  if (at === "backup") {
    const status = backup.data;
    return (
      <BackupStepScreen
        steps={steps}
        destination={status?.configured ? status.destination : undefined}
        docsUrl={backupDocsUrl}
        onSkip={onNext}
        onRun={() =>
          attempt(async () => {
            await backupActions.runNow();
            onNext();
          }, {})
        }
      />
    );
  }
  if (at === "agent")
    return (
      <AgentStepScreen
        steps={steps}
        mcpUrl={mcpEndpoint()}
        onFinish={onNext}
        onCreate={async (name): Promise<{ token: string } | AuthFailure> => {
          let token = "";
          const failure = await attempt(async () => {
            token = (await settings.createAgent(name, "editor", agentDays)).token;
          }, {});
          return failure ?? { token };
        }}
      />
    );
  if (encryption.phase === "running") return <EncryptRunningScreen steps={steps} />;
  if (encryption.phase === "failed") return <EncryptFailedScreen error={encryption.error} onRetry={() => void encrypt()} />;
  if (encryption.phase === "done")
    return (
      <EncryptDoneScreen
        plainCopy={encryption.plainCopy}
        importedAgent={encryption.importedAgent ?? false}
        onOpen={onDone}
        onDeleteCopy={() => attempt(() => security.deletePlainCopy(), {})}
      />
    );
  return <EncryptStepScreen steps={steps} onEncrypt={() => void encrypt()} />;
}
