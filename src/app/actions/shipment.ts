'use server';

import { z } from "zod";
import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireCashAuth } from "@/lib/cash-auth";
import { parseSaneCashDate, validateSignatureDataUrl } from "@/lib/cash-validate";
import { parseLocalDate } from "@/lib/date";
import { formatTaipeiDateTime } from "@/lib/cash-ui";
import {
    RECEIVER_NAME_MAX,
    SHIPMENT_NOTE_MAX,
    WEATHER_MAX,
    buildShipmentWhere,
    parseStoredRows,
    validateShipmentRows,
} from "@/lib/shipment-logic";
import { buildShipmentAudit } from "@/lib/shipment-audit";

// 形狀由 zod 擋，數字範圍與品項規則由 validateShipmentRows 檢查（client 與 server 共用同一套）。
const submitShipmentSchema = z.object({
    phase: z.enum(["out", "back"]),
    date: z.string().min(8).max(10), // YYYY-MM-DD
    items: z.array(z.unknown()).max(60),
    weather: z.string().max(200).optional().default(""),
    note: z.string().max(2000).optional().default(""),
    signatureDataUrl: z.string(), // 內容與長度由 validateSignatureDataUrl 檢查（上限與現金清點相同）
    receiverName: z.string().max(200).optional().default(""),
});

export type SubmitShipmentInput = z.input<typeof submitShipmentSchema>;

export type SubmitShipmentResult =
    | { success: true; id: string; overwritten: boolean; itemCount: number; submittedAt: string }
    | { success: false; error: string };

/**
 * 送出出貨或回貨（同一天、同一攤位只有一筆紀錄，兩個階段各自送出、各自可以重送）。
 * tenant 與 location 一律從 session 取，client 傳什麼都不採用。
 */
export async function submitShipment(input: SubmitShipmentInput): Promise<SubmitShipmentResult> {
    try {
        const user = await requireCashAuth();
        if (!user.canWrite) return { success: false, error: "您的帳號沒有寫入權限，請聯絡管理員。" };
        if (!user.locationId) return { success: false, error: "找不到您的攤位設定，請聯絡管理員。" };

        const parsed = submitShipmentSchema.safeParse(input);
        if (!parsed.success) return { success: false, error: "資料格式錯誤，請重新整理頁面。" };
        const data = parsed.data;

        const date = parseSaneCashDate(data.date);
        if (!date) return { success: false, error: "日期格式錯誤或超出允許範圍，請重新整理頁面。" };

        const rowsResult = validateShipmentRows(data.items);
        if (!rowsResult.ok) return { success: false, error: rowsResult.error };

        const sig = validateSignatureDataUrl(data.signatureDataUrl);
        if (!sig.ok) return { success: false, error: sig.error };

        const weather = data.weather.trim();
        if ([...weather].length > WEATHER_MAX) return { success: false, error: `天氣最多 ${WEATHER_MAX} 個字` };
        const note = data.note.trim();
        if ([...note].length > SHIPMENT_NOTE_MAX) return { success: false, error: `備註最多 ${SHIPMENT_NOTE_MAX} 個字` };

        let receiverName: string | null = null;
        if (data.phase === "out") {
            receiverName = data.receiverName.trim();
            if (receiverName === "") return { success: false, error: "請填寫點收人姓名" };
            if ([...receiverName].length > RECEIVER_NAME_MAX) return { success: false, error: `點收人姓名最多 ${RECEIVER_NAME_MAX} 個字` };
        }

        const rowsJson = JSON.stringify(rowsResult.rows);
        const now = new Date();
        const key = { tenantId: user.tenantId, locationId: user.locationId, date };

        const result = await prisma.$transaction(async (tx) => {
            const existing = await tx.shipmentCount.findUnique({
                where: { tenantId_locationId_date: key },
                select: {
                    id: true,
                    outItemsJson: true,
                    outSubmittedAt: true,
                    outByName: true,
                    backItemsJson: true,
                    backSubmittedAt: true,
                    backByName: true,
                },
            });

            const phaseData =
                data.phase === "out"
                    ? {
                          outItemsJson: rowsJson,
                          outSignatureDataUrl: data.signatureDataUrl,
                          outById: user.id,
                          outByName: user.displayName,
                          outReceiverName: receiverName,
                          outSubmittedAt: now,
                      }
                    : {
                          backItemsJson: rowsJson,
                          backSignatureDataUrl: data.signatureDataUrl,
                          backById: user.id,
                          backByName: user.displayName,
                          backSubmittedAt: now,
                      };

            const record = existing
                ? await tx.shipmentCount.update({
                      where: { id: existing.id },
                      data: { ...phaseData, weather: weather || null, note: note || null },
                      select: { id: true },
                  })
                : await tx.shipmentCount.create({
                      data: { ...key, ...phaseData, weather: weather || null, note: note || null },
                      select: { id: true },
                  });

            const prevJson = data.phase === "out" ? existing?.outItemsJson : existing?.backItemsJson;
            const prevAt = data.phase === "out" ? existing?.outSubmittedAt : existing?.backSubmittedAt;
            const prevBy = data.phase === "out" ? existing?.outByName : existing?.backByName;
            const overwrite = !!prevAt;

            // 稽核：與上面的寫入同一個交易，寫不進去整筆回滾
            await tx.operationLog.create({
                data: buildShipmentAudit({
                    userId: user.id,
                    tenantId: user.tenantId,
                    dateStr: data.date,
                    locationId: user.locationId!,
                    shipmentId: record.id,
                    phase: data.phase,
                    overwrite,
                    itemCount: { before: prevJson ? parseStoredRows(prevJson).length : null, after: rowsResult.rows.length },
                    previousSubmittedBy: prevBy ?? null,
                    previousSubmittedAt: prevAt ? formatTaipeiDateTime(prevAt) : null,
                }),
            });

            return { id: record.id, overwritten: overwrite };
        });

        revalidatePath("/cash/shipment");
        revalidatePath("/cash/shipment/history");
        return {
            success: true,
            id: result.id,
            overwritten: result.overwritten,
            itemCount: rowsResult.rows.length,
            submittedAt: formatTaipeiDateTime(now),
        };
    } catch (error) {
        // auth 的 redirect() 是用丟例外實作的，不能吞掉
        unstable_rethrow(error);
        console.error("submitShipment error:", error);
        return { success: false, error: "儲存失敗，請稍後再試" };
    }
}

