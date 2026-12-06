export const metadata = { title: "Security Promise" };
export default function Security() {
  return (<>
    <h1>Our Security Promise</h1>
    <p className="label">Effective December 6, 2026</p>
    <p>You trust Hallway with your account and your conversations. These are the commitments we make about keeping your password and personal data safe. They are part of our <a href="/terms">Terms of Service</a>.</p>

    <h2>Your password</h2>
    <ul>
      <li><b>We never store your password in readable form.</b> It is salted and hashed with bcrypt by our authentication provider (Supabase Auth) the moment you sign up. Only the hash is kept, and it can&apos;t be turned back into your password.</li>
      <li><b>Nobody at Hallway can see your password</b>: not moderators, not admins, not the owner. It never appears in our database tables, logs, admin tools or exports.</li>
      <li>Your password only travels over encrypted HTTPS, straight to the authentication service. It is never sent to AI providers, analytics, or anyone else.</li>
      <li><b>We will never ask you for your password</b> by chat, DM, email or anywhere else. Anyone who asks is not us: report them.</li>
      <li>Sign-in is protected by rate limits to slow down password-guessing attacks.</li>
    </ul>

    <h2>Your personal data</h2>
    <ul>
      <li><b>Encrypted in transit:</b> every connection to Hallway uses HTTPS (TLS), and browsers are told to never connect without it (HSTS).</li>
      <li><b>Encrypted at rest:</b> our database and file storage are encrypted on disk (AES-256) by our provider.</li>
      <li><b>Locked down by default:</b> database row-level security means your browser can only read what you&apos;re allowed to see. Every change goes through our server, which checks who you are and what you&apos;re allowed to do. Images are stored privately and only shown to members of the place they were posted.</li>
      <li><b>Minimal data:</b> we ask for your birth <i>year</i>, not your full birthday. Location data is stripped from every photo you upload. Ask chats are deleted after 14 days.</li>
      <li><b>Never sold:</b> we never sell, rent or trade your personal data, never show ads, and never use tracking pixels or advertising trackers.</li>
      <li><b>Not used for AI training:</b> your messages and images are not used to train AI models.</li>
      <li><b>Least access:</b> secret keys live only on our server, never in the app your browser downloads. Only a small number of trusted staff have admin access, and every moderator action is written to an audit log.</li>
      <li><b>Hardened site:</b> we use a strict Content Security Policy, block the site from being framed by other sites, and check our code and dependencies for known vulnerabilities before release.</li>
    </ul>

    <h2>If something goes wrong</h2>
    <ul>
      <li>If we confirm a breach that affects your personal data, <b>we will tell you within 72 hours</b> in the app (and by email where we can), saying what happened, what data was involved, and what we&apos;re doing about it.</li>
      <li>If there&apos;s any chance passwords were exposed, we will force a password reset for affected accounts.</li>
      <li>We will notify authorities where the law requires it.</li>
    </ul>

    <h2>Your control</h2>
    <ul>
      <li>Download a copy of your data from Settings at any time.</li>
      <li>Ask us to delete your account; personal data is deleted or anonymised within 30 days, and from backups within a further 30 days, except what the law requires us to keep.</li>
      <li>Choose who can DM you. DMs are friends-only by default.</li>
    </ul>

    <h2>What you can do</h2>
    <ul>
      <li>Use a strong password that you don&apos;t use on any other site.</li>
      <li>Don&apos;t choose &quot;remember me&quot; on shared or school computers, and sign out when you&apos;re done.</li>
      <li>Never share your login, even with friends.</li>
    </ul>

    <h2>An honest note</h2>
    <p>No online service can promise it will never be attacked. What we promise is to protect your data with the measures above, keep improving them, be open with you if something goes wrong, and act fast to fix it.</p>

    <h2>Report a security problem</h2>
    <p>Found a bug that could expose someone&apos;s data? Please report it privately to a moderator or the site administrator instead of sharing it publicly. We&apos;ll look into every report.</p>
  </>);
}
