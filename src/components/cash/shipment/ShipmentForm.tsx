"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { CircleCheck, Info, RotateCcw, TriangleAlert } from "lucide-react";
import { submitShipment, type SubmitShipmentResult } from "@/app/actions/shipment";
import { CASH_MODE_HREFS, formatDateWithWeekday, formatMonthDayWeekday } from "@/lib/cash-ui";
import {
    RECEIVER_NAME_MAX,
    SHIPMENT_NOTE_MAX,
    WEATHER_MAX,
    computeSold,
    countFilledFixed,
    draftHasContent,
    emptyDraft,
    findUnsentDrafts,
    formatQty,
    formatWeight,
    parseDraft,
    parseShipmentNumber,
    rowSummaryText,
    sanitizeQtyInput,
    sanitizeWeightInput,
    shipmentDraftKey,
    validateShipmentRows,
    type ShipmentDraft,
    type ShipmentDraftField,
    type ShipmentPhase,
    type ShipmentRow,
    type UnsentDraft,
} from "@/lib/shipment-logic";
import {
    SHIPMENT_GROUP_LABELS,
    SHIPMENT_GROUP_ORDER,
    SHIPMENT_OTHER_CODES,
    SHIPMENT_OTHER_NAME_MAX,
    itemsForLocation,
    shipmentRowNumber,
    type ShipmentGroup,
} from "@/lib/shipment-items";
import { cn } from "@/lib/utils";
import SignaturePad from "../SignaturePad";
import CashConfirmDialog from "../CashConfirmDialog";
import {
    S_BTN_PRIMARY,
    S_BTN_PRIMARY_DIALOG,
    S_BTN_SECONDARY,
    S_BTN_SECONDARY_DIALOG,
    S_CARD,
    S_INPUT,
    S_INPUT_ERR,
    S_LABEL,
} from "./ship-ui";

export type SavedPhase = {
    rows: ShipmentRow[];
    /** 台北時間 YYYY-MM-DD HH:mm */
    submittedAtLabel: string;
    receiverName?: string;
};

export type ShipmentInitial = {
    weather: string;
    note: string;
    out: SavedPhase | null;
    back: SavedPhase | null;
};

type Props = {
    /** 這張表的日期 YYYY-MM-DD；平常等於 today，補送前幾天的草稿時是那一天 */
    date: string;
    today: string; // YYYY-MM-DD（台北）
    userId: string;
    locationId: string;
    locationName: string;
    /** 一進來先開哪個分頁（補送連結會指定） */
    initialPhase?: ShipmentPhase;
    initial: ShipmentInitial;
};

type FormState = {
    items: Record<string, ShipmentDraftField>;
    otherNames: Record<string, string>;
    weather: string;
    note: string;
    receiverName: string;
    signature: string | null;
};

type CardDef = { code: string; name: string; group: ShipmentGroup; hint?: string };

const PHASE_LABEL: Record<ShipmentPhase, string> = { out: "出廚房（出貨）", back: "回廚房（回貨）" };
const PHASE_SHORT: Record<ShipmentPhase, string> = { out: "出貨", back: "回貨" };
const PHASES: readonly ShipmentPhase[] = ["out", "back"];
const OTHER_CODES: readonly string[] = SHIPMENT_OTHER_CODES;

function rowToField(r: ShipmentRow | undefined): ShipmentDraftField {
    return {
        qty: r?.qty === null || r?.qty === undefined ? "" : formatQty(r.qty),
        weight: r?.weight === null || r?.weight === undefined ? "" : formatWeight(r.weight),
    };
}

/** 一個階段的初始表單：已送出過就預填已送出的內容（方便修正），否則空白。簽名不預填，重送要重簽。 */
function initialForm(phase: ShipmentPhase, initial: ShipmentInitial, allCodes: readonly string[]): FormState {
    const saved = phase === "out" ? initial.out : initial.back;
    const byCode = new Map((saved?.rows ?? []).map((r) => [r.code, r]));
    const items: Record<string, ShipmentDraftField> = {};
    for (const code of allCodes) items[code] = rowToField(byCode.get(code));
    // 回貨的自填品名預設沿用出貨填的品名，省得再打一次
    const outByCode = new Map((initial.out?.rows ?? []).map((r) => [r.code, r]));
    const otherNames: Record<string, string> = {};
    for (const code of SHIPMENT_OTHER_CODES) {
        otherNames[code] = byCode.get(code)?.name ?? (phase === "back" ? outByCode.get(code)?.name : undefined) ?? "";
    }
    return {
        items,
        otherNames,
        weather: initial.weather,
        note: initial.note,
        receiverName: phase === "out" ? (saved?.receiverName ?? "") : "",
        signature: null,
    };
}

