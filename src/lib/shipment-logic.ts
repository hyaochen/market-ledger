/**
 * 出貨／回貨清點的純函式（T-ML-041）：數字解析、驗證、售出計算、草稿 key、台北日期。
 *
 * - client 表單與 server action 共用同一套規則，所以放在 lib、不 import React / Node-only 模組。
 * - 數字一律用「百分位整數」計算（重量最多 2 位小數），避免 0.1 + 0.2 這類浮點誤差。
 */

import {
    SHIPMENT_FIXED_COUNT,
    SHIPMENT_FIXED_ITEMS,
    SHIPMENT_OTHER_CODES,
    SHIPMENT_OTHER_NAME_MAX,
    fixedItemByCode,
    isKnownShipmentCode,
    isOtherCode,
} from "./shipment-items";

// ── 數字輸入 ─────────────────────────────────────────────────

export const QTY_MAX = 999;
export const WEIGHT_MAX = 999.99;
export const WEIGHT_DECIMALS = 2;

export type ShipmentField = "qty" | "weight";

/** 全形數字與符號轉半形；逗號與全形逗號、句號當小數點（Android 部分輸入法的小數點會變逗號）。 */
export function normalizeDecimalText(raw: string): string {
    let out = "";
    for (const ch of raw) {
        const c = ch.codePointAt(0)!;
        if (c >= 0xff10 && c <= 0xff19) out += String.fromCharCode(c - 0xff10 + 0x30); // 全形 0-9
        else if (ch === "." || ch === "," || ch === "\uff0e" || ch === "\uff0c" || ch === "\u3002" || ch === "\u060c") out += ".";
        else if (c >= 0x30 && c <= 0x39) out += ch;
        // 其他字元（空白、字母、負號）一律丟掉
    }
    return out;
}

/**
 * 輸入框每次變動時的清洗：只留數字與一個小數點，整數最多 3 位、小數最多 maxDecimals 位。
 * 回傳的字串可以直接放回輸入框（保留使用者正在打的「3.」）。
 */
export function sanitizeDecimalInput(raw: string, maxDecimals: number): string {
    const text = normalizeDecimalText(raw);
    const firstDot = text.indexOf(".");
    let intPart = firstDot < 0 ? text : text.slice(0, firstDot);
    let decPart = firstDot < 0 ? null : text.slice(firstDot + 1).replace(/\./g, "");
    intPart = intPart.slice(0, 3);
    if (decPart !== null) decPart = decPart.slice(0, maxDecimals);
    if (maxDecimals <= 0) return intPart;
    return decPart === null ? intPart : `${intPart === "" ? "0" : intPart}.${decPart}`;
}

export function sanitizeQtyInput(raw: string): string {
    return sanitizeDecimalInput(raw, 1);
}

export function sanitizeWeightInput(raw: string): string {
    return sanitizeDecimalInput(raw, WEIGHT_DECIMALS);
}

export type ParsedNumber = { empty: true } | { empty: false; value: number } | { error: string };

/** 把輸入框文字解析成數字；空字串 = 沒填。數量要是 0.5 的倍數（0 到 999）、重量 0 到 999.99、最多 2 位小數。 */
export function parseShipmentNumber(raw: string, field: ShipmentField): ParsedNumber {
    const text = normalizeDecimalText(raw ?? "");
    if (text === "" || text === ".") return { empty: true };
    if (!/^\d*\.?\d*$/.test(text)) return { error: "請只填數字" };
    const value = Number(text);
    if (!Number.isFinite(value)) return { error: "請只填數字" };
    const label = field === "qty" ? "數量" : "重量";
    if (value < 0) return { error: `${label}不能是負數` };
    const err = checkShipmentNumber(value, field);
    return err ? { error: err } : { empty: false, value };
}

/** 驗證已經是 number 的值（server 與 client 共用）；回傳錯誤訊息或 null。 */
export function checkShipmentNumber(value: number, field: ShipmentField): string | null {
    if (typeof value !== "number" || !Number.isFinite(value)) return "請只填數字";
    if (value < 0) return field === "qty" ? "數量不能是負數" : "重量不能是負數";
    if (field === "qty") {
        if (value > QTY_MAX) return `數量最多 ${QTY_MAX}`;
        if (Math.round(value * 2) / 2 !== value) return "數量只能填整數或 .5（例如 3 或 3.5）";
        return null;
    }
    if (value > WEIGHT_MAX) return `重量最多 ${WEIGHT_MAX}`;
    if (Math.round(value * 100) / 100 !== value) return "重量最多 2 位小數";
    return null;
}

// ── 列資料與驗證 ─────────────────────────────────────────────

export type ShipmentRow = {
    code: string;
    /** 固定品項由 server 依 code 補上；自填列必填 */
    name?: string;
    qty: number | null;
    weight: number | null;
};

