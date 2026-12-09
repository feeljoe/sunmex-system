"use client";

import { useRef, useState } from "react";
import { generatePreorderPDF } from "@/utils/generatePreorderPDF";

export function usePreorderPDF() {
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const processing = useRef(false);

  const downloadPDF = async (preorderId: string) => {
    if (processing.current) return;

    processing.current = true;
    setPdfLoading(true);
    setPdfError(null);

    try {
      if (!preorderId) {
        throw new Error("Missing preorder ID");
      }

      const res = await fetch(
        `/api/preOrders/${encodeURIComponent(preorderId)}`,
        {
          method: "GET",
          cache: "no-store",
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(
          data.error || "Failed to retrieve preorder"
        );
      }

      await generatePreorderPDF(data);

    } catch (err) {
      console.error("PDF GENERATION ERROR:", err);

      setPdfError(
        err instanceof Error
          ? err.message
          : "Failed to generate PDF"
      );

    } finally {
      processing.current = false;
      setPdfLoading(false);
    }
  };

  return {
    downloadPDF,
    pdfLoading,
    pdfError,
  };
}