// ---------- Queries ----------

// 列表不載入簽名（base64 很大）；詳情頁才帶。
const LIST_SELECT = {
    id: true,
    date: true,
    weather: true,
    note: true,
    outItemsJson: true,
    outByName: true,
    outSubmittedAt: true,
    backItemsJson: true,
    backByName: true,
    backSubmittedAt: true,
    location: { select: { id: true, name: true } },
} as const;

export async function listShipments(filters?: { locationId?: string }) {
    const user = await requireCashAuth();
    const where = buildShipmentWhere(user, filters?.locationId);
    return prisma.shipmentCount.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        select: LIST_SELECT,
        take: 100,
    });
}

/** 詳情：員工只拿得到自己攤位的；找不到或沒權限一律回 null（頁面顯示 404，不洩漏別攤是否存在）。 */
export async function getShipmentById(id: string) {
    const user = await requireCashAuth();
    const scope = buildShipmentWhere(user);
    return prisma.shipmentCount.findFirst({
        where: { ...scope, id },
        include: { location: { select: { id: true, name: true } } },
    });
}

/** 新增頁：這個攤位這一天已經存了什麼（用來預填、顯示「出貨已送出」）。 */
export async function getShipmentForToday(dateStr: string) {
    const user = await requireCashAuth();
    if (!user.locationId) return null;
    const date = parseLocalDate(dateStr);
    if (!date) return null;
    return prisma.shipmentCount.findUnique({
        where: { tenantId_locationId_date: { tenantId: user.tenantId, locationId: user.locationId, date } },
        select: {
            id: true,
            weather: true,
            note: true,
            outItemsJson: true,
            outByName: true,
            outReceiverName: true,
            outSubmittedAt: true,
            backItemsJson: true,
            backByName: true,
            backSubmittedAt: true,
        },
    });
}
