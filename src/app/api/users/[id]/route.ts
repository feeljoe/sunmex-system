import { NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db';
import User from '@/models/User';
import bcrypt from 'bcryptjs';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';

export async function DELETE(
    _req: Request,
    context: { params: Promise<{ id: string }> }
  ) {
    const auth = await getServerSession(authOptions);
    if (!auth?.user?.id) return NextResponse.json({error: "Unauthorized"}, {status: 401});
    if (auth.user.role !== "admin") return NextResponse.json({error: "Forbidden"}, {status: 403});
    try {
      await connectToDatabase();
  
      // ✅ params must be awaited
      const { id } = await context.params;
  
      if (!id) {
        return NextResponse.json(
          { error: "User ID is required" },
          { status: 400 }
        );
      }
  
      const deleted = await User.findByIdAndDelete(id);
  
      if (!deleted) {
        return NextResponse.json(
          { error: "User not found" },
          { status: 404 }
        );
      }
  
      return NextResponse.json({ ok: true });
    } catch (err: any) {
      console.error("DELETE USER ERROR:", err);
      return NextResponse.json(
        { error: err.message || "Failed to delete user" },
        { status: 500 }
      );
    }
  }

  export async function PUT(
    _req: Request,
    context: { params: Promise<{ id: string }> }
  ) {
    const auth = await getServerSession(authOptions);
    if (!auth?.user?.id) return NextResponse.json({error: "Unauthorized"}, {status: 401});
    if (auth.user.role !== "admin") return NextResponse.json({error: "Forbidden"}, {status: 403});
    try {
      await connectToDatabase();
  
      // ✅ params must be awaited
      const { id } = await context.params;
  
      if (!id) {
        return NextResponse.json(
          { error: "User ID is required" },
          { status: 400 }
        );
      }
  
      const updated = await User.findByIdAndUpdate(id);
  
      if (!updated) {
        return NextResponse.json(
          { error: "User not found" },
          { status: 404 }
        );
      }
  
      return NextResponse.json({ ok: true });
    } catch (err: any) {
      console.error("UPDATE USER ERROR:", err);
      return NextResponse.json(
        { error: err.message || "Failed to update user" },
        { status: 500 }
      );
    }
  }

  export async function PATCH(
    req: Request,
    context: { params: Promise<{id:string}> }
  ) {
    const auth = await getServerSession(authOptions);
    if (!auth?.user?.id) return NextResponse.json({error: "Unauthorized"}, {status: 401});
    if (auth.user.role !== "admin") return NextResponse.json({error: "Forbidden"}, {status: 403});
    const VALID_LOCATIONS = [
      "phoenix",
      "yuma",
      "tucson",
      "elPaso",
      "lasVegas",
    ];
    try{
      await connectToDatabase();
      const { id } = await context.params;
      if(!id) {
        return NextResponse.json({error: "User ID is required"}, {status: 400});
      }
      const body = await req.json();

      if(body.location && !VALID_LOCATIONS.includes(body.location)) {
        return NextResponse.json({error: "Invalid user location"}, {status:400});
      }

      const updateData: any = {
        firstName: body.firstName,
        lastName: body.lastName,
        username: body.username,
        email: body.email,
        phoneNumber: body.phoneNumber,
        userRole: body.userRole,
        salary: body.salary,
        location: body.location,
      };

      if(body.password && body.password.trim() !== ""){
        updateData.password = await bcrypt.hash(body.password, 10);
      }

      Object.keys(updateData).forEach(
        key => updateData[key] === undefined && delete updateData[key]
      );

      const updatedUser = await User.findByIdAndUpdate(
        id,
        updateData,
        { new: true, runValidators: true }
      ).select("-password");

      if(!updatedUser) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      return NextResponse.json(updatedUser);
    } catch (err: any) {
      console.error("PATCH USER ERROR:", err);
      return NextResponse.json({error: err.message || "Failed to update user" }, { status: 500 });
    }
  }