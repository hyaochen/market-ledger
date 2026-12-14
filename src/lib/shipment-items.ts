/**
 * 出貨／回貨清點的品項清單（T-ML-041）。
 *
 * 單一來源：表單、驗證、歷史、列印都從這裡取品名與順序。
 * - code 是穩定的英文識別碼，寫進資料庫；品名之後想改字（例如「腳庫」改名）只動 name，歷史資料不受影響。
 * - 目前兩個攤位共用同一份清單；之後要分攤位，就把 itemsForLocation 改成依攤位回傳不同清單。
 * - 本檔只放常數與純函式，不 import React / Node-only 模組（client 與 server 共用）。
 */

export type ShipmentGroup = "weigh" | "piece" | "other";

export type ShipmentItemDef = {
    code: string;
    name: string;
    group: ShipmentGroup;
    /** 顯示在品名下方的提示（例如米血整塊半塊合併一列） */
    hint?: string;
};

export const SHIPMENT_GROUP_LABELS: Record<ShipmentGroup, string> = {
    weigh: "秤重類",
    piece: "按件類",
    other: "其他（自填品名）",
};

export const SHIPMENT_GROUP_ORDER: readonly ShipmentGroup[] = ["weigh", "piece", "other"];

const WEIGH: ReadonlyArray<[string, string]> = [
    ["zhujiao", "豬腳"],
    ["tuikurou", "腿庫肉"],
    ["jiaoku", "腳庫"],
    ["jiaojin", "腳筋"],
    ["dongporou", "東坡肉"],
    ["jianzi", "腱子"],
    ["dachangtou", "大腸頭"],
    ["dachang", "大腸"],
    ["fenchang", "粉腸"],
    ["ganlianrou", "肝蓮肉"],
    ["zuibianrou", "嘴邊肉"],
    ["erduo", "耳朵"],
    ["zhutoupi", "豬頭皮"],
    ["zhupi", "豬皮"],
    ["zhuweiba", "豬尾巴"],
    ["shetou", "舌頭"],
    ["sungan", "筍乾"],
    ["chelun", "車輪"],
];

const PIECE: ReadonlyArray<[string, string]> = [
    ["daguocai", "大鍋菜"],
    ["mianchang", "麵腸"],
    ["douchang", "豆腸"],
    ["mixue", "米血"],
    ["dadougan", "大豆乾"],
    ["xiaodougan", "小豆乾"],
    ["ludan", "滷蛋"],
    ["haidai", "海帶"],
    ["sanjiaoyoudoufu", "三角油豆腐"],
    ["heilun", "黑輪"],
    ["doubao", "豆包"],
    ["baiye", "百頁"],
    ["xingbaogu", "杏鮑菇"],
    ["yarouwan", "鴨肉丸"],
    ["dadoupi", "大豆皮"],
];

export const SHIPMENT_HINTS: Record<string, string> = {
    mixue: "整塊、半塊合併一列，半塊請填 0.5",
};

/** 固定品項（33 項）：秤重類 18 + 按件類 15。 */
export const SHIPMENT_FIXED_ITEMS: readonly ShipmentItemDef[] = [
    ...WEIGH.map(([code, name]): ShipmentItemDef => ({ code, name, group: "weigh", hint: SHIPMENT_HINTS[code] })),
    ...PIECE.map(([code, name]): ShipmentItemDef => ({ code, name, group: "piece", hint: SHIPMENT_HINTS[code] })),
];

export const SHIPMENT_FIXED_COUNT = SHIPMENT_FIXED_ITEMS.length;

/** 自填品名列（3 列）的 code。 */
export const SHIPMENT_OTHER_CODES: readonly string[] = ["other-1", "other-2", "other-3"];

/** 自填品名長度限制（字）。 */
export const SHIPMENT_OTHER_NAME_MAX = 20;

const FIXED_BY_CODE = new Map(SHIPMENT_FIXED_ITEMS.map((i) => [i.code, i]));

/** 取得某攤位的固定品項。現在兩攤共用；要分攤位時只改這裡。 */
export function itemsForLocation(locationId?: string | null): readonly ShipmentItemDef[] {
    void locationId; // 目前兩攤共用；保留參數是為了之後分攤位時呼叫端不用改
    return SHIPMENT_FIXED_ITEMS;
}

export function fixedItemByCode(code: string): ShipmentItemDef | undefined {
    return FIXED_BY_CODE.get(code);
}

export function isOtherCode(code: string): boolean {
    return SHIPMENT_OTHER_CODES.includes(code);
}

export function isKnownShipmentCode(code: string): boolean {
    return FIXED_BY_CODE.has(code) || isOtherCode(code);
}

/** 紙本上的流水號（1 起算；自填列接在固定品項後面）。 */
export function shipmentRowNumber(code: string): number | null {
    const i = SHIPMENT_FIXED_ITEMS.findIndex((x) => x.code === code);
    if (i >= 0) return i + 1;
    const o = SHIPMENT_OTHER_CODES.indexOf(code);
    return o >= 0 ? SHIPMENT_FIXED_COUNT + o + 1 : null;
}
