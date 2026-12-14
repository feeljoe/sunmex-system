import CreditMemoWizard from "@/components/forms/AddCreditMemoWizard/CreditMemoWizard";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { redirect, notFound } from "next/navigation";
export default async function EditPreorderPage({
    params,
}: {
    params: Promise<{id: string}>;
}) {
    const { id } = await params;
    const session = await getServerSession(authOptions);
    if (!session?.user?.id) {
        redirect("/auth/login");
    }
    const cookieStore = await cookies();
    const res = await fetch(
        `${process.env.NEXT_AUTH_URL}/api/credit-memos/${id}`,
        { 
            cache: "no-store",
            redirect: "manual",
            headers: {
                Cookie: cookieStore.toString(),
            },
        }
    );
    if (res.status === 404) {
        notFound();
    }

    if (!res.ok) {
        const errorBody = await res.text();

        console.error("EDIT CREDIT MEMO FETCH ERROR:", {
            status: res.status,
            body: errorBody,
        });

        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
                <h2 className="text-xl font-bold text-red-600">
                    Unable to load Credit Memo
                </h2>

                <p className="text-gray-500">
                    {res.status === 401
                        ? "The request could not be authenticated."
                        : res.status === 403
                            ? "You do not have permission to access this Credit Memo."
                            : "An error occurred while retrieving the Credit Memo."}
                </p>
            </div>
        );
    }


    const creditMemo = await res.json();
  
    return (
        <div className="flex flex-1 flex-col w-full h-full gap-5 p-5 items-center">
            <div className="flex flex-row gap-4">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="size-9">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v6m3-3H9m12 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                </svg>
                <h1 className="text-3xl font-bold text-center dark:text-white">Edit Credit Memo #{creditMemo.number}</h1>
            </div>  
            <CreditMemoWizard 
            userRole={session?.user?.role}
            mode="edit"
            existingCreditMemo={creditMemo}>
            </CreditMemoWizard>
        </div>
    );
  }