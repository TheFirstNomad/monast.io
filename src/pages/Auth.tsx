import { useEffect } from "react";
import { Link, useNavigate } from "@/lib/router-compat";
import { Layout } from "@/components/Layout";
import { useAuth } from "@/hooks/useAuth";
import { SignInChoice } from "@/components/SignInChoice";
import { BrandLogo } from "@/components/BrandLogo";

const Auth = () => {
  const { user, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading || !user) return;

    // Circle Social Login creates the auth session before the wallet finishes
    // initializing. Let that login finish; it navigates when it is done.
    const socialState = sessionStorage.getItem("monast.circleSocial");
    if (socialState === "pending") return;
    sessionStorage.removeItem("monast.circleSocial");

    // Every signed-in person goes straight to the app. A Google account whose
    // wallet is missing is repaired from its stored Circle session, or asked to
    // sign in with Google again, on the account page. The old PIN provisioner is
    // never started here: it would initialize a Google (social) Circle user the
    // wrong way and leave its wallet setup half finished.
    navigate("/dashboard", { replace: true });
  }, [user, loading, navigate]);

  return (
    <Layout>
      <div className="max-w-md mx-auto px-4 py-16 md:py-24">
        <Link to="/" className="flex justify-center mb-10" aria-label="Monast home">
          <BrandLogo size="lg" />
        </Link>
        <SignInChoice onDone={() => navigate("/dashboard", { replace: true })} />

        <div className="mt-8 text-xs text-muted-foreground text-center">
          <Link to="/" className="hover:text-foreground">Back to the market</Link>
        </div>
      </div>
    </Layout>
  );
};

export default Auth;
