import Link from "next/link";
import { identity, signIn, signOut } from "@/auth";
import { configured, localMode } from "@/server/access";
export const dynamic = "force-dynamic";

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const local = localMode();
  const { id, approved } = local
    ? { id: null, approved: false }
    : await identity();
  const { error } = await searchParams;
  return (
    <div className="app">
      <main className="setup">
        <Link href="/" className="brand">
          <i />
          Hearth
        </Link>
        <section>
          <div className="welcome">
            <h1>{approved ? "Your account" : "Welcome home"}</h1>
            <p>Shared household expenses</p>
          </div>
          {local ? (
            <form>
              <p>This device is using the local file ledger.</p>
              <Link href="/">Back to Hearth</Link>
            </form>
          ) : id ? (
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/signin" });
              }}
            >
              {approved ? (
                <Link className="primary" href="/">
                  Open Hearth
                </Link>
              ) : (
                <>
                  <b>Waiting for household approval</b>
                  <p>
                    Share your Google account ID with the household owner. Once
                    they add it to Hearth’s private settings, refresh this page.
                  </p>
                  <code style={{ overflowWrap: "anywhere" }}>{id}</code>
                  <Link href="/">Check access</Link>
                </>
              )}
              <button className="secondary">Sign out</button>
            </form>
          ) : (
            <form
              action={async () => {
                "use server";
                await signIn("google", { redirectTo: "/" });
              }}
            >
              <b>Private household</b>
              {configured() ? (
                <>
                  <p>
                    Use your Google account to access Hearth. New accounts need
                    approval.
                  </p>
                  {error && (
                    <p role="alert" className="error">
                      Sign-in didn’t finish. Try again with a verified Google
                      account.
                    </p>
                  )}
                  <button className="primary">Continue with Google</button>
                </>
              ) : (
                <p>
                  Google sign-in isn’t configured yet. The household ledger is
                  locked.
                </p>
              )}
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
