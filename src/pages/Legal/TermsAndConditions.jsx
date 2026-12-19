import LegalPage from "./LegalPage";

const sections = [
  {
    id: "accounts",
    number: "01",
    title: "Accounts and Responsibilities",
    content: [
      "Customers must provide information that is accurate enough for account support, payment and delivery. Keep login credentials and account access secure, and notify Nexus if you believe an account has been used without permission.",
      "Google sign-in and email/password sign-in are supported account methods. Customers remain responsible for activity carried out through their account, subject to applicable law and Nexus security controls.",
    ],
  },
  {
    id: "products-and-pricing",
    number: "02",
    title: "Products, Availability and Pricing",
    content: [
      "Product descriptions, images, variation information, availability and prices are presented as accurately as reasonably possible. Availability and prices may change before an order is accepted or while an imported product is being arranged.",
      "Customers should review product, variation, quantity, currency display and delivery information before confirming an order. The server validates authoritative prices and payment amounts; client-side values do not override those checks.",
    ],
  },
  {
    id: "preorders-and-imports",
    number: "03",
    title: "Pre-orders and Imported Products",
    content: [
      "Some products may be marked as pre-orders or imported products. Availability information and any product-specific terms shown during the order flow apply to that item. Timing can depend on supplier, shipment and batch arrangements, and no delivery guarantee is stated here unless expressly communicated for the specific order.",
    ],
  },
  {
    id: "orders-and-payments",
    number: "04",
    title: "Orders and Payments",
    content: [
      "An order is submitted with the information shown at checkout. Payment may be required immediately or an order may carry an outstanding balance according to the payment flow presented to the customer. Paystack processes and verifies supported payments.",
      "Outstanding product and shipping obligations are tracked separately. Customers must use the authorised payment flow for the relevant order and must not attempt to manipulate amounts, references or payment links.",
    ],
  },
  {
    id: "shipping",
    number: "05",
    title: "Shipping, Adjustments and Credits",
    content: [
      "Shipping arrangements may involve international sourcing, batch shipping and delivery or collection coordination. A shipping fee can be confirmed or adjusted when the applicable shipping information becomes available. The application records the adjustment and communicates any resulting balance.",
      "When a verified shipping payment exceeds the current shipping obligation, the excess is represented as shipping credit. Shipping credit is automatically applied to the amount payable at the next eligible checkout, including shipping when selected for immediate payment. Unused credit carries forward and cannot be withdrawn as cash.",
      "Payment links are scoped to the relevant order and shipping purpose, expire according to the payment-link rules shown by the application, and are revalidated before payment. Customers should not share them.",
    ],
  },
  {
    id: "delivery-and-collection",
    number: "06",
    title: "Delivery and Collection",
    content: [
      "Customers must provide an accurate delivery location or follow the collection instructions provided for the order. Delivery and collection arrangements may depend on the selected shipment method, batch status and available operational information.",
      "Estimated shipping durations are 3-4 weeks for air shipping and 12-16 weeks for sea shipping. These are estimates, not guaranteed delivery dates. Supplier processing, international transportation, customs clearance, logistics disruptions and other circumstances may cause delays.",
      "Any order-specific delivery update or instruction provided by Nexus takes precedence over general information on this page for that order.",
    ],
  },
  {
    id: "cancellations-returns-refunds",
    number: "07",
    title: "Cancellations, Returns and Refunds",
    content: [
      "Customers may request cancellation of an order before procurement begins, subject to applicable law. Customers should contact Nexus promptly about a cancellation, return, refund or order problem using the support details provided in the site footer.",
      "Where a customer voluntarily cancels an order after making payment, the refundable amount may exclude actual, non-refundable Paystack transaction and payment-processing charges incurred for that order, where legally permitted. Any other deduction must be reasonable, directly incurred, non-recoverable, disclosed to the customer and legally permitted.",
      "Nexus will inform the customer of the applicable deductions and the final refundable amount before the refund is processed. No Paystack fee percentage or additional administrative charge is fixed by these terms.",
      "Customers may request a return for an eligible product that is damaged, defective, incorrect or materially different from its advertised description. Return requests are assessed based on the circumstances, the condition of the product and applicable law. No fixed return deadline, packaging requirement or unapproved exclusion is stated here.",
      "Approved refunds should be issued through the original payment method where reasonably possible. Where that is not possible, an appropriate alternative may be agreed with the customer. Nexus will communicate the expected refund-processing timeline after approval, taking account of payment-provider processing times and applicable legal requirements.",
      "Cancellation requests received after procurement has commenced are assessed individually, taking into consideration the order status and costs already incurred, subject to applicable law.",
      "Where Nexus Import Hub cancels an order because it cannot fulfil the order, the customer will receive the refund to which they are entitled under applicable law. This is treated separately from a voluntary customer cancellation.",
      "Nothing in these terms limits customers' statutory consumer rights. Refund timing and any product-specific return requirements remain subject to applicable law and the circumstances of the order.",
    ],
  },
  {
    id: "notifications",
    number: "08",
    title: "Customer Notifications",
    content: [
      "Nexus may send account, order, payment, shipping, adjustment, credit and delivery notifications through the email and in-app notification systems associated with the order. Customers should keep contact details current and review notifications for balance or delivery changes.",
      "A notification is not a substitute for server-side payment verification or an assurance that an amount remains payable. The current authoritative order and payment records control.",
    ],
  },
  {
    id: "prohibited-use",
    number: "09",
    title: "Prohibited Activities",
    content: [
      "Customers must not use the service to submit fraudulent or unauthorised orders, interfere with payment or security controls, access another customer's information, misuse payment links or credits, upload unlawful content, or disrupt the application or its providers.",
    ],
  },
  {
    id: "law-and-contact",
    number: "10",
    title: "Governing Law and Contact",
    content: [
      "These terms are governed by applicable Ghanaian law. Customers should initially contact Nexus Import Hub through the official support channels to resolve complaints. Where a dispute cannot be resolved directly, the parties may pursue mediation or other appropriate legal remedies under Ghanaian law.",
      "For order, payment or terms questions, contact Nexus Import Hub at mynexushub@gmail.com or +233556428948. Nexus Import Hub is a registered business in Ghana.",
    ],
  },
];

function TermsAndConditions() {
  return (
    <LegalPage
      eyebrow="Nexus Import Hub - Customer Terms"
      title="Terms and Conditions"
      intro="These terms describe the Nexus Import Hub ordering, payment, shipping and account experience."
      effectiveDate="2 December 2026"
      sections={sections}
    />
  );
}

export default TermsAndConditions;
