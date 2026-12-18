"use client";

import { useEffect, useMemo, useState } from "react";
import StepSelectClient from "./StepSelectClient";
import StepAddProducts from "./StepAddProducts";
import StepConfirm from "./StepConfirm";
import SubmitResultModal from "@/components/modals/SubmitResultModal";
import { useList } from "@/utils/useList";
import { applyPricingLists } from "@/utils/applyPricingLists";
import ReturnReasonModal from "@/components/modals/ReturnReasonModal";
import { useRouter } from "next/navigation";
import { useSidebar } from "@/app/components/SideBarContext";

type CreditMemoWizardProps = {
  userRole: any;
  mode?: "create" | "edit";
  existingCreditMemo?: any;
};

export default function CreditMemoWizard({
  userRole,
  mode = "create",
  existingCreditMemo,
}: CreditMemoWizardProps) {

  const isEdit = mode === "edit";
  const router = useRouter();
  const { sidebarOpen } = useSidebar();

  const [submitStatus, setSubmitStatus] =
    useState<"loading" | "error" | "success" | null>(null);

  const [message, setMessage] = useState("");

  const [step, setStep] = useState(isEdit ? 2 : 1);

  const [selectedClient, setSelectedClient] =
    useState<any | null>(existingCreditMemo?.client || null);

  const [products, setProducts] =
    useState<any[]>([]);

  const [showReasonModal, setShowReasonModal] =
    useState(false);

  const { items: pricingLists } =
    useList("/api/pricingLists", { limit: 1000 });

  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number; capturedAt: Date } | null>(null);

  // Prefill in edit mode
  useEffect(() => {
    if (!existingCreditMemo) return;

    setSelectedClient(existingCreditMemo.client);

    setProducts(
      existingCreditMemo.products.map((p: any) => ({
        creditMemoLineId: p._id?.toString(),
        lineId: Math.random().toString(36).substring(2, 9),
        productId: p.product?._id,
        brandId: p.product?.brand?._id,
        brand: p.product?.brand?.name,
        name: p.product?.name,
        sku: p.product?.sku,
        upc: p.product?.upc,
        weight: p.product?.weight,
        unit: p.product?.unit,
        caseSize: p.product?.caseSize,
        quantity: p.quantity ?? 0,
        pickedQuantity: p.pickedQuantity ?? 0,
        returnedQuantity: p.returnedQuantity ?? 0,
        warehouseVerifiedQuantity: p.warehouseVerifiedQuantity ?? 0,
        basePrice: p.actualCost,
        unitPrice: p.actualCost,
        returnReason: p.returnReason || "",
        condition: p.condition || "",
        expirationDate: p.expirationDate || "",
      }))
    );

  }, [existingCreditMemo]);

  useEffect(() => {
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setUserLocation({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            capturedAt: new Date(),
          });
        },
        (error) => {
          console.warn("Could not get location: ", error.message);
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    }
    console.log("User location: ", userLocation);
  }, []);

  const pricedProducts = useMemo(() => {
    return applyPricingLists(products, selectedClient, pricingLists)
      .map(p => ({
        ...p,
        effectiveUnitPrice:
          Number(p.effectiveUnitPrice) || p.basePrice || 0,
      }));
  }, [products, selectedClient, pricingLists]);

  const total = useMemo(() => {
    return pricedProducts.reduce(
      (sum, p) =>
        sum + p.quantity * p.effectiveUnitPrice,
      0
    );
  }, [pricedProducts]);

  const validateStep = (step: number) => {
    if (step === 1) return !!selectedClient;

    if (step === 2) return (products.length > 0);
  };

  const submitCreditMemo = async () => {

    setSubmitStatus("loading");

    const productsWithCost = pricedProducts
      .filter(p => p.quantity > 0)
      .map(p => ({
        product: p.productId,
        quantity: p.quantity,
        actualCost: p.effectiveUnitPrice,
        returnReason: p.returnReason,
        condition: p.condition,
        expirationDate: p.expirationDate,
        ...(isEdit && {
          creditMemoLineId: p.creditMemoLineId,
        }),
        ...(isEdit && userRole === "admin" && {
          pickedQuantity: p.pickedQuantity ?? 0,
          returnedQuantity: p.returnedQuantity ?? 0,
        }),
      }));

    const url = isEdit
      ? `/api/credit-memos/${existingCreditMemo._id}`
      : "/api/credit-memos";

    const method = isEdit ? "PATCH" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client: selectedClient?._id,
        location: userLocation,
        products: productsWithCost,
        total,
      }),
    });

    if (!res.ok) {
      const error = await res.json();
      setSubmitStatus("error");
      setMessage(error?.error || "Could not submit credit memo");
      return;
    }

    setSubmitStatus("success");
    setMessage(
      isEdit
        ? "Credit memo updated"
        : "Credit memo submitted"
    );
  };
  useEffect(() => {
    if (submitStatus !== "success") return;
    const timeout = setTimeout(() => {
      router.replace("/pages/sales/creditmemo");
    }, 1000);
    return () => clearTimeout(timeout);
  }, [submitStatus, router]);

  const next = () => {
    if (step === 2) {
      setShowReasonModal(true);
      return;
    }
    setStep(s => Math.min(s + 1, 3));
  };

  const back = () =>
    setStep(s => Math.max(s - 1, 1));

  const handleSelectedClient = (client: any) => {
    setSelectedClient(client);
    setStep(2);
  }

  return (
    <div className={`p-1 flex h-[calc(100dvh-60px)] w-[calc(100dvw-8px)] min-h-0 min-w-0 flex-col transition-all duration-300 ${sidebarOpen ? "lg:w-[calc(100dvw-264px)]" : "lg:w-[calc(100dvw-72px)]"}`}>
      <div className="bg-(--secondary) px-2 py-3 rounded-3xl shadow-xl h-full w-full overflow-auto">

        {step === 1 && (
          <StepSelectClient
            userRole={userRole}
            selectedClient={selectedClient}
            onSelect={handleSelectedClient}
          />
        )}

        {step === 2 && (
          <StepAddProducts
            userRole={userRole}
            mode={mode}
            products={pricedProducts}
            setProducts={setProducts}
            pricingLists={pricingLists}
            selectedClient={selectedClient}
          />
        )}

        {step === 3 && (
          <StepConfirm
            client={selectedClient}
            products={pricedProducts}
            total={total}
          />
        )}

        {showReasonModal && (
          <ReturnReasonModal
            products={products}
            onCancel={() => setShowReasonModal(false)}
            onConfirm={(updated) => {
              setProducts(updated);
              setShowReasonModal(false);
              setStep(3);
            }}
          />
        )}

        {submitStatus && (
          <SubmitResultModal
            status={submitStatus}
            message={message}
            onClose={() => {
              if (submitStatus === "loading") return;

              if (submitStatus === "success") {
                router.replace("/pages/sales/creditmemo");
                return;
              }

              setSubmitStatus(null);
            }}
            collection="Credit Memo"
          />
        )}

      </div>

      <div className="flex w-full justify-between">
        <div>
          <button
            hidden={step === 1}
            onClick={back}
            className="px-5 py-3 bg-gray-300 shadow-xl rounded-xl cursor-pointer"
          >
            Go Back
          </button>
        </div>

        <div className="flex gap-4">
          {step < 3 ? (
            <button
              disabled={!validateStep(step)}
              onClick={next}
              hidden={step === 1}
              className={`
                px-5 py-3 rounded-xl font-bold text-white
                ${validateStep(step)
                  ? "bg-blue-500 hover:bg-blue-600"
                  : "bg-blue-100 cursor-not-allowed"}
              `}
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={submitCreditMemo}
              disabled={submitStatus === "loading" || submitStatus === "success"}
              className="px-5 py-3 bg-green-600 text-white rounded-xl cursor-pointer"
            >
              {isEdit ? "Update" : "Submit"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}