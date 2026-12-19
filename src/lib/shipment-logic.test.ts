import { test } from "node:test";
import assert from "node:assert/strict";
import {
    checkShipmentNumber,
    computeSold,
    countFilledFixed,
    draftHasContent,
    emptyDraft,
    findUnsentDrafts,
    formatQty,
    formatWeight,
    normalizeDecimalText,
    parseDraft,
    parseShipmentNumber,
    parseStoredRows,
    resolveShipmentDate,
    sanitizeQtyInput,
    sanitizeWeightInput,
    shipmentDraftKey,
    todayTaipeiIsoDate,
    validateShipmentRows,
} from "./shipment-logic";
import { buildShipmentAudit } from "./shipment-audit";
import {
    SHIPMENT_FIXED_COUNT,
    SHIPMENT_FIXED_ITEMS,
    SHIPMENT_OTHER_CODES,
    isKnownShipmentCode,
    shipmentRowNumber,
} from "./shipment-items";

const FW = (s: string) => [...s].map((c) => (/[0-9]/.test(c) ? String.fromCodePoint(0xff10 + Number(c)) : c)).join("");
const FW_COMMA = String.fromCodePoint(0xff0c);
const FW_DOT = String.fromCodePoint(0xff0e);

test("品項清單：33 個固定品項、code 不重複、分組數量正確", () => {
    assert.equal(SHIPMENT_FIXED_COUNT, 33);
    assert.equal(new Set(SHIPMENT_FIXED_ITEMS.map((i) => i.code)).size, 33);
    assert.equal(SHIPMENT_FIXED_ITEMS.filter((i) => i.group === "weigh").length, 18);
    assert.equal(SHIPMENT_FIXED_ITEMS.filter((i) => i.group === "piece").length, 15);
    assert.equal(SHIPMENT_FIXED_ITEMS[0].name, "豬腳");
    assert.equal(SHIPMENT_FIXED_ITEMS[32].name, "大豆皮");
    assert.equal(shipmentRowNumber("zhujiao"), 1);
    assert.equal(shipmentRowNumber("other-3"), 36);
    assert.equal(isKnownShipmentCode("other-4"), false);
});

test("數字解析：逗號與全形都當小數點與數字", () => {
    assert.equal(normalizeDecimalText("3,5"), "3.5");
    assert.equal(normalizeDecimalText(FW("12") + FW_DOT + FW("5")), "12.5");
    assert.equal(normalizeDecimalText(FW("3") + FW_COMMA + FW("25")), "3.25");
    assert.equal(normalizeDecimalText(" 7 斤"), "7");
    assert.deepEqual(parseShipmentNumber("3,5", "weight"), { empty: false, value: 3.5 });
    assert.deepEqual(parseShipmentNumber(FW("0") + FW_DOT + FW("5"), "qty"), { empty: false, value: 0.5 });
    assert.deepEqual(parseShipmentNumber("", "qty"), { empty: true });
    assert.deepEqual(parseShipmentNumber("  ", "weight"), { empty: true });
});

test("輸入清洗：只留一個小數點、整數最多 3 位、小數位數依欄位限制", () => {
    assert.equal(sanitizeWeightInput("12,345"), "12.34");
    assert.equal(sanitizeWeightInput("1.2.3"), "1.23");
    assert.equal(sanitizeWeightInput("12345"), "123");
    assert.equal(sanitizeWeightInput("3."), "3.");
    assert.equal(sanitizeWeightInput(".5"), "0.5");
    assert.equal(sanitizeQtyInput("3.25"), "3.2");
    assert.equal(sanitizeQtyInput("abc"), "");
});

test("數量邊界：0 到 999、只能是 0.5 的倍數", () => {
    assert.equal(checkShipmentNumber(0, "qty"), null);
    assert.equal(checkShipmentNumber(0.5, "qty"), null);
    assert.equal(checkShipmentNumber(999, "qty"), null);
    assert.ok(checkShipmentNumber(999.5, "qty"));
    assert.ok(checkShipmentNumber(1000, "qty"));
    assert.ok(checkShipmentNumber(-1, "qty"));
    assert.ok(checkShipmentNumber(0.3, "qty"));
    assert.ok(checkShipmentNumber(Number.NaN, "qty"));
    assert.ok(parseShipmentNumber("3.2", "qty") && "error" in parseShipmentNumber("3.2", "qty"));
});

