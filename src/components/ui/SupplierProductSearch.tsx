"use client";
import { useEffect, useState } from "react";
type Props = {
    onAdd: (product: any) => void;
    selectedProductIds: string[];
    disabled?: boolean;
};

export default function SupplierProductSearch({
    onAdd, selectedProductIds, disabled = false,
}: Props) {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        const search = query.trim();
        if(search.length < 2 || disabled){
            setResults([]);
            return;
        }
        const controller = new AbortController();
        const timeout = setTimeout(async() => {
            setLoading(true);
            setError("");
            try {
                const response = await fetch(`/api/products/search?q=${encodeURIComponent(search)}`, {signal: controller.signal});
                if (!response.ok) {
                    throw new Error("Could not search products.");
                }
                const data = await response.json();

                setResults(Array.isArray(data) ? data : data.items ?? []);
            } catch (err: any) {
                if(!controller.signal.aborted){
                    setError(err.message);
                }
            } finally {
                if(!controller.signal.aborted){
                    setLoading(false);
                }
            }
        }, 500);
        return () => {
            clearTimeout(timeout);
            controller.abort();
        };
    }, [query, disabled]);
    return (
        <div className="rounded-xl bg-white">
            <input 
                type="search"
                value={query}
                disabled={disabled}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, brand, SKU, UPC or vendor SKU..."
                className="h-10 w-full rounded-xl bg-white border-gray-200 border-2 px-2 outline-none focus:border-blue-500"
            />
            {loading && (
                <p className="mt-2 text-xs text-gray-500">
                    Searching products...
                </p>
            )}
            {error && (
                <p className="mt-2 text-xs text-red-600">
                    {error}
                </p>
            )}
            {query.trim().length >=2 && !loading && (
                <div className="mt-2 max-h-72 space-y-1 overflow-y-auto">
                    {results.map((product) => {
                        const selected = selectedProductIds.includes(String(product._id));
                        return (
                            <button
                                key={product._id}
                                type="button"
                                disabled={selected || disabled}
                                onClick={() => {
                                    onAdd(product);
                                    setQuery("");
                                    setResults([]);
                                }}
                                className="flex w-full items-center justify-between gap-2 rounded-lg p-2 text-left hover:bg-blue-100 disabled:opacity-50"
                            >
                                <div className="min-w-0">
                                    <p className="font-bold text-gray-900 capitalize">
                                        {product.brand?.name?.toLowerCase() ?? "Unbranded"}{" "}
                                        {product.name?.toLowerCase()}{" "}
                                        {product.weight ? `${product.weight}${product.unit?.toUpperCase()}` : ""}
                                    </p>
                                    <p className="text-xs text-gray-500">
                                        SKU: {product.sku || "-"}
                                        {" | "}
                                        UPC: {product.upc || "-"}
                                    </p>
                                    <p className="text-xs text-gray-500">
                                        Vendor SKU: {product.vendorSku || "-"}
                                    </p>
                                </div>
                                <span className="shrink-0 text-sm font-bold text-blue-700">
                                    {selected ? "Added" : "+ Add"}
                                </span>
                            </button>
                        );
                    })}
                    {!results.length && !error && (
                        <p className="p-3 text-center text-sm text-gray-500">
                            No products found.
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}