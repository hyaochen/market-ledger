import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { getShipmentById } from "@/app/actions/shipment";
import { formatDateWithWeekday, formatTaipeiDateTime, noteDisplay } from "@/lib/cash-ui";
import { formatDateInput } from "@/lib/date";
import {
    buildShipmentLines,
    formatQty,
    formatWeight,
    parseStoredRows,
    rowSummaryText,
    type ShipmentLine,
} from "@/lib/shipment-logic";
import { SHIPMENT_GROUP_LABELS, SHIPMENT_GROUP_ORDER, shipmentRowNumber } from "@/lib/shipment-items";
import { S_BTN_SECONDARY, S_CARD } from "@/components/cash/shipment/ship-ui";
import { cn } from "@/lib/utils";
import ShipmentPrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

// 列印版面：A4 一頁，排得像紙本那張「出貨／回貨統計表」。這段樣式只存在這一頁。
const PRINT_CSS = `
@page { size: A4; margin: 9mm 10mm; }
.shp { font-family: "Microsoft JhengHei", "Noto Sans TC", sans-serif; font-size: 9.5pt; color: #111; }
.shp h1 { font-size: 16pt; text-align: center; margin: 0 0 1.5mm; letter-spacing: 2px; }
.shp .meta { display: flex; justify-content: space-between; font-size: 10.5pt; margin: 0 0 1.5mm; }
.shp table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.shp th, .shp td { border: 1px solid #444; height: 5.1mm; padding: 0 1.2mm; text-align: center; line-height: 1.1; overflow: hidden; white-space: nowrap; }
.shp th { background: #e8e8e8; font-size: 9.5pt; }
.shp td.nm { text-align: left; font-weight: 600; }
.shp td.no { color: #444; font-size: 8.5pt; }
.shp tr.sec td { background: #f0f0f0; font-weight: 700; text-align: left; height: 4.6mm; font-size: 9pt; }
.shp .g { border-left: 2.5px solid #111; }
.shp .neg { font-weight: 700; text-decoration: underline; }
.shp .sign { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 3mm; font-size: 10.5pt; gap: 6mm; }
.shp .sign > div { flex: 1; }
.shp .sign img { height: 11mm; max-width: 100%; object-fit: contain; display: block; }
.shp .sign .line { border-bottom: 1px solid #444; min-height: 11mm; display: flex; align-items: flex-end; }
.shp .note { font-size: 9pt; margin-top: 2mm; white-space: pre-wrap; overflow-wrap: anywhere; }
`;

function Cell({ n, kind }: { n: number | null | undefined; kind: "qty" | "weight" }) {
    if (n === null || n === undefined) return <>{""}</>;
    return <>{kind === "qty" ? formatQty(n) : formatWeight(n)}</>;
}

function PrintRow({ line }: { line: ShipmentLine }) {
    const no = shipmentRowNumber(line.code);
    const s = line.sold;
    return (
        <tr>
            <td className="no">{no}</td>
            <td className="nm">{line.name}</td>
            <td className="g"><Cell n={line.out?.qty} kind="qty" /></td>
            <td><Cell n={line.out?.weight} kind="weight" /></td>
            <td className="g"><Cell n={line.back?.qty} kind="qty" /></td>
            <td><Cell n={line.back?.weight} kind="weight" /></td>
            <td className={cn("g", s?.negative && "neg")}>{s ? formatQty(s.qty) : ""}</td>
            <td className={cn(s?.negative && "neg")}>{s ? formatWeight(s.weight) : ""}</td>
        </tr>
    );
}