test("重量邊界：0 到 999.99、最多 2 位小數", () => {
    assert.equal(checkShipmentNumber(0, "weight"), null);
    assert.equal(checkShipmentNumber(999.99, "weight"), null);
    assert.equal(checkShipmentNumber(12.25, "weight"), null);
    assert.ok(checkShipmentNumber(1000, "weight"));
    assert.ok(checkShipmentNumber(0.001, "weight"));
    assert.ok(checkShipmentNumber(-0.5, "weight"));
    assert.ok(checkShipmentNumber(Number.POSITIVE_INFINITY, "weight"));
});

test("售出 = 出貨 - 回貨，小數用百分位整數算不產生浮點誤差", () => {
    assert.deepEqual(computeSold({ qty: 10, weight: 12.5 }, { qty: 3, weight: 4.25 }), { qty: 7, weight: 8.25, negative: false });
    assert.deepEqual(computeSold({ qty: null, weight: 0.3 }, { qty: null, weight: 0.1 }), { qty: 0, weight: 0.2, negative: false });
    assert.deepEqual(computeSold({ qty: 2, weight: null }, null), { qty: 2, weight: 0, negative: false });
    assert.equal(computeSold(null, undefined), null);
});

test("售出為負數時標記 negative（回貨比出貨多）", () => {
    const s = computeSold({ qty: 1, weight: 5 }, { qty: 2, weight: 3 });
    assert.deepEqual(s, { qty: -1, weight: 2, negative: true });
    const onlyBack = computeSold(undefined, { qty: 0.5, weight: null });
    assert.deepEqual(onlyBack, { qty: -0.5, weight: 0, negative: true });
});

test("顯示格式：不補零", () => {
    assert.equal(formatQty(3), "3");
    assert.equal(formatQty(0.5), "0.5");
    assert.equal(formatWeight(12.5), "12.5");
    assert.equal(formatWeight(12.25), "12.25");
    assert.equal(formatWeight(null), "—");
});

test("列驗證：沒填的列丟掉、固定品名以常數表為準、自填需要品名", () => {
    const r = validateShipmentRows([
        { code: "zhujiao", name: "偽造的品名", qty: 2, weight: 3.5 },
        { code: "tuikurou", qty: null, weight: null },
        { code: "mixue", qty: 0.5, weight: null },
        { code: "other-1", name: "  滷鵪鶉蛋  ", qty: 4, weight: null },
    ]);
    assert.equal(r.ok, true);
    if (r.ok) {
        assert.equal(r.rows.length, 3);
        assert.equal(r.rows[0].name, "豬腳");
        assert.equal(r.rows[2].name, "滷鵪鶉蛋");
    }
});

test("列驗證：各種不合法輸入都被拒絕", () => {
    const bad = (rows: unknown) => assert.equal(validateShipmentRows(rows).ok, false);
    bad("不是陣列");
    bad([]);
    bad([{ code: "zhujiao", qty: null, weight: null }]); // 全空
    bad([{ code: "不存在", qty: 1, weight: null }]);
    bad([{ code: "zhujiao", qty: 1, weight: null }, { code: "zhujiao", qty: 2, weight: null }]);
    bad([{ code: "zhujiao", qty: 1000, weight: null }]);
    bad([{ code: "zhujiao", qty: 1, weight: 1000 }]);
    bad([{ code: "zhujiao", qty: 1, weight: 1.234 }]);
    bad([{ code: "zhujiao", qty: -1, weight: null }]);
    bad([{ code: "other-1", name: "", qty: 1, weight: null }]);
    bad([{ code: "other-2", name: "一二三四五六七八九十一二三四五六七八九十一", qty: 1, weight: null }]); // 21 字
    bad([{ code: "other-4", name: "多的", qty: 1, weight: null }]);
    const tooMany = Array.from({ length: 40 }, (_, i) => ({ code: `x${i}`, qty: 1, weight: null }));
    bad(tooMany);
});

