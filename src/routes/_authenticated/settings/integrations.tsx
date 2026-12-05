import { createFileRoute } from "@tanstack/react-router";
import { queryOptions, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import {
  Blocks,
  CheckCircle2,
  CircleOff,
  Link2,
  LoaderCircle,
  AlertTriangle,
  Unlink,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { IntegrationSummary } from "@/lib/oauth/apps";
import {
  disconnectIntegrationFn,
  listIntegrationsFn,
  startIntegrationConnectFn,
} from "@/lib/oauth/integrations.functions";

const integrationsQueryOptions = queryOptions({
  queryKey: ["oauth-integrations"],
  queryFn: () => listIntegrationsFn(),
});

export const Route = createFileRoute("/_authenticated/settings/integrations")({
  head: () => ({
    meta: [
      { title: "التكاملات | Dafter" },
      { name: "description", content: "اربط حسابك في Dafter مع التطبيقات المعتمدة بسهولة وأمان." },
      { property: "og:title", content: "التكاملات | Dafter" },
      {
        property: "og:description",
        content: "اربط حسابك في Dafter مع التطبيقات المعتمدة بسهولة وأمان.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => context.queryClient.ensureQueryData(integrationsQueryOptions),
  component: IntegrationsPage,
});

function formatConnectionDate(value: string | null): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString("ar-EG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function StatusBadge({ status }: { status: IntegrationSummary["status"] }) {
  if (status === "connected") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
        <CheckCircle2 className="h-3.5 w-3.5" />
        متصل
      </span>
    );
  }
  if (status === "needs_reauth") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-3 py-1 text-xs font-semibold text-destructive">
        <AlertTriangle className="h-3.5 w-3.5" />
        يلزم إعادة الربط
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-muted-foreground">
      <CircleOff className="h-3.5 w-3.5" />
      غير متصل
    </span>
  );
}

function IntegrationsPage() {
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(integrationsQueryOptions);
  const startConnect = useServerFn(startIntegrationConnectFn);
  const disconnectApp = useServerFn(disconnectIntegrationFn);

  const [busyApp, setBusyApp] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<IntegrationSummary | null>(null);

  async function handleConnect(app: IntegrationSummary) {
    setBusyApp(app.appId);
    try {
      const result = await startConnect({ data: { appId: app.appId } });
      if (!result.ok) {
        toast.error(result.message);
        setBusyApp(null);
        return;
      }
      window.location.assign(result.authorizeUrl);
    } catch {
      toast.error(`تعذر بدء عملية الربط مع ${app.name}. يرجى المحاولة مرة أخرى.`);
      setBusyApp(null);
    }
  }

  async function confirmDisconnect() {
    if (!disconnectTarget) return;
    const target = disconnectTarget;
    setBusyApp(target.appId);
    try {
      const result = await disconnectApp({ data: { appId: target.appId } });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["oauth-integrations"] });
      toast.success(`تم فصل ${target.name} بنجاح.`);
      setDisconnectTarget(null);
    } catch {
      toast.error(`تعذر فصل ${target.name}. يرجى المحاولة مرة أخرى.`);
    } finally {
      setBusyApp(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-foreground">التكاملات</h1>
        <p className="text-sm text-muted-foreground">
          اربط حسابك في Dafter بالتطبيقات المعتمدة أو افصلها بضغطة زر وبشكل آمن.
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-2">
        {data.integrations.map((app) => {
          const isBusy = busyApp === app.appId;
          const connectedDate = formatConnectionDate(app.connectedAt);
          return (
            <Card key={app.appId} className="border-border bg-card">
              <CardContent className="flex h-full flex-col justify-between gap-5 p-5">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/10 text-primary">
                        {app.logoUrl ? (
                          <img src={app.logoUrl} alt="" className="h-full w-full object-contain" />
                        ) : (
                          <Blocks className="h-5 w-5" />
                        )}
                      </div>
                      <div>
                        <h2 className="text-lg font-bold text-foreground">{app.name}</h2>
                        {app.status === "connected" && connectedDate && (
                          <p className="text-xs text-muted-foreground">متصل منذ {connectedDate}</p>
                        )}
                      </div>
                    </div>
                    <StatusBadge status={app.status} />
                  </div>
                  <p className="text-sm leading-relaxed text-muted-foreground">{app.description}</p>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
                  {app.status === "connected" ? (
                    <Button
                      variant="outline"
                      className="w-full border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      disabled={isBusy}
                      onClick={() => setDisconnectTarget(app)}
                    >
                      {isBusy ? (
                        <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Unlink className="ml-2 h-4 w-4" />
                      )}
                      فصل
                    </Button>
                  ) : (
                    <Button
                      className="w-full"
                      disabled={isBusy || !app.canConnect}
                      onClick={() => handleConnect(app)}
                    >
                      {isBusy ? (
                        <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Link2 className="ml-2 h-4 w-4" />
                      )}
                      {!app.canConnect
                        ? "غير متاح حاليًا"
                        : app.status === "needs_reauth"
                          ? "إعادة الربط"
                          : "ربط"}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog
        open={disconnectTarget !== null}
        onOpenChange={(open) => {
          if (!open && busyApp === null) setDisconnectTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>فصل الاتصال مع {disconnectTarget?.name}</DialogTitle>
            <DialogDescription>
              سيتم إلغاء جميع تصاريح الاتصال النشطة مع {disconnectTarget?.name} فورًا. يمكنك إعادة
              الربط في أي وقت لاحقًا.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:justify-start">
            <Button variant="destructive" disabled={busyApp !== null} onClick={confirmDisconnect}>
              {busyApp !== null && <LoaderCircle className="ml-2 h-4 w-4 animate-spin" />}
              تأكيد الفصل
            </Button>
            <Button
              variant="outline"
              disabled={busyApp !== null}
              onClick={() => setDisconnectTarget(null)}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
