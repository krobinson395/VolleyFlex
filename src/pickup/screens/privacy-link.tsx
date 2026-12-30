/** For inside a form. It opens in a new tab, so that nothing typed is lost. */
export function PrivacyLink() {
  return (
    <p>
      <a href="/privacy" target="_blank" className="underline">
        Privacy policy
      </a>
    </p>
  );
}
