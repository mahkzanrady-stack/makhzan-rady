import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { ChatThreadList, useChatThreads } from "@/components/chat-threads";

export const Route = createFileRoute("/_authenticated/chat/")({
  ssr: false,
  component: ChatIndex,
  head: () => ({
    meta: [
      { title: "المحادثة الذكية | dafter" },
      { name: "description", content: "اسأل المساعد عن حساباتك وبضاعتك واحصل على تحليل فوري." },
      { property: "og:title", content: "المحادثة الذكية | dafter" },
      {
        property: "og:description",
        content: "اسأل المساعد عن حساباتك وبضاعتك واحصل على تحليل فوري.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function ChatIndex() {
  const navigate = useNavigate();
  const { data: threads, isLoading } = useChatThreads();

  useEffect(() => {
    const first = threads?.[0];
    if (first) navigate({ to: "/chat/$threadId", params: { threadId: first.id }, replace: true });
  }, [threads, navigate]);

  return (
    <div className="space-y-4">
      <div role="status" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-sm font-medium text-destructive">المحادثة الذكية لا تعمل الآن — سيتم العمل بها قريبًا</div>
      <div>
        <h2 className="text-2xl font-bold">المحادثة الذكية</h2>
        <p className="text-sm text-muted-foreground">
          اسأل عن أرصدتك وعملياتك — المساعد يقرأ ويحلل فقط ولا يعدّل بياناتك.
        </p>
      </div>
      {!isLoading && (threads?.length ?? 0) === 0 && (
        <div className="rounded-xl border bg-card p-2">
          <ChatThreadList />
        </div>
      )}
    </div>
  );
}