function formFromDraft(d: ShipmentDraft, base: FormState): FormState {
    const items = { ...base.items };
    for (const [code, f] of Object.entries(d.items)) if (code in items) items[code] = f;
    return {
        items,
        otherNames: { ...base.otherNames, ...d.otherNames },
        weather: d.weather,
        note: d.note,
        receiverName: d.receiverName,
        signature: d.signature,
    };
}

function toDraft(f: FormState): ShipmentDraft {
    return {
        ...emptyDraft(),
        items: f.items,
        otherNames: f.otherNames,
        weather: f.weather,
        note: f.note,
        receiverName: f.receiverName,
        signature: f.signature,
        savedAt: Date.now(),
    };
}

/** 偵測虛擬鍵盤是否開啟（visualViewport 比看過的最大高度矮很多）；開啟時收起固定列，避免擋住正在填的欄位。 */
function useKeyboardOpen(): boolean {
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const vv = window.visualViewport;
        if (!vv) return;
        let baseline = vv.height;
        let lastWidth = window.innerWidth;
        const check = () => {
            if (window.innerWidth !== lastWidth) {
                lastWidth = window.innerWidth;
                baseline = vv.height; // 轉向：重新取基準
            }
            baseline = Math.max(baseline, vv.height);
            setOpen(baseline - vv.height > 150);
        };
        vv.addEventListener("resize", check);
        check();
        return () => vv.removeEventListener("resize", check);
    }, []);
    return open;
}

type RowCheck = {
    rows: ShipmentRow[];
    /** code -> 錯誤訊息 */
    errors: Record<string, string>;
    firstErrorCode: string | null;
};

/** 把表單文字轉成要送出的列，同時收集每一個品項的錯誤。 */
function collectRows(form: FormState, allCodes: readonly string[]): RowCheck {
    const rows: ShipmentRow[] = [];
    const errors: Record<string, string> = {};
    let firstErrorCode: string | null = null;
    const fail = (code: string, msg: string) => {
        errors[code] = errors[code] ? `${errors[code]}；${msg}` : msg;
        if (!firstErrorCode) firstErrorCode = code;
    };
    for (const code of allCodes) {
        const f = form.items[code] ?? { qty: "", weight: "" };
        const q = parseShipmentNumber(f.qty, "qty");
        const w = parseShipmentNumber(f.weight, "weight");
        if ("error" in q) fail(code, `數量：${q.error}`);
        if ("error" in w) fail(code, `重量：${w.error}`);
        const qty = "error" in q || q.empty ? null : q.value;
        const weight = "error" in w || w.empty ? null : w.value;
        if (qty === null && weight === null) continue;
        const isOther = OTHER_CODES.includes(code);
        const name = isOther ? (form.otherNames[code] ?? "").trim() : undefined;
        if (isOther && !name) fail(code, "有填數字，請補上品名");
        rows.push({ code, name, qty, weight });
    }
    return { rows, errors, firstErrorCode };
}

function FieldError({ children }: { children: React.ReactNode }) {
    return (
        <p className="mt-2 flex items-start gap-2 text-xl font-bold text-red-900">
            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
            {children}
        </p>
    );
}

