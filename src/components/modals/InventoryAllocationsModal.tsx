"use client";
import { useEffect, useState } from "react";
import PreorderDetailsModal from "./PreorderDetailsModal";

export type InventoryLocation =
    | "phoenix"
    | "yuma"
    | "tucson"
    | "elPaso"
    | "lasVegas";

export type AllocationType =
    | "presaved"
    | "onRoute";

type AllocationDocumentModel =
    | "PreOrder"
    | "CreditMemo"
    | "LoadRequest";

interface InventoryAllocation {
    _id: string;
    number: string;
    documentModel: AllocationDocumentModel;
    client: string;
    route: string;
    status: string;
    quantity: number;
    createdAt: string;
    description: string;
}

interface AllocationResponse {
    items: InventoryAllocation[];
    inventoryLocation: InventoryLocation;
    inventoryQuantity: number;
    allocatedQuantity: number;
    difference: number;
    calculationComplete: boolean;
    reconciliationAllowed: boolean;
    inventorySnapshotAt: string;
    calculatedAt: string;
    userRole: string;
}
interface Props {
    inventoryId: string;
    productName: string;
    inventoryLocation: InventoryLocation;
    allocation: AllocationType;
    onClose: () => void;
}

const LOCATION_NAMES: Record<InventoryLocation, string> = {
    phoenix: "Phoenix",
    yuma: "Yuma",
    tucson: "Tucson",
    elPaso: "El Paso",
    lasVegas: "Las Vegas",
};

const PREORDER_API = "/api/preOrders";

