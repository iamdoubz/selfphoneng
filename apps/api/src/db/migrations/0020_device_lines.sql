ALTER TYPE "public"."phone_vendor" ADD VALUE 'grandstream_ata' BEFORE 'generic';--> statement-breakpoint
CREATE TABLE "device_lines" (
	"device_id" uuid NOT NULL,
	"port" integer NOT NULL,
	"extension_id" uuid NOT NULL,
	CONSTRAINT "device_lines_device_id_port_pk" PRIMARY KEY("device_id","port")
);
--> statement-breakpoint
ALTER TABLE "device_lines" ADD CONSTRAINT "device_lines_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_lines" ADD CONSTRAINT "device_lines_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;