export type RowsResult = { ok: true; rows: ShipmentRow[] } | { ok: false; error: string };

/**
 * 驗證並整理送出的列：
 * - code 必須是已知品項（33 個固定 + 3 個自填），不能重複
 * - 沒有任何數字的列直接丟掉（沒填就是沒填）
 * - 固定品項的品名一律用常數表的（不信任 client）；自填列品名 1 到 20 字、去頭尾空白
 * - 至少要有一列有填
 */
export function validateShipmentRows(input: unknown): RowsResult {
    if (!Array.isArray(input)) return { ok: false, error: "品項資料格式錯誤" };
    if (input.length > SHIPMENT_FIXED_COUNT + 3) return { ok: false, error: "品項數量超過上限" };
    const seen = new Set<string>();
    const rows: ShipmentRow[] = [];
    for (const raw of input) {
        if (typeof raw !== "object" || raw === null) return { ok: false, error: "品項資料格式錯誤" };
        const r = raw as Record<string, unknown>;
        const code = typeof r.code === "string" ? r.code : "";
        if (!isKnownShipmentCode(code)) return { ok: false, error: "含有不認得的品項，請重新整理頁面" };
        if (seen.has(code)) return { ok: false, error: "品項重複，請重新整理頁面" };
        seen.add(code);
        const qty = r.qty === null || r.qty === undefined ? null : (r.qty as number);
        const weight = r.weight === null || r.weight === undefined ? null : (r.weight as number);
        if (qty === null && weight === null) continue;
        const def = fixedItemByCode(code);
        const label = def?.name ?? "自填品項";
        if (qty !== null) {
            const e = checkShipmentNumber(qty, "qty");
            if (e) return { ok: false, error: `${label}：${e}` };
        }
        if (weight !== null) {
            const e = checkShipmentNumber(weight, "weight");
            if (e) return { ok: false, error: `${label}：${e}` };
        }
        if (isOtherCode(code)) {
            const name = typeof r.name === "string" ? r.name.trim() : "";
            if (name.length < 1) return { ok: false, error: "自填品項有填數字，請補上品名" };
            if ([...name].length > SHIPMENT_OTHER_NAME_MAX) return { ok: false, error: `自填品名最多 ${SHIPMENT_OTHER_NAME_MAX} 個字` };
            rows.push({ code, name, qty, weight });
        } else {
            rows.push({ code, name: def!.name, qty, weight });
        }
    }
    if (rows.length === 0) return { ok: false, error: "請至少填寫一個品項" };
    return { ok: true, rows };
}

/** 資料庫存的 JSON 讀回成列；壞掉的資料回空陣列（顯示層不信任儲存內容）。 */
export function parseStoredRows(json: string | null | undefined): ShipmentRow[] {
    if (!json) return [];
    try {
        const v = JSON.parse(json);
        if (!Array.isArray(v)) return [];
        const out: ShipmentRow[] = [];
        for (const x of v) {
            if (!x || typeof x !== "object" || typeof x.code !== "string") continue;
            out.push({
                code: x.code,
                name: typeof x.name === "string" ? x.name : undefined,
                qty: typeof x.qty === "number" ? x.qty : null,
                weight: typeof x.weight === "number" ? x.weight : null,
            });
        }
        return out;
    } catch {
        return [];
    }
}

// ── 售出（出貨 - 回貨） ──────────────────────────────────────

const toHundredths = (n: number | null | undefined) => Math.round((n ?? 0) * 100);

export type Sold = {
    qty: number;
    weight: number;
    /** 數量或重量為負（回貨比出貨多），要標紅提醒 */
    negative: boolean;
};

/**
 * 售出 = 出貨 - 回貨。
 * - 兩邊都沒有這個品項 → null（沒有東西可算）
 * - 只有一邊有 → 沒填的那邊當 0（回貨送出後，沒填的品項就是沒有剩）
 */
export function computeSold(
    out: Pick<ShipmentRow, "qty" | "weight"> | undefined | null,
    back: Pick<ShipmentRow, "qty" | "weight"> | undefined | null,
): Sold | null {
    if (!out && !back) return null;
    const q = toHundredths(out?.qty) - toHundredths(back?.qty);
    const w = toHundredths(out?.weight) - toHundredths(back?.weight);
    return { qty: q / 100, weight: w / 100, negative: q < 0 || w < 0 };
}

/** 數量顯示：整數或 .5，不補零。 */
export function formatQty(n: number | null | undefined): string {
    if (n === null || n === undefined || !Number.isFinite(n)) return "—";
    return String(Math.round(n * 10) / 10);
}

/** 重量顯示：最多 2 位小數，不補零。 */
export function formatWeight(n: number | null | undefined): string {
    if (n === null || n === undefined || !Number.isFinite(n)) return "—";
    return String(Math.round(n * 100) / 100);
}

