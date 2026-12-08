import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import User from "@/models/User";
import { connectToDatabase } from "@/lib/db";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";

export async function GET(req: Request) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403 }
    );
  }
  try {
    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const page = Math.max(Number(searchParams.get("page")) || 1, 1);
    const limit = Math.min(Number(searchParams.get("limit")) || 25, 100);
    const search = searchParams.get("search")?.trim() || "";

    const userRole = searchParams.get("userRole")?.trim() || "";

    const query: any = {};

    if (userRole) {
      query.userRole = userRole;
    }

    if (search) {
      query.$or = [
        { firstName: { $regex: search, $options: "i" } },
        { lastName: { $regex: search, $options: "i" } },
        { userRole: { $regex: search, $options: "i" } },
        { username: { $regex: search, $options: "i" } },
      ];
    }
    const [items, total] = await Promise.all([
      User.find(query)
        .select("-password")
        .sort({ firstName: 1, lastName: 1 })
        .skip((page - 1) * limit)
        .limit(limit),
      User.countDocuments(query),
    ]);
    return NextResponse.json({
      items,
      total,
      page,
      limit
    });
  } catch (err: any) {
    return NextResponse.json({ error: String(err.message) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  if (session.user.role !== "admin") {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403 }
    );
  }
  await connectToDatabase();

  try {
    const body = await req.json();

    const username = String(body.username ?? "")
      .trim()
      .toLowerCase();

    const password = body.password;

    if (!username || typeof password !== "string") {
      return NextResponse.json(
        { error: "A username and password are required" },
        { status: 400 }
      );
    }

    const existingUser = await User.findOne({ username });

    if (existingUser) {
      return NextResponse.json(
        { error: "Username already exists" },
        { status: 409 }
      );
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = await User.create({
      firstName: body.firstName,
      lastName: body.lastName,
      username,
      email: body.email,
      phoneNumber: body.phoneNumber,
      userRole: body.userRole,
      salary: body.salary ?? 0,
      location: body.location,
      password: hashedPassword,
    });

    const safeUser = newUser.toObject();

    delete safeUser.password;

    return NextResponse.json(safeUser, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || "Invalid data" },
      { status: 400 }
    );
  }
}
