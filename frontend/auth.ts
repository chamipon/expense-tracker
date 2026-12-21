import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { allowed, configured } from "@/server/access";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google],
  pages: { signIn: "/signin", error: "/signin" },
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 30 },
  callbacks: {
    signIn({ account, profile }) {
      return (
        configured() &&
        account?.provider === "google" &&
        profile?.email_verified === true &&
        !!profile.sub &&
        profile.sub === account.providerAccountId
      );
    },
    jwt({ token, account }) {
      if (account) token.sub = account.providerAccountId;
      return token;
    },
    session({ session, token }) {
      session.user.id = token.sub ?? "";
      return session;
    },
  },
});

export async function identity() {
  const user = configured() ? (await auth())?.user : undefined;
  const id = user?.id;
  return { id, user, approved: allowed(id) };
}
