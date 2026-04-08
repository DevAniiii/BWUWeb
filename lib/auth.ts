import CredentialsProvider from "next-auth/providers/credentials";
import type { NextAuthOptions } from "next-auth";
import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/mongodb";
import User from "@/models/User.model";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",

      credentials: {
        studentCode: { label: "Student Code", type: "text" },
        password: { label: "Password", type: "password" },
      },

      async authorize(credentials) {
        try {
          // 🔍 validate input
          if (!credentials?.studentCode || !credentials?.password) {
            console.log("❌ Missing credentials");
            return null;
          }

          await connectDB();

          const studentCode = credentials.studentCode.toUpperCase().trim();

          console.log("🔍 LOGIN TRY:", studentCode);

          // 🔥 find user
          const user = await User.findOne({
            studentCode,
            isActive: true,
          }).select("+password");

          if (!user) {
            console.log("❌ User not found");
            return null;
          }

          console.log("✅ User found");

          // 🔥 compare password
          const isValid = await bcrypt.compare(
            credentials.password,
            user.password
          );

          console.log("🔐 Password match:", isValid);

          if (!isValid) {
            console.log("❌ Invalid password");
            return null;
          }

          // 🔥 fetch photo (optional)
          let photo = null;
          try {
            const Student = (await import("@/models/Student.model")).default;

            const student = await Student.findOne(
              { studentCode },
              { photo: 1 }
            ).lean() as any;

            photo = student?.photo ?? null;
          } catch (err) {
            console.log("⚠️ Photo fetch failed");
          }

          console.log("✅ LOGIN SUCCESS");

          return {
            id: user._id.toString(),
            name: user.name,
            email: user.email ?? "",
            image: photo,
            studentCode: user.studentCode,
            role: user.role,
          };

        } catch (error) {
          console.error("❌ AUTH ERROR:", error);
          return null;
        }
      },
    }),
  ],

  // 🔐 JWT + SESSION
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.studentCode = (user as any).studentCode;
        token.role = (user as any).role;
        token.picture = user.image ?? null;
      }
      return token;
    },

    async session({ session, token }) {
      if (token) {
        session.user.id = token.id as string;
        (session.user as any).studentCode = token.studentCode;
        (session.user as any).role = token.role;
        session.user.image = (token.picture as string) ?? null;
      }
      return session;
    },
  },

  pages: {
    signIn: "/login",
    error: "/login",
    signOut: "/",
  },

  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60,
  },

  secret: process.env.NEXTAUTH_SECRET,

  // 🔥 TURN ON DEBUG TEMPORARILY
  debug: true,
};