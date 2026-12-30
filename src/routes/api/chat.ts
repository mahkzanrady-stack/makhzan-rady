import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { createOpenAI } from "@ai-sdk/openai";
import { convertToModelMessages, streamText, type UIMessage } from "ai";
import type { Database, Json } from "@/integrations/supabase/types";
import {
  createLovableAiGatewayRunIdFetch,
  getLovableAiGatewayResponseHeaders,
  getLovableAiGatewayRunId,
  withLovableAiGatewayRunIdHeader,
} from "@/lib/ai-gateway.server";
import { orderDisplayCode } from "@/lib/order-display";

type ChatRequestBody = { messages?: unknown; threadId?: unknown };

const DIRECTION = { in: "داخل", out: "خارج" } as const;
const CONTEXT = { personal: "شخصي", business: "عمل" } as const;

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = (await request.json()) as ChatRequestBody;
        const messages = body.messages;
        const threadId = typeof body.threadId === "string" ? body.threadId : null;
        if (!Array.isArray(messages) || !threadId) {
          return new Response("بيانات الطلب غير مكتملة", { status: 400 });
        }

        const SUPABASE_URL = process.env["SUPABASE_URL"];
        const SUPABASE_PUBLISHABLE_KEY = process.env["SUPABASE_PUBLISHABLE_KEY"];
        const apiKey = process.env["LOVABLE_API_KEY"];
        if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
          return new Response("إعدادات قاعدة البيانات غير مكتملة", { status: 500 });
        }
        if (!apiKey) {
          return new Response("مفتاح الذكاء الاصطناعي غير متوفر", { status: 500 });
        }

        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return new Response("غير مصرح", { status: 401 });

        const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
          global: { headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_PUBLISHABLE_KEY } },
          auth: { persistSession: false, autoRefreshToken: false },
        });

        const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(token);
        const userId = claimsData?.claims?.sub;
        if (claimsError || !userId) return new Response("غير مصرح", { status: 401 });

        const { data: thread } = await supabase
          .from("chat_threads")
          .select("id")
          .eq("id", threadId)
          .maybeSingle();
        if (!thread) return new Response("المحادثة غير موجودة", { status: 404 });

        // لقطة من بيانات المستخدم — للقراءة والتحليل فقط
        const [goods, money, beneficiaries, types, settings] = await Promise.all([
          supabase
            .from("goods_transactions")
            .select("direction, amount, context, payment_type, paid_amount, notes, occurred_at, beneficiary_id, type_id")
            .is("deleted_at", null)
            .order("occurred_at", { ascending: false })
            .limit(200),
          supabase
            .from("money_transactions")
            .select("direction, amount, context, notes, occurred_at, beneficiary_id, type_id")
            .is("deleted_at", null)
            .order("occurred_at", { ascending: false })
            .limit(200),
          supabase.from("beneficiaries").select("id, name, kind, is_active"),
          supabase.from("movement_types").select("id, name, domain"),
          supabase.from("user_settings").select("opening_balance").maybeSingle(),
        ]);

        // بيانات الطلبات والمناديب والمرتجعات والعهدة — للقراءة فقط
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sb = supabase as any;
        const [agentsR, balR, ordersR, returnsR, custR] = await Promise.all([
          sb.from("agents").select("id, name, kind, phone, is_active"),
          sb.from("agent_balances").select("agent_id, balance"),
          sb.from("orders").select("id, order_no, order_reference, status, settlement_status, return_state, total_amount, occurred_at, agent_id, beneficiary_id").order("occurred_at", { ascending: false }).limit(200),
          sb.from("order_returns").select("return_no, order_id, agent_id, source, return_value, return_shipping, agent_shipping_share, occurred_at").order("occurred_at", { ascending: false }).limit(200),
          sb.from("inventory_effects").select("agent_id, product_id, quantity_delta, products(name)").eq("location", "agent_custody").limit(20000),
        ]);
        type AnyRow = any; // eslint-disable-line @typescript-eslint/no-explicit-any
        const agentsL: AnyRow[] = agentsR.data ?? [];
        const agentName = (id: string | null) => agentsL.find((a) => a.id === id)?.name ?? "—";
        const balMap = new Map<string, number>((balR.data ?? []).map((b: AnyRow) => [b.agent_id, Number(b.balance)]));
        const ordersL: AnyRow[] = ordersR.data ?? [];
        const orderNoOf = (id: string) => orderDisplayCode(ordersL.find((o) => o.id === id));
        const custody = new Map<string, number>();
        for (const c of (custR.data ?? []) as AnyRow[]) {
          const k = `${agentName(c.agent_id)} | ${c.products?.name ?? c.product_id}`;
          custody.set(k, (custody.get(k) ?? 0) + Number(c.quantity_delta));
        }
        const deliverySnapshot = [
          `المناديب/شركات الشحن (${agentsL.length}) — الرصيد موجب = على المندوب، سالب = له:`,
          agentsL.map((a) => `${a.name} (${a.kind}${a.is_active ? "" : "، موقوف"}) رصيد ${balMap.get(a.id) ?? 0}`).join("\n") || "لا يوجد",
          `الطلبات (آخر ${ordersL.length}):`,
          ordersL.map((o) => `${orderDisplayCode(o)} | ${String(o.occurred_at).slice(0, 10)} | ${o.status} | تسوية ${o.settlement_status} | مرتجع ${o.return_state} | ${o.total_amount} | مندوب ${agentName(o.agent_id)}`).join("\n") || "لا يوجد",
          `المرتجعات (آخر ${(returnsR.data ?? []).length}):`,
          ((returnsR.data ?? []) as AnyRow[]).map((r) => `مرتجع #${r.return_no} | ${String(r.occurred_at).slice(0, 10)} | طلب ${orderNoOf(r.order_id)} | ${r.source === "custody" ? "من العهدة" : "بعد التسليم"} | قيمة ${r.return_value} | شحن ${r.return_shipping} | على المندوب ${r.agent_shipping_share} | ${agentName(r.agent_id)}`).join("\n") || "لا يوجد",
          "عهدة المناديب الحالية (مندوب | منتج | كمية):",
          [...custody.entries()].filter(([, q]) => Math.abs(q) > 0.0001).map(([k, q]) => `${k} | ${q}`).join("\n") || "لا يوجد",
        ].join("\n");

        const nameOf = (id: string | null, list: { id: string; name: string }[] | null) =>
          (id && list?.find((x) => x.id === id)?.name) || "—";

        const ben = beneficiaries.data ?? [];
        const typ = types.data ?? [];

        const goodsLines = (goods.data ?? []).map(
          (t) =>
            `${t.occurred_at.slice(0, 10)} | ${DIRECTION[t.direction]} | ${t.amount} | ${CONTEXT[t.context]} | ${t.payment_type} مدفوع ${t.paid_amount} | نوع: ${nameOf(t.type_id, typ)} | جهة: ${nameOf(t.beneficiary_id, ben)}${t.notes ? ` | ${t.notes}` : ""}`,
        );
        const moneyLines = (money.data ?? []).map(
          (t) =>
            `${t.occurred_at.slice(0, 10)} | ${DIRECTION[t.direction]} | ${t.amount} | ${CONTEXT[t.context]} | نوع: ${nameOf(t.type_id, typ)} | جهة: ${nameOf(t.beneficiary_id, ben)}${t.notes ? ` | ${t.notes}` : ""}`,
        );

        // المصدر الحقيقي الحالي: العمليات + آثار الخزينة
        const OPL: Record<string, string> = {
          sale: "بيع", purchase: "شراء", sale_return: "مرتجع بيع", purchase_return: "مرتجع شراء",
          customer_payment: "تحصيل من عميل", supplier_payment: "دفع لمورد", expense: "أموال خارجة",
          other_income: "إيراد آخر", money_in: "أموال داخلة (أموال عمل تؤثر على المستفيد والخزينة، لكنها ليست مبيعات)",
          stock_adjustment: "تعديل مخزون", damage: "تالف", opening_balance: "رصيد أول المدة",
        };
        const STL: Record<string, string> = { active: "نشطة", cancelled: "ملغاة", reversal: "عكسية" };
        const [opsR, cashR] = await Promise.all([
          sb.from("operations").select("operation_no, type, status, total_amount, paid_amount, reference, category, notes, occurred_at, beneficiary_id").order("occurred_at", { ascending: false }).limit(300),
          sb.from("cash_effects").select("amount_delta, operation_id, operations(type)").limit(20000),
        ]);
        const opsL: AnyRow[] = opsR.data ?? [];
        const opLines = opsL.map((o) => `#${o.operation_no ?? "-"} | ${String(o.occurred_at).slice(0, 10)} | ${OPL[o.type] ?? o.type} | ${STL[o.status] ?? o.status} | إجمالي ${o.total_amount} مدفوع ${o.paid_amount}${o.category ? ` | تصنيف: ${o.category}` : o.reference ? ` | ${o.reference}` : ""} | جهة: ${nameOf(o.beneficiary_id, ben)}${o.notes ? ` | ${o.notes}` : ""}`);
        const cashL: AnyRow[] = cashR.data ?? [];
        const treasury = cashL.reduce((a, c) => a + Number(c.amount_delta), 0);
        const moneyInNet = cashL.filter((c) => c.operations?.type === "money_in").reduce((a, c) => a + Number(c.amount_delta), 0);

        const snapshot = [
          `تاريخ اليوم: ${new Date().toISOString().slice(0, 10)}`,
          `الرصيد الافتتاحي: ${settings.data?.opening_balance ?? 0}`,
          `صافي حركة الخزينة من العمليات (بدون الرصيد الافتتاحي): ${treasury}`,
          `صافي «أموال داخلة» في الخزينة (بعد خصم الملغى): ${moneyInNet}`,
          `المستفيدون (${ben.length}): ${ben.map((b) => `${b.name} (${b.kind})`).join("، ") || "لا يوجد"}`,
          `أنواع الحركة: ${typ.map((t) => `${t.name} [${t.domain}]`).join("، ") || "لا يوجد"}`,
          `العمليات (آخر ${opLines.length}) — العكسية تلغي أثر الأصلية:`,
          opLines.join("\n") || "لا يوجد",
          `عمليات البضاعة القديمة (${goodsLines.length}):`,
          goodsLines.join("\n") || "لا يوجد",
          `عمليات الأموال القديمة (${moneyLines.length}):`,
          moneyLines.join("\n") || "لا يوجد",
          deliverySnapshot,
        ].join("\n");

        const system = `أنت مساعد تحليلي داخل تطبيق "dafter" لإدارة حسابات ومخازن.
- أجب دائماً بالعربية الفصحى المبسطة وبإيجاز.
- مهمتك القراءة والتحليل فقط: لا تضيف ولا تعدّل ولا تحذف أي بيانات، وإذا طُلب منك ذلك اشرح للمستخدم أن التعديل يتم من صفحات التطبيق المختصة.
- اعتمد فقط على البيانات التالية ولا تختلق أرقاماً. إذا كانت البيانات غير كافية قل ذلك صراحة.
- استخدم الجداول أو النقاط عند عرض أرقام، والعملة بالجنيه.

=== بيانات المستخدم ===
${snapshot}`;

        // حفظ آخر رسالة من المستخدم
        const last = messages[messages.length - 1] as UIMessage | undefined;
        if (last?.role === "user") {
          const { error } = await supabase.from("chat_messages").insert({
            thread_id: threadId,
            user_id: userId,
            role: "user",
            parts: (JSON.parse(JSON.stringify(last.parts)) as NonNullable<Json>) ?? [],
          });
          if (error) console.error("[chat] failed to save user message", error.message);
        }

        const initialRunId = getLovableAiGatewayRunId(request);
        const runIdFetch = createLovableAiGatewayRunIdFetch(initialRunId);
        const lovable = createOpenAI({
          baseURL: "https://ai.gateway.lovable.dev/v1",
          apiKey,
          headers: { "Lovable-API-Key": apiKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
          fetch: runIdFetch.fetch,
        });

        const result = streamText({
          model: lovable.responses("openai/gpt-6-astra"),
          system,
          messages: await convertToModelMessages(messages as UIMessage[]),
          providerOptions: {
            openai: {
              forceReasoning: true,
              reasoningEffort: "low",
              reasoningSummary: "auto",
              store: false,
              include: ["reasoning.encrypted_content"],
            },
          },
          abortSignal: request.signal,
        });

        return withLovableAiGatewayRunIdHeader(
          result.toUIMessageStreamResponse({
            originalMessages: messages as UIMessage[],
            sendReasoning: true,
            headers: getLovableAiGatewayResponseHeaders(undefined, {
              ...(initialRunId ? { "X-Lovable-AIG-Run-ID": initialRunId } : {}),
            }),
            onFinish: async ({ responseMessage }) => {
              const { error } = await supabase.from("chat_messages").insert({
                thread_id: threadId,
                user_id: userId,
                role: "assistant",
                parts: (JSON.parse(JSON.stringify(responseMessage.parts)) as NonNullable<Json>) ?? [],
              });
              if (error) console.error("[chat] failed to save assistant message", error.message);
              await supabase
                .from("chat_threads")
                .update({ updated_at: new Date().toISOString() })
                .eq("id", threadId);
            },
          }),
          runIdFetch,
        );
      },
    },
  },
});