test("列驗證：自填品名剛好 20 字可以過", () => {
    const name = "一二三四五六七八九十一二三四五六七八九十";
    assert.equal(validateShipmentRows([{ code: SHIPMENT_OTHER_CODES[0], name, qty: 1, weight: null }]).ok, true);
});

test("讀回資料庫 JSON：壞資料不丟例外", () => {
    assert.deepEqual(parseStoredRows(null), []);
    assert.deepEqual(parseStoredRows("{壞掉"), []);
    assert.deepEqual(parseStoredRows('{"a":1}'), []);
    const rows = parseStoredRows('[{"code":"zhujiao","name":"豬腳","qty":2,"weight":null},{"x":1}]');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].qty, 2);
    assert.equal(rows[0].weight, null);
});

test("台北日期：UTC 晚上 16:00 起就是台北的隔天", () => {
    assert.equal(todayTaipeiIsoDate(new Date("2026-12-14T15:59:00Z")), "2026-12-14");
    assert.equal(todayTaipeiIsoDate(new Date("2026-12-14T16:00:00Z")), "2026-12-15");
    assert.equal(todayTaipeiIsoDate(new Date("2026-12-31T20:00:00Z")), "2027-01-01");
});

test("草稿 key：帳號、攤位、日期、階段各自獨立", () => {
    const a = shipmentDraftKey("u1", "loc-屏東", "2026-12-14", "out");
    assert.equal(a, "shipment-draft:u1:loc-屏東:2026-12-14:out");
    assert.notEqual(a, shipmentDraftKey("u1", "loc-屏東", "2026-12-14", "back"));
    assert.notEqual(a, shipmentDraftKey("u2", "loc-屏東", "2026-12-14", "out"));
    assert.notEqual(a, shipmentDraftKey("u1", "loc-潮州", "2026-12-14", "out"));
    assert.notEqual(a, shipmentDraftKey("u1", "loc-屏東", "2026-12-15", "out"));
});

test("草稿：有沒有內容、解析壞資料與版本不符", () => {
    const d = emptyDraft();
    assert.equal(draftHasContent(d), false);
    d.items.zhujiao = { qty: " ", weight: "" };
    assert.equal(draftHasContent(d), false);
    d.items.zhujiao = { qty: "2", weight: "" };
    assert.equal(draftHasContent(d), true);
    assert.equal(draftHasContent({ ...emptyDraft(), signature: "data:image/png;base64,xxxx" }), true);
    assert.equal(draftHasContent({ ...emptyDraft(), weather: "晴天" }), true);
    assert.equal(parseDraft(null), null);
    assert.equal(parseDraft("不是 JSON"), null);
    assert.equal(parseDraft(JSON.stringify({ v: 99 })), null);
    const round = parseDraft(JSON.stringify({ v: 1, items: { zhujiao: { qty: "2", weight: "3.5" }, 不認得: { qty: "9" } }, otherNames: { "other-1": "滷鵪鶉蛋", x: "略過" }, weather: "晴天", note: "備註", receiverName: "王小明", signature: null, savedAt: 5 }));
    assert.ok(round);
    assert.deepEqual(Object.keys(round!.items), ["zhujiao"]);
    assert.equal(round!.otherNames["other-1"], "滷鵪鶉蛋");
    assert.equal(round!.receiverName, "王小明");
});

test("補送日期：只接受過去 14 天內的真實日期，其他回今天", () => {
    const today = "2026-12-19";
    assert.equal(resolveShipmentDate("2026-12-18", today), "2026-12-18");
    assert.equal(resolveShipmentDate("2026-12-05", today), "2026-12-05");
    assert.equal(resolveShipmentDate("2026-12-31", "2027-01-02"), "2026-12-31");
    for (const bad of ["2026-12-04", "2026-12-20", "2026-02-31", "昨天", "", undefined, ["2026-12-18"]]) {
        assert.equal(resolveShipmentDate(bad, today), today);
    }
});

