import { useEffect, useState } from "react";
import { Download, Share, PlusSquare, MoreVertical } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type Mode = "hidden" | "instructions" | "native" | "ios";

function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    // @ts-expect-error iOS Safari only
    window.navigator.standalone === true
  );
}

function detectPlatform() {
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return { iOS };
}

export function InstallAppButton({
  className,
  onVisibilityChange,
}: {
  className?: string;
  onVisibilityChange?: (visible: boolean) => void;
}) {
  const [mode, setMode] = useState<Mode>("hidden");
  const [prompt, setPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;

    const { iOS } = detectPlatform();
    if (iOS) setMode("ios");
    else setMode("instructions");

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as BeforeInstallPromptEvent);
      setMode("native");
    };
    const onInstalled = () => {
      setMode("hidden");
      setOpen(false);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const mq = window.matchMedia("(display-mode: standalone)");
    mq.addEventListener?.("change", onInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      mq.removeEventListener?.("change", onInstalled);
    };
  }, []);

  useEffect(() => {
    onVisibilityChange?.(mode !== "hidden");
  }, [mode, onVisibilityChange]);

  if (mode === "hidden") return null;

  async function handleClick() {
    if (mode === "native" && prompt) {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      setPrompt(null);
      if (outcome === "accepted") {
        setMode("hidden");
      }
      return;
    }
    setOpen(true);
  }

  const { iOS } = typeof navigator === "undefined" ? { iOS: false } : detectPlatform();

  return (
    <>
      <Button type="button" onClick={handleClick} size="sm" className={className}>
        <Download className="h-4 w-4 shrink-0" />
        تثبيت التطبيق
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="text-right">
          <DialogHeader>
            <DialogTitle className="text-right">تثبيت تطبيق Dafter</DialogTitle>
            <DialogDescription className="text-right">
              ثبّت Dafter كأيقونة على الشاشة الرئيسية لفتحه بسهولة.
            </DialogDescription>
          </DialogHeader>

          {iOS ? (
            <ol className="space-y-3 text-sm">
              <li className="flex items-center gap-2">
                <Share className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>1. اضغط زر «مشاركة» في شريط المتصفح.</span>
              </li>
              <li className="flex items-center gap-2">
                <PlusSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>2. اختر «إضافة إلى الشاشة الرئيسية».</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-muted-foreground">3.</span>
                <span>اضغط «إضافة» — هتلاقي أيقونة التطبيق على الشاشة.</span>
              </li>
            </ol>
          ) : (
            <ol className="space-y-3 text-sm">
              <li className="flex items-center gap-2">
                <MoreVertical className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>1. افتح قائمة المتصفح من أعلى الشاشة.</span>
              </li>
              <li className="flex items-center gap-2">
                <PlusSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>2. اختر «إضافة إلى الشاشة الرئيسية» أو «تثبيت».</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="text-muted-foreground">3.</span>
                <span>وافق على الإضافة — ستظهر أيقونة Dafter على جهازك.</span>
              </li>
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function InstallShortcutBanner() {
  const [visible, setVisible] = useState(false);

  return (
    <>
      <div aria-hidden="true" className={visible ? "h-16" : "hidden"} />
      <div className={visible ? "fixed inset-x-0 top-0 z-50 border-b border-sidebar-border bg-sidebar text-sidebar-foreground shadow-sm" : "hidden"}>
        <div className="mx-auto flex min-h-16 w-full max-w-6xl items-center gap-3 px-3 py-2 sm:px-6">
          <img
            src="/icons/icon-192.png"
            alt=""
            aria-hidden="true"
            className="h-10 w-10 shrink-0 rounded-lg object-contain"
          />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-sidebar-foreground">ثبّت تطبيق Dafter</p>
            <p className="truncate text-xs text-sidebar-foreground/70">للوصول السريع من أيقونة التطبيق على الشاشة الرئيسية</p>
          </div>
          <InstallAppButton
            className="shrink-0 bg-sidebar-primary px-3 text-sidebar-primary-foreground hover:bg-sidebar-primary/90"
            onVisibilityChange={setVisible}
          />
        </div>
      </div>
    </>
  );
}
