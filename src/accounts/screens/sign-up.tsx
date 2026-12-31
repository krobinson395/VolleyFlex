import { ProfileForm } from "./profile-form";
import { SignOutButton } from "./sign-out-button";

/** For someone who is signed in but hasn't chosen a name yet, on the dashboard or an invite. */
export function SignUp({ userId }: { userId: string }) {
  return (
    <>
      {/* The key gives another account a form of its own, instead of this one's. */}
      <ProfileForm key={userId} userId={userId} displayName={null} />
      <SignOutButton />
    </>
  );
}
