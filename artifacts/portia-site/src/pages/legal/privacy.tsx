import { Link } from "wouter";
import LegalLayout, { type LegalSection } from "@/components/legal/LegalLayout";
import { LEGAL } from "./legal-config";

const sections: LegalSection[] = [
  {
    id: "scope",
    title: "Who this policy covers",
    body: (
      <>
        <p>
          This policy explains how {LEGAL.legalEntity} ("{LEGAL.productName}," "we," "us")
          handles information collected through aspireaba.net and app.aspireaba.net.
        </p>
        <p>
          <strong>Patient and learner information is handled differently.</strong> Clinical
          data that clinics enter into the platform is protected health information (PHI). We
          process it only on the clinic's behalf, under a Business Associate Agreement and
          HIPAA. Questions about a specific learner's records should go to the clinic that
          provides their care. See our <Link href="/hipaa">HIPAA Compliance</Link> page.
        </p>
      </>
    ),
  },
  {
    id: "collect",
    title: "Information we collect",
    body: (
      <>
        <p>
          <strong>Account information.</strong> Names, work email addresses, phone numbers,
          roles, and clinic details for the staff who use the platform.
        </p>
        <p>
          <strong>Customer data.</strong> The clinical and operational information clinics
          enter, such as session notes, programs, progress data, and schedules. This is
          handled as PHI as described above.
        </p>
        <p>
          <strong>Technical information.</strong> IP address, browser and device type, and
          sign-in and activity logs, which we use to keep accounts secure and the service
          running.
        </p>
        <p>
          <strong>Messages you send us,</strong> such as support or sales emails.
        </p>
      </>
    ),
  },
  {
    id: "use",
    title: "How we use information",
    body: (
      <ul>
        <li>To provide, maintain, and secure the platform.</li>
        <li>To verify identity, manage sign-in, and prevent unauthorized access.</li>
        <li>To respond to support requests and communicate about your account.</li>
        <li>To meet legal, regulatory, and contractual obligations.</li>
      </ul>
    ),
  },
  {
    id: "no-sale",
    title: "We don't sell your data",
    body: (
      <p>
        We do not sell personal information or PHI. We do not use customer data for
        advertising, and we do not use PHI to train or market products outside the service
        the clinic signed up for.
      </p>
    ),
  },
  {
    id: "sharing",
    title: "When we share information",
    body: (
      <>
        <p>We share information only:</p>
        <ul>
          <li>
            With service providers who host, secure, or help us run the platform. Any provider
            that may handle PHI has signed a Business Associate Agreement with us.
          </li>
          <li>With the clinic that controls the account.</li>
          <li>When required by law, subpoena, or court order.</li>
          <li>
            As part of a merger or acquisition, subject to the same protections and to any BAA
            in place.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: "cookies",
    title: "Cookies and tracking",
    body: (
      <p>
        We use essential cookies to keep you signed in and protect your account. We do not use
        advertising cookies or third-party tracking pixels on the platform or on pages where
        you sign in.
      </p>
    ),
  },
  {
    id: "security",
    title: "Security",
    body: (
      <p>
        We protect information with encryption, access controls, and monitoring. No system is
        perfectly secure, but we work continuously to protect your data. Details are on our{" "}
        <Link href="/hipaa">HIPAA Compliance</Link> page.
      </p>
    ),
  },
  {
    id: "retention",
    title: "Data retention",
    body: (
      <p>
        We keep account information while your account is active. When a clinic ends its
        subscription, we return or delete its customer data as set out in its agreement and
        BAA, except where the law requires us to keep it longer.
      </p>
    ),
  },
  {
    id: "rights",
    title: "Your choices",
    body: (
      <p>
        You can update your account details in the app. To ask about, correct, or delete
        information we hold about you, email{" "}
        <a href={`mailto:${LEGAL.privacyEmail}`}>{LEGAL.privacyEmail}</a>. Requests about
        learner or patient records are directed to the clinic responsible for them.
      </p>
    ),
  },
  {
    id: "children",
    title: "Children's information",
    body: (
      <p>
        The platform is used by clinics serving children, but it is not directed to children
        and children do not create accounts. Learner information is entered by clinic staff
        and protected as PHI.
      </p>
    ),
  },
  {
    id: "changes",
    title: "Changes to this policy",
    body: (
      <p>
        We'll update the date at the top of this page when we change this policy, and notify
        account holders of material changes.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact us",
    body: (
      <p>
        {LEGAL.legalEntity}
        <br />
        {LEGAL.mailingAddress}
        <br />
        <a href={`mailto:${LEGAL.privacyEmail}`}>{LEGAL.privacyEmail}</a>
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalLayout
      eyebrow="Legal"
      title="Privacy Policy"
      intro={<p>How we collect, use, and protect information across {LEGAL.productName}.</p>}
      lastUpdated={LEGAL.lastUpdated}
      sections={sections}
    />
  );
}
