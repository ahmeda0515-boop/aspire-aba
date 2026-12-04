import { Link } from "wouter";
import LegalLayout, { type LegalSection } from "@/components/legal/LegalLayout";
import { LEGAL } from "./legal-config";

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement to these terms",
    body: (
      <p>
        These Terms of Service govern use of {LEGAL.productName}, provided by{" "}
        {LEGAL.legalEntity}. By creating an account or using the platform, you agree to these
        terms on behalf of yourself and the organization you represent. If your organization
        has a signed agreement with us, that agreement controls where it differs from these
        terms.
      </p>
    ),
  },
  {
    id: "baa",
    title: "HIPAA and the Business Associate Agreement",
    body: (
      <p>
        Organizations that enter protected health information (PHI) must sign our Business
        Associate Agreement before doing so. The BAA is part of these terms and controls how we
        handle PHI. Do not enter PHI until a BAA is in place.
      </p>
    ),
  },
  {
    id: "accounts",
    title: "Accounts and access",
    body: (
      <ul>
        <li>Each user must have their own account. Sharing credentials is not allowed.</li>
        <li>You're responsible for activity under your organization's accounts.</li>
        <li>
          Administrators are responsible for assigning appropriate roles and removing access
          for people who no longer need it.
        </li>
        <li>
          Tell us right away at{" "}
          <a href={`mailto:${LEGAL.securityEmail}`}>{LEGAL.securityEmail}</a> if you suspect
          unauthorized access.
        </li>
      </ul>
    ),
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <>
        <p>You agree not to:</p>
        <ul>
          <li>Use the platform for anything unlawful or outside your organization's care operations.</li>
          <li>Access data you're not authorized to see.</li>
          <li>Probe, scan, or test the platform's security without our written permission.</li>
          <li>Reverse engineer, copy, or resell the platform.</li>
          <li>Upload malware or interfere with the service.</li>
        </ul>
      </>
    ),
  },
  {
    id: "your-data",
    title: "Your data",
    body: (
      <p>
        Your organization owns the data it enters. You give us permission to host, process,
        and transmit it only as needed to provide the service, as described in our{" "}
        <Link href="/privacy">Privacy Policy</Link> and your BAA. When your subscription ends, we
        will return or delete your data as your agreement provides.
      </p>
    ),
  },
  {
    id: "clinical",
    title: "Clinical responsibility",
    body: (
      <p>
        {LEGAL.productName} is a documentation and practice management tool. It does not
        provide clinical advice. Treatment decisions, supervision, and the accuracy of clinical
        records remain the responsibility of your organization and its licensed professionals.
      </p>
    ),
  },
  {
    id: "fees",
    title: "Fees",
    body: (
      <p>
        Fees and billing terms are set out in your order form or subscription. Unpaid accounts
        may be suspended after notice. Suspension does not delete your data.
      </p>
    ),
  },
  {
    id: "availability",
    title: "Service availability and changes",
    body: (
      <p>
        We work to keep the platform available and may update features over time. We'll give
        notice of changes that materially reduce functionality you rely on.
      </p>
    ),
  },
  {
    id: "warranty",
    title: "Disclaimers",
    body: (
      <p>
        Except as stated in a signed agreement, the platform is provided "as is" and we
        disclaim implied warranties, including merchantability and fitness for a particular
        purpose.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Limitation of liability",
    body: (
      <p>
        To the extent the law allows, neither party is liable for indirect, incidental, or
        consequential damages. Our total liability is limited to the fees you paid us in the
        twelve months before the claim. These limits do not reduce obligations under your BAA
        where the law does not permit it.
      </p>
    ),
  },
  {
    id: "termination",
    title: "Termination",
    body: (
      <p>
        Either party may end the subscription as provided in your order form. We may suspend
        accounts that violate these terms or put other customers or data at risk.
      </p>
    ),
  },
  {
    id: "law",
    title: "Governing law",
    body: (
      <p>
        These terms are governed by the laws of the State of {LEGAL.stateOfFormation}, without
        regard to conflict-of-law rules.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <p>
        {LEGAL.legalEntity}
        <br />
        {LEGAL.mailingAddress}
        <br />
        <a href={`mailto:${LEGAL.supportEmail}`}>{LEGAL.supportEmail}</a>
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalLayout
      eyebrow="Legal"
      title="Terms of Service"
      intro={<p>The rules for using {LEGAL.productName}.</p>}
      lastUpdated={LEGAL.lastUpdated}
      sections={sections}
    />
  );
}
