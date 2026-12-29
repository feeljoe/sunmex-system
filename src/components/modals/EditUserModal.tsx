"use client";

import { useState } from "react";
import SubmitResultModal from "./SubmitResultModal";

export function EditUserModal({ user, onClose, onSaved }: any) {
  const [submitStatus, setSubmitStatus] = useState<"loading" | "error" | "success" | "info" | null>(null);
  const [message, setMessage] = useState("");

  const [form, setForm] = useState({
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    email: user.email || "",
    phoneNumber: user.phoneNumber || "",
    userRole: user.userRole,
    password: "",
    salary: user.salary || 0,
    location: user.location || "phoenix",
    isActive: user.isActive !== false,
    payrollEnabled: user.payrollEnabled !== false,
  });

  const [loading, setLoading] = useState(false);

  const updateField = (key: string, value: string) => {
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const submit = async () => {
    setLoading(true);
    setSubmitStatus("loading");
    try {
      const res = await fetch(`/api/users/${user._id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if(!res.ok) {
        throw new Error(data.error || "Failed to update user");
      }
      setMessage("User updated successfully");
      setSubmitStatus("success");
      onSaved();
    } catch (err: any) {
      setMessage(err.message || "Error updating user");
      console.error(err);
      setSubmitStatus("error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-(--secondary) rounded-2xl shadow-2xl w-full max-w-xl max-h-[95dvh] overflow-y-auto p-4 sm:p-6 space-y-4">

        <h2 className="text-lg lg:text-2xl font-semibold text-center p-2">Edit User</h2>

        <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col">
            <label className="font-bold">First Name: </label>
            <input
                type="text"
                className="bg-white rounded-xl p-2"
                placeholder="First Name"
                value={form.firstName}
                onChange={e => updateField("firstName", e.target.value)}
            />
            </div>
            <div className="flex flex-col">
                <label className="font-bold">Last Name</label>
                <input
                    type="text"
                    className="bg-white rounded-xl p-2"
                    placeholder="Last Name"
                    value={form.lastName}
                    onChange={e => updateField("lastName", e.target.value)}
                />
          </div>
          <div className="flex flex-col">
            <label className="font-bold">Username</label>
            <input
                type="text"
                className="bg-white rounded-xl p-2"
                placeholder="Username"
                value={form.username}
                onChange={e => updateField("username", e.target.value)}
            />
          </div>
          <div className="flex flex-col">
            <label className="font-bold">User Role</label>
            <select
                className="bg-white rounded-xl p-2 h-10"
                value={form.userRole}
                onChange={e => updateField("userRole", e.target.value)}
            >
                <option value="owner">Owner</option>
                <option value="admin">Admin</option>
                <option value="vendor">Vendor</option>
                <option value="driver">Driver</option>
                <option value="warehouse">Warehouse</option>
                <option value="onRoute">On Route</option>
            </select>
          </div>
          <div className="flex flex-col">
            <label className="font-bold">Location</label>
            <select
                className="bg-white rounded-xl p-2 h-10"
                value={form.location}
                onChange={e => updateField("location", e.target.value)}
            >
                <option value="phoenix">Phoenix</option>
                <option value="yuma">Yuma</option>
                <option value="tucson">Tucson</option>
                <option value="elPaso">El Paso</option>
                <option value="lasVegas">Las Vegas</option>
            </select>
          </div>
          <div className="flex flex-col">
            <label className="font-bold">Email</label>
          <input 
            className="bg-white rounded-xl p-2"
            placeholder="Email"
            value={form.email}
            onChange={e => updateField("email", e.target.value)}
          />
          </div>
          <div className="flex flex-col">
            <label className="font-bold">Phone Number</label>
          <input
            className="bg-white rounded-xl p-2"
            placeholder="Phone Number"
            value={form.phoneNumber}
            onChange={e => updateField("phoneNumber", e.target.value)}
          />
            </div>
        </div>
        <div className="flex flex-col">
                <label className="font-bold">Password</label>
                <input
            className="bg-white p-2 rounded-xl w-full"
            type="password"
            placeholder="New Password (leave blank to keep current)"
            value={form.password}
            onChange={e => updateField("password", e.target.value)}
          />
        </div>
        <div className="flex flex-col">
                <label className="font-bold">Salary</label>
                <input
            className="bg-white p-2 rounded-xl w-full"
            type="number"
            placeholder="Set Salary (leave blank to keep current)"
            value={form.salary}
            onChange={e => updateField("salary", e.target.value)}
          />
        </div>

        <section className="space-y-2 rounded-xl bg-white p-3 text-sm">
          <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={form.isActive} onChange={e=>setForm(prev=>({...prev,isActive:e.target.checked}))}/><span><b>Active account</b><br/><span className="text-xs text-gray-600">Inactive accounts cannot sign in or reuse their existing authenticated sessions.</span></span></label>
          <label className="flex items-start gap-2"><input className="mt-1" type="checkbox" checked={form.payrollEnabled} onChange={e=>setForm(prev=>({...prev,payrollEnabled:e.target.checked}))}/><span><b>Include in payroll</b><br/><span className="text-xs text-gray-600">Applies to future calculations, not already processed payroll. Independent of account access.</span></span></label>
        </section>
        <div className="flex justify-between gap-4 pt-4">
          <button
            className="px-4 py-2 rounded-xl font-bold bg-gray-400 text-gray-800 hover:bg-gray-800 hover:text-white cursor-pointer transition-colors duration:500"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="px-4 py-2 rounded-xl font-bold bg-blue-400 text-blue-800 hover:bg-blue-800 hover:text-white disabled:opacity-50 cursor-pointer transition-colors duration:500"
            onClick={submit}
            disabled={loading}
          >
            Save Changes
          </button>
        </div>
      </div>
      {submitStatus && (
        <SubmitResultModal 
          status={submitStatus}
          message={message}
          onClose={() => {
            onClose();
          }}
          collection="User"
        />
      )}
    </div>
  );
}
