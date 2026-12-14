/**
 * 出貨／回貨清點的稽核紀錄內容（純函式；寫入由呼叫端走 OperationLog，與主資料同一個交易）。
 * 不放簽名與整份品項表：details 只放階段、筆數、人、既有紀錄 id 與覆寫前後的筆數。
 */
import type { OperationLogData } from "./cash-audit";
import type { ShipmentPhase } from "./shipment-logic";

export const SHIPMENT_AUDIT_MODULE = "SHIPMENT";

export type ShipmentAuditInput = {
    userId: string;
    tenantId: string;
    dateStr: string; // YYYY-MM-DD
    locationId: string;
    shipmentId: string;
    phase: ShipmentPhase;
    /** 這個階段之前已經送出過（本次是覆寫修正） */
    overwrite: boolean;
    itemCount: { before: number | null; after: number };
    previousSubmittedBy: string | null;
    previousSubmittedAt: string | null;
};

export function buildShipmentAudit(i: ShipmentAuditInput): OperationLogData {
    const details = {
        date: i.dateStr,
        locationId: i.locationId,
        shipmentId: i.shipmentId,
        phase: i.phase,
        overwrite: i.overwrite,
        itemCount: i.itemCount,
        previousSubmittedBy: i.previousSubmittedBy,
        previousSubmittedAt: i.previousSubmittedAt,
    };
    return {
        userId: i.userId,
        action: i.overwrite ? "UPDATE" : "CREATE",
        module: SHIPMENT_AUDIT_MODULE,
        target: `${i.dateStr} ${i.locationId} ${i.phase}`,
        details: JSON.stringify(details),
        status: "SUCCESS",
        tenantId: i.tenantId,
    };
}
