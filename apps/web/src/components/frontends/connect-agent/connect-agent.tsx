import { Check, Copy, KeyRound } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NoticeCard } from "@/components/ui/notice-card";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { copyText } from "@/lib/copy-text";
import { buildAgentSnippet, hintKeyFor } from "./model";
import { connectAgentClients, type ConnectAgentClient, type ConnectAgentDialogProps, type ConnectAgentTransport } from "./types";

const isClient = (value: string): value is ConnectAgentClient => (connectAgentClients as readonly string[]).includes(value);

function isAlternateDesktopPort(mcpUrl: string, desktop: boolean): boolean {
  if (!desktop) return false;
  try {
    const parsed = new URL(mcpUrl);
    return parsed.port !== "" && parsed.port !== "4777";
  } catch {
    return false;
  }
}

export function ConnectAgentDialog({
  open,
  onOpenChange,
  mcpUrl,
  authRequired = false,
  desktop = false,
  onOpenAgentTokens,
  defaultClient = "claudeCode",
  copy = copyText,
}: ConnectAgentDialogProps) {
  const { t } = useTranslation();
  const ids = useId();
  const [client, setClient] = useState<ConnectAgentClient>(defaultClient);
  const [transport, setTransport] = useState<ConnectAgentTransport>("http");
  const [copied, setCopied] = useState<"url" | "config" | null>(null);
  const altPort = isAlternateDesktopPort(mcpUrl, desktop);

  const snippet = buildAgentSnippet(client, mcpUrl, authRequired, transport);
  const hintKey = hintKeyFor(client, authRequired, transport);

  const handleCopy = async (what: "url" | "config") => {
    const ok = await copy(what === "url" ? mcpUrl : snippet);
    if (ok) setCopied(what);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setCopied(null);
        onOpenChange(next);
      }}
      title={t("frontends.connectAgent.title")}
      description={t("frontends.connectAgent.subtitle")}
      closeLabel={t("frontends.connectAgent.close")}
      pendingAnnouncement={t("frontends.connectAgent.working")}
      className="w-136 max-w-[calc(100vw-2rem)]"
    >
      <div className="flex flex-col gap-1.5">
        <span id={`${ids}-endpoint`} className="text-xs font-semibold text-fg">
          {t("frontends.connectAgent.endpointLabel")}
        </span>
        <div className="flex h-9 items-center gap-2 rounded-lg border border-line bg-bg ps-3 pe-1">
          <code aria-labelledby={`${ids}-endpoint`} data-testid="connect-agent-url" className="min-w-0 flex-1 truncate font-mono text-xs text-fg">
            {mcpUrl}
          </code>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("frontends.connectAgent.copyUrl")}
            className="px-2 text-select-ink"
            onClick={() => void handleCopy("url")}
          >
            {copied === "url" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied === "url" ? t("frontends.connectAgent.copied") : t("frontends.connectAgent.copy")}
          </Button>
        </div>
      </div>

      {altPort ? (
        <NoticeCard variant="band" status="warning" title={t("frontends.connectAgent.desktopAltPortTitle")}>
          {t("frontends.connectAgent.desktopAltPortText")}
        </NoticeCard>
      ) : null}

      {authRequired ? (
        <NoticeCard
          variant="band"
          status="info"
          title={t("frontends.connectAgent.authTitle")}
          actions={
            onOpenAgentTokens ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onOpenChange(false);
                  onOpenAgentTokens();
                }}
              >
                <KeyRound aria-hidden="true" />
                {t("frontends.connectAgent.authAction")}
              </Button>
            ) : undefined
          }
        >
          {t("frontends.connectAgent.authText")}
        </NoticeCard>
      ) : null}

      <Tabs
        value={client}
        onValueChange={(next) => {
          if (typeof next === "string" && isClient(next)) {
            setClient(next);
            setCopied(null);
          }
        }}
      >
        <TabsList aria-label={t("frontends.connectAgent.clientsLabel")}>
          {connectAgentClients.map((entry) => (
            <TabsTab key={entry} value={entry}>
              {t(`frontends.connectAgent.clients.${entry}`)}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value={client} className="pt-3">
          {client === "other" ? (
            <SegmentedControl
              stretch
              aria-label={t("frontends.connectAgent.transportLabel")}
              value={transport}
              onValueChange={(next) => {
                if (next === "http" || next === "stdio") {
                  setTransport(next);
                  setCopied(null);
                }
              }}
            >
              <SegmentedControlItem value="http">{t("frontends.connectAgent.transport.http")}</SegmentedControlItem>
              <SegmentedControlItem value="stdio">{t("frontends.connectAgent.transport.stdio")}</SegmentedControlItem>
            </SegmentedControl>
          ) : null}
          <p className="text-xs leading-normal text-muted">{t(hintKey)}</p>
          <pre
            aria-label={t("frontends.connectAgent.snippetLabel")}
            data-testid="connect-agent-snippet"
            className="max-h-56 overflow-auto rounded-lg border border-line bg-surface p-3 font-mono text-xs leading-[1.5] text-fg select-all"
          >
            {snippet}
          </pre>
        </TabsPanel>
      </Tabs>

      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="min-w-0 flex-1 text-xs leading-normal text-muted">{t("frontends.connectAgent.liveHint")}</p>
        <span role="status" className="sr-only">
          {copied ? t("frontends.connectAgent.copiedStatus") : ""}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" onClick={() => void handleCopy("config")}>
            {copied === "config" ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied === "config" ? t("frontends.connectAgent.copied") : t("frontends.connectAgent.copyConfig")}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{t("frontends.connectAgent.done")}</Button>
        </div>
      </div>
    </Dialog>
  );
}