// ── 日期 ─────────────────────────────────────────────────────

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 台北時間的今天（YYYY-MM-DD）。
 * 為什麼不用 todayLocalIsoDate：production 容器是 UTC，早上 8 點前會算成「昨天」，
 * 而出貨是一大早的事（凌晨到 8 點之間填表會記到前一天）。純數學、不依賴伺服器時區。
 */
export function todayTaipeiIsoDate(now: Date = new Date()): string {
    const t = new Date(now.getTime() + TAIPEI_OFFSET_MS);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

// ── 草稿 ─────────────────────────────────────────────────────

export type ShipmentPhase = "out" | "back";

export const SHIPMENT_DRAFT_PREFIX = "shipment-draft:";
export const SHIPMENT_DRAFT_VERSION = 1;

/** localStorage key：每個帳號、攤位、日期、階段各自一份草稿。 */
export function shipmentDraftKey(userId: string, locationId: string, date: string, phase: ShipmentPhase): string {
    return `${SHIPMENT_DRAFT_PREFIX}${userId}:${locationId}:${date}:${phase}`;
}

export type ShipmentDraftField = { qty: string; weight: string };

export type ShipmentDraft = {
    v: number;
    items: Record<string, ShipmentDraftField>;
    otherNames: Record<string, string>;
    weather: string;
    note: string;
    receiverName: string;
    signature: string | null;
    savedAt: number;
};

export function emptyDraft(): ShipmentDraft {
    return { v: SHIPMENT_DRAFT_VERSION, items: {}, otherNames: {}, weather: "", note: "", receiverName: "", signature: null, savedAt: 0 };
}

/** 草稿有沒有任何使用者填的內容（沒有就不必存、也不必顯示「已還原草稿」）。 */
export function draftHasContent(d: ShipmentDraft): boolean {
    if (d.signature) return true;
    if (d.weather.trim() || d.note.trim() || d.receiverName.trim()) return true;
    if (Object.values(d.otherNames).some((n) => n.trim())) return true;
    return Object.values(d.items).some((f) => f.qty.trim() !== "" || f.weight.trim() !== "");
}

/** 解析 localStorage 讀到的字串；版本不符或壞掉回 null。 */
export function parseDraft(raw: string | null | undefined): ShipmentDraft | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw);
        if (!v || typeof v !== "object" || v.v !== SHIPMENT_DRAFT_VERSION) return null;
        const d = emptyDraft();
        if (v.items && typeof v.items === "object") {
            for (const [k, f] of Object.entries(v.items as Record<string, unknown>)) {
                if (!isKnownShipmentCode(k) || !f || typeof f !== "object") continue;
                const ff = f as Record<string, unknown>;
                d.items[k] = {
                    qty: typeof ff.qty === "string" ? ff.qty : "",
                    weight: typeof ff.weight === "string" ? ff.weight : "",
                };
            }
        }
        if (v.otherNames && typeof v.otherNames === "object") {
            for (const [k, n] of Object.entries(v.otherNames as Record<string, unknown>)) {
                if (isOtherCode(k) && typeof n === "string") d.otherNames[k] = n;
            }
        }
        d.weather = typeof v.weather === "string" ? v.weather : "";
        d.note = typeof v.note === "string" ? v.note : "";
        d.receiverName = typeof v.receiverName === "string" ? v.receiverName : "";
        d.signature = typeof v.signature === "string" && v.signature ? v.signature : null;
        d.savedAt = typeof v.savedAt === "number" ? v.savedAt : 0;
        return d;
    } catch {
        return null;
    }
}

/** 幾天內沒送出的草稿還能補送（更早的不再提示，但不會刪）。 */
export const SHIPMENT_CATCHUP_DAYS = 14;

/** a 到 b 相差幾天（b - a）；不是真實存在的 YYYY-MM-DD 回 null。 */
function isoDayDiff(a: string, b: string): number | null {
    const ms = (iso: string): number | null => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
        const t = Date.parse(`${iso}T00:00:00Z`);
        return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso ? null : t;
    };
    const x = ms(a);
    const y = ms(b);
    return x === null || y === null ? null : Math.round((y - x) / 86_400_000);
}

/** 網址 ?date= 指定的補送日期：只接受過去 SHIPMENT_CATCHUP_DAYS 天內，其他一律回今天。 */
export function resolveShipmentDate(param: unknown, today: string): string {
    if (typeof param !== "string") return today;
    const diff = isoDayDiff(param, today);
    return diff !== null && diff > 0 && diff <= SHIPMENT_CATCHUP_DAYS ? param : today;
}

export type UnsentDraft = { date: string; phase: ShipmentPhase; itemCount: number };

