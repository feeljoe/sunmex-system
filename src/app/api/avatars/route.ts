import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import Avatar from "@/models/Avatar";
import User from "@/models/User";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    await connectToDatabase();

    const avatars = await Avatar.find({
      isActive: true,
    })
      .select("name imageUrl")
      .sort({ createdAt: -1 })
      .lean();

    return NextResponse.json(avatars, {
      headers: {
        "Cache-Control": "private, no-store",
      },
    });

  } catch (error) {
    console.error("GET AVATARS ERROR:", error);

    return NextResponse.json(
      { error: "Unable to retrieve avatars" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    await connectToDatabase();

    const actor = await User.findById(session.user.id)
      .select("userRole")
      .lean();

    if (
      session.user.role !== "admin" ||
      actor?.userRole !== "admin"
    ) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403 }
      );
    }

    const body = await req.json();

    const name = String(body.name ?? "").trim();
    const imageUrl = String(body.imageUrl ?? "").trim();

    if (!name || name.length > 80 || !imageUrl) {
      return NextResponse.json(
        { error: "A valid name and image are required" },
        { status: 400 }
      );
    }

    let url: URL;

    try {
      url = new URL(imageUrl);
    } catch {
      return NextResponse.json(
        { error: "Invalid image URL" },
        { status: 400 }
      );
    }

    const cloudName =
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;

    // Accept images from our Cloudinary account only.
    if (
      !cloudName ||
      url.origin !== "https://res.cloudinary.com" ||
      !url.pathname.startsWith(
        `/${cloudName}/image/upload/`
      )
    ) {
      return NextResponse.json(
        { error: "Invalid Cloudinary image URL" },
        { status: 400 }
      );
    }

    const avatar = await Avatar.create({
      name,
      imageUrl: url.toString(),
      isActive: true,
    });

    return NextResponse.json(avatar, {
      status: 201,
    });

  } catch (error) {
    console.error("CREATE AVATAR ERROR:", error);

    return NextResponse.json(
      { error: "Unable to create avatar" },
      { status: 500 }
    );
  }
}