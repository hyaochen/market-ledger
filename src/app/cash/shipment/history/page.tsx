import Link from "next/link";
import { ChevronRight, CircleCheck, CircleDashed } from "lucide-react";
import { requireCashAuth } from "@/lib/cash-auth";
import prisma from "@/lib/prisma";
import { listShipments } from "@/app/actions/shipment";
import { formatMonthDayWeekday, formatTaipeiHHmm, resolveLocationFilter } from "@/lib/cash-ui";
import { formatDateInput } from "@/lib/date";
import { parseStoredRows } from "@/lib/shipment-logic";
import LocationFilter from "@/components/cash/LocationFilter";
import { S_CARD } from "@/components/cash/shipment/ship-ui";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

type SearchParams = { loc?: string };

function PhaseLine({ label, at, who, count }: { label: string; at: Date | null; who: string | null; count: number }) {
    return (
        <p className={cn("flex items-start gap-2 text-xl", at ? "text-stone-900" : "text-stone-800")}>
            {at ? (
                <CircleCheck className="mt-0.5 h-6 w-6 shrink-0 text-emerald-900" aria-hidden="true" />
            ) : (
                <CircleDashed className="mt-0.5 h-6 w-6 shrink-0 text-stone-700" aria-hidden="true" />
            )}
            <span>
                <b>{label}</b>
                {at ? `　已送出 ${formatTaipeiHHmm(at)}　${count} 項${who ? `　${who}` : ""}` : "　尚未送出"}
            </span>
        </p>
    );
}

export default async function CashShipmentHistoryPage(props: { searchParams: Promise<SearchParams> }) {
    const user = await requireCashAuth();
    const sp = await props.searchParams;

    // 管理者可以依攤位篩選；員工只看得到自己的攤位（server 端另外鎖，不信任網址參數）
    const locations = user.isAdmin
        ? await prisma.location.findMany({
              where: { tenantId: user.tenantId, isActive: true },
              orderBy: [{ createdAt: "asc" }, { name: "asc" }],
              select: { id: true, name: true },
          })
        : [];
    const locationId = user.isAdmin ? resolveLocationFilter(sp.loc, locations) : undefined;
    const locationName = locations.find((l) => l.id === locationId)?.name;

    const rows = await listShipments({ locationId });

    return (
        <div className="space-y-4 px-4 pb-4 pt-4 md:pt-6">
            <header>
                <h1 className="text-3xl font-extrabold text-stone-900">出貨回貨歷史</h1>
                <p className="mt-1 text-xl text-stone-800">
                    {user.isAdmin ? `管理者檢視：${locationName ?? "全部攤位"}` : "只顯示自己攤位的紀錄"}
                </p>
            </header>

            {user.isAdmin ? (
                <LocationFilter
                    large
                    basePath="/cash/shipment/history"
                    params={{}}
                    locations={locations}
                    selectedId={locationId}
                />
            ) : null}

            {rows.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-stone-500 bg-white px-4 py-10 text-center">
                    <p className="text-2xl font-extrabold text-stone-900">還沒有出貨回貨紀錄</p>
                    <p className="mt-2 text-xl text-stone-800">到「出貨回貨」頁填寫並送出後，會顯示在這裡。</p>
                </div>
            ) : (
                <ul className="space-y-3">
                    {rows.map((r) => {
                        const dateStr = formatDateInput(r.date);
                        const outCount = parseStoredRows(r.outItemsJson).length;
                        const backCount = parseStoredRows(r.backItemsJson).length;
                        return (
                            <li key={r.id}>
                                <Link
                                    href={`/cash/shipment/history/${r.id}`}
                                    className={cn(
                                        S_CARD,
                                        "block min-h-14 transition-colors duration-150 hover:border-amber-800 active:bg-stone-100 motion-reduce:transition-none",
                                    )}
                                >
                                    <div className="flex items-start justify-between gap-3">
                                        <p className="text-2xl font-extrabold text-stone-900">{formatMonthDayWeekday(dateStr)}</p>
                                        <ChevronRight className="mt-1 h-7 w-7 shrink-0 text-stone-800" aria-hidden="true" />
                                    </div>
                                    <p className="mt-1 text-xl text-stone-900">
                                        <span className="rounded-full border-2 border-amber-800 bg-amber-50 px-3 py-0.5 font-bold text-amber-950">
                                            {r.location.name}
                                        </span>
                                        <span className="ml-3">{dateStr.slice(0, 4)} 年</span>
                                        {r.weather ? <span className="ml-3">天氣：{r.weather}</span> : null}
                                    </p>
                                    <div className="mt-3 space-y-1.5 border-t-2 border-stone-200 pt-3">
                                        <PhaseLine label="出貨" at={r.outSubmittedAt} who={r.outByName} count={outCount} />
                                        <PhaseLine label="回貨" at={r.backSubmittedAt} who={r.backByName} count={backCount} />
                                    </div>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
