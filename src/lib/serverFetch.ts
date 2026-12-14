import "server-only";
import { cookies } from "next/headers";

export async function serverFetch(
    path: string,
    options: RequestInit = {}
): Promise<Response> {
    const baseUrl = process.env.NEXT_AUTH_URL;

    if (!baseUrl) {
        throw new Error("NEXT_AUTH_URL is not configured");
    }

    const base = new URL(baseUrl);
    const url = new URL(path, base);

    // Prevent authentication cookies from being sent
    // to external websites.
    if (url.origin !== base.origin) {
        throw new Error(
            "serverFetch only supports internal API requests"
        );
    }

    const cookieStore = await cookies();
    const headers = new Headers(options.headers);

    headers.set("Cookie", cookieStore.toString());

    return fetch(url, {
        ...options,
        headers,
        cache: "no-store",
        redirect: "manual",
    });
}