export default async function ShipmentDetailPage(props: { params: Promise<{ id: string }> }) {
    const { id } = await props.params;
    const rec = await getShipmentById(id);
    if (!rec) notFound();

    const dateStr = formatDateInput(rec.date);
    const dateLabel = formatDateWithWeekday(dateStr);
    const outRows = parseStoredRows(rec.outItemsJson);
    const backRows = parseStoredRows(rec.backItemsJson);
    const backSubmitted = !!rec.backSubmittedAt;
    const lines = buildShipmentLines(outRows, backRows, backSubmitted);
    const note = noteDisplay(rec.note);
    const shown = lines.filter((l) => l.out || l.back);
    const negativeCount = lines.filter((l) => l.sold?.negative).length;

    return (
        <div className="px-4 pb-4 pt-4 md:pt-6 print:p-0">
            <style>{PRINT_CSS}</style>

            {/* ===== 螢幕版（大字） ===== */}
            <div className="space-y-4 print:hidden">
                <div className="grid grid-cols-2 gap-3">
                    <Link href="/cash/shipment/history" className={cn(S_BTN_SECONDARY, "w-full")}>
                        <ArrowLeft className="h-6 w-6" aria-hidden="true" />
                        返回列表
                    </Link>
                    <ShipmentPrintButton />
                </div>

                <header className={S_CARD}>
                    <h1 className="text-2xl font-extrabold text-stone-900">{dateLabel}</h1>
                    <p className="mt-1 text-xl text-stone-900">
                        洪記軒滷味　<b>{rec.location.name}</b>
                    </p>
                    <p className="text-xl text-stone-900">天氣：{rec.weather || "無"}　重量單位：斤</p>
                    <dl className="mt-3 space-y-2 border-t-2 border-stone-200 pt-3 text-xl text-stone-900">
                        <div>
                            <dt className="font-bold">出貨</dt>
                            <dd>
                                {rec.outSubmittedAt
                                    ? `${formatTaipeiDateTime(rec.outSubmittedAt)}　出貨人 ${rec.outByName ?? "—"}　點收人 ${rec.outReceiverName ?? "—"}`
                                    : "尚未送出"}
                            </dd>
                        </div>
                        <div>
                            <dt className="font-bold">回貨</dt>
                            <dd>
                                {rec.backSubmittedAt
                                    ? `${formatTaipeiDateTime(rec.backSubmittedAt)}　回貨點收人 ${rec.backByName ?? "—"}`
                                    : "尚未送出（售出先不計算）"}
                            </dd>
                        </div>
                    </dl>
                </header>

                {negativeCount > 0 ? (
                    <p
                        role="alert"
                        className="flex items-start gap-2 rounded-2xl border-2 border-red-800 bg-red-50 p-4 text-xl font-bold text-red-900"
                    >
                        <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        有 {negativeCount} 項的售出是負數（回貨比出貨多），請確認數字。
                    </p>
                ) : null}

                {shown.length === 0 ? (
                    <p className={cn(S_CARD, "text-xl text-stone-900")}>這一天沒有任何品項資料。</p>
                ) : (
                    SHIPMENT_GROUP_ORDER.map((g) => {
                        const items = shown.filter((l) => l.group === g);
                        if (items.length === 0) return null;
                        return (
                            <section key={g} className="space-y-3" aria-label={SHIPMENT_GROUP_LABELS[g]}>
                                <h2 className="rounded-2xl bg-stone-900 px-4 py-3 text-2xl font-extrabold text-white">
                                    {SHIPMENT_GROUP_LABELS[g]}
                                </h2>
                                {items.map((l) => (
                                    <div key={l.code} className={cn(S_CARD, l.sold?.negative && "border-red-800")}>
                                        <h3 className="text-2xl font-extrabold text-stone-900">{l.name || "（未填品名）"}</h3>
                                        <dl className="mt-2 space-y-1 text-xl text-stone-900">
                                            <div className="flex gap-3">
                                                <dt className="w-14 shrink-0 font-bold">出貨</dt>
                                                <dd>{l.out ? rowSummaryText(l.out) : "沒有填"}</dd>
                                            </div>
                                            <div className="flex gap-3">
                                                <dt className="w-14 shrink-0 font-bold">回貨</dt>
                                                <dd>{!backSubmitted ? "尚未送出" : l.back ? rowSummaryText(l.back) : "沒有填"}</dd>
                                            </div>
                                            <div
                                                className={cn(
                                                    "flex gap-3 rounded-xl border-2 px-3 py-2",
                                                    l.sold?.negative
                                                        ? "border-red-800 bg-red-50 text-red-900"
                                                        : "border-emerald-800 bg-emerald-50 text-emerald-900",
                                                )}
                                            >
                                                <dt className="w-14 shrink-0 font-bold">售出</dt>
                                                <dd className="font-bold">
                                                    {l.sold
                                                        ? `數量 ${formatQty(l.sold.qty)}　重量 ${formatWeight(l.sold.weight)} 斤${l.sold.negative ? "（負數）" : ""}`
                                                        : "回貨送出後計算"}
                                                </dd>
                                            </div>
                                        </dl>
                                    </div>
                                ))}
                            </section>
                        );
                    })
                )}
                <p className="text-xl text-stone-800">沒有填的品項不會顯示在這裡，列印版會列出全部品項。</p>

                <section className={cn(S_CARD, "space-y-4")} aria-label="簽名確認">
                    <h2 className="text-2xl font-extrabold text-stone-900">簽名確認</h2>
                    <div>
                        <p className="text-xl font-bold text-stone-900">出貨人簽名（{rec.outByName ?? "—"}）</p>
                        {rec.outSignatureDataUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={rec.outSignatureDataUrl} alt="出貨人簽名" className="mt-1 h-32 max-w-full rounded-xl border-2 border-stone-300 bg-white object-contain" />
                        ) : (
                            <p className="text-xl text-stone-800">尚未送出</p>
                        )}
                    </div>
                    <div>
                        <p className="text-xl font-bold text-stone-900">點收人：{rec.outReceiverName ?? "—"}</p>
                    </div>
                    <div>
                        <p className="text-xl font-bold text-stone-900">回貨點收人簽名（{rec.backByName ?? "—"}）</p>
                        {rec.backSignatureDataUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={rec.backSignatureDataUrl} alt="回貨點收人簽名" className="mt-1 h-32 max-w-full rounded-xl border-2 border-stone-300 bg-white object-contain" />
                        ) : (
                            <p className="text-xl text-stone-800">尚未送出</p>
                        )}
                    </div>
                    <div className="border-t-2 border-stone-200 pt-3">
                        <p className="text-xl font-bold text-stone-900">備註</p>
                        <p className={cn("mt-1 whitespace-pre-wrap break-words text-xl [overflow-wrap:anywhere]", note.isEmpty ? "text-stone-800" : "text-stone-900")}>
                            {note.text}
                        </p>
                    </div>
                </section>
            </div>

            {/* ===== 列印版（紙本格式，A4 一頁） ===== */}
            <div className="shp hidden print:block">
                <h1>洪記軒滷味　{rec.location.name}　出貨／回貨統計表</h1>
                <div className="meta">
                    <span>日期：{dateLabel}</span>
                    <span>天氣：{rec.weather || "　　　　"}</span>
                    <span>重量單位：斤</span>
                </div>
                <table>
                    <colgroup>
                        <col style={{ width: "5%" }} />
                        <col style={{ width: "19%" }} />
                        <col span={6} />
                    </colgroup>
                    <thead>
                        <tr>
                            <th rowSpan={2}>#</th>
                            <th rowSpan={2}>品項</th>
                            <th colSpan={2} className="g">出貨</th>
                            <th colSpan={2} className="g">回貨</th>
                            <th colSpan={2} className="g">售出（出貨－回貨）</th>
                        </tr>
                        <tr>
                            <th className="g">數量</th>
                            <th>重量</th>
                            <th className="g">數量</th>
                            <th>重量</th>
                            <th className="g">數量</th>
                            <th>重量</th>
                        </tr>
                    </thead>
                    <tbody>
                        {SHIPMENT_GROUP_ORDER.map((g) => (
                            <PrintGroup key={g} title={SHIPMENT_GROUP_LABELS[g]} lines={lines.filter((l) => l.group === g)} />
                        ))}
                    </tbody>
                </table>
                <div className="sign">
                    <div>
                        出貨人：
                        <div className="line">
                            {rec.outSignatureDataUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={rec.outSignatureDataUrl} alt="出貨人簽名" />
                            ) : null}
                        </div>
                    </div>
                    <div>
                        點收人：
                        <div className="line">{rec.outReceiverName ?? ""}</div>
                    </div>
                    <div>
                        回貨點收：
                        <div className="line">
                            {rec.backSignatureDataUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={rec.backSignatureDataUrl} alt="回貨點收人簽名" />
                            ) : null}
                        </div>
                    </div>
                </div>
                <div className="note">備註：{note.isEmpty ? "無" : note.text}</div>
            </div>
        </div>
    );
}

function PrintGroup({ title, lines }: { title: string; lines: ShipmentLine[] }) {
    return (
        <>
            <tr className="sec">
                <td colSpan={8}>{title}</td>
            </tr>
            {lines.map((l) => (
                <PrintRow key={l.code} line={l} />
            ))}
        </>
    );
}
