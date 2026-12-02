import LegalPage from "./LegalPage";

const sections = [
  {
    id: "information-we-collect",
    number: "01",
    title: "Information We Collect",
    content: [
      "Nexus Import Hub collects information needed to create and support an account, fulfil orders, arrange delivery, process payments and respond to enquiries. This can include a name, email address, phone number, profile details, delivery addresses, order contents, product selections, shipping information and customer communications.",
      "When you use Google sign-in, Supabase receives the authentication response from Google. We may receive the Google account identifier, verified email address, name and profile image when Google makes those details available. We use them to authenticate the account and populate an existing customer profile; Google information does not grant administrator access.",
      "Email and password registration may collect an email address, password credential handled by Supabase Authentication, verification information and the profile details you choose to provide.",
    ],
  },
  {
    id: "how-we-use-information",
    number: "02",
    title: "How We Use Information",
    content: [
      "We use information to operate the Nexus service, maintain customer accounts, process and support orders, calculate and communicate shipping obligations, provide order and shipment updates, respond to support requests, prevent abuse and maintain security.",
      "We use order and transaction information to show accurate balances and payment status. Shipping-fee adjustments and shipping credits are recorded against the relevant order and are not treated as product-payment credit.",
    ],
  },
  {
    id: "payments-and-service-providers",
    number: "03",
    title: "Payments and Service Providers",
    content: [
      "Payments are initiated and verified through Paystack. Nexus does not ask customers to provide payment-card credentials directly to the application. Paystack may process payment information under its own terms and privacy documentation.",
      "Supabase provides authentication, database storage and related service infrastructure. Transactional email notifications are processed through Brevo or the configured email delivery service. These providers receive only the information required for the applicable service and are subject to their own terms and privacy policies.",
      "The application is hosted through its configured hosting provider, currently Render. Service providers may process information in countries outside Ghana. We use the safeguards and contractual or legal measures available to the relevant service, while customers should review each provider's own privacy information for details of its international processing.",
      "Google account information is handled for authentication and profile functionality in accordance with the Google API Services User Data Policy, including its Limited Use requirements. Nexus does not sell Google user data or use it for advertising; access is limited to the account and profile purposes described here.",
    ],
  },
  {
    id: "storage-and-security",
    number: "04",
    title: "Storage, Cookies and Security",
    content: [
      "The application uses browser storage for session persistence and selected preferences, including the Remember me choice. Authentication sessions, secure payment-link context and other temporary browser state may be stored in local or session storage as required for the requested flow.",
      "We use access controls, authenticated database policies, server-side payment verification and other safeguards intended to protect customer information. No online service can guarantee absolute security, so customers should protect their account credentials and contact us if they suspect unauthorised access.",
    ],
  },
  {
    id: "retention-and-rights",
    number: "05",
    title: "Retention and Privacy Rights",
    content: [
      "We retain information for as long as it is needed to operate the service, complete or support transactions, meet legal or accounting obligations, resolve disputes and protect the service. The precise retention schedule is subject to business and legal approval and is not stated here as a fixed period.",
      "Subject to applicable law, customers may ask about the personal information associated with their account, request correction of inaccurate information, ask questions about its use, or request account deletion. Some records may need to be retained where required for legal, fraud-prevention, payment or transaction purposes.",
      "Requests should be made using the privacy contact details published in the site footer. We may need to verify the requester before acting on an account or data request.",
    ],
  },
  {
    id: "ghana-law",
    number: "06",
    title: "Ghana Data Protection",
    content: [
      "Nexus Import Hub is a registered business in Ghana and handles personal information in accordance with applicable Ghanaian privacy requirements, including the Data Protection Act, 2012 (Act 843). No registration number, registered office address or named privacy representative is stated because those details were not provided for publication.",
    ],
  },
  {
    id: "contact",
    number: "07",
    title: "Privacy Enquiries",
    content: [
      "For privacy questions or account-data requests, contact Nexus Import Hub at mynexushub@gmail.com or +233556428948. Nexus Import Hub is a registered business in Ghana; no registration number, registered office address or named privacy representative is stated here.",
    ],
  },
];

function PrivacyPolicy() {
  return (
    <LegalPage
      eyebrow="Nexus Import Hub · Privacy"
      title="Privacy Policy"
      intro="This policy explains how Nexus Import Hub handles information when you browse, create an account, place an order or contact us."
      effectiveDate="2 December 2026"
      sections={sections}
    />
  );
}

export default PrivacyPolicy;