/**
 * 從 localStorage 的內容找出這個帳號、這個攤位「以前日期」還沒送出的草稿（新的在前）。
 * 草稿 key 含日期，過了午夜當天頁面就讀不到昨天的草稿，所以要另外找出來提醒補送。
 * 只有天氣、備註之類而沒有任何數字也沒簽名的草稿不提醒。
 */
export function findUnsentDrafts(
    entries: Iterable<readonly [string, string | null]>,
    userId: string,
    locationId: string,
    today: string,
): UnsentDraft[] {
    const prefix = `${SHIPMENT_DRAFT_PREFIX}${userId}:${locationId}:`;
    const found: UnsentDraft[] = [];
    for (const [key, raw] of entries) {
        if (!key.startsWith(prefix)) continue;
        const m = /^(\d{4}-\d{2}-\d{2}):(out|back)$/.exec(key.slice(prefix.length));
        if (!m || m[1] === today || resolveShipmentDate(m[1], today) !== m[1]) continue;
        const d = parseDraft(raw);
        if (!d) continue;
        const itemCount = Object.values(d.items).filter((f) => f.qty.trim() !== "" || f.weight.trim() !== "").length;
        if (itemCount === 0 && !d.signature) continue;
        found.push({ date: m[1], phase: m[2] as ShipmentPhase, itemCount });
    }
    return found.sort((a, b) => (a.date === b.date ? (a.phase === "out" ? -1 : 1) : a.date < b.date ? 1 : -1));
}

/** 已填幾個「固定品項」（數量或重量有填就算）。 */
export function countFilledFixed(items: Record<string, ShipmentDraftField>, fixedCodes: readonly string[]): number {
    let n = 0;
    for (const code of fixedCodes) {
        const f = items[code];
        if (f && (f.qty.trim() !== "" || f.weight.trim() !== "")) n++;
    }
    return n;
}

// ── 文字欄位 ─────────────────────────────────────────────────

export const WEATHER_MAX = 20;
export const SHIPMENT_NOTE_MAX = 500;
export const RECEIVER_NAME_MAX = 20;

// ── 查詢範圍 ─────────────────────────────────────────────────

type ScopeUser = { tenantId: string; isAdmin: boolean; locationId: string | null };

/**
 * 歷史列表的 where：租戶一律取 session；員工只看得到自己的攤位（沒有攤位就什麼都看不到），
 * 管理者看全部、可用 locationId 篩選。
 */
export function buildShipmentWhere(user: ScopeUser, locationId?: string): Record<string, unknown> {
    const where: Record<string, unknown> = { tenantId: user.tenantId };
    if (user.isAdmin) {
        if (locationId) where.locationId = locationId;
    } else {
        where.locationId = user.locationId ?? "__no-location__";
    }
    return where;
}

/** 一列的文字摘要：「數量 3　重量 12.5 斤」，沒填的欄位不顯示。 */
export function rowSummaryText(r: Pick<ShipmentRow, "qty" | "weight">): string {
    const parts: string[] = [];
    if (r.qty !== null && r.qty !== undefined) parts.push(`數量 ${formatQty(r.qty)}`);
    if (r.weight !== null && r.weight !== undefined) parts.push(`重量 ${formatWeight(r.weight)} 斤`);
    return parts.join("　");
}

// ── 歷史詳情 / 列印用：把出貨與回貨合併成逐項列表 ──────────────

export type ShipmentLine = {
    code: string;
    name: string;
    group: "weigh" | "piece" | "other";
    out: ShipmentRow | null;
    back: ShipmentRow | null;
    /** 回貨已送出才算售出；兩邊都沒資料為 null */
    sold: Sold | null;
};

/**
 * 依紙本順序（秤重類 18、按件類 15、自填 3）列出每一項。
 * 售出只在「回貨已送出」時計算（回貨還沒送出時，沒有回貨資料不等於全部賣完）。
 */
export function buildShipmentLines(
    outRows: readonly ShipmentRow[],
    backRows: readonly ShipmentRow[],
    backSubmitted: boolean,
): ShipmentLine[] {
    const outBy = new Map(outRows.map((r) => [r.code, r]));
    const backBy = new Map(backRows.map((r) => [r.code, r]));
    const lines: ShipmentLine[] = [];
    const push = (code: string, name: string, group: ShipmentLine["group"]) => {
        const out = outBy.get(code) ?? null;
        const back = backBy.get(code) ?? null;
        const sold = backSubmitted ? computeSold(out, back) : null;
        lines.push({ code, name, group, out, back, sold });
    };
    for (const def of SHIPMENT_FIXED_ITEMS) push(def.code, def.name, def.group as "weigh" | "piece");
    for (const code of SHIPMENT_OTHER_CODES) {
        const name = outBy.get(code)?.name || backBy.get(code)?.name || "";
        push(code, name, "other");
    }
    return lines;
}
