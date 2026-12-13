import "next-auth";
import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      studentCode: string;
      role: "student" | "admin";
    } & DefaultSession["user"];
  }

  interface User {
    studentCode: string;
    role: "student" | "admin";
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    studentCode: string;
    role: "student" | "admin";
  }
}