export default function InventoryAllocationsModal({ inventoryId, productName, inventoryLocation, allocation, onClose }: Props) {
    const [data, setData] = useState<AllocationResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [selectedPreorder, setSelectedPreorder] = useState<any | null>(null);
    const [loadingPreorderId, setLoadingPreorderId] = useState<string | null>(null);
    const [sourceFilter, setSourceFilter] = useState("all");

    useEffect(() => {
        const controller = new AbortController();
        async function fetchAllocations() {
            setLoading(true);
            setError("");
            setData(null);
            try {
                const params = new URLSearchParams({
                    inventoryId, inventoryLocation, allocation,
                });
                const response = await fetch(`/api/productInventory/allocations?${params}`, {
                    signal: controller.signal,
                    cache: "no-store",
                });
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.error || "Failed to retreive allocations");
                }
                if (!controller.signal.aborted) {
                    setData(result);
                }
            } catch (error: any) {
                if (error.name !== "AbortError" && !controller.signal.aborted) {
                    setError(error.message);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            }
        }
        fetchAllocations();
        return () => controller.abort();
    }, [inventoryId, inventoryLocation, allocation]);

    const openPreorder = async (id: string) => {
        if (loadingPreorderId) return;

        setLoadingPreorderId(id);
        setError("");
        try {
            const response = await fetch(`${PREORDER_API}/${id}`, { cache: "no-store" });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || "Failed to load preorder");
            }
            setSelectedPreorder(result);
        } catch (err: any) {
            setError(err.message);
        } finally {
            setLoadingPreorderId(null);
        }
    };

    const title = allocation === "presaved" ? "Presaved Inventory Allocations" : "On Route Inventory Allocations";

    const formatQuantity = (value: number) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 2, });

    const filteredItems = (data?.items ?? []).filter((item) => sourceFilter === "all" || item.documentModel === sourceFilter);
    const sourceLabels = {
        PreOrder: "PreOrder",
        CreditMemo: "Credit Memo",
        LoadRequest: "Load Request",
    };
    const sourceColors = {
        PreOrder: "bg-blue-100 text-blue-800",
        CreditMemo: "bg-purple-100 text-purple-800",
        LoadRequest: "bg-orange-100 text-orange-800",
    };

    if (selectedPreorder) {
        return (
            <PreorderDetailsModal
                preorder={selectedPreorder}
                userRole={data?.userRole ?? "warehouse"}
                onEdit={() => { }}
                onClose={() => setSelectedPreorder(null)}
            />
        );
    }
    return (
        <div
            onClick={onClose}
            className="fixed inset-0 z-[60] bg-black/60 flex items-center justify-center p-2"
        >
            <div
                onClick={(e) => e.stopPropagation()}
                className="bg-(--secondary) rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden font-mono">
                <div className="bg-(--tertiary) p-2 flex items-center justify-between">
                    <div>
                        <h2 className="text-xl font-bold">
                            {title}
                        </h2>
                        <p className="text-sm font-semibold capitalize">
                            {productName}
                        </p>
                        <p className="text-sm text-gray-600">
                            Warehouse: {LOCATION_NAMES[inventoryLocation]}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="bg-red-400 hover:bg-red-800 text-red-800 hover:text-white rounded-xl p-2 cursor-pointer"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-6">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                        </svg>
                    </button>
                </div>
                <div className="p-2 overflow-y-auto flex-1">
                    {loading && (
                        <div className="flex justify-center items-center gap-3 p-10">
                            <div className="w-6 h-6 rounded-full border-4 border-blue-500 border-t-transparent animate-spin" />
                            <span className="font-bold">Loading Allocations...</span>
                        </div>
                    )}
                    {error && (
                        <p className="text-red-600 bg-red-100 p-2 rounded-xl mb-2">
                            {error}
                        </p>
                    )}
                    {!loading && data && (
                        <>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
                                <div className="bg-white rounded-xl shadow-xl p-2">
                                    <p className="text-gray-500 text-xs">Warehouse</p>
                                    <p className="font-bold">{LOCATION_NAMES[data.inventoryLocation]}</p>
                                </div>
                                <div className="bg-white rounded-xl shadow-xl p-2">
                                    <p className="text-gray-500 text-xs">Inventory Balance</p>
                                    <p className="font-bold text-xl">{formatQuantity(data.inventoryQuantity)}</p>
                                </div>
                                <div className="bg-white rounded-xl shadow-xl p-2">
                                    <p className="text-gray-500 text-xs">
                                        Located Inventory
                                    </p>
                                    <p className="font-bold text-xl text-green-700">
                                        {formatQuantity(data.allocatedQuantity)}
                                    </p>
                                </div>
                                <div className="bg-white rounded-xl shadow-xl p-2">
                                    <p className="text-gray-500 text-xs">Difference</p>
                                    <p className={`font-bold text-xl ${Math.abs(data.difference) > 0.000001 ? "text-orange-600" : "text-green-600"}`}>
                                        {formatQuantity(data.difference)}
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-col gap-3">

                                {/* Allocation source filters */}

                                <div className="flex gap-2 overflow-x-auto whitespace-nowrap pb-1">
                                    {[
                                        { value: "all", label: "All" },
                                        { value: "PreOrder", label: "PreOrders" },
                                        { value: "CreditMemo", label: "Credit Memos" },
                                        { value: "LoadRequest", label: "Load Requests" },
                                    ].map((filter) => (
                                        <button
                                            key={filter.value}
                                            type="button"
                                            onClick={() => setSourceFilter(filter.value)}
                                            className={`px-3 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${sourceFilter === filter.value ? "bg-blue-700 text-white" : "bg-white text-gray-600 hover:bg-blue-100"}`}
                                        >
                                            {filter.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Desktop table */}
                                <div className="hidden md:block max-h-[48vh] overflow-auto rounded-xl shadow-xl">
                                    <table className="w-full text-sm text-left">
                                        <thead className="bg-(--tertiary) sticky top-0">
                                            <tr className="whitespace-nowrap">
                                                <th className="p-2">Type</th>
                                                <th className="p-2">Document #</th>
                                                <th className="p-2">Client / Destination</th>
                                                <th className="p-2">Route</th>
                                                <th className="p-2">Status</th>
                                                <th className="p-2">Allocation Reason</th>
                                                <th className="p-2 text-right">Quantity</th>
                                            </tr>
                                        </thead>

                                        <tbody className="bg-white">
                                            {filteredItems.map((item) => (
                                                <tr
                                                    key={`${item.documentModel}-${item._id}`}
                                                    className="border-b"
                                                >
                                                    <td className="p-2">
                                                        <span className={`px-2 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${sourceColors[item.documentModel]}`}>
                                                            {sourceLabels[item.documentModel]}
                                                        </span>
                                                    </td>

                                                    <td className="p-2 whitespace-nowrap">
                                                        {item.documentModel === "PreOrder" ? (
                                                            <button
                                                                type="button"
                                                                disabled={loadingPreorderId !== null}
                                                                onClick={() => openPreorder(item._id)}
                                                                className="font-bold text-blue-700 hover:underline cursor-pointer"
                                                            >
                                                                {loadingPreorderId === item._id
                                                                    ? "Loading..."
                                                                    : item.number}
                                                            </button>
                                                        ) : (
                                                            <span className="font-bold">
                                                                {item.number}
                                                            </span>
                                                        )}
                                                    </td>

                                                    <td className="p-2 capitalize">
                                                        {item.client}
                                                    </td>

                                                    <td className="p-2">
                                                        {item.route}
                                                    </td>

                                                    <td className="p-2 capitalize">
                                                        {item.status}
                                                    </td>

                                                    <td className="p-2 text-xs text-gray-600">
                                                        {item.description}
                                                    </td>

                                                    <td className="p-2 text-right font-bold">
                                                        {formatQuantity(item.quantity)}
                                                    </td>
                                                </tr>
                                            ))}

                                            {filteredItems.length === 0 && (
                                                <tr>
                                                    <td
                                                        colSpan={7}
                                                        className="p-5 text-center text-gray-500"
                                                    >
                                                        No allocations found.
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>

                                {/* Mobile cards */}

                                <div className="md:hidden flex flex-col gap-3">
                                    {filteredItems.map((item) => (
                                        <div
                                            key={`${item.documentModel}-${item._id}`}
                                            className="bg-white rounded-xl shadow-md border border-gray-200 p-3">
                                            <div className="flex justify-between gap-2">
                                                <div className="min-w-0">
                                                    <span className={`inline-block text-xs px-2 py-1 rounded-lg ${sourceColors[item.documentModel]}`}>
                                                        {sourceLabels[item.documentModel]}
                                                    </span>

                                                    <p className="mt-2 font-bold text-lg">
                                                        {item.number}
                                                    </p>

                                                    <p className="text-xs text-gray-500 capitalize">
                                                        {item.client}
                                                    </p>
                                                </div>

                                                <div className="text-right">
                                                    <p className="text-xs text-gray-500">
                                                        Quantity
                                                    </p>

                                                    <p className="text-2xl font-bold">
                                                        {formatQuantity(item.quantity)}
                                                    </p>

                                                    <p className="text-xs capitalize">
                                                        {item.status}
                                                    </p>
                                                </div>
                                            </div>

                                            <div className="mt-3 border-t pt-2">
                                                <p className="text-xs text-gray-500">
                                                    Route: {item.route}
                                                </p>

                                                <p className="text-sm font-semibold mt-1">
                                                    {item.description}
                                                </p>
                                            </div>

                                            {item.documentModel === "PreOrder" && (
                                                <button
                                                    type="button"
                                                    disabled={loadingPreorderId !== null}
                                                    onClick={() => openPreorder(item._id)}
                                                    className="w-full mt-3 rounded-xl bg-blue-100 text-blue-800 py-2 font-bold">
                                                    {loadingPreorderId === item._id
                                                        ? "Loading..."
                                                        : "View PreOrder"}
                                                </button>
                                            )}
                                        </div>
                                    ))}

                                    {filteredItems.length === 0 && (
                                        <p className="p-5 text-center text-gray-500">
                                            No allocations found.
                                        </p>
                                    )}
                                </div>

                                {/* Totals */}

                                <div
                                    className="flex justify-between rounded-xl bg-white p-3 font-bold">
                                    <span>Filtered allocation total</span>

                                    <span>
                                        {formatQuantity(
                                            filteredItems.reduce(
                                                (sum, item) => sum + item.quantity,
                                                0
                                            )
                                        )}
                                    </span>
                                </div>
                            </div>
                            {Math.abs(data.difference) > 0.000001 && (
                                <div className="mt-2 bg-orange-50 border border-orange-200 rounded-xl p-2 text-orange-800 text-sm">
                                    The current inventory balance differs from the quantities found in these preorders.
                                    Other allocations, partial picking or pending inventory adjustments may explain this difference.
                                </div>
                            )}
                            <p className="text-xs text-gray-500 mt-3 text-center">
                                Click a preorder number to view the full invoice.
                            </p>

                            {!data.calculationComplete && (
                                <div
                                    className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">
                                    <p className="font-bold">
                                        Allocation verification in progress
                                    </p>

                                    <p className="mt-1 text-xs">
                                        The quantities shown are currently for auditing
                                        purposes. Inventory reconciliation is disabled
                                        until all allocation sources have been verified.
                                    </p>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    )
}