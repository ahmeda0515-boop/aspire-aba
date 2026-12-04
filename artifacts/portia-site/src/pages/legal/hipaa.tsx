import LegalLayout, { type LegalSection } from "@/components/legal/LegalLayout";
import { LEGAL } from "./legal-config";

/**
 * IMPORTANT: Every safeguard listed below must be TRUE in app.aspireaba.net
 * before this page goes live. Clinics rely on this page during vendor review,
 * and a claim that isn't true is worse than no claim. Lines marked
 * "VERIFY" in comments are the ones to check against the app.
 */

const sections: LegalSection[] = [
  {
    id: "our-role",
    title: "Our role under HIPAA",
    body: (
      <>
        <p>
          ABA clinics and other healthcare providers that use {LEGAL.productName} are
          <strong> covered entities</strong> under the Health Insurance Portability and
          Accountability Act (HIPAA). When we store or process protected health information
          (PHI) on their behalf, {LEGAL.productName} acts as their{" "}
          <strong>business associate</strong>.
        </p>
        <p>
          That means we are directly responsible for safeguarding the PHI you entrust to us,
          using it only to provide the service, and reporting any breach to you as HIPAA
          requires.
        </p>
      </>
    ),
  },
  {
    id: "baa",
    title: "Business Associate Agreement",
    body: (
      <>
        <p>
          We sign a Business Associate Agreement (BAA) with every customer before any PHI is
          entered into the platform. The BAA sets out how we may use and disclose PHI, the
          safeguards we maintain, and our obligations if an incident occurs.
        </p>
        <p>
          To request our BAA, email{" "}
          <a href={`mailto:${LEGAL.privacyEmail}`}>{LEGAL.privacyEmail}</a>.
        </p>
      </>
    ),
  },
  {
    id: "safeguards",
    title: "How we protect your data",
    body: (
      <>
        <p>We maintain administrative, physical, and technical safeguards, including:</p>
        <ul>
          {/* VERIFY each item against the app before publishing */}
          <li>
            <strong>Encryption in transit.</strong> All connections to the platform use HTTPS
            with TLS 1.2 or higher.
          </li>
          <li>
            <strong>Encryption at rest.</strong> Databases and file storage holding PHI are
            encrypted at rest.
          </li>
          <li>
            <strong>Role-based access.</strong> Clinic administrators control which staff can
            see which learners and records, so each person sees only what their role requires.
          </li>
          <li>
            <strong>Unique user accounts.</strong> Every user signs in with their own
            credentials. Shared logins are not permitted.
          </li>
          <li>
            <strong>Multi-factor authentication.</strong> Available to every account, and can
            be required by clinic administrators.
          </li>
          <li>
            <strong>Automatic sign-out.</strong> Inactive sessions end automatically.
          </li>
          <li>
            <strong>Audit logs.</strong> Access to and changes to clinical records are logged.
          </li>
          <li>
            <strong>Backups.</strong> Data is backed up regularly so it can be restored if
            needed.
          </li>
          <li>
            <strong>Offline mobile data.</strong> Session data collected offline is stored in
            the app's protected storage and synced over an encrypted connection once the
            device is back online.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "vendors",
    title: "Our vendors",
    body: (
      <>
        <p>
          We only use hosting, database, authentication, and other service providers that
          handle PHI if they have signed a Business Associate Agreement with us. Vendors that
          do not sign a BAA never receive PHI.
        </p>
        <p>
          A current list of subprocessors that may handle PHI is available to customers on
          request.
        </p>
      </>
    ),
  },
  {
    id: "program",
    title: "Our compliance program",
    body: (
      <>
        <ul>
          <li>We complete a documented security risk assessment at least once a year.</li>
          <li>We maintain written privacy and security policies and procedures.</li>
          <li>Everyone on our team with access to PHI completes HIPAA training.</li>
          <li>We have a designated Privacy and Security Officer.</li>
        </ul>
        <p>
          HIPAA has no official government certification. Our safeguards are designed to meet
          the HIPAA Privacy, Security, and Breach Notification Rules.
        </p>
      </>
    ),
  },
  {
    id: "breach",
    title: "Breach notification",
    body: (
      <p>
        If we discover a breach of unsecured PHI, we will notify the affected customer without
        unreasonable delay, and within the timeframe set out in our BAA. We will share what
        happened, what information was involved, and the steps we are taking. Customers remain
        responsible for notifying individuals and regulators where HIPAA requires.
      </p>
    ),
  },
  {
    id: "responsibilities",
    title: "Your responsibilities",
    body: (
      <>
        <p>HIPAA compliance is shared. As a clinic using {LEGAL.productName}, you are responsible for:</p>
        <ul>
          <li>Signing our BAA before entering any PHI.</li>
          <li>Giving each staff member their own account and removing access when they leave.</li>
          <li>Assigning roles so staff see only the learners and records they need.</li>
          <li>Securing the devices your team uses to access the platform.</li>
          <li>Not sending PHI to us by regular email or support chat.</li>
        </ul>
      </>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <>
        <p>
          Privacy and compliance questions:{" "}
          <a href={`mailto:${LEGAL.privacyEmail}`}>{LEGAL.privacyEmail}</a>
        </p>
        <p>
          Report a security concern:{" "}
          <a href={`mailto:${LEGAL.securityEmail}`}>{LEGAL.securityEmail}</a>
        </p>
        <p>
          Please don't include patient information in emails to us.
        </p>
      </>
    ),
  },
];

export default function HipaaPage() {
  return (
    <LegalLayout
      eyebrow="Security & Compliance"
      title="HIPAA Compliance"
      intro={
        <p>
          ABA clinics trust {LEGAL.productName} with sensitive clinical information. Here's how
          we protect it and what we commit to as your business associate.
        </p>
      }
      lastUpdated={LEGAL.lastUpdated}
      sections={sections}
    />
  );
}
