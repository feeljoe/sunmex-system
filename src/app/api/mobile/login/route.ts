import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import User from "@/models/User";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

export async function POST(req: Request) {
  await connectToDatabase();
  const { username, password } = await req.json();

  if(typeof username!=="string"||typeof password!=="string")return NextResponse.json({error:"Invalid credentials"},{status:401});
  const user = await User.findOne({ username:username.trim().toLowerCase() });

  if (!user || user.isActive === false) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const isValid = await bcrypt.compare(password, user.password);

  if (!isValid) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const token = jwt.sign(
    {
      userId: user._id,
      role: user.userRole,
      authVersion: user.authVersion ?? 0,
    },
    process.env.JWT_SECRET!,
    { expiresIn: "1d" }
  );

  return NextResponse.json({
    token,
    user: {
      id: user._id,
      name: `${user.firstName} ${user.lastName}`,
      username: user.username,
      role: user.userRole,
    },
  });
}