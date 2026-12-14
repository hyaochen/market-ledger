"use client";

import { Printer } from "lucide-react";
import { S_BTN_SECONDARY } from "@/components/cash/shipment/ship-ui";
import { cn } from "@/lib/utils";

/** 列印按鈕（大字版，高 56px）。列印的是下方的「紙本格式」版面。 */
export default function ShipmentPrintButton() {
    return (
        <button type="button" onClick={() => window.print()} className={cn(S_BTN_SECONDARY, "w-full")}>
            <Printer className="h-6 w-6" aria-hidden="true" />
            列印
        </button>
    );
}
