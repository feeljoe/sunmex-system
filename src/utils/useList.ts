"use client";
import { useCallback, useEffect, useRef, useState } from "react";

interface UseListOptions {
  page?: number;
  limit?: number;
  search?: string;
  [key: string]: any;
}

export function useList<T = any>(baseUrl: string, options: UseListOptions = {}) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<any>({});
  const [loading, setLoading] = useState(Boolean(baseUrl));
  const [error, setError] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const params = new URLSearchParams();
  for (const key of Object.keys(options).sort()) {
    if (options[key] !== undefined && options[key] !== null) {
      params.set(key, String(options[key]));
    }
  }
  const query = params.toString();
  const fetchData = useCallback(async (): Promise<void> => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setError(null);
    if (!baseUrl) {
      setItems([]); setTotal(0); setMeta({}); setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`${baseUrl}${baseUrl.includes("?") ? "&" : "?"}${query}`, {
        signal: controller.signal, cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
      if (controller.signal.aborted) return;
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotal(typeof data.total === "number" ? data.total : 0);
      const { items: _items, total: _total, ...rest } = data;
      setMeta(rest);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Use List error:", err);
      setError(err instanceof Error ? err.message : "Unable to load data");
      setItems([]); setTotal(0); setMeta({});
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [baseUrl, query]);
  useEffect(() => {
    void fetchData();
    return () => active.current?.abort();
  }, [fetchData]);
  return { items, total, meta, loading, error, reload: fetchData };
}
