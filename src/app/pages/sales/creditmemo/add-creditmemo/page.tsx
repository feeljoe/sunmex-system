import CreditMemoWizard from "@/components/forms/AddCreditMemoWizard/CreditMemoWizard";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
export default async function AddCreditMemoPage() {
    const session = await getServerSession(authOptions);
    return (
        <CreditMemoWizard userRole={session?.user?.role}></CreditMemoWizard>
    );
  }