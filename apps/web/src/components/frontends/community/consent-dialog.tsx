import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose } from "@/components/ui/dialog";
import { InlineNotice } from "@/components/ui/inline-notice";
import { useAsyncAction } from "@/lib/use-async-action";
import { StatusLine } from "@/components/ui/status-line";
import type { ConsentDialogProps } from "./types";

const riskKeys = ["0", "1", "2", "3", "4"] as const;

/**
 * The consent screen of Explore or Federation (ADR 0020 section 7, board "ADR 0020 · Explorar e Federações", scenes 2 to
 * 4): the risks in plain words, "I understand the risks" before the switch, and the cases where it cannot be turned on.
 */
export function ConsentDialog({ feature, open, onOpenChange, info, listening, publicUrl, onAccept }: ConsentDialogProps) {
  const { t } = useTranslation();
  const [understood, setUnderstood] = useState(false);
  const accept = useAsyncAction();
  useEffect(() => {
    if (!open) setUnderstood(false);
  }, [open]);
  const k = `frontends.community.${feature}` as const;
  const blocked = !info.canChange;
  const changed = info.consent !== null && !info.consent.current;
  const title = changed ? t(`${k}.changedTitle`) : blocked ? t(`${k}.name`) : t(`${k}.consentTitle`);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      pendingAnnouncement={t("common.working")}
      title={title}
      closeLabel={t("frontends.community.close")}
      className="w-120 max-w-[calc(100vw-2rem)]"
      footer={
        blocked ? (
          <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.community.close")}</DialogClose>
        ) : (
          <>
            <DialogClose render={<Button variant="secondary" pendingAnnouncement={t("common.working")} />}>{t("frontends.community.cancel")}</DialogClose>
            <Button
              pendingAnnouncement={t("common.working")}
              data-pending={accept.pending || undefined}
              disabled={!understood || accept.pending}
              onClick={() =>
                void accept.run(async () => {
                  await onAccept(info.version);
                  onOpenChange(false);
                })
              }
            >
              {t(`${k}.turnOn`)}
            </Button>
          </>
        )
      }
    >
      {blocked ? (
        <>
          <StatusLine on={false} text={t(`${k}.offStatus`)} />
          <InlineNotice tone="info">{t("frontends.community.adminOnly")}</InlineNotice>
        </>
      ) : (
        <>
          <p className="text-base leading-normal text-fg">{changed ? t(`${k}.changed`) : t(`${k}.intro`)}</p>
          <ul aria-label={t("frontends.community.risks")} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
            {riskKeys.map((i) => (
              <li key={i} className="flex flex-col gap-0.5">
                <span className="text-sm font-bold text-fg">{t(`${k}.risks.${i}.title`)}</span>
                <span className="text-sm leading-[1.45] text-muted">{t(`${k}.risks.${i}.text`)}</span>
              </li>
            ))}
          </ul>
          {feature === "federation" ? (
            publicUrl ? (
              <dl className="flex flex-col gap-1 text-sm">
                <div className="flex gap-2">
                  <dt className="w-32 shrink-0 text-muted">{t("frontends.community.federation.publicUrl")}</dt>
                  <dd className="min-w-0 font-semibold break-all text-fg">{publicUrl}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-32 shrink-0 text-muted">{t("frontends.community.federation.listener")}</dt>
                  <dd className="min-w-0 font-semibold text-fg">{listening}</dd>
                </div>
              </dl>
            ) : (
              <InlineNotice tone="info">{t("frontends.community.federation.noPublicUrl")}</InlineNotice>
            )
          ) : null}
          <Checkbox label={t("frontends.community.understood")} checked={understood} onCheckedChange={(next) => setUnderstood(next === true)} />
          <p className="text-sm text-muted">{t("frontends.community.recorded")}</p>
          {accept.error ? (
            <p role="alert" className="text-sm text-red-ink">
              {t("frontends.community.failed", { error: accept.error })}
            </p>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
