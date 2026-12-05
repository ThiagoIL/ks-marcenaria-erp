ALTER TABLE "item_suppliers" ADD COLUMN "supplier_name" text;--> statement-breakpoint
ALTER TABLE "items" ADD COLUMN "sellable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "referrer_id" text;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "referral_type" text;--> statement-breakpoint
ALTER TABLE "sales_orders" ADD COLUMN "referral_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_referrer_fk" FOREIGN KEY ("tenant_id","referrer_id") REFERENCES "public"."partners"("tenant_id","id") ON DELETE no action ON UPDATE no action;