import { Logo } from "@/components/logo";
import { Alert, Card, field } from "@/components/page";
import { PasskeyButton } from "@/components/sign-in-methods";
import { Button } from "@/components/ui/button";
import { githubSignIn } from "@/lib/config";
import { configuredForges, FORGE_NAMES } from "@/lib/forges/config";

export function Centered({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 p-4 sm:p-6">
      <div className="space-y-1 text-center">
        <Logo className="mx-auto mb-3 h-12" />
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground">{intro}</p>
      </div>
      {children}
    </main>
  );
}

/** Plain links: the routes set a cookie, so they must not be prefetched. */
export function ProviderButtons({ verb = "Sign in" }: { verb?: string }) {
  return (
    <>
      {githubSignIn() && <Button asChild size="lg"><a href="/api/auth/login">{verb} with GitHub</a></Button>}
      {configuredForges().map((forge) => (
        <Button key={forge} asChild size="lg" variant="outline">
          <a href={`/api/forges/${forge}/connect`}>{verb} with {FORGE_NAMES[forge]}</a>
        </Button>
      ))}
    </>
  );
}

const errors: Record<string, string> = {
  refused: "This account is not allowed to sign in. The owner can approve it.",
  failed: "Sign-in failed. Try again.",
  app: "GitHub refused the sign-in. Try again. If it keeps failing, check GITHUB_APP_CLIENT_ID and " +
    "GITHUB_APP_CLIENT_SECRET, and that the GitHub App has expiring user tokens enabled.",
  password: "That email and password do not match an account.",
  slow: "Too many tries. Wait a few minutes.",
  expired: "That took too long. Sign in again.",
};

export function SignIn({ error }: { error?: string }) {
  return (
    <Centered title="Plenum" intro="A self-hosted coding agent by Gaspware.">
      {error && errors[error] && <Alert>{errors[error]}</Alert>}
      <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-col gap-2">
        <ProviderButtons />
        <PasskeyButton />
      </div>
      <form method="post" action="/api/auth/password" className="space-y-3 border-t pt-4">
        <label className="block text-sm">Email<input type="email" name="email" required autoComplete="username" className={field} /></label>
        <label className="block text-sm">
          Password<input type="password" name="password" required autoComplete="current-password" className={field} />
        </label>
        <Button type="submit" className="w-full">Sign in with email</Button>
        <a href="/forgot" className="text-muted-foreground block text-center text-sm underline">Forgot password?</a>
      </form>
      </Card>
    </Centered>
  );
}
