import mongoose from "mongoose";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import User from "@/models/User";
import Avatar from "@/models/Avatar";

export async function PATCH(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    await connectToDatabase();

    const body = await req.json();
    const { avatarId } = body;

    // null means reset to initials.
    if (
      avatarId !== null &&
      (
        typeof avatarId !== "string" ||
        !mongoose.isValidObjectId(avatarId)
      )
    ) {
      return NextResponse.json(
        { error: "Invalid avatar ID" },
        { status: 400 }
      );
    }

    if (avatarId !== null) {
      const avatar = await Avatar.findOne({
        _id: avatarId,
        isActive: true,
      }).select("_id");

      if (!avatar) {
        return NextResponse.json(
          { error: "Avatar is not available" },
          { status: 404 }
        );
      }
    }

    const result = await User.updateOne(
      {
        _id: session.user.id,
      },
      {
        $set: {
          avatar: avatarId,
        },
      }
    );

    if (result.matchedCount !== 1) {
      return NextResponse.json(
        { error: "User not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
    });

  } catch (error) {
    console.error("UPDATE USER AVATAR ERROR:", error);

    return NextResponse.json(
      { error: "Unable to update avatar" },
      { status: 500 }
    );
  }
}