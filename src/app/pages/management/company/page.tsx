"use client";

import { useState } from "react";
import CompanySettingsForm from "@/components/forms/CompanySettingsForm";
import PayrollSettingsForm from "@/components/forms/PayrollSettingsForm";

type SettingsTab = "company" | "payroll";

export default function CompanySettingsPage() {
  const [activeTab, setActiveTab] =
    useState<SettingsTab>("company");

  const tabs: { id: SettingsTab; label: string }[] = [
    {
      id: "company",
      label: "Company Settings",
    },
    {
      id: "payroll",
      label: "Payroll Settings",
    },
  ];

  return (
    <main className="flex flex-col flex-1 min-h-0 w-full p-1 gap-1">

      {/* Settings tabs */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex shrink-0 gap-1 rounded-3xl bg-(--secondary) p-1 shadow-md"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`
              p-2 rounded-3xl
              text-sm md:text-base font-bold
              cursor-pointer transition-all duration-200
              ${
                activeTab === tab.id
                  ? "bg-blue-700 text-white shadow-md"
                  : "text-gray-600 hover:bg-blue-100 hover:text-blue-700"
              }
            `}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Active settings screen */}
      <div className="flex-1 min-h-0 overflow-y-auto">

        <div
          role="tabpanel"
          hidden={activeTab !== "company"}
        >
          <CompanySettingsForm />
        </div>

        <div
          role="tabpanel"
          hidden={activeTab !== "payroll"}
        >
          <PayrollSettingsForm />
        </div>

      </div>
    </main>
  );
}