/**
 * 出貨回貨頁的樣式 token（T-ML-041，給老員工用的大字介面）。
 *
 * 尺寸底線：品名 24px 粗體、一般字 20px、輸入框字 26px 高 64px、可點區 >= 56px。
 * 對比底線 7:1：文字用 stone-900/800、按鈕用 amber-900 + 白字（9.7:1）、
 * 錯誤用 red-900、提示用 amber-950 在 amber-100 上。placeholder 用 stone-600（7.6:1）。
 */

/** 數字與文字輸入框：高 64px、字 26px（>= 16px，iOS 聚焦時不會自動放大畫面）。 */
export const S_INPUT =
    "h-16 w-full rounded-xl border-2 border-stone-600 bg-white px-3 text-[26px] font-bold leading-none text-stone-900 " +
    "placeholder:font-normal placeholder:text-stone-600 " +
    // 鍵盤彈出時被捲進畫面的對齊：上方讓出標頭、下方讓出固定列與底部分頁
    "scroll-mt-28 scroll-mb-[calc(15rem+env(safe-area-inset-bottom,0px))]";

export const S_INPUT_ERR = "border-red-800 bg-red-50";

export const S_LABEL = "mb-1.5 block text-xl font-bold text-stone-900";

const BTN_BASE =
    "inline-flex select-none items-center justify-center gap-2 rounded-xl font-extrabold " +
    "transition-colors duration-150 motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60";

export const S_BTN_PRIMARY = `${BTN_BASE} min-h-16 bg-amber-900 px-6 text-2xl text-white active:bg-amber-950`;
export const S_BTN_SECONDARY = `${BTN_BASE} min-h-14 border-2 border-stone-700 bg-white px-5 text-xl text-stone-900 active:bg-stone-200`;
export const S_BTN_PRIMARY_DIALOG = "bg-amber-900 text-xl text-white active:bg-amber-950 hover:bg-amber-950";
export const S_BTN_SECONDARY_DIALOG = "border-2 border-stone-700 text-xl";

export const S_CARD = "rounded-2xl border-2 border-stone-300 bg-white p-4 shadow-sm";
