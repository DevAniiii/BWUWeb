import CredentialsProvider from "next-auth/providers/credentials";
import { connectDB } from "@/lib/mongodb";
import User from "@/models/User.model";
import type { NextAuthOptions } from "next-auth";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        studentCode: { label: "Student Code", type: "text" },
        password:    { label: "Password",     type: "password" },
      },
      async authorize(credentials) {
        try {
          if (!credentials?.studentCode || !credentials?.password) {
            return null;
          }

          await connectDB();

          const user = await User.findOne({
            studentCode: (credentials.studentCode as string).toUpperCase().trim(),
            isActive: true,
          }).select("+password");

          if (!user) return null;

          const isValid = await user.comparePassword(credentials.password as string);
          if (!isValid) return null;

          return {
            id:          user._id.toString(),
            name:        user.name,
            email:       user.email ?? "",
            studentCode: user.studentCode,
            role:        user.role,
          };
        } catch (error) {
          console.error("[auth] authorize error:", error);
          return null;
        }
      },
    }),
  ],

  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id          = user.id;
        token.studentCode = (user as any).studentCode;
        token.role        = (user as any).role;
      }
      return token;
    },
    async session({ session, token }) {
      if (token) {
        session.user.id                   = token.id as string;
        (session.user as any).studentCode = token.studentCode;
        (session.user as any).role        = token.role;
      }
      return session;
    },
  },

  pages: {
    signIn:  "/login",
    error:   "/login",
    signOut: "/",
  },

  session: {
    strategy: "jwt",
    maxAge:   7 * 24 * 60 * 60,
  },

  secret: process.env.NEXTAUTH_SECRET,
  debug: false,
};
