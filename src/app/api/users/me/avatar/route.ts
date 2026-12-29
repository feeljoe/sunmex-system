import mongoose from "mongoose";
import { authOptions } from "@/lib/auth";
import { connectToDatabase } from "@/lib/db";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import User from "@/models/User";
import Avatar from "@/models/Avatar";
import { parsePersona } from "@/lib/avatar/persona";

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
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({error:"Invalid avatar request"},{status:400});
    if (body.mode === "personal") {
      const personalAvatar = parsePersona(body.personalAvatar);
      if (!personalAvatar) return NextResponse.json({error:"Invalid personal avatar configuration"},{status:400});
      const updated=await User.updateOne({_id:session.user.id},{$set:{avatarMode:"personal",personalAvatar}});
      if(updated.matchedCount!==1)return NextResponse.json({error:"User not found"},{status:404});
      return NextResponse.json({success:true});
    }
    if(body.mode!==undefined&&body.mode!=="catalog")return NextResponse.json({error:"Invalid avatar mode"},{status:400});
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
          avatarMode: "catalog",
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