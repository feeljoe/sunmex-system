import PreorderWizard from "@/components/forms/AddPreorderWizard/PreorderWizard";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { headers } from "next/headers";

export default async function EditPreorderPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id } = await params;
    const session = await getServerSession(authOptions);
    const requestHeaders = await headers();

    const res = await fetch(
        `${process.env.NEXT_AUTH_URL}/api/preOrders/${id}`,
        {
            cache: "no-store",
            headers: {
                cookie: requestHeaders.get("cookie") ?? "",
            },
        }
    );

    if (!res.ok) {
        const error = await res.json().catch(() => ({}));

        return (
            <div className="p-5 text-center text-red-600 font-bold">
                {error.error || "Unable to load preorder"}
            </div>
        );
    }

    const preorder = await res.json();

    return (
        <div className="flex flex-1 flex-col w-full h-full gap-5 p-5 items-center">
            <div className="flex flex-row gap-4">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-9">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                </svg>
                <h1 className="text-3xl font-bold text-center dark:text-white">Edit Preorder #{preorder.number}</h1>
            </div>
            <PreorderWizard
                userRole={session?.user?.role}
                mode="edit"
                existingPreorder={preorder}>
            </PreorderWizard>
        </div>
    );
}