export default function ShipmentForm({ date, today, userId, locationId, locationName, initialPhase = "out", initial }: Props) {
    const fixedItems = useMemo(() => itemsForLocation(locationId), [locationId]);
    const fixedCodes = useMemo(() => fixedItems.map((i) => i.code), [fixedItems]);
    const allCodes = useMemo(() => [...fixedCodes, ...SHIPMENT_OTHER_CODES], [fixedCodes]);

    const [phase, setPhase] = useState<ShipmentPhase>(initialPhase);
    const [saved, setSaved] = useState<{ out: SavedPhase | null; back: SavedPhase | null }>({
        out: initial.out,
        back: initial.back,
    });
    const [forms, setForms] = useState<Record<ShipmentPhase, FormState>>(() => ({
        out: initialForm("out", initial, allCodes),
        back: initialForm("back", initial, allCodes),
    }));
    const formsRef = useRef(forms);
    const [restored, setRestored] = useState<Record<ShipmentPhase, number | null>>({ out: null, back: null });
    const [errors, setErrors] = useState<Record<string, string>>({});
    // 送出被擋下的原因。畫在固定底部列（送出鈕正上方）：表單很長，畫在頁首的話
    // 人在最下面簽名時完全看不到，會以為已經送出（2026-12-19 現場就是這樣漏掉紀錄）。
    const [submitBlocked, setSubmitBlocked] = useState<string | null>(null);
    const [receiverError, setReceiverError] = useState(false);
    const [signatureError, setSignatureError] = useState(false);
    /** 有改過但還沒送出（含還原的草稿） */
    const [dirty, setDirty] = useState<Record<ShipmentPhase, boolean>>({ out: false, back: false });
    const [unsent, setUnsent] = useState<UnsentDraft[]>([]);
    const [okMessage, setOkMessage] = useState<string | null>(null);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [pendingRows, setPendingRows] = useState<ShipmentRow[]>([]);
    const [isPending, startTransition] = useTransition();
    const [submitError, setSubmitError] = useState<string | null>(null);
    const keyboardOpen = useKeyboardOpen();
    const formRef = useRef<HTMLDivElement | null>(null);
    const timers = useRef<Record<ShipmentPhase, number | undefined>>({ out: undefined, back: undefined });
    const composing = useRef(false);

    const keyFor = (p: ShipmentPhase) => shipmentDraftKey(userId, locationId, date, p);
    const isCatchUp = date !== today;

    // 1. 掛載後從 localStorage 還原兩個階段的草稿
    useEffect(() => {
        const nextForms = { ...formsRef.current };
        const nextRestored: Record<ShipmentPhase, number | null> = { out: null, back: null };
        for (const p of PHASES) {
            try {
                const d = parseDraft(window.localStorage.getItem(keyFor(p)));
                if (d && draftHasContent(d)) {
                    nextForms[p] = formFromDraft(d, initialForm(p, initial, allCodes));
                    nextRestored[p] = d.savedAt;
                }
            } catch {
                // localStorage 被封鎖（隱私模式）就當沒有草稿
            }
        }
        formsRef.current = nextForms;
        setForms(nextForms);
        setRestored(nextRestored);
        setDirty({ out: nextRestored.out !== null, back: nextRestored.back !== null });
        // 補送頁開著時，草稿都屬於那一天；只有在今天的頁面才提醒前幾天沒送出的
        if (!isCatchUp) {
            try {
                const ls = window.localStorage;
                const entries = Array.from({ length: ls.length }, (_, i) => ls.key(i))
                    .filter((k): k is string => k !== null)
                    .map((k) => [k, ls.getItem(k)] as const);
                setUnsent(findUnsentDrafts(entries, userId, locationId, today));
            } catch {
                // 同上：讀不到就不提醒
            }
        }
        const t = timers.current;
        return () => {
            for (const p of PHASES) window.clearTimeout(t[p]);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function scheduleSave(p: ShipmentPhase, f: FormState) {
        window.clearTimeout(timers.current[p]);
        timers.current[p] = window.setTimeout(() => {
            try {
                const d = toDraft(f);
                if (draftHasContent(d)) window.localStorage.setItem(keyFor(p), JSON.stringify(d));
                else window.localStorage.removeItem(keyFor(p));
            } catch {
                // quota / 隱私模式：草稿功能失效但不影響填寫
            }
        }, 300);
    }

    function clearDraftFor(p: ShipmentPhase) {
        window.clearTimeout(timers.current[p]);
        try {
            window.localStorage.removeItem(keyFor(p));
        } catch {
            // ignore
        }
    }

    function update(p: ShipmentPhase, fn: (f: FormState) => FormState) {
        const next = fn(formsRef.current[p]);
        formsRef.current = { ...formsRef.current, [p]: next };
        setForms(formsRef.current);
        setDirty((d) => (d[p] ? d : { ...d, [p]: true }));
        setSubmitBlocked(null);
        setOkMessage(null);
        scheduleSave(p, next);
    }

    function clearProblems() {
        setSubmitBlocked(null);
        setErrors({});
        setReceiverError(false);
        setSignatureError(false);
    }

    const form = forms[phase];
    const savedOut = saved.out;
    const outByCode = useMemo(() => new Map((savedOut?.rows ?? []).map((r) => [r.code, r])), [savedOut]);

    const filledFixed = countFilledFixed(form.items, fixedCodes);
    const filledOther = SHIPMENT_OTHER_CODES.filter((c) => {
        const f = form.items[c];
        return f && (f.qty.trim() !== "" || f.weight.trim() !== "");
    }).length;

    function setField(code: string, field: "qty" | "weight", raw: string) {
        const value = composing.current ? raw : field === "qty" ? sanitizeQtyInput(raw) : sanitizeWeightInput(raw);
        update(phase, (f) => ({
            ...f,
            items: { ...f.items, [code]: { ...(f.items[code] ?? { qty: "", weight: "" }), [field]: value } },
        }));
        if (errors[code]) {
            setErrors((e) => {
                const n = { ...e };
                delete n[code];
                return n;
            });
        }
    }

    // 鍵盤的「下一個」（Android Enter / Next）：跳到畫面上的下一格；最後一格就收鍵盤
    function handleEnter(e: React.KeyboardEvent<HTMLInputElement>) {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const list = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>("[data-ship-input]") ?? []);
        const i = list.indexOf(e.currentTarget);
        const next = list[i + 1];
        if (next) next.focus();
        else e.currentTarget.blur();
    }

    // 聚焦時全選（沿用 form/selectOnFocus.ts 的作法：焦點還在這一格才選，避免快速切換時搶焦點）
    function selectAll(e: React.FocusEvent<HTMLInputElement>) {
        const el = e.currentTarget;
        requestAnimationFrame(() => {
            if (document.activeElement === el) el.select();
        });
    }

    function numberInput(code: string, field: "qty" | "weight", label: string, hasError: boolean) {
        const value = form.items[code]?.[field] ?? "";
        const id = `ship-${phase}-${code}-${field}`;
        return (
            <div>
                <label htmlFor={id} className={S_LABEL}>
                    {label}
                </label>
                <input
                    id={id}
                    data-ship-input
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="next"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="0"
                    value={value}
                    aria-invalid={hasError || undefined}
                    onChange={(e) => setField(code, field, e.target.value)}
                    onCompositionStart={() => {
                        composing.current = true;
                    }}
                    onCompositionEnd={(e) => {
                        composing.current = false;
                        setField(code, field, e.currentTarget.value);
                    }}
                    onKeyDown={handleEnter}
                    onFocus={selectAll}
                    className={cn(S_INPUT, hasError && S_INPUT_ERR)}
                />
            </div>
        );
    }

    function backParsed(code: string) {
        const f = form.items[code];
        if (!f) return null;
        const q = parseShipmentNumber(f.qty, "qty");
        const w = parseShipmentNumber(f.weight, "weight");
        const qty = "error" in q || q.empty ? null : q.value;
        const weight = "error" in w || w.empty ? null : w.value;
        if (qty === null && weight === null) return null;
        return { qty, weight };
    }

    function renderCard(def: CardDef) {
        const code = def.code;
        const isOther = def.group === "other";
        const err = errors[code];
        const out = outByCode.get(code);
        const n = shipmentRowNumber(code);
        const back = phase === "back" ? backParsed(code) : null;
        const sold = phase === "back" && savedOut && back ? computeSold(out ?? null, back) : null;
        return (
            <section
                key={code}
                id={`ship-card-${code}`}
                aria-label={isOther ? `自填品項 ${OTHER_CODES.indexOf(code) + 1}` : def.name}
                className={cn(S_CARD, err && "border-red-800")}
            >
                {isOther ? (
                    <div>
                        <label htmlFor={`ship-${phase}-${code}-name`} className={S_LABEL}>
                            品名（自己填，最多 {SHIPMENT_OTHER_NAME_MAX} 字）
                        </label>
                        <input
                            id={`ship-${phase}-${code}-name`}
                            data-ship-input
                            type="text"
                            enterKeyHint="next"
                            autoComplete="off"
                            maxLength={SHIPMENT_OTHER_NAME_MAX}
                            placeholder="例如：滷鵪鶉蛋"
                            value={form.otherNames[code] ?? ""}
                            onChange={(e) =>
                                update(phase, (f) => ({ ...f, otherNames: { ...f.otherNames, [code]: e.target.value } }))
                            }
                            onKeyDown={handleEnter}
                            onFocus={selectAll}
                            className={S_INPUT}
                        />
                    </div>
                ) : (
                    <div className="flex items-baseline justify-between gap-3">
                        <h3 className="text-2xl font-extrabold text-stone-900">{def.name}</h3>
                        {n ? <span className="shrink-0 text-xl text-stone-800">{n}</span> : null}
                    </div>
                )}
                {def.hint ? <p className="mt-1 text-xl text-amber-950">{def.hint}</p> : null}

                {phase === "back" && savedOut && (!isOther || out) ? (
                    <p className="mt-2 rounded-xl bg-stone-100 px-3 py-2 text-xl text-stone-900">
                        出貨：
                        {out ? (
                            <>
                                數量 <b>{formatQty(out.qty)}</b>　重量 <b>{formatWeight(out.weight)}</b> 斤
                            </>
                        ) : (
                            "沒有填"
                        )}
                    </p>
                ) : null}

                <div className="mt-3 grid grid-cols-2 gap-3">
                    {numberInput(code, "qty", "數量", !!err)}
                    {numberInput(code, "weight", "重量（斤）", !!err)}
                </div>

                {err ? (
                    <p role="alert" className="mt-2 flex items-start gap-2 text-xl font-bold text-red-900">
                        <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        {err}
                    </p>
                ) : null}

                {sold ? (
                    <p
                        data-sold={sold.negative ? "negative" : "ok"}
                        className={cn(
                            "mt-3 flex items-start gap-2 rounded-xl border-2 px-3 py-2 text-xl font-bold",
                            sold.negative
                                ? "border-red-800 bg-red-50 text-red-900"
                                : "border-emerald-800 bg-emerald-50 text-emerald-900",
                        )}
                    >
                        {sold.negative ? (
                            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        ) : (
                            <CircleCheck className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                            售出：數量 {formatQty(sold.qty)}　重量 {formatWeight(sold.weight)} 斤
                            {sold.negative ? "（變成負數，回貨比出貨多，請再確認）" : ""}
                        </span>
                    </p>
                ) : null}
            </section>
        );
    }

    function handleSubmitClick() {
        setOkMessage(null);
        setSubmitError(null);
        const check = collectRows(form, allCodes);
        const problems: string[] = [];
        if (check.firstErrorCode) problems.push("有品項的數字或品名需要修正（紅色框）");
        const noReceiver = phase === "out" && form.receiverName.trim() === "";
        const noSignature = !form.signature;
        if (noReceiver) problems.push("請填寫點收人姓名");
        if (noSignature) problems.push(phase === "out" ? "請出貨人簽名" : "請回貨點收人簽名");
        if (!check.firstErrorCode && check.rows.length === 0) problems.push("請至少填寫一個品項");
        if (!check.firstErrorCode && check.rows.length > 0) {
            // 與 server 同一套驗證，client 先擋一次
            const v = validateShipmentRows(check.rows);
            if (!v.ok) problems.push(v.error);
        }
        setErrors(check.errors);
        setReceiverError(noReceiver);
        setSignatureError(noSignature);
        if (problems.length > 0) {
            setSubmitBlocked(problems.join("。") + "。");
            const target = check.firstErrorCode
                ? document.getElementById(`ship-card-${check.firstErrorCode}`)
                : document.getElementById("ship-sign-area");
            window.setTimeout(() => target?.scrollIntoView({ block: "center", behavior: "smooth" }), 0);
            return;
        }
        setSubmitBlocked(null);
        setPendingRows(check.rows);
        setConfirmOpen(true);
    }

    function handleConfirm() {
        const p = phase;
        const f = formsRef.current[p];
        setSubmitError(null);
        startTransition(async () => {
            let res: SubmitShipmentResult;
            try {
                res = await submitShipment({
                    phase: p,
                    date,
                    items: pendingRows,
                    weather: f.weather,
                    note: f.note,
                    signatureDataUrl: f.signature ?? "",
                    receiverName: f.receiverName,
                });
            } catch (e) {
                // 登入過期時的 redirect 也是用丟例外實作的，要交還給 Next
                unstable_rethrow(e);
                // 斷線：不接住的話整頁會變成英文錯誤畫面。重送是覆蓋同一筆，不會重複。
                setSubmitError(
                    "連線中斷，沒有收到存檔結果。內容還留在這支手機裡，請確認網路後再按一次「確認送出」（不會重複記）。一直不行的話，請重新整理頁面再送。",
                );
                return;
            }
            if (!res.success) {
                setSubmitError(res.error);
                return;
            }
            clearDraftFor(p);
            setRestored((r) => ({ ...r, [p]: null }));
            setDirty((d) => ({ ...d, [p]: false }));
            setSaved((s) => ({
                ...s,
                [p]: {
                    rows: pendingRows,
                    submittedAtLabel: res.submittedAt,
                    receiverName: p === "out" ? f.receiverName.trim() : undefined,
                } satisfies SavedPhase,
            }));
            setConfirmOpen(false);
            setSubmitError(null);
            setOkMessage(`${isCatchUp ? `${formatMonthDayWeekday(date)} ` : ""}${PHASE_SHORT[p]}已送出（${res.itemCount} 項${res.overwritten ? "，已覆蓋原本的內容" : ""}）`);
            window.scrollTo({ top: 0, behavior: "smooth" });
        });
    }

    function handleDiscardDraft() {
        const p = phase;
        clearDraftFor(p);
        const fresh = initialForm(p, { ...initial, out: saved.out, back: saved.back }, allCodes);
        formsRef.current = { ...formsRef.current, [p]: fresh };
        setForms(formsRef.current);
        setRestored((r) => ({ ...r, [p]: null }));
        setDirty((d) => ({ ...d, [p]: false }));
        clearProblems();
    }

    /** 確認框被關掉（取消、點旁邊）：明講還沒存。送出成功時是直接 setConfirmOpen(false)，不會走到這裡。 */
    function handleConfirmOpenChange(next: boolean) {
        setConfirmOpen(next);
        if (!next) {
            setSubmitError(null);
            setSubmitBlocked(`要存檔請按「${submitLabel}」，再按「確認送出」。`);
        }
    }

    const grouped = SHIPMENT_GROUP_ORDER.map((g) => ({
        group: g,
        title: SHIPMENT_GROUP_LABELS[g],
        defs:
            g === "other"
                ? SHIPMENT_OTHER_CODES.map((code, i): CardDef => ({ code, name: `自填 ${i + 1}`, group: "other" }))
                : fixedItems.filter((i) => i.group === g).map((i): CardDef => ({ code: i.code, name: i.name, group: i.group, hint: i.hint })),
    }));

    const alreadySubmitted = !!saved[phase];
    const submitLabel = alreadySubmitted ? `重送${PHASE_SHORT[phase]}` : `送出${PHASE_SHORT[phase]}`;
    const sent = alreadySubmitted && !dirty[phase];
    const sentLabel = sent ? `已送出 ${saved[phase]!.submittedAtLabel.slice(11)}` : alreadySubmitted ? "修改還沒送出" : "尚未送出";
    const total = fixedCodes.length;
    const pct = total > 0 ? Math.round((filledFixed / total) * 100) : 0;

    return (
        <div ref={formRef} className={cn("space-y-4 px-4 pt-4 md:pt-6", submitBlocked ? "pb-96 md:pb-80" : "pb-48 md:pb-40")}>
            {isCatchUp ? (
                <div className="rounded-2xl border-2 border-amber-800 bg-amber-100 p-4 text-xl text-amber-950">
                    <p className="flex items-start gap-2 font-bold">
                        <Info className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        正在補送 {formatMonthDayWeekday(date)} 的資料，不是今天的。
                    </p>
                    <Link href={CASH_MODE_HREFS.shipment.entry} className={cn(S_BTN_SECONDARY, "mt-3 w-full")}>
                        回到今天
                    </Link>
                </div>
            ) : null}
            {unsent.length > 0 ? (
                <div role="status" className="rounded-2xl border-2 border-red-800 bg-red-50 p-4 text-xl text-red-900">
                    <p className="flex items-start gap-2 font-bold">
                        <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        這支手機有以前填好、還沒送出的資料：
                    </p>
                    {unsent.map((u) => (
                        <Link
                            key={`${u.date}:${u.phase}`}
                            href={`${CASH_MODE_HREFS.shipment.entry}?date=${u.date}&phase=${u.phase}`}
                            className={cn(S_BTN_SECONDARY, "mt-3 w-full py-2 text-center")}
                        >
                            補送 {formatMonthDayWeekday(u.date)} {PHASE_SHORT[u.phase]}（{u.itemCount} 項）
                        </Link>
                    ))}
                </div>
            ) : null}
            {/* 兩個大分頁：出廚房 / 回廚房 */}
            <div role="tablist" aria-label="出貨或回貨" className="grid grid-cols-2 gap-2">
                {PHASES.map((p) => {
                    const active = p === phase;
                    const s = saved[p];
                    return (
                        <button
                            key={p}
                            type="button"
                            role="tab"
                            id={`ship-tab-${p}`}
                            aria-selected={active}
                            aria-controls="ship-panel"
                            onClick={() => {
                                setPhase(p);
                                setOkMessage(null);
                                clearProblems();
                            }}
                            className={cn(
                                "flex min-h-20 flex-col items-center justify-center rounded-2xl border-2 px-2 py-2 text-center transition-colors duration-150 motion-reduce:transition-none",
                                active
                                    ? "border-amber-900 bg-amber-900 text-white"
                                    : "border-stone-600 bg-white text-stone-900 active:bg-stone-200",
                            )}
                        >
                            <span className="text-xl font-extrabold leading-tight">{PHASE_LABEL[p]}</span>
                            <span
                                className={cn(
                                    "mt-0.5 text-xl font-bold leading-tight",
                                    active ? "text-white" : s ? "text-emerald-900" : "text-stone-800",
                                )}
                            >
                                {s ? `已送出 ${s.submittedAtLabel.slice(11)}` : "尚未送出"}
                            </span>
                        </button>
                    );
                })}
            </div>

            <div id="ship-panel" role="tabpanel" aria-labelledby={`ship-tab-${phase}`} className="space-y-4">
                {okMessage ? (
                    <p
                        role="status"
                        className="flex items-start gap-2 rounded-2xl border-2 border-emerald-800 bg-emerald-50 p-4 text-xl font-bold text-emerald-900"
                    >
                        <CircleCheck className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        {okMessage}
                    </p>
                ) : null}
                {restored[phase] ? (
                    <div className="rounded-2xl border-2 border-amber-800 bg-amber-100 p-4 text-xl text-amber-950">
                        <p className="flex items-start gap-2 font-bold">
                            <Info className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                            已還原上次還沒送出的內容
                        </p>
                        <button type="button" onClick={handleDiscardDraft} className={cn(S_BTN_SECONDARY, "mt-3 w-full")}>
                            <RotateCcw className="h-6 w-6" aria-hidden="true" />
                            放棄這份，重新開始
                        </button>
                    </div>
                ) : null}
                {phase === "back" && !savedOut ? (
                    <p className="flex items-start gap-2 rounded-2xl border-2 border-amber-800 bg-amber-100 p-4 text-xl font-bold text-amber-950">
                        <Info className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        出貨還沒有送出，所以算不出售出。回貨可以先填、先送出，之後再補出貨。
                    </p>
                ) : null}
                {alreadySubmitted ? (
                    <p className="flex items-start gap-2 rounded-2xl border-2 border-stone-600 bg-white p-4 text-xl text-stone-900">
                        <Info className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                        {PHASE_SHORT[phase]}{isCatchUp ? "那天" : "今天"}已送出過，現在顯示的是已送出的內容。修改後再送出會覆蓋，並需要重新簽名。
                    </p>
                ) : null}

                {/* 表頭：日期、攤位、天氣 */}
                <section className={S_CARD} aria-label="表頭">
                    <p className="text-2xl font-extrabold text-stone-900">{formatDateWithWeekday(date)}</p>
                    <p className="mt-1 text-xl text-stone-900">
                        洪記軒滷味　<b>{locationName}</b>
                    </p>
                    <p className="text-xl text-stone-900">重量單位：斤</p>
                    <div className="mt-3">
                        <label htmlFor={`ship-${phase}-weather`} className={S_LABEL}>
                            天氣
                        </label>
                        <input
                            id={`ship-${phase}-weather`}
                            data-ship-input
                            type="text"
                            enterKeyHint="next"
                            autoComplete="off"
                            maxLength={WEATHER_MAX}
                            placeholder="例如：晴天、下雨"
                            value={form.weather}
                            onChange={(e) => update(phase, (f) => ({ ...f, weather: e.target.value }))}
                            onKeyDown={handleEnter}
                            onFocus={selectAll}
                            className={S_INPUT}
                        />
                    </div>
                </section>

                {grouped.map(({ group, title, defs }) => (
                    <div key={group} className="space-y-3">
                        <h2 className="rounded-2xl bg-stone-900 px-4 py-3 text-2xl font-extrabold text-white">
                            {title}
                            {group !== "other" ? <span className="ml-2 text-xl font-bold">（{defs.length} 項）</span> : null}
                        </h2>
                        {defs.map((d) => renderCard(d))}
                    </div>
                ))}

                {/* 備註 */}
                <section className={S_CARD} aria-label="備註">
                    <label htmlFor={`ship-${phase}-note`} className={S_LABEL}>
                        備註（可不填）
                    </label>
                    <textarea
                        id={`ship-${phase}-note`}
                        rows={3}
                        maxLength={SHIPMENT_NOTE_MAX}
                        value={form.note}
                        onChange={(e) => update(phase, (f) => ({ ...f, note: e.target.value }))}
                        className={cn(S_INPUT, "h-auto min-h-28 py-3 text-[22px] font-normal leading-snug")}
                    />
                </section>

                {/* 簽名 */}
                <section id="ship-sign-area" className={cn(S_CARD, "space-y-4")} aria-label="簽名確認">
                    <h2 className="text-2xl font-extrabold text-stone-900">簽名確認</h2>
                    {phase === "out" ? (
                        <div>
                            <label htmlFor="ship-out-receiver" className={S_LABEL}>
                                點收人姓名
                            </label>
                            <input
                                id="ship-out-receiver"
                                data-ship-input
                                type="text"
                                enterKeyHint="done"
                                autoComplete="off"
                                maxLength={RECEIVER_NAME_MAX}
                                placeholder="收貨的人"
                                value={form.receiverName}
                                aria-invalid={receiverError || undefined}
                                onChange={(e) => {
                                    update("out", (f) => ({ ...f, receiverName: e.target.value }));
                                    setReceiverError(false);
                                }}
                                onKeyDown={handleEnter}
                                onFocus={selectAll}
                                className={cn(S_INPUT, receiverError && S_INPUT_ERR)}
                            />
                            {receiverError ? <FieldError>還沒填點收人姓名</FieldError> : null}
                        </div>
                    ) : null}
                    <div>
                        <SignaturePad
                            large
                            label={phase === "out" ? "出貨人簽名" : "回貨點收人簽名"}
                            value={form.signature}
                            onChange={(v) => {
                                update(phase, (f) => ({ ...f, signature: v || null }));
                                setSignatureError(false);
                            }}
                        />
                        {signatureError ? <FieldError>還沒簽名</FieldError> : null}
                    </div>
                    {sent ? null : (
                        <p className="text-xl font-bold text-stone-900">簽完名還沒存檔，請按下面的「{submitLabel}」。</p>
                    )}
                </section>
            </div>

            {/* 固定在底部：進度 + 送出。手機要避開底部分頁（高 4rem）與安全區，鍵盤開啟時收起 */}
            <div
                role="region"
                aria-label="進度與送出"
                className={cn(
                    "fixed inset-x-0 z-30 border-t-2 border-stone-400 bg-white print:hidden",
                    "bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] md:bottom-0 md:pb-[env(safe-area-inset-bottom,0px)]",
                    keyboardOpen && "hidden",
                )}
            >
                <div className="mx-auto max-w-3xl px-4 pb-2 pt-2">
                    {submitBlocked ? (
                        <p
                            role="alert"
                            className="mb-2 flex items-start gap-2 rounded-xl border-2 border-red-800 bg-red-50 p-3 text-xl font-bold leading-snug text-red-900"
                        >
                            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
                            <span>還沒送出：{submitBlocked}</span>
                        </p>
                    ) : null}
                    <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                            <p className="text-xl font-extrabold leading-tight text-stone-900">
                                已填 {filledFixed}／{total} 項{filledOther > 0 ? `＋自填 ${filledOther}` : ""}
                            </p>
                            <p data-sent={sent} className={cn("text-xl font-bold leading-tight", sent ? "text-emerald-900" : "text-red-900")}>
                                {sentLabel}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={handleSubmitClick}
                            disabled={isPending}
                            className={cn(S_BTN_PRIMARY, "shrink-0 px-5")}
                        >
                            {submitLabel}
                        </button>
                    </div>
                    <div
                        role="progressbar"
                        aria-label="已填進度"
                        aria-valuemin={0}
                        aria-valuemax={total}
                        aria-valuenow={filledFixed}
                        className="mt-2 h-2 overflow-hidden rounded-full bg-stone-300"
                    >
                        <div className="h-full bg-amber-900" style={{ width: `${pct}%` }} />
                    </div>
                </div>
            </div>

            <CashConfirmDialog
                open={confirmOpen}
                onOpenChange={handleConfirmOpenChange}
                title={`確認送出${PHASE_SHORT[phase]}？`}
                confirmLabel="確認送出"
                pendingLabel="送出中…"
                pending={isPending}
                onConfirm={handleConfirm}
                confirmClassName={S_BTN_PRIMARY_DIALOG}
                cancelClassName={S_BTN_SECONDARY_DIALOG}
            >
                {submitError ? (
                    <p role="alert" className="mb-3 rounded-xl border-2 border-red-800 bg-red-50 p-3 text-xl font-bold leading-snug text-red-900">
                        {submitError}
                    </p>
                ) : null}
                <p className="mb-2 text-xl text-stone-900">
                    共 {pendingRows.length} 項，核對後按「確認送出」<b>才會存檔</b>。
                </p>
                <ul
                    className={cn("overflow-y-auto rounded-xl border-2 border-stone-300 bg-stone-50 p-2", submitError ? "max-h-[18vh]" : "max-h-[40vh]")}
                    aria-label="送出的品項"
                >
                    {pendingRows.map((r) => {
                        const def = fixedItems.find((i) => i.code === r.code);
                        return (
                            <li
                                key={r.code}
                                className="flex items-baseline justify-between gap-3 border-b border-stone-300 px-2 py-2 text-xl text-stone-900 last:border-b-0"
                            >
                                <span className="min-w-0 break-words font-bold">{r.name ?? def?.name ?? r.code}</span>
                                <span className="shrink-0 text-right tabular-nums">{rowSummaryText(r)}</span>
                            </li>
                        );
                    })}
                </ul>
                {alreadySubmitted ? (
                    <p className="mt-3 text-xl font-bold text-red-900">這會覆蓋{isCatchUp ? "那天" : "今天"}已送出的{PHASE_SHORT[phase]}。</p>
                ) : null}
            </CashConfirmDialog>
        </div>
    );
}
