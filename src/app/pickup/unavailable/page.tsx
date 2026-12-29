import { notFound } from "next/navigation";

/** Where proxy.ts sends wrong and closed links, to answer them with a 404. */
export default function UnavailablePage() {
  notFound();
}
