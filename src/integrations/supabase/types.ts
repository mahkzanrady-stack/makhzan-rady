export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      agent_adjustments: {
        Row: {
          adjustment_no: number
          agent_id: string
          amount: number
          closing_id: string | null
          created_at: string
          id: string
          idempotency_key: string
          kind: Database["public"]["Enums"]["agent_adjustment_kind"]
          notes: string | null
          occurred_at: string
          order_id: string | null
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          adjustment_no?: number
          agent_id: string
          amount: number
          closing_id?: string | null
          created_at?: string
          id?: string
          idempotency_key: string
          kind: Database["public"]["Enums"]["agent_adjustment_kind"]
          notes?: string | null
          occurred_at?: string
          order_id?: string | null
          reason: string
          user_id: string
        }
        Update: {
          adjustment_no?: number
          agent_id?: string
          amount?: number
          closing_id?: string | null
          created_at?: string
          id?: string
          idempotency_key?: string
          kind?: Database["public"]["Enums"]["agent_adjustment_kind"]
          notes?: string | null
          occurred_at?: string
          order_id?: string | null
          reason?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_adjustments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_adjustments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_adjustments_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "agent_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_adjustments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_adjustments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_adjustments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_closing_entries: {
        Row: {
          closing_id: string
          created_at: string
          id: string
          ledger_entry_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          closing_id: string
          created_at?: string
          id?: string
          ledger_entry_id: string
          user_id: string
        }
        Update: {
          closing_id?: string
          created_at?: string
          id?: string
          ledger_entry_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_closing_entries_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "agent_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closing_entries_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "agent_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closing_entries_ledger_entry_id_fkey"
            columns: ["ledger_entry_id"]
            isOneToOne: true
            referencedRelation: "shipping_costs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closing_entries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_closing_items: {
        Row: {
          closing_id: string
          created_at: string
          id: string
          order_id: string
          order_net: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          closing_id: string
          created_at?: string
          id?: string
          order_id: string
          order_net: number
          user_id: string
        }
        Update: {
          closing_id?: string
          created_at?: string
          id?: string
          order_id?: string
          order_net?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_closing_items_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "agent_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closing_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_closing_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closing_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_closings: {
        Row: {
          adjustments_total: number
          agent_id: string
          carried_balance: number
          closing_no: number
          created_at: string
          discounts_total: number
          gross_value: number
          id: string
          idempotency_key: string
          manual_adjustments_total: number
          net_operations_value: number
          notes: string | null
          occurred_at: string
          orders_shipping: number
          orders_value: number
          payments_in_total: number
          payments_out_total: number
          payments_total: number
          penalties_total: number
          remaining_balance: number
          returns_full_value: number
          returns_partial_value: number
          returns_shipping: number
          returns_value: number
          reversal_reason: string | null
          reversed_at: string | null
          reversed_by: string | null
          sender_shipping_total: number
          settled_amount: number
          shipping_total: number
          total_due: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          adjustments_total?: number
          agent_id: string
          carried_balance?: number
          closing_no?: never
          created_at?: string
          discounts_total?: number
          gross_value?: number
          id?: string
          idempotency_key: string
          manual_adjustments_total?: number
          net_operations_value?: number
          notes?: string | null
          occurred_at?: string
          orders_shipping?: number
          orders_value?: number
          payments_in_total?: number
          payments_out_total?: number
          payments_total?: number
          penalties_total?: number
          remaining_balance: number
          returns_full_value?: number
          returns_partial_value?: number
          returns_shipping?: number
          returns_value?: number
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          sender_shipping_total?: number
          settled_amount?: number
          shipping_total?: number
          total_due: number
          user_id: string
        }
        Update: {
          adjustments_total?: number
          agent_id?: string
          carried_balance?: number
          closing_no?: never
          created_at?: string
          discounts_total?: number
          gross_value?: number
          id?: string
          idempotency_key?: string
          manual_adjustments_total?: number
          net_operations_value?: number
          notes?: string | null
          occurred_at?: string
          orders_shipping?: number
          orders_value?: number
          payments_in_total?: number
          payments_out_total?: number
          payments_total?: number
          penalties_total?: number
          remaining_balance?: number
          returns_full_value?: number
          returns_partial_value?: number
          returns_shipping?: number
          returns_value?: number
          reversal_reason?: string | null
          reversed_at?: string | null
          reversed_by?: string | null
          sender_shipping_total?: number
          settled_amount?: number
          shipping_total?: number
          total_due?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_closings_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_closings_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_closings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_ledger: {
        Row: {
          adjustment_id: string | null
          agent_id: string
          amount: number
          closing_id: string | null
          created_at: string
          delivery_id: string | null
          description: string | null
          entry_type: Database["public"]["Enums"]["agent_ledger_type"]
          gross_amount: number | null
          id: string
          idempotency_key: string | null
          occurred_at: string
          order_id: string | null
          payment_id: string | null
          receipt_id: string | null
          return_id: string | null
          reversal_of: string | null
          shipping_amount: number | null
          shipping_rate_id: string | null
          superseded_at: string | null
          superseded_reason: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          adjustment_id?: string | null
          agent_id: string
          amount: number
          closing_id?: string | null
          created_at?: string
          delivery_id?: string | null
          description?: string | null
          entry_type: Database["public"]["Enums"]["agent_ledger_type"]
          gross_amount?: number | null
          id?: string
          idempotency_key?: string | null
          occurred_at?: string
          order_id?: string | null
          payment_id?: string | null
          receipt_id?: string | null
          return_id?: string | null
          reversal_of?: string | null
          shipping_amount?: number | null
          shipping_rate_id?: string | null
          superseded_at?: string | null
          superseded_reason?: string | null
          user_id: string
        }
        Update: {
          adjustment_id?: string | null
          agent_id?: string
          amount?: number
          closing_id?: string | null
          created_at?: string
          delivery_id?: string | null
          description?: string | null
          entry_type?: Database["public"]["Enums"]["agent_ledger_type"]
          gross_amount?: number | null
          id?: string
          idempotency_key?: string | null
          occurred_at?: string
          order_id?: string | null
          payment_id?: string | null
          receipt_id?: string | null
          return_id?: string | null
          reversal_of?: string | null
          shipping_amount?: number | null
          shipping_rate_id?: string | null
          superseded_at?: string | null
          superseded_reason?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_ledger_adjustment_id_fkey"
            columns: ["adjustment_id"]
            isOneToOne: false
            referencedRelation: "agent_adjustments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_ledger_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "agent_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "order_deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_ledger_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "agent_payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "agent_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "order_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_reversal_of_fkey"
            columns: ["reversal_of"]
            isOneToOne: false
            referencedRelation: "agent_ledger"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_reversal_of_fkey"
            columns: ["reversal_of"]
            isOneToOne: false
            referencedRelation: "shipping_costs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_shipping_rate_id_fkey"
            columns: ["shipping_rate_id"]
            isOneToOne: false
            referencedRelation: "shipping_rates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_payments: {
        Row: {
          agent_id: string
          amount: number
          closing_id: string | null
          created_at: string
          direction: Database["public"]["Enums"]["agent_payment_direction"]
          id: string
          idempotency_key: string
          notes: string | null
          occurred_at: string
          order_id: string | null
          payment_no: number
          receipt_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          amount: number
          closing_id?: string | null
          created_at?: string
          direction: Database["public"]["Enums"]["agent_payment_direction"]
          id?: string
          idempotency_key: string
          notes?: string | null
          occurred_at?: string
          order_id?: string | null
          payment_no?: number
          receipt_id?: string | null
          user_id: string
        }
        Update: {
          agent_id?: string
          amount?: number
          closing_id?: string | null
          created_at?: string
          direction?: Database["public"]["Enums"]["agent_payment_direction"]
          id?: string
          idempotency_key?: string
          notes?: string | null
          occurred_at?: string
          order_id?: string | null
          payment_no?: number
          receipt_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_payments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_payments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_payments_closing_id_fkey"
            columns: ["closing_id"]
            isOneToOne: false
            referencedRelation: "agent_closings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_payments_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "agent_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_payments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_receipt_items: {
        Row: {
          created_at: string
          id: string
          order_id: string
          order_item_id: string
          product_id: string
          quantity: number
          receipt_id: string
          user_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          order_item_id: string
          product_id: string
          quantity: number
          receipt_id: string
          user_id: string
          value: number
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          order_item_id?: string
          product_id?: string
          quantity?: number
          receipt_id?: string
          user_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "agent_receipt_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_receipt_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_item_progress"
            referencedColumns: ["order_item_id"]
          },
          {
            foreignKeyName: "agent_receipt_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "agent_receipt_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "agent_receipt_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_items_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "agent_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_receipt_orders: {
        Row: {
          created_at: string
          id: string
          order_id: string
          order_value: number
          pieces: number
          receipt_id: string
          shipping_amount: number
          shipping_rate_id: string
          user_id: string
          zone_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          order_value: number
          pieces: number
          receipt_id: string
          shipping_amount: number
          shipping_rate_id: string
          user_id: string
          zone_id: string
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          order_value?: number
          pieces?: number
          receipt_id?: string
          shipping_amount?: number
          shipping_rate_id?: string
          user_id?: string
          zone_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_receipt_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_receipt_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_orders_receipt_id_fkey"
            columns: ["receipt_id"]
            isOneToOne: false
            referencedRelation: "agent_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_orders_shipping_rate_id_fkey"
            columns: ["shipping_rate_id"]
            isOneToOne: false
            referencedRelation: "shipping_rates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipt_orders_zone_id_fkey"
            columns: ["zone_id"]
            isOneToOne: false
            referencedRelation: "delivery_zones"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_receipts: {
        Row: {
          agent_id: string
          created_at: string
          id: string
          idempotency_key: string
          net_due: number
          notes: string | null
          occurred_at: string
          paid_amount: number
          receipt_no: number
          remaining_amount: number
          total_pieces: number
          total_shipping: number
          total_value: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          net_due: number
          notes?: string | null
          occurred_at?: string
          paid_amount: number
          receipt_no?: never
          remaining_amount: number
          total_pieces: number
          total_shipping: number
          total_value: number
          user_id: string
        }
        Update: {
          agent_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          net_due?: number
          notes?: string | null
          occurred_at?: string
          paid_amount?: number
          receipt_no?: never
          remaining_amount?: number
          total_pieces?: number
          total_shipping?: number
          total_value?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_receipts_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_receipts_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_receipts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          kind: Database["public"]["Enums"]["agent_kind"]
          name: string
          notes: string | null
          phone: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["agent_kind"]
          name: string
          notes?: string | null
          phone?: string | null
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["agent_kind"]
          name?: string
          notes?: string | null
          phone?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      artifacts: {
        Row: {
          created_at: string
          description: string | null
          id: string
          identifier: string
          kind: Database["public"]["Enums"]["artifact_kind"]
          project_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          identifier: string
          kind: Database["public"]["Enums"]["artifact_kind"]
          project_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          identifier?: string
          kind?: Database["public"]["Enums"]["artifact_kind"]
          project_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "artifacts_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      beneficiaries: {
        Row: {
          alternate_phone: string | null
          city: string | null
          created_at: string
          governorate: string | null
          id: string
          is_active: boolean
          kind: Database["public"]["Enums"]["beneficiary_kind"]
          landmark: string | null
          modrator_customer_id: string | null
          modrator_merchant_id: string | null
          name: string
          notes: string | null
          phone: string | null
          region: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          alternate_phone?: string | null
          city?: string | null
          created_at?: string
          governorate?: string | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["beneficiary_kind"]
          landmark?: string | null
          modrator_customer_id?: string | null
          modrator_merchant_id?: string | null
          name: string
          notes?: string | null
          phone?: string | null
          region?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          alternate_phone?: string | null
          city?: string | null
          created_at?: string
          governorate?: string | null
          id?: string
          is_active?: boolean
          kind?: Database["public"]["Enums"]["beneficiary_kind"]
          landmark?: string | null
          modrator_customer_id?: string | null
          modrator_merchant_id?: string | null
          name?: string
          notes?: string | null
          phone?: string | null
          region?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "beneficiaries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_effects: {
        Row: {
          agent_id: string | null
          amount_delta: number
          context: Database["public"]["Enums"]["tx_context"]
          created_at: string
          id: string
          occurred_at: string
          operation_id: string | null
          source_id: string | null
          source_type: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          amount_delta: number
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          id?: string
          occurred_at?: string
          operation_id?: string | null
          source_id?: string | null
          source_type?: string | null
          user_id: string
        }
        Update: {
          agent_id?: string | null
          amount_delta?: number
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          id?: string
          occurred_at?: string
          operation_id?: string | null
          source_id?: string | null
          source_type?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "cash_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_effects_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_effects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          created_at: string
          id: string
          parts: NonNullable<Json>
          role: string
          thread_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          parts?: NonNullable<Json>
          role: string
          thread_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          parts?: NonNullable<Json>
          role?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "chat_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_threads: {
        Row: {
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      checkpoints: {
        Row: {
          actor: string | null
          changed_apis: string[]
          changed_files: string[]
          changed_tables: string[]
          created_at: string
          cycle_id: string | null
          decisions: string | null
          done_summary: string
          execution_id: string | null
          id: string
          is_final: boolean
          issues: string | null
          last_successful_step: string
          next_action: string
          project_id: string
          remaining: string | null
          status: Database["public"]["Enums"]["task_status"]
          task_id: string
          tests: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          changed_apis?: string[]
          changed_files?: string[]
          changed_tables?: string[]
          created_at?: string
          cycle_id?: string | null
          decisions?: string | null
          done_summary: string
          execution_id?: string | null
          id?: string
          is_final?: boolean
          issues?: string | null
          last_successful_step: string
          next_action: string
          project_id: string
          remaining?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          task_id: string
          tests?: string | null
        }
        Update: {
          actor?: string | null
          changed_apis?: string[]
          changed_files?: string[]
          changed_tables?: string[]
          created_at?: string
          cycle_id?: string | null
          decisions?: string | null
          done_summary?: string
          execution_id?: string | null
          id?: string
          is_final?: boolean
          issues?: string | null
          last_successful_step?: string
          next_action?: string
          project_id?: string
          remaining?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          task_id?: string
          tests?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "checkpoints_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "task_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkpoints_execution_id_fkey"
            columns: ["execution_id"]
            isOneToOne: false
            referencedRelation: "task_executions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkpoints_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "checkpoints_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      constitution_rule_history: {
        Row: {
          approved_by: string | null
          change_reason: string
          created_at: string
          id: string
          new_rule_text: string | null
          new_status: Database["public"]["Enums"]["rule_status"] | null
          old_rule_text: string | null
          old_status: Database["public"]["Enums"]["rule_status"] | null
          project_id: string
          related_task_id: string | null
          rule_id: string
        }
        ComputedFields: never
        Insert: {
          approved_by?: string | null
          change_reason: string
          created_at?: string
          id?: string
          new_rule_text?: string | null
          new_status?: Database["public"]["Enums"]["rule_status"] | null
          old_rule_text?: string | null
          old_status?: Database["public"]["Enums"]["rule_status"] | null
          project_id: string
          related_task_id?: string | null
          rule_id: string
        }
        Update: {
          approved_by?: string | null
          change_reason?: string
          created_at?: string
          id?: string
          new_rule_text?: string | null
          new_status?: Database["public"]["Enums"]["rule_status"] | null
          old_rule_text?: string | null
          old_status?: Database["public"]["Enums"]["rule_status"] | null
          project_id?: string
          related_task_id?: string | null
          rule_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "constitution_rule_history_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constitution_rule_history_related_task_id_fkey"
            columns: ["related_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constitution_rule_history_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "constitution_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      constitution_rules: {
        Row: {
          category: Database["public"]["Enums"]["rule_category"]
          code: string | null
          constitution_id: string | null
          created_at: string
          id: string
          keywords: string[]
          project_id: string
          rationale: string | null
          rule_text: string
          section_id: string | null
          severity_level: Database["public"]["Enums"]["rule_severity_level"]
          status: Database["public"]["Enums"]["rule_status"]
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          category?: Database["public"]["Enums"]["rule_category"]
          code?: string | null
          constitution_id?: string | null
          created_at?: string
          id?: string
          keywords?: string[]
          project_id: string
          rationale?: string | null
          rule_text: string
          section_id?: string | null
          severity_level?: Database["public"]["Enums"]["rule_severity_level"]
          status?: Database["public"]["Enums"]["rule_status"]
          updated_at?: string
          version?: number
        }
        Update: {
          category?: Database["public"]["Enums"]["rule_category"]
          code?: string | null
          constitution_id?: string | null
          created_at?: string
          id?: string
          keywords?: string[]
          project_id?: string
          rationale?: string | null
          rule_text?: string
          section_id?: string | null
          severity_level?: Database["public"]["Enums"]["rule_severity_level"]
          status?: Database["public"]["Enums"]["rule_status"]
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "constitution_rules_constitution_id_fkey"
            columns: ["constitution_id"]
            isOneToOne: false
            referencedRelation: "constitutions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constitution_rules_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constitution_rules_section_id_fkey"
            columns: ["section_id"]
            isOneToOne: false
            referencedRelation: "constitution_sections"
            referencedColumns: ["id"]
          },
        ]
      }
      constitution_sections: {
        Row: {
          constitution_id: string | null
          created_at: string
          description: string | null
          id: string
          key: string
          project_id: string
          sort_order: number
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          constitution_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          key: string
          project_id: string
          sort_order?: number
          title: string
          updated_at?: string
        }
        Update: {
          constitution_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          project_id?: string
          sort_order?: number
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "constitution_sections_constitution_id_fkey"
            columns: ["constitution_id"]
            isOneToOne: false
            referencedRelation: "constitutions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "constitution_sections_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      constitutions: {
        Row: {
          created_at: string
          id: string
          name: string
          project_id: string
          status: string
          summary: string | null
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          project_id: string
          status?: string
          summary?: string | null
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          project_id?: string
          status?: string
          summary?: string | null
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "constitutions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      dafter_modrator_installations: {
        Row: {
          client_id: string
          created_at: string
          installation_id: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          installation_id: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          client_id?: string
          created_at?: string
          installation_id?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dafter_modrator_installations_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_server_clients"
            referencedColumns: ["id"]
          },
        ]
      }
      data_transfer_reference_entries: {
        Row: {
          content: string
          item_index: number
          item_title: string
          section_id: string
          side: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: string
          item_index: number
          item_title: string
          section_id: string
          side: string
          updated_at?: string
        }
        Update: {
          content?: string
          item_index?: number
          item_title?: string
          section_id?: string
          side?: string
          updated_at?: string
        }
        Relationships: []
      }
      data_transfer_reference_entries_legacy_20261208050000: {
        Row: {
          content: string | null
          item_index: number | null
          item_title: string | null
          section_id: string | null
          side: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string | null
          item_index?: number | null
          item_title?: string | null
          section_id?: string | null
          side?: string | null
          updated_at?: string | null
        }
        Update: {
          content?: string | null
          item_index?: number | null
          item_title?: string | null
          section_id?: string | null
          side?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      delivery_zones: {
        Row: {
          created_at: string
          governorate_id: string | null
          id: string
          is_active: boolean
          name: string
          notes: string | null
          sync_version: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          governorate_id?: string | null
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          sync_version?: number
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          governorate_id?: string | null
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          sync_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_zones_governorate_id_fkey"
            columns: ["governorate_id"]
            isOneToOne: false
            referencedRelation: "governorates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_zones_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_change_log: {
        Row: {
          actual_change: string
          ai_changes: string | null
          api_changes: string | null
          change_kind: string | null
          change_number: number
          code_area: string | null
          corrects_change_id: string | null
          created_at: string
          db_objects_changed: string | null
          executor: string
          files_changed: string[]
          id: string
          recorded_by: string | null
          report_id: string | null
          request_reason: string
          result: string | null
          source_type: Database["public"]["Enums"]["dev_change_source"]
          status: string
          target_page: string | null
          target_section: string | null
          task_id: string | null
          task_number: number | null
        }
        ComputedFields: never
        Insert: {
          actual_change: string
          ai_changes?: string | null
          api_changes?: string | null
          change_kind?: string | null
          change_number?: never
          code_area?: string | null
          corrects_change_id?: string | null
          created_at?: string
          db_objects_changed?: string | null
          executor: string
          files_changed?: string[]
          id?: string
          recorded_by?: string | null
          report_id?: string | null
          request_reason: string
          result?: string | null
          source_type: Database["public"]["Enums"]["dev_change_source"]
          status?: string
          target_page?: string | null
          target_section?: string | null
          task_id?: string | null
          task_number?: number | null
        }
        Update: {
          actual_change?: string
          ai_changes?: string | null
          api_changes?: string | null
          change_kind?: string | null
          change_number?: never
          code_area?: string | null
          corrects_change_id?: string | null
          created_at?: string
          db_objects_changed?: string | null
          executor?: string
          files_changed?: string[]
          id?: string
          recorded_by?: string | null
          report_id?: string | null
          request_reason?: string
          result?: string | null
          source_type?: Database["public"]["Enums"]["dev_change_source"]
          status?: string
          target_page?: string | null
          target_section?: string | null
          task_id?: string | null
          task_number?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "dev_change_log_corrects_change_id_fkey"
            columns: ["corrects_change_id"]
            isOneToOne: false
            referencedRelation: "dev_change_log"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_change_log_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "dev_task_reports"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dev_change_log_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "dev_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_master_prompt: {
        Row: {
          content: string
          id: number
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          content?: string
          id?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          content?: string
          id?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      dev_prompt_editors: {
        Row: {
          created_at: string
          granted_by: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_by?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          granted_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dev_prompt_editors_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_task_history: {
        Row: {
          actor: string | null
          created_at: string
          details: NonNullable<Json>
          event: string
          id: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          details?: NonNullable<Json>
          event: string
          id?: string
          task_id: string
        }
        Update: {
          actor?: string | null
          created_at?: string
          details?: NonNullable<Json>
          event?: string
          id?: string
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dev_task_history_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "dev_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_task_reports: {
        Row: {
          completion_summary: string
          content: string
          created_at: string
          created_by: string | null
          cycle: number
          id: string
          task_id: string
          test_result: string
        }
        ComputedFields: never
        Insert: {
          completion_summary: string
          content: string
          created_at?: string
          created_by?: string | null
          cycle: number
          id?: string
          task_id: string
          test_result: string
        }
        Update: {
          completion_summary?: string
          content?: string
          created_at?: string
          created_by?: string | null
          cycle?: number
          id?: string
          task_id?: string
          test_result?: string
        }
        Relationships: [
          {
            foreignKeyName: "dev_task_reports_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "dev_tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      dev_tasks: {
        Row: {
          completed_at: string | null
          completion_summary: string | null
          created_at: string
          created_by: string | null
          cycle: number
          deleted_at: string | null
          description: string
          id: string
          image_path: string | null
          status: Database["public"]["Enums"]["dev_task_status"]
          target_page: string
          target_section: string | null
          task_number: number
          task_type: Database["public"]["Enums"]["dev_task_type"]
          test_result: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          completion_summary?: string | null
          created_at?: string
          created_by?: string | null
          cycle?: number
          deleted_at?: string | null
          description: string
          id?: string
          image_path?: string | null
          status?: Database["public"]["Enums"]["dev_task_status"]
          target_page: string
          target_section?: string | null
          task_number?: never
          task_type: Database["public"]["Enums"]["dev_task_type"]
          test_result?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          completion_summary?: string | null
          created_at?: string
          created_by?: string | null
          cycle?: number
          deleted_at?: string | null
          description?: string
          id?: string
          image_path?: string | null
          status?: Database["public"]["Enums"]["dev_task_status"]
          target_page?: string
          target_section?: string | null
          task_number?: never
          task_type?: Database["public"]["Enums"]["dev_task_type"]
          test_result?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      execution_logs: {
        Row: {
          actor: string | null
          created_at: string
          cycle_id: string | null
          description: string
          details: NonNullable<Json>
          event_type: string
          execution_id: string | null
          id: string
          outcome: string | null
          project_id: string
          task_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor?: string | null
          created_at?: string
          cycle_id?: string | null
          description: string
          details?: NonNullable<Json>
          event_type: string
          execution_id?: string | null
          id?: string
          outcome?: string | null
          project_id: string
          task_id?: string | null
        }
        Update: {
          actor?: string | null
          created_at?: string
          cycle_id?: string | null
          description?: string
          details?: NonNullable<Json>
          event_type?: string
          execution_id?: string | null
          id?: string
          outcome?: string | null
          project_id?: string
          task_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "execution_logs_cycle_id_fkey"
            columns: ["cycle_id"]
            isOneToOne: false
            referencedRelation: "task_cycles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_logs_execution_id_fkey"
            columns: ["execution_id"]
            isOneToOne: false
            referencedRelation: "task_executions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_logs_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_logs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      execution_position: {
        Row: {
          affected_later_tasks: string[]
          blocked_by: string | null
          completed_work: string | null
          created_at: string
          current_phase_id: string | null
          current_task_id: string | null
          id: string
          is_active: boolean
          last_checkpoint_id: string | null
          last_completed_task_id: string | null
          last_execution_id: string | null
          last_known_good_state: string | null
          next_action: string | null
          next_natural_task_id: string | null
          next_natural_task_note: string | null
          project_id: string
          remaining_work: string | null
          reopened_from_task_id: string | null
          resume_reason: Database["public"]["Enums"]["resume_reason"] | null
          resume_rule: string | null
          task_status: Database["public"]["Enums"]["task_status"] | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affected_later_tasks?: string[]
          blocked_by?: string | null
          completed_work?: string | null
          created_at?: string
          current_phase_id?: string | null
          current_task_id?: string | null
          id?: string
          is_active?: boolean
          last_checkpoint_id?: string | null
          last_completed_task_id?: string | null
          last_execution_id?: string | null
          last_known_good_state?: string | null
          next_action?: string | null
          next_natural_task_id?: string | null
          next_natural_task_note?: string | null
          project_id: string
          remaining_work?: string | null
          reopened_from_task_id?: string | null
          resume_reason?: Database["public"]["Enums"]["resume_reason"] | null
          resume_rule?: string | null
          task_status?: Database["public"]["Enums"]["task_status"] | null
          updated_at?: string
        }
        Update: {
          affected_later_tasks?: string[]
          blocked_by?: string | null
          completed_work?: string | null
          created_at?: string
          current_phase_id?: string | null
          current_task_id?: string | null
          id?: string
          is_active?: boolean
          last_checkpoint_id?: string | null
          last_completed_task_id?: string | null
          last_execution_id?: string | null
          last_known_good_state?: string | null
          next_action?: string | null
          next_natural_task_id?: string | null
          next_natural_task_note?: string | null
          project_id?: string
          remaining_work?: string | null
          reopened_from_task_id?: string | null
          resume_reason?: Database["public"]["Enums"]["resume_reason"] | null
          resume_rule?: string | null
          task_status?: Database["public"]["Enums"]["task_status"] | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "execution_position_current_phase_id_fkey"
            columns: ["current_phase_id"]
            isOneToOne: false
            referencedRelation: "phases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_current_task_id_fkey"
            columns: ["current_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_last_checkpoint_id_fkey"
            columns: ["last_checkpoint_id"]
            isOneToOne: false
            referencedRelation: "checkpoints"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_last_completed_task_id_fkey"
            columns: ["last_completed_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_last_execution_id_fkey"
            columns: ["last_execution_id"]
            isOneToOne: false
            referencedRelation: "task_executions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_next_natural_task_id_fkey"
            columns: ["next_natural_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "execution_position_reopened_from_task_id_fkey"
            columns: ["reopened_from_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      external_entity_mappings: {
        Row: {
          app_slug: string
          created_at: string
          entity_type: string
          external_id: string
          id: string
          installation_id: string
          local_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_slug: string
          created_at?: string
          entity_type: string
          external_id: string
          id?: string
          installation_id: string
          local_id: string
          user_id: string
        }
        Update: {
          app_slug?: string
          created_at?: string
          entity_type?: string
          external_id?: string
          id?: string
          installation_id?: string
          local_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_entity_mappings_app_slug_fkey"
            columns: ["app_slug"]
            isOneToOne: false
            referencedRelation: "integration_apps"
            referencedColumns: ["slug"]
          },
        ]
      }
      goods_transactions: {
        Row: {
          amount: number
          beneficiary_id: string | null
          context: Database["public"]["Enums"]["tx_context"]
          created_at: string
          deleted_at: string | null
          direction: Database["public"]["Enums"]["tx_direction"]
          id: string
          notes: string | null
          occurred_at: string
          paid_amount: number
          payment_type: Database["public"]["Enums"]["payment_type"]
          product_id: string | null
          quantity: number | null
          type_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          beneficiary_id?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          deleted_at?: string | null
          direction: Database["public"]["Enums"]["tx_direction"]
          id?: string
          notes?: string | null
          occurred_at?: string
          paid_amount?: number
          payment_type?: Database["public"]["Enums"]["payment_type"]
          product_id?: string | null
          quantity?: number | null
          type_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          beneficiary_id?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          deleted_at?: string | null
          direction?: Database["public"]["Enums"]["tx_direction"]
          id?: string
          notes?: string | null
          occurred_at?: string
          paid_amount?: number
          payment_type?: Database["public"]["Enums"]["payment_type"]
          product_id?: string | null
          quantity?: number | null
          type_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "goods_transactions_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "goods_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "goods_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_transactions_type_id_fkey"
            columns: ["type_id"]
            isOneToOne: false
            referencedRelation: "movement_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      governorates: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          sync_version: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          sync_version?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          sync_version?: number
          updated_at?: string
        }
        Relationships: []
      }
      import_batches: {
        Row: {
          batch_no: number
          created_at: string
          failed_count: number
          failures: NonNullable<Json>
          id: string
          orders_count: number
          source_name: string | null
          success_count: number
          total_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          batch_no?: number
          created_at?: string
          failed_count?: number
          failures?: NonNullable<Json>
          id?: string
          orders_count?: number
          source_name?: string | null
          success_count?: number
          total_count?: number
          user_id?: string
        }
        Update: {
          batch_no?: number
          created_at?: string
          failed_count?: number
          failures?: NonNullable<Json>
          id?: string
          orders_count?: number
          source_name?: string | null
          success_count?: number
          total_count?: number
          user_id?: string
        }
        Relationships: []
      }
      integration_apps: {
        Row: {
          allowed_scopes: string[]
          created_at: string
          default_environment: string
          id: string
          is_active: boolean
          name: string
          origin_secret_name: string | null
          signature_header: string
          slug: string
          updated_at: string
          webhook_secret_name: string | null
        }
        ComputedFields: never
        Insert: {
          allowed_scopes?: string[]
          created_at?: string
          default_environment?: string
          id?: string
          is_active?: boolean
          name: string
          origin_secret_name?: string | null
          signature_header?: string
          slug: string
          updated_at?: string
          webhook_secret_name?: string | null
        }
        Update: {
          allowed_scopes?: string[]
          created_at?: string
          default_environment?: string
          id?: string
          is_active?: boolean
          name?: string
          origin_secret_name?: string | null
          signature_header?: string
          slug?: string
          updated_at?: string
          webhook_secret_name?: string | null
        }
        Relationships: []
      }
      integration_commissions: {
        Row: {
          amount: number
          app_slug: string
          currency: string
          environment: string
          external_fee_id: string
          id: string
          installation_id: string
          merchant_id: string | null
          occurred_at: string
          order_id: string | null
          reversed_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          app_slug: string
          currency?: string
          environment: string
          external_fee_id: string
          id?: string
          installation_id: string
          merchant_id?: string | null
          occurred_at: string
          order_id?: string | null
          reversed_at?: string | null
          status: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          app_slug?: string
          currency?: string
          environment?: string
          external_fee_id?: string
          id?: string
          installation_id?: string
          merchant_id?: string | null
          occurred_at?: string
          order_id?: string | null
          reversed_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_commissions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_commissions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "integration_commissions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_inbox_events: {
        Row: {
          app_slug: string
          created_at: string
          environment: string
          event_key: string
          event_type: string
          id: string
          installation_id: string
          order_id: string | null
          payload_hash: string
          result: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_slug?: string
          created_at?: string
          environment?: string
          event_key: string
          event_type: string
          id?: string
          installation_id: string
          order_id?: string | null
          payload_hash: string
          result?: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          app_slug?: string
          created_at?: string
          environment?: string
          event_key?: string
          event_type?: string
          id?: string
          installation_id?: string
          order_id?: string | null
          payload_hash?: string
          result?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_inbox_events_installation_id_fkey"
            columns: ["installation_id"]
            isOneToOne: false
            referencedRelation: "dafter_modrator_installations"
            referencedColumns: ["installation_id"]
          },
          {
            foreignKeyName: "integration_inbox_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "integration_inbox_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_installations: {
        Row: {
          app_id: string
          client_id: string
          created_at: string
          environment: string
          id: string
          installation_id: string
          scopes: string[]
          status: string
          updated_at: string
          user_id: string
          webhook_url: string | null
        }
        ComputedFields: never
        Insert: {
          app_id: string
          client_id: string
          created_at?: string
          environment?: string
          id?: string
          installation_id: string
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id: string
          webhook_url?: string | null
        }
        Update: {
          app_id?: string
          client_id?: string
          created_at?: string
          environment?: string
          id?: string
          installation_id?: string
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id?: string
          webhook_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_installations_app_id_fkey"
            columns: ["app_id"]
            isOneToOne: false
            referencedRelation: "integration_apps"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_installations_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_server_clients"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_merchant_balances: {
        Row: {
          app_slug: string
          as_of: string
          available: number
          currency: string
          environment: string
          free_inventory_value: number
          id: string
          installation_id: string
          invested: number
          merchant_id: string
          realized_loss: number
          realized_profit: number
          reserved: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_slug: string
          as_of: string
          available?: number
          currency?: string
          environment: string
          free_inventory_value?: number
          id?: string
          installation_id: string
          invested?: number
          merchant_id: string
          realized_loss?: number
          realized_profit?: number
          reserved?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          app_slug?: string
          as_of?: string
          available?: number
          currency?: string
          environment?: string
          free_inventory_value?: number
          id?: string
          installation_id?: string
          invested?: number
          merchant_id?: string
          realized_loss?: number
          realized_profit?: number
          reserved?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_merchant_balances_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_merchants: {
        Row: {
          app_slug: string
          beneficiary_id: string | null
          code: string | null
          email: string | null
          environment: string
          id: string
          installation_id: string
          name: string
          phone: string | null
          status: string
          trader_external_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_slug: string
          beneficiary_id?: string | null
          code?: string | null
          email?: string | null
          environment: string
          id?: string
          installation_id: string
          name: string
          phone?: string | null
          status?: string
          trader_external_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          app_slug?: string
          beneficiary_id?: string | null
          code?: string | null
          email?: string | null
          environment?: string
          id?: string
          installation_id?: string
          name?: string
          phone?: string | null
          status?: string
          trader_external_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "integration_merchants_app_slug_fkey"
            columns: ["app_slug"]
            isOneToOne: false
            referencedRelation: "integration_apps"
            referencedColumns: ["slug"]
          },
          {
            foreignKeyName: "integration_merchants_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_outbox_events: {
        Row: {
          aggregate_id: string | null
          aggregate_type: string
          app_slug: string
          attempts: number
          claim_token: string | null
          created_at: string
          delivered_at: string | null
          delivery_zone_id: string | null
          environment: string
          event_type: string
          governorate_id: string | null
          id: string
          idempotency_key: string
          installation_id: string | null
          last_error: string | null
          next_attempt_at: string
          payload: NonNullable<Json>
          provider: string
          status: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          aggregate_id?: string | null
          aggregate_type?: string
          app_slug?: string
          attempts?: number
          claim_token?: string | null
          created_at?: string
          delivered_at?: string | null
          delivery_zone_id?: string | null
          environment?: string
          event_type: string
          governorate_id?: string | null
          id?: string
          idempotency_key: string
          installation_id?: string | null
          last_error?: string | null
          next_attempt_at?: string
          payload: NonNullable<Json>
          provider: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          aggregate_id?: string | null
          aggregate_type?: string
          app_slug?: string
          attempts?: number
          claim_token?: string | null
          created_at?: string
          delivered_at?: string | null
          delivery_zone_id?: string | null
          environment?: string
          event_type?: string
          governorate_id?: string | null
          id?: string
          idempotency_key?: string
          installation_id?: string | null
          last_error?: string | null
          next_attempt_at?: string
          payload?: NonNullable<Json>
          provider?: string
          status?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_outbox_events_aggregate_id_fkey"
            columns: ["aggregate_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "integration_outbox_events_aggregate_id_fkey"
            columns: ["aggregate_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_outbox_events_delivery_zone_id_fkey"
            columns: ["delivery_zone_id"]
            isOneToOne: false
            referencedRelation: "delivery_zones"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_outbox_events_governorate_id_fkey"
            columns: ["governorate_id"]
            isOneToOne: false
            referencedRelation: "governorates"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_effects: {
        Row: {
          agent_id: string | null
          created_at: string
          direction: Database["public"]["Enums"]["inventory_direction"]
          id: string
          location: Database["public"]["Enums"]["inv_location"]
          occurred_at: string
          operation_id: string | null
          operation_item_id: string | null
          order_id: string | null
          product_id: string
          quantity_delta: number
          source_id: string | null
          source_type: string | null
          total_cost: number
          unit_cost: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          created_at?: string
          direction: Database["public"]["Enums"]["inventory_direction"]
          id?: string
          location?: Database["public"]["Enums"]["inv_location"]
          occurred_at?: string
          operation_id?: string | null
          operation_item_id?: string | null
          order_id?: string | null
          product_id: string
          quantity_delta: number
          source_id?: string | null
          source_type?: string | null
          total_cost?: number
          unit_cost?: number
          user_id: string
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          direction?: Database["public"]["Enums"]["inventory_direction"]
          id?: string
          location?: Database["public"]["Enums"]["inv_location"]
          occurred_at?: string
          operation_id?: string | null
          operation_item_id?: string | null
          order_id?: string | null
          product_id?: string
          quantity_delta?: number
          source_id?: string | null
          source_type?: string | null
          total_cost?: number
          unit_cost?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_operation_item_id_fkey"
            columns: ["operation_item_id"]
            isOneToOne: false
            referencedRelation: "operation_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "inventory_effects_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_inventory_ledger: {
        Row: {
          app_slug: string
          created_at: string
          delta_qty: number
          environment: string
          event_type: string
          id: string
          idempotency_key: string
          installation_id: string
          location_code: string
          merchant_id: string
          occurred_at: string
          product_id: string
          reference_order_id: string | null
          unit_cost: number
          user_id: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          app_slug: string
          created_at?: string
          delta_qty: number
          environment: string
          event_type: string
          id?: string
          idempotency_key: string
          installation_id: string
          location_code: string
          merchant_id: string
          occurred_at?: string
          product_id: string
          reference_order_id?: string | null
          unit_cost?: number
          user_id: string
          variant_id?: string | null
        }
        Update: {
          app_slug?: string
          created_at?: string
          delta_qty?: number
          environment?: string
          event_type?: string
          id?: string
          idempotency_key?: string
          installation_id?: string
          location_code?: string
          merchant_id?: string
          occurred_at?: string
          product_id?: string
          reference_order_id?: string | null
          unit_cost?: number
          user_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "merchant_inventory_ledger_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_reference_order_id_fkey"
            columns: ["reference_order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_reference_order_id_fkey"
            columns: ["reference_order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      money_transactions: {
        Row: {
          amount: number
          beneficiary_id: string | null
          context: Database["public"]["Enums"]["tx_context"]
          created_at: string
          deleted_at: string | null
          direction: Database["public"]["Enums"]["tx_direction"]
          id: string
          notes: string | null
          occurred_at: string
          product_id: string | null
          type_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          beneficiary_id?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          deleted_at?: string | null
          direction: Database["public"]["Enums"]["tx_direction"]
          id?: string
          notes?: string | null
          occurred_at?: string
          product_id?: string | null
          type_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          amount?: number
          beneficiary_id?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          created_at?: string
          deleted_at?: string | null
          direction?: Database["public"]["Enums"]["tx_direction"]
          id?: string
          notes?: string | null
          occurred_at?: string
          product_id?: string | null
          type_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "money_transactions_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "money_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "money_transactions_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_type_id_fkey"
            columns: ["type_id"]
            isOneToOne: false
            referencedRelation: "movement_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "money_transactions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      movement_types: {
        Row: {
          created_at: string
          domain: Database["public"]["Enums"]["movement_domain"]
          id: string
          is_active: boolean
          name: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain: Database["public"]["Enums"]["movement_domain"]
          id?: string
          is_active?: boolean
          name: string
          user_id: string
        }
        Update: {
          created_at?: string
          domain?: Database["public"]["Enums"]["movement_domain"]
          id?: string
          is_active?: boolean
          name?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "movement_types_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_authorization_codes: {
        Row: {
          client_id: string
          code_challenge: string
          code_challenge_method: string
          code_hash: string
          created_at: string
          expires_at: string
          id: string
          installation_id: string | null
          redirect_uri: string
          scopes: string[]
          used_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          code_challenge: string
          code_challenge_method?: string
          code_hash: string
          created_at?: string
          expires_at: string
          id?: string
          installation_id?: string | null
          redirect_uri: string
          scopes?: string[]
          used_at?: string | null
          user_id: string
        }
        Update: {
          client_id?: string
          code_challenge?: string
          code_challenge_method?: string
          code_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          installation_id?: string | null
          redirect_uri?: string
          scopes?: string[]
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_authorization_codes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_server_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oauth_authorization_codes_installation_owner_fk"
            columns: ["installation_id", "user_id", "client_id"]
            isOneToOne: false
            referencedRelation: "dafter_modrator_installations"
            referencedColumns: ["installation_id", "user_id", "client_id"]
          },
        ]
      }
      oauth_client_states: {
        Row: {
          code_verifier: string
          created_at: string
          expires_at: string
          provider: string
          redirect_uri: string
          state: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          code_verifier: string
          created_at?: string
          expires_at: string
          provider: string
          redirect_uri: string
          state: string
          user_id: string
        }
        Update: {
          code_verifier?: string
          created_at?: string
          expires_at?: string
          provider?: string
          redirect_uri?: string
          state?: string
          user_id?: string
        }
        Relationships: []
      }
      oauth_server_clients: {
        Row: {
          allowed_scopes: string[]
          client_id: string
          client_secret_hash: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          redirect_uris: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allowed_scopes?: string[]
          client_id: string
          client_secret_hash: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          redirect_uris?: string[]
          updated_at?: string
        }
        Update: {
          allowed_scopes?: string[]
          client_id?: string
          client_secret_hash?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          redirect_uris?: string[]
          updated_at?: string
        }
        Relationships: []
      }
      oauth_server_tokens: {
        Row: {
          access_token_hash: string
          client_id: string
          created_at: string
          expires_at: string
          id: string
          installation_id: string | null
          refresh_expires_at: string
          refresh_token_hash: string
          replaced_by_token_id: string | null
          replay_detected_at: string | null
          revoked_at: string | null
          rotated_at: string | null
          scopes: string[]
          token_family_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          access_token_hash: string
          client_id: string
          created_at?: string
          expires_at: string
          id?: string
          installation_id?: string | null
          refresh_expires_at: string
          refresh_token_hash: string
          replaced_by_token_id?: string | null
          replay_detected_at?: string | null
          revoked_at?: string | null
          rotated_at?: string | null
          scopes?: string[]
          token_family_id?: string
          user_id: string
        }
        Update: {
          access_token_hash?: string
          client_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          installation_id?: string | null
          refresh_expires_at?: string
          refresh_token_hash?: string
          replaced_by_token_id?: string | null
          replay_detected_at?: string | null
          revoked_at?: string | null
          rotated_at?: string | null
          scopes?: string[]
          token_family_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_server_tokens_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_server_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oauth_server_tokens_installation_owner_fk"
            columns: ["installation_id", "user_id", "client_id"]
            isOneToOne: false
            referencedRelation: "dafter_modrator_installations"
            referencedColumns: ["installation_id", "user_id", "client_id"]
          },
          {
            foreignKeyName: "oauth_server_tokens_replaced_by_token_id_fkey"
            columns: ["replaced_by_token_id"]
            isOneToOne: false
            referencedRelation: "oauth_server_tokens"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_user_connection_secrets: {
        Row: {
          access_iv: string
          access_tag: string
          connection_id: string
          created_at: string
          encrypted_access_token: string
          encrypted_refresh_token: string
          encryption_key_version: number
          expires_at: string
          id: string
          refresh_expires_at: string | null
          refresh_iv: string
          refresh_tag: string
          token_type: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_iv: string
          access_tag: string
          connection_id: string
          created_at?: string
          encrypted_access_token: string
          encrypted_refresh_token: string
          encryption_key_version?: number
          expires_at: string
          id?: string
          refresh_expires_at?: string | null
          refresh_iv: string
          refresh_tag: string
          token_type?: string
          updated_at?: string
        }
        Update: {
          access_iv?: string
          access_tag?: string
          connection_id?: string
          created_at?: string
          encrypted_access_token?: string
          encrypted_refresh_token?: string
          encryption_key_version?: number
          expires_at?: string
          id?: string
          refresh_expires_at?: string | null
          refresh_iv?: string
          refresh_tag?: string
          token_type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_user_connection_secrets_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: true
            referencedRelation: "oauth_user_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_user_connections: {
        Row: {
          connected_at: string
          external_account_name: string | null
          external_user_id: string
          granted_scopes: string[]
          id: string
          provider: string
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          external_account_name?: string | null
          external_user_id: string
          granted_scopes?: string[]
          id?: string
          provider: string
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string
          external_account_name?: string | null
          external_user_id?: string
          granted_scopes?: string[]
          id?: string
          provider?: string
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      opening_balance_history: {
        Row: {
          changed_at: string
          id: string
          new_value: number
          old_value: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          id?: string
          new_value: number
          old_value: number
          user_id: string
        }
        Update: {
          changed_at?: string
          id?: string
          new_value?: number
          old_value?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "opening_balance_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      operation_audit_log: {
        Row: {
          action: Database["public"]["Enums"]["operation_audit_action"]
          after_data: Json | null
          before_data: Json | null
          created_at: string
          id: string
          operation_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: Database["public"]["Enums"]["operation_audit_action"]
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: string
          operation_id: string
          user_id: string
        }
        Update: {
          action?: Database["public"]["Enums"]["operation_audit_action"]
          after_data?: Json | null
          before_data?: Json | null
          created_at?: string
          id?: string
          operation_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "operation_audit_log_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operation_audit_log_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      operation_items: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          operation_id: string
          product_id: string
          quantity: number
          total_cost: number
          total_price: number
          unit_cost: number
          unit_price: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          operation_id: string
          product_id: string
          quantity: number
          total_cost?: number
          total_price?: number
          unit_cost?: number
          unit_price?: number
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          operation_id?: string
          product_id?: string
          quantity?: number
          total_cost?: number
          total_price?: number
          unit_cost?: number
          unit_price?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "operation_items_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operation_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "operation_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "operation_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operation_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      operations: {
        Row: {
          beneficiary_id: string | null
          cancelled_at: string | null
          category: string | null
          context: Database["public"]["Enums"]["tx_context"]
          cost_amount: number
          created_at: string
          id: string
          notes: string | null
          occurred_at: string
          operation_no: number
          paid_amount: number
          parent_operation_id: string | null
          reference: string | null
          remaining_amount: number | null
          reversal_of_operation_id: string | null
          source: string | null
          status: Database["public"]["Enums"]["operation_status"]
          total_amount: number
          type: Database["public"]["Enums"]["operation_type"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          beneficiary_id?: string | null
          cancelled_at?: string | null
          category?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          cost_amount?: number
          created_at?: string
          id?: string
          notes?: string | null
          occurred_at?: string
          operation_no?: number
          paid_amount?: number
          parent_operation_id?: string | null
          reference?: string | null
          remaining_amount?: never
          reversal_of_operation_id?: string | null
          source?: string | null
          status?: Database["public"]["Enums"]["operation_status"]
          total_amount?: number
          type: Database["public"]["Enums"]["operation_type"]
          updated_at?: string
          user_id: string
        }
        Update: {
          beneficiary_id?: string | null
          cancelled_at?: string | null
          category?: string | null
          context?: Database["public"]["Enums"]["tx_context"]
          cost_amount?: number
          created_at?: string
          id?: string
          notes?: string | null
          occurred_at?: string
          operation_no?: number
          paid_amount?: number
          parent_operation_id?: string | null
          reference?: string | null
          remaining_amount?: never
          reversal_of_operation_id?: string | null
          source?: string | null
          status?: Database["public"]["Enums"]["operation_status"]
          total_amount?: number
          type?: Database["public"]["Enums"]["operation_type"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "operations_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operations_parent_operation_id_fkey"
            columns: ["parent_operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operations_reversal_of_operation_id_fkey"
            columns: ["reversal_of_operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "operations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_deliveries: {
        Row: {
          agent_id: string
          created_at: string
          delivery_no: number
          id: string
          idempotency_key: string
          notes: string | null
          occurred_at: string
          operation_id: string
          order_id: string
          user_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          created_at?: string
          delivery_no?: number
          id?: string
          idempotency_key: string
          notes?: string | null
          occurred_at?: string
          operation_id: string
          order_id: string
          user_id: string
          value: number
        }
        Update: {
          agent_id?: string
          created_at?: string
          delivery_no?: number
          id?: string
          idempotency_key?: string
          notes?: string | null
          occurred_at?: string
          operation_id?: string
          order_id?: string
          user_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_deliveries_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "order_deliveries_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_deliveries_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_deliveries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_deliveries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_deliveries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_delivery_items: {
        Row: {
          created_at: string
          delivery_id: string
          id: string
          order_item_id: string
          quantity: number
          user_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          delivery_id: string
          id?: string
          order_item_id: string
          quantity: number
          user_id: string
          value: number
        }
        Update: {
          created_at?: string
          delivery_id?: string
          id?: string
          order_item_id?: string
          quantity?: number
          user_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_delivery_items_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "order_deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_delivery_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_item_progress"
            referencedColumns: ["order_item_id"]
          },
          {
            foreignKeyName: "order_delivery_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_delivery_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          id: string
          notes: string | null
          order_id: string
          product_id: string
          quantity: number
          total_price: number
          unit_cost: number
          unit_price: number
          user_id: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          notes?: string | null
          order_id: string
          product_id: string
          quantity: number
          total_price: number
          unit_cost?: number
          unit_price: number
          user_id: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          notes?: string | null
          order_id?: string
          product_id?: string
          quantity?: number
          total_price?: number
          unit_cost?: number
          unit_price?: number
          user_id?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_merchant_assignments: {
        Row: {
          app_slug: string
          assigned_at: string
          environment: string
          id: string
          installation_id: string
          merchant_id: string
          order_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          app_slug: string
          assigned_at?: string
          environment: string
          id?: string
          installation_id: string
          merchant_id: string
          order_id: string
          user_id: string
        }
        Update: {
          app_slug?: string
          assigned_at?: string
          environment?: string
          id?: string
          installation_id?: string
          merchant_id?: string
          order_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_merchant_assignments_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_merchant_assignments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_merchant_assignments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_operating_costs: {
        Row: {
          actual_total: number
          breakdown: NonNullable<Json>
          currency: string
          expected_total: number
          is_confirmed: boolean
          order_id: string
          source: string
          updated_at: string
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          actual_total?: number
          breakdown?: NonNullable<Json>
          currency?: string
          expected_total?: number
          is_confirmed?: boolean
          order_id: string
          source?: string
          updated_at?: string
          user_id: string
          version?: number
        }
        Update: {
          actual_total?: number
          breakdown?: NonNullable<Json>
          currency?: string
          expected_total?: number
          is_confirmed?: boolean
          order_id?: string
          source?: string
          updated_at?: string
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_operating_costs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_operating_costs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_return_items: {
        Row: {
          created_at: string
          id: string
          order_item_id: string
          product_id: string
          quantity: number
          return_id: string
          unit_price: number
          user_id: string
          value: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          order_item_id: string
          product_id: string
          quantity: number
          return_id: string
          unit_price: number
          user_id: string
          value: number
        }
        Update: {
          created_at?: string
          id?: string
          order_item_id?: string
          product_id?: string
          quantity?: number
          return_id?: string
          unit_price?: number
          user_id?: string
          value?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_return_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_item_progress"
            referencedColumns: ["order_item_id"]
          },
          {
            foreignKeyName: "order_return_items_order_item_id_fkey"
            columns: ["order_item_id"]
            isOneToOne: false
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_return_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_return_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_return_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_return_items_return_id_fkey"
            columns: ["return_id"]
            isOneToOne: false
            referencedRelation: "order_returns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_return_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_returns: {
        Row: {
          agent_id: string
          agent_shipping_share: number
          beneficiary_id: string
          created_at: string
          id: string
          idempotency_key: string
          notes: string | null
          occurred_at: string
          operation_id: string | null
          order_id: string
          receipt_status: string
          receive_idempotency_key: string | null
          received_at: string | null
          received_by: string | null
          return_no: number
          return_shipping: number
          return_value: number
          source: Database["public"]["Enums"]["return_source"]
          user_id: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          agent_shipping_share?: number
          beneficiary_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          notes?: string | null
          occurred_at?: string
          operation_id?: string | null
          order_id: string
          receipt_status?: string
          receive_idempotency_key?: string | null
          received_at?: string | null
          received_by?: string | null
          return_no?: never
          return_shipping?: number
          return_value: number
          source: Database["public"]["Enums"]["return_source"]
          user_id: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          agent_id?: string
          agent_shipping_share?: number
          beneficiary_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          notes?: string | null
          occurred_at?: string
          operation_id?: string | null
          order_id?: string
          receipt_status?: string
          receive_idempotency_key?: string | null
          received_at?: string | null
          received_by?: string | null
          return_no?: never
          return_shipping?: number
          return_value?: number
          source?: Database["public"]["Enums"]["return_source"]
          user_id?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_returns_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "order_returns_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_returns_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_returns_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_returns_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_returns_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_returns_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_status_history: {
        Row: {
          changed_by: string | null
          created_at: string
          id: string
          new_return_state: string | null
          new_settlement:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          new_status: Database["public"]["Enums"]["order_status"]
          old_return_state: string | null
          old_settlement:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          old_status: Database["public"]["Enums"]["order_status"] | null
          order_id: string
          reason: string | null
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_by?: string | null
          created_at?: string
          id?: string
          new_return_state?: string | null
          new_settlement?:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          new_status: Database["public"]["Enums"]["order_status"]
          old_return_state?: string | null
          old_settlement?:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          old_status?: Database["public"]["Enums"]["order_status"] | null
          order_id: string
          reason?: string | null
          source?: string
          user_id: string
        }
        Update: {
          changed_by?: string | null
          created_at?: string
          id?: string
          new_return_state?: string | null
          new_settlement?:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          new_status?: Database["public"]["Enums"]["order_status"]
          old_return_state?: string | null
          old_settlement?:
            | Database["public"]["Enums"]["order_settlement_status"]
            | null
          old_status?: Database["public"]["Enums"]["order_status"] | null
          order_id?: string
          reason?: string | null
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_status_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_status_history_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          address: string | null
          agent_id: string | null
          beneficiary_id: string
          closed_at: string | null
          created_at: string
          customer_governorate: string | null
          customer_region: string | null
          dispatch_app: string | null
          dispatch_at: string | null
          dispatch_status: string | null
          id: string
          idempotency_key: string
          import_batch_id: string | null
          is_postponed: boolean
          merchant_id: string | null
          metadata: NonNullable<Json>
          modrator_order_id: string | null
          notes: string | null
          occurred_at: string
          order_no: number
          order_reference: string | null
          postponed_until: string | null
          return_state: string
          settlement_status: Database["public"]["Enums"]["order_settlement_status"]
          shipping_cost: number
          shipping_cost_confirmed: boolean
          status: Database["public"]["Enums"]["order_status"]
          total_amount: number
          updated_at: string
          user_id: string
          zone_id: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          agent_id?: string | null
          beneficiary_id: string
          closed_at?: string | null
          created_at?: string
          customer_governorate?: string | null
          customer_region?: string | null
          dispatch_app?: string | null
          dispatch_at?: string | null
          dispatch_status?: string | null
          id?: string
          idempotency_key: string
          import_batch_id?: string | null
          is_postponed?: boolean
          merchant_id?: string | null
          metadata?: NonNullable<Json>
          modrator_order_id?: string | null
          notes?: string | null
          occurred_at?: string
          order_no?: never
          order_reference?: string | null
          postponed_until?: string | null
          return_state?: string
          settlement_status?: Database["public"]["Enums"]["order_settlement_status"]
          shipping_cost?: number
          shipping_cost_confirmed?: boolean
          status?: Database["public"]["Enums"]["order_status"]
          total_amount?: number
          updated_at?: string
          user_id: string
          zone_id?: string | null
        }
        Update: {
          address?: string | null
          agent_id?: string | null
          beneficiary_id?: string
          closed_at?: string | null
          created_at?: string
          customer_governorate?: string | null
          customer_region?: string | null
          dispatch_app?: string | null
          dispatch_at?: string | null
          dispatch_status?: string | null
          id?: string
          idempotency_key?: string
          import_batch_id?: string | null
          is_postponed?: boolean
          merchant_id?: string | null
          metadata?: NonNullable<Json>
          modrator_order_id?: string | null
          notes?: string | null
          occurred_at?: string
          order_no?: never
          order_reference?: string | null
          postponed_until?: string | null
          return_state?: string
          settlement_status?: Database["public"]["Enums"]["order_settlement_status"]
          shipping_cost?: number
          shipping_cost_confirmed?: boolean
          status?: Database["public"]["Enums"]["order_status"]
          total_amount?: number
          updated_at?: string
          user_id?: string
          zone_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "orders_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "orders_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_import_batch_id_fkey"
            columns: ["import_batch_id"]
            isOneToOne: false
            referencedRelation: "import_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_zone_id_fkey"
            columns: ["zone_id"]
            isOneToOne: false
            referencedRelation: "delivery_zones"
            referencedColumns: ["id"]
          },
        ]
      }
      party_effects: {
        Row: {
          amount_delta: number
          beneficiary_id: string
          created_at: string
          id: string
          kind: Database["public"]["Enums"]["party_effect_kind"]
          occurred_at: string
          operation_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          amount_delta: number
          beneficiary_id: string
          created_at?: string
          id?: string
          kind: Database["public"]["Enums"]["party_effect_kind"]
          occurred_at?: string
          operation_id: string
          user_id: string
        }
        Update: {
          amount_delta?: number
          beneficiary_id?: string
          created_at?: string
          id?: string
          kind?: Database["public"]["Enums"]["party_effect_kind"]
          occurred_at?: string
          operation_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "party_effects_beneficiary_id_fkey"
            columns: ["beneficiary_id"]
            isOneToOne: false
            referencedRelation: "beneficiaries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "party_effects_operation_id_fkey"
            columns: ["operation_id"]
            isOneToOne: false
            referencedRelation: "operations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "party_effects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      phases: {
        Row: {
          created_at: string
          description: string | null
          id: string
          key: string
          project_id: string
          sort_order: number
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          key: string
          project_id: string
          sort_order?: number
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          project_id?: string
          sort_order?: number
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "phases_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      product_opening_stock_history: {
        Row: {
          changed_at: string
          id: string
          new_value: number
          old_value: number
          product_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          id?: string
          new_value: number
          old_value: number
          product_id: string
          user_id: string
        }
        Update: {
          changed_at?: string
          id?: string
          new_value?: number
          old_value?: number
          product_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_opening_stock_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "product_opening_stock_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "product_opening_stock_history_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_opening_stock_history_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          modrator_variant_id: string | null
          name: string
          product_id: string
          purchase_price: number
          sale_price: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          modrator_variant_id?: string | null
          name: string
          product_id: string
          purchase_price?: number
          sale_price?: number | null
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          modrator_variant_id?: string | null
          name?: string
          product_id?: string
          purchase_price?: number
          sale_price?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_variants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          modrator_product_id: string | null
          name: string
          notes: string | null
          opening_stock: number
          purchase_price: number
          sale_price: number
          unit: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          modrator_product_id?: string | null
          name: string
          notes?: string | null
          opening_stock?: number
          purchase_price?: number
          sale_price?: number
          unit?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          modrator_product_id?: string | null
          name?: string
          notes?: string | null
          opening_stock?: number
          purchase_price?: number
          sale_price?: number
          unit?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          is_active: boolean
          manager_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
          is_active?: boolean
          manager_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          is_active?: boolean
          manager_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      project_decisions: {
        Row: {
          alternatives: string | null
          created_at: string
          decided_at: string
          decided_by: string | null
          decision: string
          id: string
          impact: string | null
          project_id: string
          reason: string
          status: Database["public"]["Enums"]["decision_status"]
          superseded_by: string | null
          task_id: string | null
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          alternatives?: string | null
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          decision: string
          id?: string
          impact?: string | null
          project_id: string
          reason: string
          status?: Database["public"]["Enums"]["decision_status"]
          superseded_by?: string | null
          task_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          alternatives?: string | null
          created_at?: string
          decided_at?: string
          decided_by?: string | null
          decision?: string
          id?: string
          impact?: string | null
          project_id?: string
          reason?: string
          status?: Database["public"]["Enums"]["decision_status"]
          superseded_by?: string | null
          task_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_decisions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_decisions_superseded_by_fkey"
            columns: ["superseded_by"]
            isOneToOne: false
            referencedRelation: "project_decisions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_decisions_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      project_description: {
        Row: {
          architecture: string | null
          core_principles: string[]
          created_at: string
          description: string | null
          fixed_facts: NonNullable<Json>
          goal: string | null
          id: string
          integrations: string[]
          main_components: string[]
          main_systems: string[]
          problem_solved: string | null
          project_id: string
          purpose: string | null
          target_users: string | null
          technologies: string[]
          updated_at: string
          updated_by: string | null
          version: number
          vision: string | null
        }
        ComputedFields: never
        Insert: {
          architecture?: string | null
          core_principles?: string[]
          created_at?: string
          description?: string | null
          fixed_facts?: NonNullable<Json>
          goal?: string | null
          id?: string
          integrations?: string[]
          main_components?: string[]
          main_systems?: string[]
          problem_solved?: string | null
          project_id: string
          purpose?: string | null
          target_users?: string | null
          technologies?: string[]
          updated_at?: string
          updated_by?: string | null
          version?: number
          vision?: string | null
        }
        Update: {
          architecture?: string | null
          core_principles?: string[]
          created_at?: string
          description?: string | null
          fixed_facts?: NonNullable<Json>
          goal?: string | null
          id?: string
          integrations?: string[]
          main_components?: string[]
          main_systems?: string[]
          problem_solved?: string | null
          project_id?: string
          purpose?: string | null
          target_users?: string | null
          technologies?: string[]
          updated_at?: string
          updated_by?: string | null
          version?: number
          vision?: string | null
        }
        Relationships: []
      }
      project_description_history: {
        Row: {
          change_reason: string | null
          changed_by: string | null
          created_at: string
          id: string
          project_id: string
          snapshot: NonNullable<Json>
          version: number
        }
        ComputedFields: never
        Insert: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          id?: string
          project_id: string
          snapshot: NonNullable<Json>
          version: number
        }
        Update: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          id?: string
          project_id?: string
          snapshot?: NonNullable<Json>
          version?: number
        }
        Relationships: []
      }
      project_execution_summary: {
        Row: {
          created_at: string
          current_focus: string | null
          current_task_id: string | null
          id: string
          is_authoritative: boolean
          last_important_point: string | null
          operational_constraints: string[]
          overall_state: string | null
          project_id: string
          stack: string | null
          updated_at: string
          what_is_project: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          current_focus?: string | null
          current_task_id?: string | null
          id?: string
          is_authoritative?: boolean
          last_important_point?: string | null
          operational_constraints?: string[]
          overall_state?: string | null
          project_id: string
          stack?: string | null
          updated_at?: string
          what_is_project?: string | null
        }
        Update: {
          created_at?: string
          current_focus?: string | null
          current_task_id?: string | null
          id?: string
          is_authoritative?: boolean
          last_important_point?: string | null
          operational_constraints?: string[]
          overall_state?: string | null
          project_id?: string
          stack?: string | null
          updated_at?: string
          what_is_project?: string | null
        }
        Relationships: []
      }
      projects: {
        Row: {
          active_constitution_id: string | null
          created_at: string
          current_task_id: string | null
          description_id: string | null
          id: string
          name: string
          owner_id: string
          slug: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active_constitution_id?: string | null
          created_at?: string
          current_task_id?: string | null
          description_id?: string | null
          id?: string
          name: string
          owner_id?: string
          slug?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          active_constitution_id?: string | null
          created_at?: string
          current_task_id?: string | null
          description_id?: string | null
          id?: string
          name?: string
          owner_id?: string
          slug?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      resume_packages: {
        Row: {
          completed: string | null
          created_at: string
          current_state: string | null
          cycle_id: string | null
          id: string
          is_active: boolean
          last_checkpoint_id: string | null
          last_known_good_state: string | null
          next_action: string
          position_id: string | null
          project_id: string
          relevant_apis: string[]
          relevant_decisions: string[]
          relevant_files: string[]
          relevant_rules: string[]
          relevant_tables: string[]
          remaining: string | null
          resume_reason: Database["public"]["Enums"]["resume_reason"] | null
          task_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          completed?: string | null
          created_at?: string
          current_state?: string | null
          cycle_id?: string | null
          id?: string
          is_active?: boolean
          last_checkpoint_id?: string | null
          last_known_good_state?: string | null
          next_action: string
          position_id?: string | null
          project_id: string
          relevant_apis?: string[]
          relevant_decisions?: string[]
          relevant_files?: string[]
          relevant_rules?: string[]
          relevant_tables?: string[]
          remaining?: string | null
          resume_reason?: Database["public"]["Enums"]["resume_reason"] | null
          task_id: string
          updated_at?: string
        }
        Update: {
          completed?: string | null
          created_at?: string
          current_state?: string | null
          cycle_id?: string | null
          id?: string
          is_active?: boolean
          last_checkpoint_id?: string | null
          last_known_good_state?: string | null
          next_action?: string
          position_id?: string | null
          project_id?: string
          relevant_apis?: string[]
          relevant_decisions?: string[]
          relevant_files?: string[]
          relevant_rules?: string[]
          relevant_tables?: string[]
          remaining?: string | null
          resume_reason?: Database["public"]["Enums"]["resume_reason"] | null
          task_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      shipping_rates: {
        Row: {
          agent_id: string
          amount: number
          created_at: string
          id: string
          user_id: string
          valid_from: string
          valid_to: string | null
          zone_id: string
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          amount: number
          created_at?: string
          id?: string
          user_id: string
          valid_from?: string
          valid_to?: string | null
          zone_id: string
        }
        Update: {
          agent_id?: string
          amount?: number
          created_at?: string
          id?: string
          user_id?: string
          valid_from?: string
          valid_to?: string | null
          zone_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipping_rates_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "shipping_rates_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipping_rates_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipping_rates_zone_id_fkey"
            columns: ["zone_id"]
            isOneToOne: false
            referencedRelation: "delivery_zones"
            referencedColumns: ["id"]
          },
        ]
      }
      state_conflicts: {
        Row: {
          affected_artifact: string | null
          created_at: string
          description: string
          execution_id: string | null
          finding: string | null
          id: string
          inspected_scope: string | null
          project_id: string
          resolution: string | null
          resolved_at: string | null
          source_a: string | null
          source_b: string | null
          status: Database["public"]["Enums"]["conflict_status"]
          task_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          affected_artifact?: string | null
          created_at?: string
          description: string
          execution_id?: string | null
          finding?: string | null
          id?: string
          inspected_scope?: string | null
          project_id: string
          resolution?: string | null
          resolved_at?: string | null
          source_a?: string | null
          source_b?: string | null
          status?: Database["public"]["Enums"]["conflict_status"]
          task_id?: string | null
          updated_at?: string
        }
        Update: {
          affected_artifact?: string | null
          created_at?: string
          description?: string
          execution_id?: string | null
          finding?: string | null
          id?: string
          inspected_scope?: string | null
          project_id?: string
          resolution?: string | null
          resolved_at?: string | null
          source_a?: string | null
          source_b?: string | null
          status?: Database["public"]["Enums"]["conflict_status"]
          task_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      task_artifacts: {
        Row: {
          action: Database["public"]["Enums"]["artifact_action"]
          artifact_id: string
          created_at: string
          cycle_id: string | null
          id: string
          project_id: string
          purpose: string | null
          task_id: string
        }
        ComputedFields: never
        Insert: {
          action?: Database["public"]["Enums"]["artifact_action"]
          artifact_id: string
          created_at?: string
          cycle_id?: string | null
          id?: string
          project_id: string
          purpose?: string | null
          task_id: string
        }
        Update: {
          action?: Database["public"]["Enums"]["artifact_action"]
          artifact_id?: string
          created_at?: string
          cycle_id?: string | null
          id?: string
          project_id?: string
          purpose?: string | null
          task_id?: string
        }
        Relationships: []
      }
      task_changes: {
        Row: {
          change_reason: string | null
          changed_by: string | null
          created_at: string
          field_name: string
          id: string
          new_value: string | null
          old_value: string | null
          project_id: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          field_name: string
          id?: string
          new_value?: string | null
          old_value?: string | null
          project_id: string
          task_id: string
        }
        Update: {
          change_reason?: string | null
          changed_by?: string | null
          created_at?: string
          field_name?: string
          id?: string
          new_value?: string | null
          old_value?: string | null
          project_id?: string
          task_id?: string
        }
        Relationships: []
      }
      task_constitution_rules: {
        Row: {
          created_at: string
          id: string
          project_id: string
          relevance_note: string | null
          rule_id: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          project_id: string
          relevance_note?: string | null
          rule_id: string
          task_id: string
        }
        Update: {
          created_at?: string
          id?: string
          project_id?: string
          relevance_note?: string | null
          rule_id?: string
          task_id?: string
        }
        Relationships: []
      }
      task_cycles: {
        Row: {
          closed_at: string | null
          cycle_number: number
          id: string
          opened_at: string
          outcome: string | null
          project_id: string
          reason: string | null
          task_id: string
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          cycle_number?: number
          id?: string
          opened_at?: string
          outcome?: string | null
          project_id: string
          reason?: string | null
          task_id: string
        }
        Update: {
          closed_at?: string | null
          cycle_number?: number
          id?: string
          opened_at?: string
          outcome?: string | null
          project_id?: string
          reason?: string | null
          task_id?: string
        }
        Relationships: []
      }
      task_dependencies: {
        Row: {
          created_at: string
          dependency_type: string
          depends_on_task_id: string
          id: string
          project_id: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          dependency_type?: string
          depends_on_task_id: string
          id?: string
          project_id: string
          task_id: string
        }
        Update: {
          created_at?: string
          dependency_type?: string
          depends_on_task_id?: string
          id?: string
          project_id?: string
          task_id?: string
        }
        Relationships: []
      }
      task_executions: {
        Row: {
          created_at: string
          cycle_id: string | null
          ended_at: string | null
          executor_name: string | null
          executor_type: string
          id: string
          project_id: string
          started_at: string
          status: Database["public"]["Enums"]["execution_session_status"]
          stop_reason: string | null
          task_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          cycle_id?: string | null
          ended_at?: string | null
          executor_name?: string | null
          executor_type?: string
          id?: string
          project_id: string
          started_at?: string
          status?: Database["public"]["Enums"]["execution_session_status"]
          stop_reason?: string | null
          task_id: string
        }
        Update: {
          created_at?: string
          cycle_id?: string | null
          ended_at?: string | null
          executor_name?: string | null
          executor_type?: string
          id?: string
          project_id?: string
          started_at?: string
          status?: Database["public"]["Enums"]["execution_session_status"]
          stop_reason?: string | null
          task_id?: string
        }
        Relationships: []
      }
      task_relations: {
        Row: {
          created_at: string
          id: string
          note: string | null
          project_id: string
          related_task_id: string
          relation_type: string
          task_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          project_id: string
          related_task_id: string
          relation_type?: string
          task_id: string
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          project_id?: string
          related_task_id?: string
          relation_type?: string
          task_id?: string
        }
        Relationships: []
      }
      tasks: {
        Row: {
          cancelled_at: string | null
          code: string | null
          completed_at: string | null
          created_at: string
          deleted_at: string | null
          description: string | null
          execution_approach: string | null
          execution_steps: NonNullable<Json>
          goal: string | null
          id: string
          keywords: string[]
          last_executor: string | null
          last_known_good_state: string | null
          next_action: string | null
          notes: string | null
          parent_task_id: string | null
          phase_id: string | null
          priority: number
          project_id: string
          reason: string | null
          required_relations: string | null
          required_tools: string[]
          risks: string | null
          scope: string | null
          started_at: string | null
          status: Database["public"]["Enums"]["task_status"]
          success_criteria: string | null
          testing_method: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          code?: string | null
          completed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          execution_approach?: string | null
          execution_steps?: NonNullable<Json>
          goal?: string | null
          id?: string
          keywords?: string[]
          last_executor?: string | null
          last_known_good_state?: string | null
          next_action?: string | null
          notes?: string | null
          parent_task_id?: string | null
          phase_id?: string | null
          priority?: number
          project_id: string
          reason?: string | null
          required_relations?: string | null
          required_tools?: string[]
          risks?: string | null
          scope?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          success_criteria?: string | null
          testing_method?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          cancelled_at?: string | null
          code?: string | null
          completed_at?: string | null
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          execution_approach?: string | null
          execution_steps?: NonNullable<Json>
          goal?: string | null
          id?: string
          keywords?: string[]
          last_executor?: string | null
          last_known_good_state?: string | null
          next_action?: string | null
          notes?: string | null
          parent_task_id?: string | null
          phase_id?: string | null
          priority?: number
          project_id?: string
          reason?: string | null
          required_relations?: string | null
          required_tools?: string[]
          risks?: string | null
          scope?: string | null
          started_at?: string | null
          status?: Database["public"]["Enums"]["task_status"]
          success_criteria?: string | null
          testing_method?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_settings: {
        Row: {
          created_at: string
          opening_balance: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          opening_balance?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          opening_balance?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      agent_balances: {
        Row: {
          agent_id: string | null
          balance: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "agents_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_custody_by_order: {
        Row: {
          agent_id: string | null
          order_id: string | null
          product_id: string | null
          qty: number | null
          user_id: string | null
          value: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "inventory_effects_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_commission_summary: {
        Row: {
          accrued_total: number | null
          app_slug: string | null
          entries_count: number | null
          environment: string | null
          installation_id: string | null
          merchant_id: string | null
          net_commission: number | null
          reversed_total: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "integration_commissions_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_agent_custody: {
        Row: {
          agent_id: string | null
          product_id: string | null
          product_name: string | null
          qty: number | null
          unit: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_effect_classified: {
        Row: {
          agent_id: string | null
          category: string | null
          id: string | null
          location: Database["public"]["Enums"]["inv_location"] | null
          occurred_at: string | null
          product_id: string | null
          quantity_delta: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "inventory_effects_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "inventory_effects_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_effects_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_product_summary: {
        Row: {
          adjustment_qty: number | null
          custody_qty: number | null
          damaged_qty: number | null
          in_qty: number | null
          is_active: boolean | null
          legacy_in_qty: number | null
          legacy_out_qty: number | null
          name: string | null
          opening_stock: number | null
          out_qty: number | null
          product_id: string | null
          returned_qty: number | null
          total_qty: number | null
          unit: string | null
          user_id: string | null
          warehouse_qty: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "products_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      merchant_inventory_balances: {
        Row: {
          app_slug: string | null
          environment: string | null
          installation_id: string | null
          location_code: string | null
          merchant_id: string | null
          product_id: string | null
          remaining_qty: number | null
          user_id: string | null
          variant_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "merchant_inventory_ledger_merchant_id_fkey"
            columns: ["merchant_id"]
            isOneToOne: false
            referencedRelation: "integration_merchants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "merchant_inventory_ledger_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      order_financials: {
        Row: {
          agent_id: string | null
          delivered_gross: number | null
          legacy_effect: number | null
          net_operations: number | null
          net_total: number | null
          open_net: number | null
          order_id: string | null
          returns_effect: number | null
          sender_shipping: number | null
          shipping: number | null
          user_id: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "orders_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "orders_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_item_progress: {
        Row: {
          delivered_qty: number | null
          order_id: string | null
          order_item_id: string | null
          product_id: string | null
          quantity: number | null
          received_qty: number | null
          returned_custody_qty: number | null
          returned_delivered_qty: number | null
          total_price: number | null
          unit_cost: number | null
          unit_price: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          delivered_qty?: never
          order_id?: string | null
          order_item_id?: string | null
          product_id?: string | null
          quantity?: number | null
          received_qty?: never
          returned_custody_qty?: never
          returned_delivered_qty?: never
          total_price?: number | null
          unit_cost?: number | null
          unit_price?: number | null
          user_id?: string | null
        }
        Update: {
          delivered_qty?: never
          order_id?: string | null
          order_item_id?: string | null
          product_id?: string | null
          quantity?: number | null
          received_qty?: never
          returned_custody_qty?: never
          returned_delivered_qty?: never
          total_price?: number | null
          unit_cost?: number | null
          unit_price?: number | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "inventory_product_summary"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product_stock_value"
            referencedColumns: ["product_id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_stock_value: {
        Row: {
          custody_qty: number | null
          is_negative: boolean | null
          name: string | null
          negative_deviation_value: number | null
          product_id: string | null
          purchase_price: number | null
          stock_value: number | null
          total_qty: number | null
          user_id: string | null
          warehouse_qty: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "products_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shipping_costs: {
        Row: {
          agent_id: string | null
          id: string | null
          normal_shipping: number | null
          occurred_at: string | null
          order_id: string | null
          sender_shipping: number | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          id?: string | null
          normal_shipping?: never
          occurred_at?: string | null
          order_id?: string | null
          sender_shipping?: never
          user_id?: string | null
        }
        Update: {
          agent_id?: string | null
          id?: string | null
          normal_shipping?: never
          occurred_at?: string | null
          order_id?: string | null
          sender_shipping?: never
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_ledger_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_balances"
            referencedColumns: ["agent_id"]
          },
          {
            foreignKeyName: "agent_ledger_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order_financials"
            referencedColumns: ["order_id"]
          },
          {
            foreignKeyName: "agent_ledger_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_ledger_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      apply_modrator_order_event: {
        Args: {
          p_installation_id: string
          p_payload: Json
          p_payload_hash: string
          p_token_hash: string
          p_user_id: string
        }
        Returns: Json
      }
      can_edit_dev_prompt: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      cancel_operation: {
        Args: { p_operation_id: string; p_reason?: string; p_user_id?: string }
        Returns: string
      }
      cancel_operation_cascade: {
        Args: { p_operation_id: string; p_reason?: string; p_user_id?: string }
        Returns: string
      }
      claim_integration_outbox_events: {
        Args: { p_app_slug: string; p_limit?: number; p_user_id?: string }
        Returns: {
          aggregate_id: string
          aggregate_type: string
          app_slug: string
          attempts: number
          claim_token: string
          environment: string
          event_type: string
          id: string
          idempotency_key: string
          installation_id: string
          payload: Json
          status: string
          user_id: string
        }[]
      }
      claim_modrator_outbox_events: {
        Args: { p_limit?: number; p_user_id?: string }
        Returns: {
          aggregate_id: string
          aggregate_type: string
          attempts: number
          claim_token: string
          event_type: string
          id: string
          idempotency_key: string
          payload: Json
          status: string
          user_id: string
        }[]
      }
      create_money_in: {
        Args: {
          p_amount: number
          p_beneficiary_id?: string
          p_category: string
          p_context?: Database["public"]["Enums"]["tx_context"]
          p_notes: string
        }
        Returns: string
      }
      create_operation: {
        Args: {
          p_beneficiary_id?: string
          p_context?: Database["public"]["Enums"]["tx_context"]
          p_items?: Json
          p_notes?: string
          p_occurred_at?: string
          p_paid_amount?: number
          p_parent_operation_id?: string
          p_reference?: string
          p_total_amount?: number
          p_type: Database["public"]["Enums"]["operation_type"]
          p_user_id?: string
        }
        Returns: string
      }
      create_purchase_return: {
        Args: {
          p_items?: Json
          p_notes?: string
          p_occurred_at?: string
          p_parent_operation_id: string
          p_reference?: string
          p_user_id?: string
        }
        Returns: string
      }
      create_sale_return: {
        Args: {
          p_items?: Json
          p_notes?: string
          p_occurred_at?: string
          p_parent_operation_id: string
          p_reference?: string
          p_shipping_commission?: number
          p_user_id?: string
        }
        Returns: string
      }
      dafter_agent_adjustment: {
        Args: {
          p_agent_id: string
          p_amount: number
          p_idempotency_key: string
          p_kind: Database["public"]["Enums"]["agent_adjustment_kind"]
          p_notes?: string
          p_order_id?: string
          p_reason: string
        }
        Returns: string
      }
      dafter_agent_payment: {
        Args: {
          p_agent_id: string
          p_amount: number
          p_direction: Database["public"]["Enums"]["agent_payment_direction"]
          p_idempotency_key: string
          p_notes?: string
          p_order_id?: string
        }
        Returns: string
      }
      dafter_closing_detail: { Args: { p_closing_id: string }; Returns: Json }
      dafter_closing_preview: {
        Args: { p_agent_id: string; p_order_ids: string[] }
        Returns: Json
      }
      dafter_create_closing: {
        Args: {
          p_agent_id: string
          p_idempotency_key: string
          p_notes?: string
          p_order_ids: string[]
          p_settled_amount: number
        }
        Returns: string
      }
      dafter_create_order:
        | {
            Args: {
              p_address?: string
              p_beneficiary_id: string
              p_customer_name?: string
              p_customer_phone?: string
              p_idempotency_key: string
              p_items: Json
              p_notes?: string
              p_zone_id: string
            }
            Returns: string
          }
        | {
            Args: {
              p_address: string
              p_alternate_phone: string
              p_beneficiary_id: string
              p_city: string
              p_customer_name: string
              p_customer_phone: string
              p_idempotency_key: string
              p_items: Json
              p_landmark: string
              p_merchant_id: string
              p_notes: string
              p_shipping_cost: number
              p_zone_id: string
            }
            Returns: string
          }
      dafter_create_receipt: {
        Args: {
          p_agent_id: string
          p_idempotency_key: string
          p_notes?: string
          p_order_ids: string[]
          p_paid_amount: number
        }
        Returns: string
      }
      dafter_create_return: {
        Args: {
          p_agent_shipping_share?: number
          p_idempotency_key: string
          p_items: Json
          p_notes?: string
          p_order_id: string
          p_receipt_status: string
          p_return_shipping?: number
          p_return_value?: number
          p_source: Database["public"]["Enums"]["return_source"]
        }
        Returns: string
      }
      dafter_entry_active: { Args: { p_id: string }; Returns: boolean }
      dafter_order_action: {
        Args: {
          p_action: string
          p_agent_id?: string
          p_order_id: string
          p_postponed_until?: string
        }
        Returns: undefined
      }
      dafter_post_delivery_ledger: {
        Args: { p_delivery_id: string }
        Returns: string
      }
      dafter_post_return_effects: {
        Args: { p_now: string; p_return_id: string }
        Returns: undefined
      }
      dafter_post_return_ledger: {
        Args: { p_now: string; p_return_id: string }
        Returns: undefined
      }
      dafter_receive_return: {
        Args: { p_idempotency_key: string; p_return_id: string }
        Returns: string
      }
      dafter_recompute_settlement: {
        Args: { p_order_id: string }
        Returns: undefined
      }
      dafter_record_custody_return: {
        Args: {
          p_agent_shipping_share?: number
          p_delivery_items: Json
          p_delivery_key: string
          p_notes?: string
          p_order_id: string
          p_receipt_status: string
          p_return_items: Json
          p_return_key: string
          p_return_shipping?: number
          p_return_value?: number
        }
        Returns: string
      }
      dafter_record_delivery: {
        Args: {
          p_idempotency_key: string
          p_items: Json
          p_notes?: string
          p_order_id: string
        }
        Returns: string
      }
      dafter_refresh_order: { Args: { p_order_id: string }; Returns: undefined }
      dafter_register_import_batch: {
        Args: {
          p_failures?: Json
          p_order_ids: string[]
          p_source_name: string
          p_total?: number
        }
        Returns: string
      }
      dafter_reverse_closing: {
        Args: { p_closing_id: string; p_reason: string }
        Returns: undefined
      }
      dafter_reverse_ledger_entry: {
        Args: { p_entry_id: string; p_reason: string }
        Returns: string
      }
      dafter_set_order_shipping: {
        Args: { p_amount: number; p_order_id: string; p_user_id: string }
        Returns: undefined
      }
      dafter_set_return_state: {
        Args: { p_order_id: string; p_reason?: string; p_state: string }
        Returns: undefined
      }
      dafter_set_sender_shipping: {
        Args: {
          p_amount: number
          p_idempotency_key: string
          p_notes?: string
          p_order_id: string
        }
        Returns: string
      }
      dafter_set_shipping_rate: {
        Args: { p_agent_id: string; p_amount: number; p_zone_id: string }
        Returns: string
      }
      dafter_void_return: {
        Args: { p_reason: string; p_return_id: string }
        Returns: undefined
      }
      dafter_void_return_internal: {
        Args: { p_reason: string; p_return_id: string; p_user: string }
        Returns: undefined
      }
      enqueue_modrator_order_event_for_id: {
        Args: { p_event_type?: string; p_order_id: string }
        Returns: undefined
      }
      get_oauth_vault_secrets: { Args: { p_names: string[] }; Returns: Json }
      get_order_canonical_status: {
        Args: { p_return_state?: string; p_status: string }
        Returns: string
      }
      get_resume_message: { Args: { _project_id: string }; Returns: string }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      map_dafter_status_to_modrator: {
        Args: { p_status: string }
        Returns: string
      }
      map_modrator_status_to_dafter: {
        Args: { p_status: string }
        Returns: Database["public"]["Enums"]["order_status"]
      }
      oauth_rotate_server_refresh_token: {
        Args: {
          p_client_row_id: string
          p_new_access_token_hash: string
          p_new_refresh_token_hash: string
          p_old_refresh_token_hash: string
        }
        Returns: {
          client_row_id: string
          scopes: string[]
          status: string
          token_family_id: string
          user_id: string
        }[]
      }
      owns_project: { Args: { _project_id: string }; Returns: boolean }
      register_dafter_modrator_installation: {
        Args: {
          p_client_id: string
          p_installation_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      register_integration_installation: {
        Args: {
          p_app_slug: string
          p_client_id: string
          p_environment?: string
          p_installation_id: string
          p_scopes?: string[]
          p_user_id: string
        }
        Returns: boolean
      }
      retry_modrator_outbox_events: {
        Args: { p_user_id?: string }
        Returns: number
      }
      upsert_order_operating_cost: {
        Args: {
          p_actual_total: number
          p_breakdown: Json
          p_expected_total: number
          p_is_confirmed: boolean
          p_order_id: string
          p_source: string
          p_user_id: string
          p_version: number
        }
        Returns: Json
      }
    }
    Enums: {
      agent_adjustment_kind:
        | "discount"
        | "penalty"
        | "adjustment"
        | "settlement"
      agent_kind: "individual" | "company"
      agent_ledger_type:
        | "receipt_value"
        | "receipt_shipping"
        | "return_value"
        | "return_shipping"
        | "payment_in"
        | "payment_out"
        | "discount"
        | "penalty"
        | "adjustment"
        | "settlement"
        | "delivery_net"
        | "sender_shipping"
      agent_payment_direction: "from_agent" | "to_agent"
      app_role: "admin" | "admin_staff" | "user" | "user_staff"
      artifact_action:
        | "created"
        | "modified"
        | "deleted"
        | "inspected"
        | "verified"
      artifact_kind:
        | "file"
        | "table"
        | "api"
        | "component"
        | "other"
        | "integration"
      beneficiary_kind:
        | "supplier"
        | "shipping_company"
        | "shipping_agent"
        | "employee"
        | "other"
        | "customer"
      conflict_status: "open" | "investigating" | "resolved" | "dismissed"
      decision_status: "active" | "superseded" | "reverted"
      dev_change_source:
        | "TASK"
        | "DIRECT_REQUEST"
        | "DEVELOPER_INITIATED"
        | "VIBE_CODING_INITIATED"
      dev_task_status: "OPEN" | "COMPLETED_CLOSED"
      dev_task_type: "BUG" | "DEVELOPMENT"
      execution_session_status: "running" | "paused" | "completed" | "aborted"
      inv_location: "warehouse" | "agent_custody"
      inventory_direction: "in" | "out" | "adjustment"
      movement_domain: "goods" | "money"
      operation_audit_action: "created" | "updated" | "cancelled" | "reversed"
      operation_status: "active" | "cancelled" | "reversal"
      operation_type:
        | "sale"
        | "purchase"
        | "sale_return"
        | "purchase_return"
        | "customer_payment"
        | "supplier_payment"
        | "expense"
        | "other_income"
        | "stock_adjustment"
        | "damage"
        | "opening_balance"
        | "money_in"
      order_settlement_status: "not_due" | "due" | "closed" | "held"
      order_status:
        | "new"
        | "postponed"
        | "assigned"
        | "received"
        | "partially_delivered"
        | "delivered"
        | "returned_partial"
        | "returned_full"
        | "cancelled"
        | "confirmed"
        | "review"
        | "redispatch"
      party_effect_kind:
        | "customer_receivable"
        | "supplier_payable"
        | "advance_receivable"
      payment_type: "cash" | "credit" | "partial"
      resume_reason:
        | "NEW_TASK"
        | "OPEN_TASK"
        | "REOPENED_TASK"
        | "BLOCKED_TASK"
        | "RESUME_AFTER_SESSION_END"
        | "RESUME_AFTER_RESOURCE_EXHAUSTION"
      return_source: "custody" | "delivered"
      rule_category:
        | "red_line"
        | "warning"
        | "recommendation"
        | "execution_rule"
        | "verification_rule"
      rule_severity_level: "critical" | "high" | "normal"
      rule_status: "active" | "disabled" | "archived"
      task_status:
        | "pending"
        | "in_progress"
        | "completed"
        | "reopened"
        | "cancelled"
        | "soft_deleted"
        | "blocked"
        | "verify"
      tx_context: "personal" | "business"
      tx_direction: "in" | "out"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      agent_adjustment_kind: [
        "discount",
        "penalty",
        "adjustment",
        "settlement",
      ],
      agent_kind: ["individual", "company"],
      agent_ledger_type: [
        "receipt_value",
        "receipt_shipping",
        "return_value",
        "return_shipping",
        "payment_in",
        "payment_out",
        "discount",
        "penalty",
        "adjustment",
        "settlement",
        "delivery_net",
        "sender_shipping",
      ],
      agent_payment_direction: ["from_agent", "to_agent"],
      app_role: ["admin", "admin_staff", "user", "user_staff"],
      artifact_action: [
        "created",
        "modified",
        "deleted",
        "inspected",
        "verified",
      ],
      artifact_kind: [
        "file",
        "table",
        "api",
        "component",
        "other",
        "integration",
      ],
      beneficiary_kind: [
        "supplier",
        "shipping_company",
        "shipping_agent",
        "employee",
        "other",
        "customer",
      ],
      conflict_status: ["open", "investigating", "resolved", "dismissed"],
      decision_status: ["active", "superseded", "reverted"],
      dev_change_source: [
        "TASK",
        "DIRECT_REQUEST",
        "DEVELOPER_INITIATED",
        "VIBE_CODING_INITIATED",
      ],
      dev_task_status: ["OPEN", "COMPLETED_CLOSED"],
      dev_task_type: ["BUG", "DEVELOPMENT"],
      execution_session_status: ["running", "paused", "completed", "aborted"],
      inv_location: ["warehouse", "agent_custody"],
      inventory_direction: ["in", "out", "adjustment"],
      movement_domain: ["goods", "money"],
      operation_audit_action: ["created", "updated", "cancelled", "reversed"],
      operation_status: ["active", "cancelled", "reversal"],
      operation_type: [
        "sale",
        "purchase",
        "sale_return",
        "purchase_return",
        "customer_payment",
        "supplier_payment",
        "expense",
        "other_income",
        "stock_adjustment",
        "damage",
        "opening_balance",
        "money_in",
      ],
      order_settlement_status: ["not_due", "due", "closed", "held"],
      order_status: [
        "new",
        "postponed",
        "assigned",
        "received",
        "partially_delivered",
        "delivered",
        "returned_partial",
        "returned_full",
        "cancelled",
        "confirmed",
        "review",
        "redispatch",
      ],
      party_effect_kind: [
        "customer_receivable",
        "supplier_payable",
        "advance_receivable",
      ],
      payment_type: ["cash", "credit", "partial"],
      resume_reason: [
        "NEW_TASK",
        "OPEN_TASK",
        "REOPENED_TASK",
        "BLOCKED_TASK",
        "RESUME_AFTER_SESSION_END",
        "RESUME_AFTER_RESOURCE_EXHAUSTION",
      ],
      return_source: ["custody", "delivered"],
      rule_category: [
        "red_line",
        "warning",
        "recommendation",
        "execution_rule",
        "verification_rule",
      ],
      rule_severity_level: ["critical", "high", "normal"],
      rule_status: ["active", "disabled", "archived"],
      task_status: [
        "pending",
        "in_progress",
        "completed",
        "reopened",
        "cancelled",
        "soft_deleted",
        "blocked",
        "verify",
      ],
      tx_context: ["personal", "business"],
      tx_direction: ["in", "out"],
    },
  },
} as const
