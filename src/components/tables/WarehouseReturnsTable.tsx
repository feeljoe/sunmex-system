"use client";

import { useList } from "@/utils/useList";
import { useState, useMemo } from "react";
import { RefreshButton } from "@/components/ui/RefreshButton";
import SubmitResultModal from "@/components/modals/SubmitResultModal";
import ReceiveRouteReturnsModal from "@/components/modals/ReceiveRouteReturnsModal";
import ViewRouteReturnsModal from "@/components/modals/ViewRouteReturnsModal";

export default function WarehouseReturnsTable({ user }: any) {
    const [viewMode, setViewMode] = useState<"pending" | "completed">("pending");
    const [selectedRouteFilter, setSelectedRouteFilter] = useState<string>("");
    const [selectedRouteToReceive, setSelectedRouteToReceive] = useState<any | null>(null);
    const [selectedRouteToView, setSelectedRouteToView] = useState<any | null>(null);
    const [submitStatus, setSubmitStatus] = useState<"loading" | "loading-warehouse" | null>(null);

    const { items: returns, reload } =
        useList("/api/warehouse/returns");

    const routes = useMemo(() => {
        const map = new Map<string, any>();

        returns.forEach((doc: any) => {
            const route = doc.routeAssigned;

            if (!route?._id) return;

            const routeId = String(route._id);

            if (!map.has(routeId)) {
                map.set(routeId, route);
            }
        });

        return Array.from(map.values()).sort((a, b) =>
            String(a.code ?? "").localeCompare(
                String(b.code ?? "")
            )
        );
    }, [returns]);

    const groupedRoutes = useMemo(() => {
        const map = new Map<string, any>();

        returns.forEach((r: any) => {
            if (r.status !== viewMode) return;

            const routeCode = r.routeAssigned?.code || "ZZZ";
            const routeId = r.routeAssigned?._id || "unassigned";
            const routeName = r.routeAssigned ? `${r.routeAssigned.code} | ${r.routeAssigned.user?.firstName} ${r.routeAssigned.user?.lastName}` : "Unassigned Route";
            const inventoryLocation =
                r.type === "loadRequest"
                    ? "phoenix"
                    : r.inventoryLocation;
            const groupKey = `${routeId}::${inventoryLocation}`;
            if (selectedRouteFilter && routeId !== selectedRouteFilter) return;

            let finalProducts = [];
            let expectedUI = 0;

            if (r.type === "creditMemo") {
                finalProducts = r.products.filter((p: any) => (p.pickedQuantity || p.quantity || 0) > 0);
                if (finalProducts.length === 0) return;
                expectedUI = Math.round(finalProducts.reduce((sum: number, p: any) => sum + (p.pickedQuantity || p.quantity || 0), 0));
            } else if (r.type === "preorder") {
                finalProducts = r.products.filter((p: any) => {
                    const diff = (p.pickedQuantity || 0) - (p.deliveredQuantity || 0);
                    return diff > 0 && !!p.deviationReason;
                });
                if (finalProducts.length === 0) return;
                expectedUI = Math.round(finalProducts.reduce((sum: any, p: any) => sum + ((p.pickedQuantity || 0) - (p.deliveredQuantity || 0)), 0));
            } else if (r.type === "loadRequest") {
                finalProducts = r.products.filter((p: any) => {
                    const approved = Number(p.approvedQuantity ?? 0);
                    const assembled = Number(p.assembledQuantity ?? 0);
                    const delivered = Number(p.deliveredQuantity ?? 0);

                    const unassembled = approved - assembled;
                    const undelivered = assembled - delivered;

                    return unassembled > 0 || undelivered > 0;
                });

                if (finalProducts.length === 0) return;

                // Only physically undelivered products need to
                // be counted as returning from the truck.
                expectedUI = finalProducts.reduce(
                    (sum: number, p: any) =>
                        sum +
                        Math.max(
                            0,
                            Number(p.assembledQuantity ?? 0) -
                            Number(p.deliveredQuantity ?? 0)
                        ),
                    0
                );
            } else if (r.type === "audit") {
                finalProducts = r.products.filter((p: any) => p.difference !== 0);
                if (finalProducts.length > 0) {
                    expectedUI = Math.round(finalProducts.reduce((sum: number, p: any) => sum + Math.abs(p.difference), 0));
                }
            }

            if (!map.has(groupKey)) {
                map.set(groupKey, {
                    routeId, routeName, routeCode, inventoryLocation,
                    creditMemos: [], preorders: [], loadRequests: [], audits: [],
                    totalExpectedUI: 0,
                });
            }

            const group = map.get(groupKey)!;
            group.totalExpectedUI += expectedUI;

            if (r.type === "creditMemo") group.creditMemos.push({ ...r, products: finalProducts });
            else if (r.type === "preorder") group.preorders.push({ ...r, products: finalProducts });
            else if (r.type === "loadRequest") group.loadRequests.push({ ...r, products: finalProducts });
            else if (r.type === "audit") { if (finalProducts.length > 0) group.audits.push({ ...r, products: finalProducts }); }
        });

        return Array.from(map.values())
            .filter(group => group.totalExpectedUI > 0 || group.preorders.length > 0 || group.loadRequests.length > 0)
            .sort((a, b) => a.routeCode.toLowerCase().localeCompare(b.routeCode.toLowerCase()));
    }, [returns, selectedRouteFilter, viewMode]);

    const handleViewMode = (value: "pending" | "completed") => {
        if (viewMode === value) return;
        setViewMode(value);
    };

    return (
        <>
            <div className={`bg-(--secondary) font-mono rounded-xl shadow-xl p-6 space-y-4 flex flex-col ${user.role === "admin" ? "h-[85vh] w-[88vw]" : "h-[80vh] w-[97vw]"}`}>
                <div className="flex items-center justify-between">
                    <div className="flex gap-6 items-center">
                        <div className="flex gap-2 items-center h-10">
                            <label className="font-semibold">Filter Route:</label>
                            <select value={selectedRouteFilter} onChange={(e) => setSelectedRouteFilter(e.target.value)} className="rounded-xl h-10 bg-white shadow-xl p-2 outline-hidden">
                                <option value="">{viewMode === "pending" ? "All Pending Routes" : "All Completed Routes"}</option>
                                {routes.map((r: any) => <option key={r._id} value={r._id}>{r.code} | {r.user?.firstName} {r.user?.lastName}</option>)}
                            </select>
                        </div>
                        <div className="flex gap-2 p-1 bg-gray-200 rounded-xl">
                            <button onClick={() => handleViewMode("pending")} className={`px-4 py-1 font-bold rounded-lg transition-all ${viewMode === "pending" ? "bg-white shadow-md text-blue-800" : "text-gray-500 hover:bg-gray-400"}`}>Pending</button>
                            <button onClick={() => handleViewMode("completed")} className={`px-4 py-1 font-bold rounded-lg transition-all ${viewMode === "completed" ? "bg-white shadow-md text-green-800" : "text-gray-500 hover:bg-gray-400"}`}>Completed</button>
                        </div>
                    </div>

                    <RefreshButton onRefresh={() => {
                        setSubmitStatus("loading-warehouse");
                        reload();
                        setTimeout(() => setSubmitStatus(null), 1000);
                    }} />
                </div>

                <div className="overflow-auto bg-white rounded-xl shadow-xl flex-1">
                    <table className="w-full text-left text-sm">
                        <thead className="sticky top-0 bg-(--tertiary) z-10">
                            <tr className="border-b">
                                <th className="p-4">Driver / Route</th>
                                <th className="p-4">Pending Documents</th>
                                <th className="p-4">Total Expected Items</th>
                                <th className="p-4 text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {groupedRoutes.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="p-8 text-center text-gray-500 font-semibold text-lg">No {viewMode} returns found.</td>
                                </tr>
                            ) : (
                                groupedRoutes.map((routeGroup: any) => (
                                    <tr key={`${routeGroup.routeId}::${routeGroup.inventoryLocation}`} className="border-b hover:bg-gray-100">
                                        <td className="p-2 font-bold text-lg capitalize">{routeGroup.routeName}</td>
                                        <td className="p-2">
                                            <span className="bg-blue-400 text-blue-800 font-bold p-2 rounded-full">
                                                {routeGroup.creditMemos.length + routeGroup.preorders.length + routeGroup.loadRequests.length} Docs
                                            </span>
                                        </td>
                                        <td className="p-2 text-gray-700 font-semibold">{routeGroup.totalExpectedUI} Items</td>
                                        <td className="p-2 text-right">
                                            {viewMode === "pending" ? (
                                                <button className="p-2 text-sm font-bold rounded-xl bg-blue-400 text-blue-800 hover:text-white hover:bg-blue-800 shadow-md cursor-pointer transition-colors duration:300" onClick={() => setSelectedRouteToReceive(routeGroup)}>Receive All</button>
                                            ) : (
                                                <button className="p-2 text-sm font-bold rounded-xl bg-green-400 text-green-800 hover:text-white hover:bg-green-800 shadow-md cursor-pointer transition-colors duration:300" onClick={() => setSelectedRouteToView(routeGroup)}>View Summary</button>
                                            )}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {selectedRouteToReceive &&
                <ReceiveRouteReturnsModal
                    user={user}
                    routeData={selectedRouteToReceive}
                    onClose={() => setSelectedRouteToReceive(null)}
                    onCompleted={() => {
                        setSelectedRouteToReceive(null);
                        reload();
                    }}
                />
            }
            {selectedRouteToView &&
                <ViewRouteReturnsModal
                    routeData={selectedRouteToView}
                    onClose={() => setSelectedRouteToView(null)}
                />
            }
            {submitStatus &&
                <SubmitResultModal
                    status={submitStatus}
                    message={""}
                    onClose={() => setSubmitStatus(null)}
                    collection="Warehouse Returns"
                />
            }
        </>
    );
}