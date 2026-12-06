export const metadata = { title: "Privacy" };
export default function Privacy() {
  return (<>
    <h1>Privacy Policy</h1><p className="label">Effective December 6, 2026</p>
    <h2>What we collect</h2>
    <ul><li>Account: username, display name, email, birth <b>year</b> (not full birthday), password (hashed by our auth provider).</li>
      <li>What you create: messages, images (after re-encoding, which strips location data), servers, reactions, reports.</li>
      <li>AI study chats: kept 14 days, then deleted automatically.</li>
      <li>Basic technical logs needed to keep the service running and safe.</li></ul>
    <h2>What we don&apos;t do</h2><ul><li>No selling or renting your data. No ads in chat. No tracking pixels.</li><li>We don&apos;t accept users under 13. If someone enters an under-13 birthday we don&apos;t save their information.</li></ul>
    <h2>How we protect it</h2><p>Your password is hashed with bcrypt and never visible to anyone at Hallway. Data is encrypted in transit (HTTPS) and at rest, and we&apos;ll tell you within 72 hours if a breach affects you. Full details: <a href="/security">Security Promise</a>.</p>
    <h2>Who processes data</h2><p>Supabase (database and storage), Vercel (hosting), and AI providers that answer study questions. AI questions may be sent to Google Gemini, Groq or a server we run; don&apos;t put personal info in AI questions. Images may be checked by an automated review service before anyone sees them.</p>
    <h2>Your choices</h2><p>You can download your data from Settings, change who can DM you, and ask for your account to be deleted. Personal data is deleted or anonymised within 30 days of a deletion request (backups within a further 30 days), except what the law requires us to keep. A parent or guardian can request deletion for a teen&apos;s account.</p>
    <h2>Contact</h2><p>Questions or deletion requests: contact the site administrator.</p>
  </>);
}
