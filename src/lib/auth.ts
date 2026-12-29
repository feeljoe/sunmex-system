import bcrypt from "bcryptjs";
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import Users from "@/models/User";
import { connectToDatabase } from "./db";
import { NextRequest } from "next/server";
import {accountSessionValid,verifyActiveBearer} from "./accountAccess";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if(!credentials?.username || !credentials?.password){
        console.log("Missing credentials");
        return null;
        }
        await connectToDatabase();
        
        const user = await Users.findOne({ username: credentials.username.toLocaleLowerCase() });
        
        if (!user || user.isActive === false) return null;
        
        const isValid = await verifyPassword(
        credentials.password,
        user.password!
        );
        if (!isValid) return null;
        
        return {
        id: user._id.toString(),
        name: `${user.firstName} ${user.lastName}`,
        username: user.username,
        role: user.userRole,
        location: user.location,
        authVersion: user.authVersion ?? 0,
        };
        }             
    }),
  ],
  session: { strategy: "jwt" },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.userId = user.id;
        token.id = user.id;
        token.role = (user as any).role;
        token.location = (user as any).location;
        token.authVersion = (user as any).authVersion ?? 0;
      } else {
        // NextAuth v4 clears an invalid JWT session when this callback throws.
        await connectToDatabase();
        const id = token.id ?? token.userId ?? token.sub;
        if(typeof id!=="string"||!/^[a-f0-9]{24}$/i.test(id))throw new Error("Invalid session");
        const current = await Users.findById(id).select("isActive authVersion userRole location").lean();
        if (!accountSessionValid(current,token.authVersion)) throw new Error("Inactive or revoked account");
        token.role=current!.userRole;
        token.location=current!.location;
      }
      return token;
    },
  
    async session({ session, token }) {
      (session as any).userId = token.userId;
  
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        (session.user as any).location = token.location as string;
      }
  
      return session;
    },
  
  },
  
  secret: process.env.NEXTAUTH_SECRET,
};


/**
 * Compare a plaintext password with a stored bcrypt hash.
 * Returns true if they match, false otherwise.
 */
export async function verifyPassword(plainPassword: string, passwordHash: string): Promise<boolean> {
  if (!plainPassword || !passwordHash) return false;
  try {
    return await bcrypt.compare(plainPassword, passwordHash);
  } catch (err) {
    // In case of any unexpected error, do not reveal details, just return false
    return false;
  }
}

/**
 * Helper to create a bcrypt hash from a plaintext password.
 * Not used by NextAuth directly but useful for seeding or user creation.
 */
export async function hashPassword(plainPassword: string, saltRounds = 10): Promise<string> {
  const salt = await bcrypt.genSalt(saltRounds);
  return bcrypt.hash(plainPassword, salt);
}

export async function getUserFromRequest(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) return null;
    const {claims}=await verifyActiveBearer(authHeader.slice(7),process.env.JWT_SECRET!);
    return claims;
  } catch {
    return null;
  }
}
