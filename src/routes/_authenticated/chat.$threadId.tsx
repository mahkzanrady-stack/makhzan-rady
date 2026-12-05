import { createFileRoute } from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Menu } from "lucide-react";
import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputSubmit,
} from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { ChatThreadList } from "@/components/chat-threads";

export const Route = createFileRoute("/_authenticated/chat/$threadId")({
  ssr: false,
  component: ChatThreadPage,
  head: () => ({
    meta: [
      { title: "المحادثة الذكية | dafter" },
      { name: "description", content: "حوار تحليلي حول أرصدتك وعمليات البضاعة والأموال." },
      { property: "og:title", content: "المحادثة الذكية | dafter" },
      {
        property: "og:description",
        content: "حوار تحليلي حول أرصدتك وعمليات البضاعة والأموال.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

const SUGGESTIONS = [
  "ما ملخص حركة الأموال هذا الشهر؟",
  "من أكثر المستفيدين تعاملاً معي؟",
  "كم المبالغ الآجلة غير المدفوعة؟",
];

function textOf(message: UIMessage) {
  return message.parts
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

function ChatThreadPage() {
  const { threadId } = Route.useParams();
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);

  const { data: history, isLoading } = useQuery({
    queryKey: ["chat_messages", threadId],
    queryFn: async (): Promise<UIMessage[]> => {
      const { data, error } = await supabase
        .from("chat_messages")
        .select("id, role, parts")
        .eq("thread_id", threadId)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        id: row.id,
        role: row.role as UIMessage["role"],
        parts: (row.parts ?? []) as UIMessage["parts"],
      }));
    },
  });

  if (isLoading || !history) {
    return <p className="py-10 text-center text-sm text-muted-foreground">جارٍ فتح المحادثة…</p>;
  }

  return (
    <ChatWindow
      key={threadId}
      threadId={threadId}
      initialMessages={history}
      menuOpen={menuOpen}
      setMenuOpen={setMenuOpen}
      onFirstMessage={() => queryClient.invalidateQueries({ queryKey: ["chat_threads"] })}
    />
  );
}

function ChatWindow({
  threadId,
  initialMessages,
  menuOpen,
  setMenuOpen,
  onFirstMessage,
}: {
  threadId: string;
  initialMessages: UIMessage[];
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  onFirstMessage: () => void;
}) {
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: "/api/chat",
        prepareSendMessagesRequest: async ({ messages, api }) => {
          const { data } = await supabase.auth.getSession();
          return {
            api,
            headers: data.session?.access_token
              ? { Authorization: `Bearer ${data.session.access_token}` }
              : {},
            body: { messages, threadId },
          };
        },
      }),
    [threadId],
  );

  const { messages, sendMessage, status } = useChat<UIMessage>({
    id: threadId,
    messages: initialMessages,
    transport,
    onError: (error) => toast.error(`تعذّر الرد: ${error.message}`),
  });

  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    if (!busy) textareaRef.current?.focus();
  }, [busy, threadId]);

  async function send(text: string) {
    const value = text.trim();
    if (!value || busy) return;
    setInput("");
    if (messages.length === 0) {
      await supabase
        .from("chat_threads")
        .update({ title: value.slice(0, 60) })
        .eq("id", threadId);
      onFirstMessage();
    }
    await sendMessage({ text: value });
  }

  return (
    <>
    <div role="status" className="mb-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-sm font-medium text-destructive">المحادثة الذكية لا تعمل الآن — سيتم العمل بها قريبًا</div>
    <div className="flex h-[calc(100dvh-12rem)] gap-4 md:h-[calc(100dvh-6rem)]">
      <aside className="hidden w-56 shrink-0 rounded-xl border bg-card lg:block">
        <ChatThreadList activeId={threadId} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex items-center gap-2 lg:hidden">
          <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
            <SheetTrigger asChild>
              <button
                aria-label="المحادثات"
                className="grid h-9 w-9 place-items-center rounded-lg border"
              >
                <Menu className="h-4 w-4" />
              </button>
            </SheetTrigger>
            <SheetContent side="right" className="w-64 p-0">
              <div className="h-full pt-10">
                <ChatThreadList activeId={threadId} onNavigate={() => setMenuOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
          <h2 className="text-lg font-bold">المحادثة الذكية</h2>
        </div>

        <Conversation className="min-h-0 flex-1 rounded-xl border bg-card">
          <ConversationContent>
            {messages.length === 0 ? (
              <ConversationEmptyState
                title="اسأل عن بياناتك"
                description="المساعد يقرأ عملياتك ويحللها فقط — لا يضيف ولا يعدّل شيئاً."
              >
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => void send(s)}
                      className="rounded-full border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </ConversationEmptyState>
            ) : (
              messages.map((message) => (
                <Message key={message.id} from={message.role}>
                  <MessageContent>
                    <MessageResponse>{textOf(message)}</MessageResponse>
                  </MessageContent>
                </Message>
              ))
            )}
            {status === "submitted" && (
              <Shimmer className="px-2 text-sm">جارٍ التحليل…</Shimmer>
            )}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>

        <PromptInput
          className="mt-3"
          onSubmit={(_message, event) => {
            event.preventDefault();
            void send(input);
          }}
        >
          <PromptInputTextarea
            ref={textareaRef}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="اكتب سؤالك عن بياناتك…"
            dir="rtl"
          />
          <PromptInputFooter className="justify-end">
            <PromptInputSubmit status={status} disabled={!input.trim() || busy} />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
    </>
  );
}
