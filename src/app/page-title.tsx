/**
 * A page's title. Every page shows one of these instead of exporting it as
 * `metadata`, because Next.js sends that separately from the page. After a form
 * is sent, the page would have no title at all until it arrived.
 */
export function PageTitle({ title }: { title?: string }) {
  return <title>{title ? `${title} | VolleyFlex` : "VolleyFlex"}</title>;
}
