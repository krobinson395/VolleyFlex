import type { ReactNode } from "react";
import Link from "next/link";
import { PageTitle } from "@/app/page-title";
import { pageStyle, subheadingStyle, titleStyle } from "@/pickup/screens/styles";

// The owner approved this text word for word, and this is its only copy. Any change
// needs their approval again, and a new date at the top. The site has to do what it
// says. While pickup is off, proxy.ts answers with a 404 instead of this page.

export default function PrivacyPage() {
  return (
    <main className={`${pageStyle} gap-8 py-12 wrap-anywhere`}>
      <PageTitle title="Privacy policy" />
      <div className="flex flex-col gap-4">
        <p>
          <Link href="/" className="underline">
            VolleyFlex
          </Link>
        </p>
        <h1 className={titleStyle}>Privacy policy</h1>
        <p>
          <em>Last updated: December 30, 2026</em>
        </p>
        <p>
          VolleyFlex helps volleyball players form teams. You can use pickup mode without
          an account. This page explains what we collect when you do, who can see it, and
          when it&apos;s deleted.
        </p>
      </div>

      <Section title="The short version">
        <ul className={listStyle}>
          <li>
            We ask for a name and the positions you&apos;d like to play. We don&apos;t ask
            for your email address or phone number in pickup mode.
          </li>
          <li>Anyone with a session&apos;s link can see its players&apos; names and teams.</li>
          <li>
            Pickup sessions close 7 days after they&apos;re created, and are deleted within
            a day after that.
          </li>
          <li>We don&apos;t show ads, sell your information or track you across other sites.</li>
        </ul>
      </Section>

      <Section title="What we collect">
        <p>
          <strong>When you join a pickup session</strong>, we store:
        </p>
        <ul className={listStyle}>
          <li>the name you enter, which can be a nickname</li>
          <li>your position choices, and whether you&apos;re willing to be a sub</li>
          <li>that you confirmed you&apos;re 18 or older</li>
          <li>the team and position you&apos;re given</li>
          <li>when you joined and confirmed your age</li>
          <li>a random ID that tells your entry apart from the others</li>
        </ul>
        <p>
          <strong>When a host adds you</strong>, we store the same details, as entered by
          the host. The host confirms that you&apos;re 18 or older.
        </p>
        <p>
          <strong>To recognize your device</strong>, we create a random code when you join
          a session. It&apos;s stored on your device, and we keep a matching record with
          your entry. It lets you change your own entry, and stops one device from joining
          twice. It isn&apos;t used for anything else.
        </p>
        <p>
          <strong>When you visit the site</strong>, the companies that run it for us
          automatically receive technical details such as your IP address, your browser
          type, the address of the page you visit and the time. This keeps the site working
          and secure, for example by limiting how many requests one visitor can send.
        </p>
      </Section>

      <Section title="Who can see it">
        {/* With very large text, the two columns go below each other. */}
        <div className="@container">
          <table className="block text-left @3xs:table">
            <thead className="block @3xs:table-header-group">
              <tr className={rowStyle}>
                <th className={cellStyle}>Information</th>
                <th className={cellStyle}>Who can see it in VolleyFlex</th>
              </tr>
            </thead>
            <tbody className="block @3xs:table-row-group">
              <tr className={rowStyle}>
                <td className={cellStyle}>
                  Your name, and your team and position, including whether you&apos;re a sub
                </td>
                <td className={cellStyle}>
                  Anyone with the session&apos;s join link or host link
                </td>
              </tr>
              <tr className={rowStyle}>
                <td className={cellStyle}>
                  Your position choices and whether you&apos;d sub
                </td>
                <td className={cellStyle}>
                  You, and anyone with the session&apos;s host link
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          Links can be forwarded, so use a nickname if you&apos;d rather not share your real
          name.
        </p>
        <p>
          We use two companies to run VolleyFlex, and they handle this information on our
          behalf:
        </p>
        <ul className={listStyle}>
          <li>
            <a href="https://vercel.com/legal/privacy-notice" className="underline">
              Vercel
            </a>{" "}
            hosts the website
          </li>
          <li>
            <a href="https://supabase.com/privacy" className="underline">
              Supabase
            </a>{" "}
            stores the session data, in the eastern United States (North Virginia)
          </li>
        </ul>
        <p>
          As the site&apos;s operator, we can also access stored data to fix problems. We
          may share information if the law requires it. We don&apos;t sell it or share it
          for advertising.
        </p>
      </Section>

      <Section title="How long we keep it">
        <p>
          A pickup session closes 7 days after it&apos;s created, and nobody can open it
          after that. Everyone&apos;s entries and teams are deleted within a day of it
          closing. The code on your device stops working when the session closes. Technical
          logs and backups kept by the companies above may last longer, under their own
          policies.
        </p>
      </Section>

      <Section title="Your choices">
        <ul className={listStyle}>
          <li>
            <strong>Change or remove your entry</strong> at any time, from the device you
            joined on.
          </li>
          <li>
            <strong>The session&apos;s host</strong> can also change or remove your entry.
          </li>
          <li>
            <strong>Added by the host, or lost access?</strong> Ask the session&apos;s host
            to change or remove your entry, or contact us.
          </li>
          <li>
            <strong>Ask us</strong> for a copy of your information, or to delete it sooner.
            Depending on where you live, you may have more rights under your local privacy
            law.
          </li>
        </ul>
      </Section>

      <Section title="If you're hosting">
        <p>
          Keep your host link private. Anyone who has it can see everyone&apos;s choices,
          and change or remove players.
        </p>
        <p>
          You can add players yourself. Please check with them first, and only add people
          who are 18 or older.
        </p>
      </Section>

      <Section title="Age limit">
        <p>
          VolleyFlex is for people aged 18 and over. If you think someone younger has
          joined, contact us and we&apos;ll delete their entry.
        </p>
      </Section>

      <Section title="Changes and contact">
        <p>
          If we change this policy, we&apos;ll update the date at the top. If the change is
          significant, we&apos;ll also say so on the site.
        </p>
        <p>
          VolleyFlex is run by Kyle Robinson. Contact me at{" "}
          <a href="mailto:robinchild01@gmail.com" className="underline">
            robinchild01@gmail.com
          </a>
          .
        </p>
      </Section>
    </main>
  );
}

const listStyle = "flex list-disc flex-col gap-2 pl-6";
const rowStyle = "block border-b border-muted py-2 @3xs:table-row";
const cellStyle = "block py-1 pr-4 align-top @3xs:table-cell @3xs:py-2";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className={subheadingStyle}>{title}</h2>
      {children}
    </section>
  );
}
