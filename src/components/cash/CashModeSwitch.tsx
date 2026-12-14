"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Banknote, Truck } from "lucide-react";
import { CASH_MODE_HREFS, activeCashMode, showsModeSwitch, type CashMode } from "@/lib/cash-ui";
import { cn } from "@/lib/utils";

const MODES: ReadonlyArray<{ mode: CashMode; label: string; Icon: typeof Banknote }> = [
    { mode: "cash", label: "現金清點", Icon: Banknote },
    { mode: "shipment", label: "出貨回貨", Icon: Truck },
];

/**
 * 「現金清點｜出貨回貨」兩段切換鈕（T-ML-041）。
 *
 * - 只在「新增」與「歷史」這兩類頁面出現（分析、管理、帳號頁不需要）
 * - 兩個模式都是普通連結，點了直接進該模式的新增頁；不依賴 hover、不用 JS 狀態
 * - 高 56px、字 20px、選中的用深色實心 + 白字（對比 9.7:1）並標 aria-current，不只靠顏色
 * - 列印時隱藏
 */
export default function CashModeSwitch() {
    const pathname = usePathname() ?? "";
    if (!showsModeSwitch(pathname)) return null;
    const current = activeCashMode(pathname);

    return (
        <nav aria-label="切換功能" className="px-4 pt-4 print:hidden">
            <ul className="grid grid-cols-2 gap-1 rounded-2xl border-2 border-amber-900 bg-white p-1">
                {MODES.map(({ mode, label, Icon }) => {
                    const active = mode === current;
                    return (
                        <li key={mode}>
                            <Link
                                href={CASH_MODE_HREFS[mode].entry}
                                aria-current={active ? "page" : undefined}
                                className={cn(
                                    "flex min-h-14 items-center justify-center gap-2 rounded-xl px-2 text-xl font-extrabold transition-colors duration-150 motion-reduce:transition-none",
                                    active
                                        ? "bg-amber-900 text-white"
                                        : "text-stone-900 hover:bg-amber-100 active:bg-amber-200",
                                )}
                            >
                                <Icon className="h-6 w-6 shrink-0" aria-hidden="true" />
                                {label}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
