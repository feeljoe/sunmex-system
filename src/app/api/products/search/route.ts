
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import Product from "@/models/Product";
import "@/models/Brand";

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    await connectToDatabase();

    const query = (
      req.nextUrl.searchParams.get("q") ?? ""
    ).trim();

    if (query.length < 2) {
      return NextResponse.json({ items: [] });
    }

    const regex = new RegExp(
      query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );

    // Brand is a referenced document, so search brands
    // separately rather than using "brand.name" on Product.
    const Brand = (await import("@/models/Brand")).default;

    const brands = await Brand.find({
      name: regex,
    })
      .select("_id")
      .lean();

    const brandIds = brands.map((b) => b._id);

    const products = await Product.find({
      $or: [
        { name: regex },
        { sku: regex },
        { upc: regex },
        { vendorSku: regex },
        { brand: { $in: brandIds } },
      ],
    })
      .select(
        "name brand sku upc vendorSku weight unit caseSize unitCost"
      )
      .populate("brand", "name")
      .limit(30)
      .lean();

    return NextResponse.json({
      items: products,
    });
  } catch (error) {
    console.error("Product search error:", error);

    return NextResponse.json(
      { error: "Unable to search products." },
      { status: 500 }
    );
  }
}
