"use client";

import {
  useEffect,
  useRef,
  useState,
} from "react";

import { useRouter } from "next/navigation";
import PersonaEditor from "./PersonaEditor";
import { defaultPersona, type Persona } from "@/lib/avatar/persona";

import {
  XMarkIcon,
  CheckCircleIcon,
  ArrowPathIcon,
  UserCircleIcon,
  CheckIcon,
} from "@heroicons/react/24/outline";

interface AvatarOption {
  _id: string;
  name: string;
  imageUrl: string;
}

interface AvatarSelectorProps {
  name: string;
  currentAvatar: {
    id: string;
    name: string;
    imageUrl: string;
  } | null;

  currentMode: "catalog" | "personal";
  personalAvatar: Persona | null;
  onClose: () => void;
}

export default function AvatarSelector({
  name,
  currentAvatar,
  currentMode,
  personalAvatar,
  onClose,
}: AvatarSelectorProps) {

  const router = useRouter();

  const dialogRef = useRef<HTMLDialogElement>(null);

  const [avatars, setAvatars] = useState<AvatarOption[]>([]);

  const [selected, setSelected] = useState<string | null>(
    currentAvatar?.id ?? null
  );

  const [mode,setMode]=useState(currentMode);
  const [draft,setDraft]=useState<Persona>(personalAvatar??defaultPersona);
  const [catalogError,setCatalogError]=useState("");
  const changed = mode!==currentMode || (mode==="personal" ? JSON.stringify(draft)!==JSON.stringify(personalAvatar) : selected!==(currentAvatar?.id??null));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const fullName = name.split(" ");

  const initials = (
    `${fullName[0]?.[0] ?? ""}${fullName[1]?.[0] ?? ""}`
  ).toUpperCase();

  const selectedAvatar =
    avatars.find(avatar => avatar._id === selected) ??
    (
      currentAvatar?.id === selected
        ? currentAvatar
        : null
    );

  // ==========================================
  // OPEN MODAL
  // ==========================================

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    return () => {
      if (dialog?.open) {
        dialog.close();
      }
    };
  }, []);

  // ==========================================
  // FETCH AVAILABLE AVATARS
  // ==========================================

  useEffect(() => {

    const controller = new AbortController();

    async function loadAvatars() {
      try {
        const response = await fetch("/api/avatars", {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error("Unable to load avatars");
        }

        const data = await response.json();

        if (!Array.isArray(data)) {
          throw new Error("Invalid avatar catalog");
        }

        setAvatars(data);

      } catch (err) {
        if (!controller.signal.aborted) {
          setCatalogError(
            err instanceof Error
              ? err.message
              : "Unable to load avatars"
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadAvatars();

    return () => controller.abort();

  }, []);

  // ==========================================
  // SAVE SELECTED AVATAR
  // ==========================================

  async function saveAvatar() {

    if (
      saving ||
      (mode==="catalog" && loading) ||
      !changed
    ) {
      return;
    }

    setSaving(true);
    setError("");

    try {

      const response = await fetch(
        "/api/users/me/avatar",
        {
          method: "PATCH",

          headers: {
            "Content-Type": "application/json",
          },

          body: JSON.stringify(mode==="personal"?{mode,personalAvatar:draft}:{mode,avatarId:selected}),
        }
      );

      const result = await response.json().catch(
        () => null
      );

      if (!response.ok) {
        throw new Error(
          result?.error || "Unable to save avatar"
        );
      }

      // Refresh the server layout to retrieve
      // the user's new avatar.
      router.refresh();

      onClose();

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save avatar"
      );
    } finally {
      setSaving(false);
    }
  }

  return (

    <dialog
      ref={dialogRef}
      aria-labelledby="avatar-selector-title"

      onCancel={event => {
        event.preventDefault();

        if (!saving) {
          onClose();
        }
      }}

      className="
        fixed inset-0 m-auto
        w-[94%] max-w-lg
        max-h-[90dvh]
        overflow-hidden
        rounded-3xl border-0
        bg-white p-0
        shadow-2xl
        backdrop:bg-black/50
      "
    >

      <div className="flex max-h-[90dvh] flex-col">

        {/* MODAL HEADER */}

        <div
          className="
            flex shrink-0 items-center
            justify-between gap-3
            border-b border-gray-200 p-4
          "
        >
          <div className="min-w-0">

            <h2
              id="avatar-selector-title"
              className="text-xl font-bold text-gray-800"
            >
              Your avatar
            </h2>

            <p className="text-sm text-gray-500">
              Personalize your Sunmex profile.
            </p>

          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close avatar selector"
            className="
              shrink-0 rounded-xl p-2
              text-gray-500
              hover:bg-gray-100
              disabled:opacity-50
            "
          >
            <XMarkIcon className="size-6" />
          </button>

        </div>

        <div className="grid shrink-0 grid-cols-2 gap-1 border-b bg-gray-50 p-2">
          {([["catalog","Choose avatar"],["personal","Create avatar"]] as const).map(([key,label])=><button key={key} type="button" disabled={saving} aria-pressed={mode===key} className={`rounded-xl px-3 py-2 text-sm font-semibold ${mode===key?"bg-(--quarteary) text-white":"text-gray-600 hover:bg-white"}`} onClick={()=>{setMode(key);setError("");}}>{label}</button>)}
        </div>
        {/* SCROLLABLE CONTENT */}

        <div className="min-h-0 flex-1 overflow-y-auto p-4">

          {mode==="personal"?<PersonaEditor value={draft} onChange={setDraft} disabled={saving}/>:<>
          {/* SELECTED AVATAR PREVIEW */}

          <div
            className="
              mb-5 flex flex-col
              items-center gap-2
              rounded-2xl bg-gray-50 p-5
            "
          >

            <div
              className="
                flex size-28 items-center
                justify-center overflow-hidden
                rounded-full border-4
                border-white
                bg-(--quarteary)
                shadow-lg
              "
            >

              {selectedAvatar ? (

                <img
                  src={selectedAvatar.imageUrl}
                  alt={selectedAvatar.name}
                  className="size-full object-cover"
                />

              ) : (

                <span className="text-4xl font-bold text-white">
                  {initials || "U"}
                </span>

              )}

            </div>

            <p className="text-lg font-bold text-gray-800">
              {name}
            </p>

            <p className="text-sm text-gray-500">
              {selectedAvatar?.name ?? "Default avatar"}
            </p>

          </div>

          {/* AVAILABLE AVATARS */}

          <div className="mb-3 flex items-center justify-between">

            <h3 className="font-semibold text-gray-700">
              Available Avatars
            </h3>

            <span className="text-xs text-gray-500">
              {avatars.length} avatars
            </span>

          </div>

          {loading ? (

            <div className="flex items-center justify-center gap-2 py-8">

              <ArrowPathIcon
                className="size-6 animate-spin text-gray-400"
              />

              <span className="text-sm text-gray-500">
                Loading avatars...
              </span>

            </div>

          ) : (

            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">

              {/* DEFAULT AVATAR OPTION */}

              <button
                type="button"
                disabled={saving}
                onClick={() => setSelected(null)}
                aria-pressed={selected === null}

                className={`
                  relative flex min-w-0 flex-col
                  items-center gap-2
                  rounded-2xl border-2 p-3
                  transition-all
                  ${
                    selected === null
                      ? "border-(--quarteary) bg-gray-100"
                      : "border-transparent hover:bg-gray-50"
                  }
                `}
              >

                <div
                  className="
                    flex size-16 items-center
                    justify-center rounded-full
                    bg-gray-200
                  "
                >
                  <UserCircleIcon
                    className="size-12 text-gray-500"
                  />
                </div>

                <span className="text-xs font-medium text-gray-700">
                  Default
                </span>

                {selected === null && (
                  <CheckCircleIcon
                    className="
                      absolute right-1 top-1
                      size-5 rounded-full
                      bg-white text-green-600
                    "
                  />
                )}

              </button>

              {/* CUSTOM AVATARS */}

              {avatars.map(avatar => {

                const isSelected =
                  selected === avatar._id;

                return (

                  <button
                    key={avatar._id}
                    type="button"
                    disabled={saving}
                    onClick={() => setSelected(avatar._id)}
                    aria-pressed={isSelected}

                    className={`
                      relative flex min-w-0 flex-col
                      items-center gap-2
                      rounded-2xl border-2 p-3
                      transition-all
                      ${
                        isSelected
                          ? "border-(--quarteary) bg-gray-100"
                          : "border-transparent hover:bg-gray-50"
                      }
                    `}
                  >

                    <img
                      src={avatar.imageUrl}
                      alt=""
                      loading="lazy"
                      className="
                        size-16 rounded-full
                        bg-gray-100 object-cover
                      "
                    />

                    <span
                      title={avatar.name}
                      className="
                        w-full truncate text-center
                        text-xs font-medium text-gray-700
                      "
                    >
                      {avatar.name}
                    </span>

                    {isSelected && (
                      <CheckCircleIcon
                        className="
                          absolute right-1 top-1
                          size-5 rounded-full
                          bg-white text-green-600
                        "
                      />
                    )}

                  </button>

                );

              })}

            </div>

          )}

          {!loading && avatars.length === 0 && !error && (
            <p className="mt-4 text-center text-sm text-gray-500">
              No custom avatars are available yet.
            </p>
          )}

          {catalogError&&<p role="alert" className="mt-3 text-sm text-red-600">{catalogError}</p>}
          </>}
          {error && (

            <div
              role="alert"
              className="
                mt-4 rounded-xl bg-red-50
                p-3 text-sm text-red-600
              "
            >
              {error}
            </div>

          )}

        </div>

        {/* MODAL FOOTER */}

        <div
          className="
            flex shrink-0 gap-3
            border-t border-gray-200
            bg-white p-4
          "
        >

          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="
              flex-1 rounded-xl
              bg-gray-100 px-4 py-3
              font-medium text-gray-700
              hover:bg-gray-200
              disabled:opacity-50
            "
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={saveAvatar}

            disabled={
              (mode==="catalog"&&loading) || saving || !changed
            }

            className="
              flex flex-1 items-center
              justify-center gap-2
              rounded-xl bg-(--quarteary)
              px-4 py-3 font-medium text-white
              hover:opacity-90
              disabled:cursor-not-allowed
              disabled:opacity-50
            "
          >

            {saving ? (
              <ArrowPathIcon
                className="size-5 animate-spin"
              />
            ) : (
              <CheckIcon className="size-5" />
            )}

            {saving ? "Saving..." : "Save Avatar"}

          </button>

        </div>

      </div>

    </dialog>

  );
}