test("未送出的舊草稿：只找自己帳號與攤位、過去日期、有填數字或有簽名的", () => {
    const today = "2026-12-19";
    const draft = (over: object) => JSON.stringify({ ...emptyDraft(), ...over });
    const filled = draft({ items: { zhujiao: { qty: "2", weight: "" }, jiaoku: { qty: "", weight: "3.5" } } });
    const key = (date: string, phase: "out" | "back", user = "u1", loc = "loc-屏東") => shipmentDraftKey(user, loc, date, phase);
    const found = findUnsentDrafts(
        [
            [key("2026-12-17", "back"), filled],
            [key("2026-12-18", "back"), draft({ signature: "data:image/png;base64,xxxx" })],
            [key("2026-12-18", "out"), filled],
            [key("2026-12-19", "out"), filled], // 今天的由表單自己還原
            [key("2026-12-01", "out"), filled], // 太舊
            [key("2026-12-16", "out"), draft({ weather: "晴天" })], // 只有天氣
            [key("2026-12-15", "out"), "壞掉的資料"],
            [key("2026-12-18", "out", "u2"), filled],
            [key("2026-12-18", "out", "u1", "loc-潮州"), filled],
            ["別的東西", filled],
        ],
        "u1",
        "loc-屏東",
        today,
    );
    assert.deepEqual(found, [
        { date: "2026-12-18", phase: "out", itemCount: 2 },
        { date: "2026-12-18", phase: "back", itemCount: 0 },
        { date: "2026-12-17", phase: "back", itemCount: 2 },
    ]);
});

test("已填幾項只算固定品項", () => {
    const codes = SHIPMENT_FIXED_ITEMS.map((i) => i.code);
    const n = countFilledFixed(
        { zhujiao: { qty: "1", weight: "" }, tuikurou: { qty: "", weight: "2.5" }, jiaoku: { qty: "", weight: " " }, "other-1": { qty: "3", weight: "" } },
        codes,
    );
    assert.equal(n, 2);
});

test("稽核內容：模組 SHIPMENT、首次 CREATE、覆寫 UPDATE、不含簽名", () => {
    const base = {
        userId: "u1",
        tenantId: "t1",
        dateStr: "2026-12-14",
        locationId: "loc1",
        shipmentId: "s1",
        phase: "out" as const,
        previousSubmittedBy: null,
        previousSubmittedAt: null,
    };
    const first = buildShipmentAudit({ ...base, overwrite: false, itemCount: { before: null, after: 12 } });
    assert.equal(first.module, "SHIPMENT");
    assert.equal(first.action, "CREATE");
    assert.equal(first.target, "2026-12-14 loc1 out");
    const again = buildShipmentAudit({ ...base, overwrite: true, itemCount: { before: 12, after: 13 }, previousSubmittedBy: "王小明", previousSubmittedAt: "2026-12-14 06:30" });
    assert.equal(again.action, "UPDATE");
    const d = JSON.parse(again.details);
    assert.equal(d.overwrite, true);
    assert.deepEqual(d.itemCount, { before: 12, after: 13 });
    assert.ok(!again.details.includes("data:image"));
});

test("查詢範圍：員工鎖自己的攤位，管理者看全部並可篩選", async () => {
    const { buildShipmentWhere } = await import("./shipment-logic");
    assert.deepEqual(buildShipmentWhere({ tenantId: "t1", isAdmin: false, locationId: "pt" }, "cz"), { tenantId: "t1", locationId: "pt" });
    assert.deepEqual(buildShipmentWhere({ tenantId: "t1", isAdmin: false, locationId: null }), { tenantId: "t1", locationId: "__no-location__" });
    assert.deepEqual(buildShipmentWhere({ tenantId: "t1", isAdmin: true, locationId: "pt" }), { tenantId: "t1" });
    assert.deepEqual(buildShipmentWhere({ tenantId: "t1", isAdmin: true, locationId: "pt" }, "cz"), { tenantId: "t1", locationId: "cz" });
});

