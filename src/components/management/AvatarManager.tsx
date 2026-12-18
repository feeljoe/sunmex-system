"use client";

import { useEffect, useState } from "react";
import type { FormEvent, ChangeEvent } from "react";

import {
  PhotoIcon,
  XMarkIcon,
  PlusIcon,
  ArrowPathIcon,
} from "@heroicons/react/24/outline";

import {
  uploadImageToCloudinary
} from "@/components/ui/uploadToCloudinary";

interface AvatarItem {
  _id: string;
  name: string;
  imageUrl: string;
}

const MAX_FILE_SIZE = 10 * 1024 * 1024;

const ALLOWED_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

export default function AvatarManager() {
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);

  const [name, setName] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // ==========================================
  // LOAD AVAILABLE AVATARS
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

        setAvatars(await response.json());

      } catch (err) {
        if (!controller.signal.aborted) {
          setError("Unable to load avatars");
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
  // CLEAN UP LOCAL IMAGE PREVIEW
  // ==========================================

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // ==========================================
  // SELECT IMAGE
  // ==========================================

  function handleImageChange(
    event: ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];

    // Allow selecting the same file again.
    event.target.value = "";

    if (!file) return;

    setError("");
    setSuccess("");

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setError(
        "Please select a PNG, JPG, WEBP or GIF image."
      );
      return;
    }

    if (file.size > MAX_FILE_SIZE) {
      setError("Image size cannot exceed 10 MB.");
      return;
    }

    setImageFile(file);
    setPreviewUrl(URL.createObjectURL(file));

    // Reset any previously uploaded URL.
    setUploadedUrl(null);

    // Automatically generate the avatar name.
    const fileName = file.name
      .replace(/\.[^/.]+$/, "")
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);

    setName(fileName);
  }

  // ==========================================
  // REMOVE SELECTED IMAGE
  // ==========================================

  function removeImage() {
    setImageFile(null);
    setPreviewUrl(null);
    setUploadedUrl(null);
    setName("");
    setError("");
    setSuccess("");
  }

  // ==========================================
  // CREATE AVATAR
  // ==========================================

  async function createAvatar(event: FormEvent) {
    event.preventDefault();

    if (saving) return;

    if (!imageFile) {
      setError("Please select an avatar image.");
      return;
    }

    if (!name.trim()) {
      setError("Please enter an avatar name.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      // Upload the image only if it hasn't
      // already been uploaded.
      let imageUrl = uploadedUrl;

      if (!imageUrl) {
        imageUrl = await uploadImageToCloudinary(
          imageFile
        );

        setUploadedUrl(imageUrl);
      }

      // Save the avatar in MongoDB.
      const response = await fetch("/api/avatars", {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
        },

        body: JSON.stringify({
          name: name.trim(),
          imageUrl,
        }),
      });

      const result = await response.json().catch(
        () => null
      );

      if (!response.ok) {
        throw new Error(
          result?.error || "Unable to create avatar"
        );
      }

      // Add the new avatar to the existing catalog.
      setAvatars(previous => [
        result,
        ...previous,
      ]);

      // Reset the form.
      removeImage();

      setSuccess("Avatar created successfully!");

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to create avatar"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">

      {/* ADD NEW AVATAR */}
      <form
        onSubmit={createAvatar}
        className="
          rounded-2xl bg-white p-4 shadow
          lg:p-6
        "
      >
        <h2 className="mb-5 text-lg font-semibold text-gray-700">
          Add Avatar
        </h2>

        <div
          className="
            flex flex-col items-center gap-6
            sm:flex-row sm:items-start
          "
        >

          {/* IMAGE SELECTOR */}
          <div className="flex shrink-0 flex-col items-center gap-2">

            <div className="relative">

              <input
                id="avatarImageInput"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                disabled={saving}
                onChange={handleImageChange}
                className="peer sr-only"
              />

              <label
                htmlFor="avatarImageInput"
                className={`
                  flex size-36 flex-col items-center
                  justify-center overflow-hidden
                  rounded-full border-2 border-dashed
                  border-gray-300 bg-gray-50
                  transition-all
                  peer-focus-visible:ring-2
                  peer-focus-visible:ring-blue-400
                  ${
                    saving
                      ? "cursor-not-allowed opacity-70"
                      : "cursor-pointer hover:border-blue-400 hover:bg-blue-50"
                  }
                `}
              >
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt="Selected avatar preview"
                    className="size-full object-cover"
                  />
                ) : (
                  <>
                    <PhotoIcon
                      className="size-10 text-gray-400"
                    />

                    <span className="mt-2 text-xs text-gray-500">
                      Click to upload
                    </span>
                  </>
                )}
              </label>

              {/* REMOVE IMAGE BUTTON */}
              {previewUrl && (
                <button
                  type="button"
                  onClick={removeImage}
                  disabled={saving}
                  aria-label="Remove selected image"
                  className="
                    absolute right-0 top-0
                    flex size-8 items-center
                    justify-center rounded-full
                    bg-red-500 text-white shadow
                    hover:bg-red-600
                    disabled:opacity-50
                  "
                >
                  <XMarkIcon className="size-5" />
                </button>
              )}

            </div>

            {imageFile && (
              <p
                title={imageFile.name}
                className="
                  max-w-40 truncate
                  text-center text-xs text-gray-500
                "
              >
                {imageFile.name}
              </p>
            )}

            <p className="text-center text-xs text-gray-400">
              PNG, JPG, WEBP or GIF
              <br />
              Maximum 10 MB
            </p>

          </div>

          {/* AVATAR INFORMATION */}
          <div className="flex w-full min-w-0 flex-1 flex-col gap-4">

            <label className="flex flex-col gap-2">

              <span className="text-sm font-semibold text-gray-700">
                Avatar name
              </span>

              <input
                type="text"
                required
                maxLength={80}
                disabled={saving}
                value={name}
                onChange={event => {
                  setName(event.target.value);
                  setSuccess("");
                }}
                placeholder="Select an image or enter a name"
                className="
                  w-full rounded-xl border
                  border-gray-300 p-3
                  outline-none
                  focus:border-blue-400
                  disabled:bg-gray-100
                "
              />

              <span className="text-xs text-gray-400">
                The name is automatically generated from
                the selected image. You can edit it here.
              </span>

            </label>

            {/* SUBMIT BUTTON */}
            <button
              type="submit"
              disabled={
                saving ||
                loading ||
                !imageFile ||
                !name.trim()
              }
              className="
                flex w-full items-center justify-center
                gap-2 rounded-xl bg-(--quarteary)
                px-5 py-3 text-white
                transition-all
                hover:opacity-90
                disabled:cursor-not-allowed
                disabled:opacity-50
                sm:w-fit
              "
            >
              {saving ? (
                <ArrowPathIcon
                  className="size-5 animate-spin"
                />
              ) : (
                <PlusIcon className="size-5" />
              )}

              {saving ? "Uploading..." : "Add Avatar"}
            </button>

          </div>

        </div>

        {/* ERROR MESSAGE */}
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

        {/* SUCCESS MESSAGE */}
        {success && (
          <div
            role="status"
            className="
              mt-4 rounded-xl bg-green-50
              p-3 text-sm text-green-700
            "
          >
            {success}
          </div>
        )}

      </form>

      {/* AVATAR CATALOG */}
      <div className="flex items-center justify-between">

        <h2 className="text-lg font-semibold text-gray-700">
          Available Avatars
        </h2>

        <span className="text-sm text-gray-500">
          {avatars.length} avatars
        </span>

      </div>

      {loading ? (

        <div className="flex items-center justify-center gap-2 p-8">
          <ArrowPathIcon className="size-5 animate-spin text-gray-400" />

          <span className="text-sm text-gray-500">
            Loading avatars...
          </span>
        </div>

      ) : avatars.length === 0 ? (

        <div
          className="
            flex flex-col items-center gap-2
            rounded-2xl border-2 border-dashed
            border-gray-300 p-10 text-gray-400
          "
        >
          <PhotoIcon className="size-12" />

          <p>No avatars available yet.</p>

          <p className="text-sm">
            Upload an image to create your first avatar.
          </p>
        </div>

      ) : (

        <div
          className="
            grid grid-cols-2 gap-3
            sm:grid-cols-3
            md:grid-cols-4
            lg:grid-cols-5
            xl:grid-cols-7
          "
        >
          {avatars.map(avatar => (
            <div
              key={avatar._id}
              className="
                flex min-w-0 flex-col items-center
                gap-3 rounded-2xl bg-white p-4
                shadow transition-all
                hover:-translate-y-1 hover:shadow-lg
              "
            >
              <img
                src={avatar.imageUrl}
                alt={avatar.name}
                loading="lazy"
                className="
                  size-20 rounded-full
                  bg-gray-100 object-cover
                  lg:size-24
                "
              />

              <p
                title={avatar.name}
                className="
                  w-full truncate text-center
                  text-sm font-medium text-gray-700
                "
              >
                {avatar.name}
              </p>

            </div>
          ))}
        </div>

      )}

    </div>
  );
}