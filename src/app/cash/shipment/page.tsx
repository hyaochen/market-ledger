import { requireCashAuth } from "@/lib/cash-auth";
import prisma from "@/lib/prisma";
import { getShipmentForToday } from "@/app/actions/shipment";
import ShipmentForm, { type SavedPhase } from "@/components/cash/shipment/ShipmentForm";
import { formatTaipeiDateTime } from "@/lib/cash-ui";
import { parseStoredRows, resolveShipmentDate, todayTaipeiIsoDate } from "@/lib/shipment-logic";
import { S_CARD } from "@/components/cash/shipment/ship-ui";

// 每次都查今天最新的狀態（出貨送出後回貨要看到出貨數字）
export const dynamic = "force-dynamic";

export default async function CashShipmentPage({ searchParams }: { searchParams: Promise<{ date?: string | string[]; phase?: string | string[] }> }) {
    const user = await requireCashAuth();
    const today = todayTaipeiIsoDate();
    // 平常就是今天；?date= 只用來補送前幾天沒送出的草稿
    const sp = await searchParams;
    const date = resolveShipmentDate(sp.date, today);

    if (!user.locationId) {
        return (
            <div className="px-4 pt-4">
                <p className={`${S_CARD} text-xl font-bold text-red-900`}>找不到您的攤位設定，請聯絡管理員。</p>
            </div>
        );
    }

    const loc = await prisma.location.findUnique({ where: { id: user.locationId }, select: { name: true } });
    const rec = await getShipmentForToday(date);

    const out: SavedPhase | null =
        rec?.outSubmittedAt && rec.outItemsJson
            ? {
                  rows: parseStoredRows(rec.outItemsJson),
                  submittedAtLabel: formatTaipeiDateTime(rec.outSubmittedAt),
                  receiverName: rec.outReceiverName ?? undefined,
              }
            : null;
    const back: SavedPhase | null =
        rec?.backSubmittedAt && rec.backItemsJson
            ? {
                  rows: parseStoredRows(rec.backItemsJson),
                  submittedAtLabel: formatTaipeiDateTime(rec.backSubmittedAt),
              }
            : null;

    return (
        <ShipmentForm
            key={`${date}:${sp.phase === "back" ? "back" : "out"}`}
            date={date}
            initialPhase={sp.phase === "back" ? "back" : "out"}
            today={today}
            userId={user.id}
            locationId={user.locationId}
            locationName={loc?.name ?? "未指定攤位"}
            initial={{ weather: rec?.weather ?? "", note: rec?.note ?? "", out, back }}
        />
    );
}