test("導覽：出貨回貨路徑對應的 active 項目與模式；員工與管理者的項目數不變", async () => {
    const { activeNavKey, activeCashMode, showsModeSwitch, navItemsFor, CASH_MODE_HREFS } = await import("./cash-ui");
    assert.equal(activeNavKey("/cash/shipment"), "entry");
    assert.equal(activeNavKey("/cash/shipment/"), "entry");
    assert.equal(activeNavKey("/shipment"), "entry"); // cash 子網域 rewrite 前的網址
    assert.equal(activeNavKey("/cash/shipment/history"), "history");
    assert.equal(activeNavKey("/cash/shipment/history/abc123"), "history");
    assert.equal(activeNavKey("/cash/history"), "history");
    assert.equal(activeNavKey("/cash"), "entry");
    assert.equal(activeCashMode("/cash/shipment/history/abc"), "shipment");
    assert.equal(activeCashMode("/shipment"), "shipment");
    assert.equal(activeCashMode("/cash"), "cash");
    assert.equal(activeCashMode("/cash/history/1"), "cash");
    assert.equal(activeCashMode("/cash/shipmentfoo"), "cash");
    assert.equal(showsModeSwitch("/cash"), true);
    assert.equal(showsModeSwitch("/cash/shipment/history"), true);
    assert.equal(showsModeSwitch("/cash/stats"), false);
    assert.equal(showsModeSwitch("/cash/account"), false);
    const ship = navItemsFor(true, "shipment");
    assert.equal(ship.length, 5);
    assert.deepEqual(ship.map((i) => i.href).slice(0, 2), [CASH_MODE_HREFS.shipment.entry, CASH_MODE_HREFS.shipment.history]);
    assert.equal(navItemsFor(false, "shipment").length, 3);
    // 預設模式不變
    assert.deepEqual(navItemsFor(false).map((i) => i.href), ["/cash", "/cash/history", "/cash/account"]);
});

test("一列的文字摘要：沒填的欄位不顯示", async () => {
    const { rowSummaryText } = await import("./shipment-logic");
    assert.equal(rowSummaryText({ qty: 3, weight: 12.5 }), "數量 3　重量 12.5 斤");
    assert.equal(rowSummaryText({ qty: null, weight: 2 }), "重量 2 斤");
    assert.equal(rowSummaryText({ qty: 0.5, weight: null }), "數量 0.5");
});

test("逐項合併：順序依紙本、回貨未送出不算售出、自填品名取出貨或回貨的", async () => {
    const { buildShipmentLines } = await import("./shipment-logic");
    const out = [
        { code: "zhujiao", name: "豬腳", qty: 5, weight: 10 },
        { code: "mixue", name: "米血", qty: 3, weight: null },
        { code: "other-2", name: "滷鵪鶉蛋", qty: 4, weight: null },
    ];
    const back = [
        { code: "zhujiao", name: "豬腳", qty: 1, weight: 2.5 },
        { code: "mixue", name: "米血", qty: 0.5, weight: null },
    ];
    const lines = buildShipmentLines(out, back, true);
    assert.equal(lines.length, 36);
    assert.equal(lines[0].name, "豬腳");
    assert.deepEqual(lines[0].sold, { qty: 4, weight: 7.5, negative: false });
    assert.equal(lines[1].sold, null); // 腿庫肉兩邊都沒填
    const mixue = lines.find((l) => l.code === "mixue")!;
    assert.deepEqual(mixue.sold, { qty: 2.5, weight: 0, negative: false });
    const other2 = lines.find((l) => l.code === "other-2")!;
    assert.equal(other2.name, "滷鵪鶉蛋");
    assert.deepEqual(other2.sold, { qty: 4, weight: 0, negative: false });
    assert.equal(lines.find((l) => l.code === "other-1")!.name, "");
    const noBack = buildShipmentLines(out, [], false);
    assert.ok(noBack.every((l) => l.sold === null));
});
